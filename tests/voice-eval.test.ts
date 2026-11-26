import { describe, expect, it } from 'vitest'
import { createInitialDemoSessionState } from '../server/feeds/ibkr.js'
import { TelegramAlertBridge } from '../server/telegram/bridge.js'
import {
  analyzePcmSpeech,
  encodePcm16ToWav,
  hasNegationOrAbort,
  parseTapeVoiceCommand,
} from '../server/voice/intent.js'
import { transcribeGlassesAudioWithFallback } from '../server/voice/localStt.js'
import { VERIFIED_CEX_FALLBACK, VERIFIED_EQUITIES_SNAPSHOT } from '../shared/snapshotData.js'
import type { TapeStateSnapshot } from '../shared/types.js'

function makeTestState(): TapeStateSnapshot {
  const session = createInitialDemoSessionState()
  const tg = new TelegramAlertBridge().getState()
  return {
    version: '1.0.0',
    generatedAt: new Date().toISOString(),
    equities: VERIFIED_EQUITIES_SNAPSHOT,
    cex: VERIFIED_CEX_FALLBACK,
    session,
    telegram: tg,
    activeAlerts: [],
    health: {
      equities: { status: 'snapshot', count: 7, updatedAt: null },
      cex: { status: 'live', venuesOnline: 4, updatedAt: null },
      ibkr: { status: 'demo_fallback', url: 'https://127.0.0.1:5000/v1/api' },
      telegram: { mode: 'local_desk', deliveredCount: 0 },
      voice: { sttProvider: 'local_command' },
    },
  }
}

function makeVoicedPcm(durationSec = 0.8, freqHz = 320, amplitude = 0.3): Uint8Array {
  const sampleRate = 16000
  const count = Math.floor(sampleRate * durationSec)
  const buf = new ArrayBuffer(count * 2)
  const view = new DataView(buf)
  for (let i = 0; i < count; i += 1) {
    const s = Math.sin((2 * Math.PI * freqHz * i) / sampleRate) * amplitude
    view.setInt16(i * 2, Math.round(s * 32767), true)
  }
  return new Uint8Array(buf)
}

describe('Voice intent parser, negation safety guard & zero-key local STT/VAD', () => {
  const state = makeTestState()

  it('parses Spot -> Margin & Margin -> Spot transfer commands cleanly', () => {
    const r1 = parseTapeVoiceCommand('Move $500 spot to margin', state)
    expect(r1.negated).toBe(false)
    expect(r1.stagedAction?.kind).toBe('transfer_spot_to_margin')
    expect(r1.stagedAction?.amountUsd).toBe(500)

    const r2 = parseTapeVoiceCommand('Transfer 1.5k from spot to margin', state)
    expect(r2.stagedAction?.kind).toBe('transfer_spot_to_margin')
    expect(r2.stagedAction?.amountUsd).toBe(1500)

    const r3 = parseTapeVoiceCommand('Move 250 margin to spot', state)
    expect(r3.stagedAction?.kind).toBe('transfer_margin_to_spot')
    expect(r3.stagedAction?.amountUsd).toBe(250)
  })

  it('parses equity price alerts, CEX arb alerts, trim, flatten, and Telegram digest', () => {
    const a1 = parseTapeVoiceCommand('Alert NVDA above 152', state)
    expect(a1.stagedAction?.kind).toBe('set_price_alert')
    expect(a1.stagedAction?.symbol).toBe('NVDA')
    expect(a1.stagedAction?.alertDirection).toBe('price_above')
    expect(a1.stagedAction?.threshold).toBe(152)

    const a2 = parseTapeVoiceCommand('Alert Tesla below 360', state)
    expect(a2.stagedAction?.symbol).toBe('TSLA')
    expect(a2.stagedAction?.alertDirection).toBe('price_below')
    expect(a2.stagedAction?.threshold).toBe(360)

    const a3 = parseTapeVoiceCommand('Alert BTC arb 14 bps', state)
    expect(a3.stagedAction?.alertDirection).toBe('arb_bps_gte')
    expect(a3.stagedAction?.threshold).toBe(14)

    const t1 = parseTapeVoiceCommand('Trim 50% NVDA', state)
    expect(t1.stagedAction?.kind).toBe('trim_position')
    expect(t1.stagedAction?.symbol).toBe('NVDA')
    expect(t1.stagedAction?.pct).toBe(50)

    const f1 = parseTapeVoiceCommand('Flatten BTC hedge', state)
    expect(f1.stagedAction?.kind).toBe('flatten_hedge')

    const tg = parseTapeVoiceCommand('Send Telegram digest', state)
    expect(tg.stagedAction?.kind).toBe('push_telegram_digest')

    const clr = parseTapeVoiceCommand('Clear all alerts', state)
    expect(clr.stagedAction?.kind).toBe('clear_alerts')
  })

  it('hard-blocks negated or aborted phrases with ZERO staged actions', () => {
    const blockedPhrases = [
      "Don't move 500 to margin",
      'Do not transfer 1000 spot to margin',
      'Never move to margin',
      'Cancel alert NVDA above 152',
      'Abort flatten hedge',
      'Never mind send Telegram digest',
      'No, stop transfer',
    ]

    for (const phrase of blockedPhrases) {
      expect(hasNegationOrAbort(phrase)).toBe(true)
      const parsed = parseTapeVoiceCommand(phrase, state)
      expect(parsed.negated).toBe(true)
      expect(parsed.stagedAction).toBeNull()
    }
  })

  it('rejects pure silence with local VAD and passes voiced 16 kHz PCM into WAV + local runner', async () => {
    const silence = new Uint8Array(16000) // 0.5s zeros
    const vadSilence = analyzePcmSpeech(silence, 16000)
    expect(vadSilence.hasSpeech).toBe(false)

    const sttSilence = await transcribeGlassesAudioWithFallback(silence, {
      localRunner: async () => 'Move 500 spot to margin',
    })
    expect(sttSilence.transcript).toBe('')

    const voiced = makeVoicedPcm(0.8, 300, 0.35)
    const vadVoiced = analyzePcmSpeech(voiced, 16000)
    expect(vadVoiced.hasSpeech).toBe(true)

    const wav = encodePcm16ToWav(voiced, 16000)
    expect(wav.subarray(0, 4).toString('ascii')).toBe('RIFF')
    expect(wav.subarray(8, 12).toString('ascii')).toBe('WAVE')

    const sttLocal = await transcribeGlassesAudioWithFallback(voiced, {
      localRunner: async (wavBuf) => {
        expect(wavBuf.byteLength).toBe(44 + voiced.byteLength)
        return 'Move $500 spot to margin'
      },
    })
    expect(sttLocal.provider).toBe('local_whisper')
    expect(sttLocal.transcript).toBe('Move $500 spot to margin')
  })
})
