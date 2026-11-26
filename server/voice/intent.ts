import { buildSpotToMarginAction, computeMarginMetrics, formatUsdPrice } from '../../shared/microstructure.js'
import type {
  StagedAction,
  SttProvider,
  TapeStateSnapshot,
} from '../../shared/types.js'

export interface PcmSpeechAnalysis {
  bytes: number
  sampleCount: number
  durationMs: number
  rms: number
  peak: number
  zeroCrossingRate: number
  hasSpeech: boolean
}

export interface ParsedVoiceIntent {
  transcript: string
  stagedAction: StagedAction | null
  negated: boolean
  notice: string
}

const KNOWN_EQUITIES = ['NVDA', 'AAPL', 'TSLA', 'SPY', 'QQQ', 'COIN', 'MSTR'] as const
const KNOWN_CRYPTO = ['BTC', 'ETH', 'SOL'] as const

const SYMBOL_ALIASES: Record<string, string> = {
  NVIDIA: 'NVDA',
  NVDA: 'NVDA',
  APPLE: 'AAPL',
  AAPL: 'AAPL',
  TESLA: 'TSLA',
  TSLA: 'TSLA',
  SPY: 'SPY',
  QQQ: 'QQQ',
  COINBASE: 'COIN',
  COIN: 'COIN',
  MICROSTRATEGY: 'MSTR',
  STRATEGY: 'MSTR',
  MSTR: 'MSTR',
  BITCOIN: 'BTC',
  BTC: 'BTC',
  ETHEREUM: 'ETH',
  ETHER: 'ETH',
  ETH: 'ETH',
  SOLANA: 'SOL',
  SOL: 'SOL',
}

/**
 * Local Voice Activity Detection (VAD) for Even G2 16 kHz signed 16-bit LE mono PCM.
 * Rejects empty buffers, brief accidental holds (<240 ms), and silent/ambient frames.
 */
export function analyzePcmSpeech(pcm: Uint8Array, sampleRate = 16000): PcmSpeechAnalysis {
  const bytes = pcm.byteLength
  const sampleCount = Math.floor(bytes / 2)
  const durationMs = Math.round((sampleCount / sampleRate) * 1000)
  if (sampleCount < Math.floor(sampleRate * 0.24)) {
    return {
      bytes,
      sampleCount,
      durationMs,
      rms: 0,
      peak: 0,
      zeroCrossingRate: 0,
      hasSpeech: false,
    }
  }

  const view = new DataView(pcm.buffer, pcm.byteOffset, pcm.byteLength)
  let sumSq = 0
  let peak = 0
  let crossings = 0
  let prevSign = 0

  for (let i = 0; i < sampleCount; i += 1) {
    const sample = view.getInt16(i * 2, true) / 32768
    const abs = Math.abs(sample)
    sumSq += sample * sample
    if (abs > peak) peak = abs
    const sign = sample >= 0 ? 1 : -1
    if (prevSign !== 0 && sign !== prevSign) crossings += 1
    prevSign = sign
  }

  const rms = Math.sqrt(sumSq / sampleCount)
  const zeroCrossingRate = crossings / sampleCount
  const hasSpeech = rms >= 0.012 && peak >= 0.035 && zeroCrossingRate <= 0.48

  return {
    bytes,
    sampleCount,
    durationMs,
    rms: Number(rms.toFixed(4)),
    peak: Number(peak.toFixed(4)),
    zeroCrossingRate: Number(zeroCrossingRate.toFixed(4)),
    hasSpeech,
  }
}

export function encodePcm16ToWav(pcm: Uint8Array, sampleRate = 16000): Buffer {
  const header = Buffer.alloc(44)
  const dataSize = pcm.byteLength
  header.write('RIFF', 0, 'ascii')
  header.writeUInt32LE(36 + dataSize, 4)
  header.write('WAVE', 8, 'ascii')
  header.write('fmt ', 12, 'ascii')
  header.writeUInt32LE(16, 16)
  header.writeUInt16LE(1, 20) // PCM
  header.writeUInt16LE(1, 22) // Mono
  header.writeUInt32LE(sampleRate, 24)
  header.writeUInt32LE(sampleRate * 2, 28) // ByteRate
  header.writeUInt16LE(2, 32) // BlockAlign
  header.writeUInt16LE(16, 34) // BitsPerSample
  header.write('data', 36, 'ascii')
  header.writeUInt32LE(dataSize, 40)
  return Buffer.concat([header, Buffer.from(pcm.buffer, pcm.byteOffset, pcm.byteLength)])
}

export function hasNegationOrAbort(rawTranscript: string): boolean {
  const lower = rawTranscript.toLowerCase().trim()
  if (!lower) return false
  const patterns = [
    /\b(?:cancel|abort|nevermind|never mind|scratch that|forget it|stand down|hold off|skip)\b/,
    /\b(?:don'?t|do not|dont|never|stop|no)\s+(?:move|transfer|send|push|set|arm|alert|trim|sell|close|flatten|execute|confirm)\b/,
    /^\s*(?:no|nope|nah|cancel|abort|stop)\b/,
  ]
  return patterns.some((re) => re.test(lower))
}

function detectSymbolInTranscript(transcript: string): string | null {
  const tokens = transcript.toUpperCase().replace(/[^A-Z0-9\s]/g, ' ').split(/\s+/)
  for (const tok of tokens) {
    if (SYMBOL_ALIASES[tok]) return SYMBOL_ALIASES[tok]
  }
  return null
}

function extractDollarAmount(transcript: string, fallback = 500): number {
  const kMatch = transcript.match(/\$?(\d+(?:\.\d+)?)\s*k\b/i)
  if (kMatch) {
    const val = Number(kMatch[1]) * 1000
    if (Number.isFinite(val) && val >= 50) return Math.round(val)
  }
  const match = transcript.match(/\$?\s*(\d{2,6})(?:\.\d+)?(?:\s*(?:usd|dollars?|bucks))?\b/i)
  if (match) {
    const val = Number(match[1])
    if (Number.isFinite(val) && val >= 50) return Math.round(val)
  }
  return fallback
}

/**
 * Deterministic trading intent parser for TapeHUD G2.
 * Always enforces negation/abort safety first and NEVER executes without Confirm Gate + 2.0s Undo Ring.
 */
export function parseTapeVoiceCommand(
  rawTranscript: string,
  state: TapeStateSnapshot,
): ParsedVoiceIntent {
  const transcript = rawTranscript.trim()
  if (!transcript) {
    return {
      transcript: '',
      stagedAction: null,
      negated: false,
      notice: 'Empty voice command — nothing staged.',
    }
  }

  if (hasNegationOrAbort(transcript)) {
    return {
      transcript,
      stagedAction: null,
      negated: true,
      notice: 'Negation / cancel guard triggered — 0 actions staged.',
    }
  }

  const lower = transcript.toLowerCase()

  // 1. Margin -> Spot transfer
  if (
    (/\b(?:margin|collateral)\s*(?:to|->|into)\s*spot\b/.test(lower) ||
      /\b(?:withdraw|pull|return)\b.*\bmargin\b/.test(lower)) &&
    !/\bspot\s*(?:to|->|into)\s*margin\b/.test(lower)
  ) {
    const amount = extractDollarAmount(transcript, 500)
    const after = computeMarginMetrics(
      Math.max(100, state.session.marginCollateralUsd - amount),
      state.session.marginRequirementUsd,
      state.session.sessionUnrealizedPnlUsd,
    )
    return {
      transcript,
      negated: false,
      notice: `Staged Margin -> Spot ($${amount}) on Confirm Gate.`,
      stagedAction: {
        id: `voice-m2s-${amount}-${Date.now()}`,
        kind: 'transfer_margin_to_spot',
        title: `Move $${amount.toLocaleString('en-US')} Margin -> Spot`,
        questionPrompt: `Move $${amount.toLocaleString('en-US')} margin -> spot? Yes / No`,
        detailLine: `Margin util: ${state.session.marginUtilizationPct.toFixed(1)}% -> ${after.marginUtilizationPct.toFixed(1)}%`,
        amountUsd: amount,
        safetyLabel: state.session.brokerMode === 'IBKR_CLIENT_PORTAL' ? 'IBKR PAPER' : 'DEMO SESSION',
        source: 'voice',
      },
    }
  }

  // 2. Spot -> Margin transfer (primary Track 3 flagship flow!)
  if (
    /\b(?:move|transfer|shift|add|top\s*up|fund)\b/.test(lower) &&
    /\b(?:margin|collateral)\b/.test(lower)
  ) {
    const amount = extractDollarAmount(transcript, 500)
    return {
      transcript,
      negated: false,
      notice: `Staged Spot -> Margin ($${amount}) on Confirm Gate.`,
      stagedAction: buildSpotToMarginAction(amount, state.session, 'voice'),
    }
  }

  // 3. Clear alerts
  if (/\b(?:clear|reset|remove|delete)\b.*\balerts?\b/.test(lower)) {
    return {
      transcript,
      negated: false,
      notice: 'Staged Clear Alerts on Confirm Gate.',
      stagedAction: {
        id: `voice-clear-alerts-${Date.now()}`,
        kind: 'clear_alerts',
        title: 'Clear Active Price Alerts',
        questionPrompt: `Clear all ${state.session.alerts.length} active alerts? Yes / No`,
        detailLine: 'Resets equity & CEX spread watch rules cleanly.',
        safetyLabel: 'ALERT ENGINE',
        source: 'voice',
      },
    }
  }

  // 4. Set price or arb spread alert
  if (/\b(?:alert|watch|notify|ping)\b/.test(lower)) {
    const symbol = detectSymbolInTranscript(transcript) ?? 'NVDA'
    const bpsMatch = transcript.match(/(\d+(?:\.\d+)?)\s*(?:bps|bp|basis)/i)
    if (bpsMatch || /\b(?:arb|spread|basis)\b/.test(lower)) {
      const bps = bpsMatch ? Number(bpsMatch[1]) : 12
      const asset = KNOWN_CRYPTO.includes(symbol as (typeof KNOWN_CRYPTO)[number]) ? symbol : 'BTC'
      return {
        transcript,
        negated: false,
        notice: `Staged ${asset} arb alert >= ${bps} bps.`,
        stagedAction: {
          id: `voice-arb-alert-${asset}-${Date.now()}`,
          kind: 'set_price_alert',
          title: `Alert ${asset} Arb >= ${bps} bps`,
          questionPrompt: `Arm ${asset} CEX spread alert >= ${bps} bps?`,
          detailLine: 'Monitors Binance, OKX, Bybit, Coinbase L2 spread live.',
          symbol: asset,
          alertDirection: 'arb_bps_gte',
          threshold: bps,
          safetyLabel: 'ALERT ENGINE',
          source: 'voice',
        },
      }
    }

    const isBelow = /\b(?:below|under|down|drop|drops|less than)\b/.test(lower)
    const numMatch = transcript.match(/(?:above|over|below|under|at|to)\s*\$?(\d+(?:\.\d+)?)/i)
    const eq = state.equities.find((e) => e.symbol === symbol)
    const cx = state.cex.find((c) => c.asset === symbol)
    const refPx = eq ? eq.extendedPrice ?? eq.regularPrice : cx ? cx.compositeMid : 150
    const threshold = numMatch
      ? Number(numMatch[1])
      : Number((refPx * (isBelow ? 0.98 : 1.02)).toFixed(2))
    const dir = isBelow ? 'price_below' : 'price_above'
    const op = isBelow ? '<=' : '>='

    return {
      transcript,
      negated: false,
      notice: `Staged ${symbol} ${op} ${formatUsdPrice(threshold)} alert.`,
      stagedAction: {
        id: `voice-price-alert-${symbol}-${Date.now()}`,
        kind: 'set_price_alert',
        title: `Alert ${symbol} ${op} ${formatUsdPrice(threshold)}`,
        questionPrompt: `Arm alert ${symbol} ${op} ${formatUsdPrice(threshold)}? Yes / No`,
        detailLine: `Ref ${formatUsdPrice(refPx)} | Triggers HUD banner & TG push`,
        symbol,
        alertDirection: dir,
        threshold,
        safetyLabel: 'ALERT ENGINE',
        source: 'voice',
      },
    }
  }

  // 5. Flatten hedge
  if (/\b(?:flatten|close|exit|unwind)\b.*\b(?:hedge|short|btc)\b/.test(lower)) {
    return {
      transcript,
      negated: false,
      notice: 'Staged Flatten Session Hedge on Confirm Gate.',
      stagedAction: {
        id: `voice-flatten-hedge-${Date.now()}`,
        kind: 'flatten_hedge',
        title: 'Flatten Session Hedge',
        questionPrompt: 'Flatten active BTC session hedge? Yes / No',
        detailLine: 'Closes paper hedge and releases margin requirement.',
        safetyLabel: state.session.brokerMode === 'IBKR_CLIENT_PORTAL' ? 'IBKR PAPER' : 'DEMO SESSION',
        source: 'voice',
      },
    }
  }

  // 6. Trim winner / partial take-profit
  if (/\b(?:trim|take\s*profit|take\s*half|reduce|sell\s*half|scale\s*out)\b/.test(lower)) {
    const sym = detectSymbolInTranscript(transcript) ?? state.session.positions[0]?.symbol ?? 'NVDA'
    const pctMatch = transcript.match(/(\d{1,3})\s*%/)
    const pct = pctMatch ? Math.max(10, Math.min(100, Number(pctMatch[1]))) : 50
    return {
      transcript,
      negated: false,
      notice: `Staged Trim ${pct}% ${sym} on Confirm Gate.`,
      stagedAction: {
        id: `voice-trim-${sym}-${Date.now()}`,
        kind: 'trim_position',
        title: `Trim ${pct}% ${sym}`,
        questionPrompt: `Trim ${pct}% of ${sym} position? Yes / No`,
        detailLine: 'Locks partial paper gains and lowers margin load.',
        symbol: sym,
        pct,
        safetyLabel: state.session.brokerMode === 'IBKR_CLIENT_PORTAL' ? 'IBKR PAPER' : 'DEMO SESSION',
        source: 'voice',
      },
    }
  }

  // 7. Push Telegram digest / alert
  if (/\b(?:telegram|tg|digest|summary|brief)\b/.test(lower)) {
    const topEq = state.equities[0]
    const topCex = state.cex[0]
    const msg = `[TapeHUD G2] Session PnL ${state.session.netSessionPnlUsd >= 0 ? '+' : ''}$${state.session.netSessionPnlUsd.toFixed(2)} | Margin ${state.session.marginUtilizationPct.toFixed(1)}% | ${topEq?.symbol ?? 'NVDA'} $${topEq?.regularPrice.toFixed(2) ?? '0'} | BTC spread ${topCex?.dispersionBps.toFixed(1) ?? '0'} bps`
    return {
      transcript,
      negated: false,
      notice: 'Staged Telegram Session Digest on Confirm Gate.',
      stagedAction: {
        id: `voice-tg-digest-${Date.now()}`,
        kind: 'push_telegram_digest',
        title: 'Push Digest -> Telegram',
        questionPrompt: 'Send live PnL & spread digest to Telegram?',
        detailLine: msg.slice(0, 88),
        messageText: msg,
        safetyLabel: state.telegram.mode === 'live_bot' ? 'LIVE TG BOT' : 'LOCAL TG DESK',
        source: 'voice',
      },
    }
  }

  return {
    transcript,
    stagedAction: null,
    negated: false,
    notice: `Unrecognized command "${transcript}". Try: "Move $500 spot to margin", "Alert NVDA above 152", or "Send Telegram digest".`,
  }
}

function readEnv(key: string): string | undefined {
  return typeof process !== 'undefined' && process.env ? process.env[key]?.trim() : undefined
}

export async function transcribeCloudIfConfigured(pcm: Uint8Array): Promise<{
  transcript: string
  provider: SttProvider
  notice: string
  vad: PcmSpeechAnalysis
}> {
  const vad = analyzePcmSpeech(pcm, 16000)
  const wav = encodePcm16ToWav(pcm, 16000)

  const openAiKey = readEnv('OPENAI_API_KEY')
  if (openAiKey) {
    try {
      const form = new FormData()
      form.append('file', new Blob([new Uint8Array(wav)], { type: 'audio/wav' }), 'g2-voice.wav')
      form.append('model', 'whisper-1')
      form.append('language', 'en')
      const res = await fetch('https://api.openai.com/v1/audio/transcriptions', {
        method: 'POST',
        headers: { Authorization: `Bearer ${openAiKey}` },
        body: form,
        signal: AbortSignal.timeout(12_000),
      })
      if (res.ok) {
        const json = (await res.json()) as { text?: string }
        return {
          transcript: (json.text ?? '').trim(),
          provider: 'openai_whisper',
          notice: 'Transcribed via OpenAI Whisper API.',
          vad,
        }
      }
    } catch {
      // Fall through cleanly
    }
  }

  const deepgramKey = readEnv('DEEPGRAM_API_KEY')
  if (deepgramKey) {
    try {
      const res = await fetch('https://api.deepgram.com/v1/listen?model=nova-2&language=en', {
        method: 'POST',
        headers: {
          Authorization: `Token ${deepgramKey}`,
          'Content-Type': 'audio/wav',
        },
        body: new Uint8Array(wav),
        signal: AbortSignal.timeout(12_000),
      })
      if (res.ok) {
        const json = (await res.json()) as {
          results?: { channels?: Array<{ alternatives?: Array<{ transcript?: string }> }> }
        }
        const text = json.results?.channels?.[0]?.alternatives?.[0]?.transcript?.trim() ?? ''
        return {
          transcript: text,
          provider: 'deepgram',
          notice: 'Transcribed via Deepgram Nova-2.',
          vad,
        }
      }
    } catch {
      // Fall through cleanly
    }
  }

  return {
    transcript: '',
    provider: 'local_command',
    notice: 'Cloud STT unavailable; use zero-key local STT or Companion Voice Bar.',
    vad,
  }
}

export { KNOWN_EQUITIES, KNOWN_CRYPTO }
