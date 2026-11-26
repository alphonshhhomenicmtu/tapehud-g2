import { fetchLiveCexSpreads } from '../../server/feeds/cex.js'
import { SessionLedgerEngine } from '../../server/engine/sessionLedger.js'
import { TelegramAlertBridge } from '../../server/telegram/bridge.js'
import { analyzePcmSpeech, parseTapeVoiceCommand } from '../../server/voice/intent.js'
import { evaluateThresholdAlerts } from '../../shared/microstructure.js'
import { VERIFIED_CEX_FALLBACK, VERIFIED_EQUITIES_SNAPSHOT } from '../../shared/snapshotData.js'
import type {
  CexSpreadSignal,
  EquityQuoteSignal,
  ExecuteActionResponse,
  StagedAction,
  TapeStateSnapshot,
  VoiceCommandResponse,
} from '../../shared/types.js'

const STATIC_PREVIEW_FLAG = import.meta.env.VITE_STATIC_PREVIEW === 'true'
let runtimeStaticMode = STATIC_PREVIEW_FLAG

// In-browser standalone runtime used cleanly on GitHub Pages (zero backend required)
class BrowserStandaloneRuntime {
  private readonly equities: EquityQuoteSignal[] = structuredClone(VERIFIED_EQUITIES_SNAPSHOT)
  private cex: CexSpreadSignal[] = structuredClone(VERIFIED_CEX_FALLBACK)
  private cexStatus: 'live' | 'snapshot' | 'degraded' = 'snapshot'
  private cexVenuesOnline = 0
  private cexUpdatedAt: string | null = null
  private readonly ledger = new SessionLedgerEngine()
  private readonly telegram = new TelegramAlertBridge()
  private readonly listeners = new Set<(state: TapeStateSnapshot) => void>()
  private pollTimer: ReturnType<typeof setInterval> | null = null

  public async refreshLiveCex(): Promise<TapeStateSnapshot> {
    try {
      const live = await fetchLiveCexSpreads()
      if (live.venuesOnline > 0) {
        this.cex = live.signals
        this.cexVenuesOnline = live.venuesOnline
        this.cexStatus = live.venuesOnline >= 3 ? 'live' : 'degraded'
        this.cexUpdatedAt = live.updatedAt
      }
    } catch {
      // Keep verified snapshot if network blocks CORS
    }
    const snap = this.getSnapshot()
    this.notify(snap)
    return snap
  }

  public getSnapshot(): TapeStateSnapshot {
    this.ledger.markToMarket(this.equities, this.cex)
    const session = this.ledger.getSession()
    const telegram = this.telegram.getState()
    const activeAlerts = evaluateThresholdAlerts(this.equities, this.cex, session)
    return {
      version: '1.0.0',
      generatedAt: new Date().toISOString(),
      equities: this.equities,
      cex: this.cex,
      session,
      telegram,
      activeAlerts,
      health: {
        equities: {
          status: 'snapshot',
          count: this.equities.length,
          updatedAt: this.equities[0]?.updatedAt ?? null,
        },
        cex: {
          status: this.cexStatus,
          venuesOnline: this.cexVenuesOnline,
          updatedAt: this.cexUpdatedAt,
        },
        ibkr: {
          status: 'demo_fallback',
          url: 'https://127.0.0.1:5000/v1/api',
        },
        telegram: {
          mode: 'local_desk',
          deliveredCount: telegram.deliveredCount,
        },
        voice: {
          sttProvider: 'web_speech',
        },
      },
    }
  }

  public async execute(action: StagedAction): Promise<ExecuteActionResponse> {
    if (action.kind === 'push_telegram_digest' || action.kind === 'push_telegram_alert') {
      const snap = this.getSnapshot()
      const msg =
        action.messageText?.trim() ||
        `[TapeHUD G2] Session PnL ${snap.session.netSessionPnlUsd >= 0 ? '+' : ''}$${snap.session.netSessionPnlUsd.toFixed(2)} | Margin ${snap.session.marginUtilizationPct.toFixed(1)}% | BTC spread ${snap.cex[0]?.dispersionBps.toFixed(1) ?? '0'} bps`
      await this.telegram.sendOutboundAlert(msg)
      const receipt = this.ledger.recordTelegramReceipt(
        action.kind,
        action.title,
        'Logged on browser Local Alert Desk',
        'local_alert_desk',
      )
      const next = this.getSnapshot()
      this.notify(next)
      return { ok: true, receipt, state: next }
    }

    const res = this.ledger.executeAction(action, this.equities, this.cex)
    const next = this.getSnapshot()
    this.notify(next)
    if (!res.ok) return { ok: false, error: res.error, state: next }
    return { ok: true, receipt: res.receipt, state: next }
  }

  public handleVoice(payload: { transcript?: string; pcmBase64?: string }): VoiceCommandResponse {
    const snap = this.getSnapshot()
    if (payload.transcript?.trim()) {
      const parsed = parseTapeVoiceCommand(payload.transcript, snap)
      return {
        ok: true,
        transcript: parsed.transcript,
        provider: 'web_speech',
        audioBytes: 0,
        stagedAction: parsed.stagedAction,
        notice: parsed.notice,
        negated: parsed.negated,
      }
    }
    if (payload.pcmBase64) {
      const bin = atob(payload.pcmBase64)
      const bytes = new Uint8Array(bin.length)
      for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i)
      const vad = analyzePcmSpeech(bytes, 16000)
      return {
        ok: true,
        transcript: '',
        provider: 'web_speech',
        audioBytes: bytes.byteLength,
        stagedAction: null,
        notice: vad.hasSpeech
          ? `Captured ${(vad.durationMs / 1000).toFixed(1)}s voiced PCM. Use Browser Web Speech mic or Voice Bar in static preview.`
          : 'Silence gated by local VAD (0 writes).',
      }
    }
    return {
      ok: false,
      transcript: '',
      provider: 'web_speech',
      audioBytes: 0,
      stagedAction: null,
      notice: 'Missing voice input.',
    }
  }

  public injectTelegram(sender: string, chatName: string, text: string): TapeStateSnapshot {
    this.telegram.ingestInbound(sender, chatName, text)
    const next = this.getSnapshot()
    this.notify(next)
    return next
  }

  public subscribe(cb: (state: TapeStateSnapshot) => void): () => void {
    this.listeners.add(cb)
    if (!this.pollTimer) {
      this.pollTimer = setInterval(() => void this.refreshLiveCex(), 8000)
    }
    return () => {
      this.listeners.delete(cb)
      if (this.listeners.size === 0 && this.pollTimer) {
        clearInterval(this.pollTimer)
        this.pollTimer = null
      }
    }
  }

  private notify(state: TapeStateSnapshot): void {
    for (const cb of this.listeners) cb(state)
  }
}

const standaloneRuntime = new BrowserStandaloneRuntime()

export function isStaticBrowserMode(): boolean {
  return runtimeStaticMode
}

export async function fetchState(): Promise<TapeStateSnapshot> {
  if (runtimeStaticMode) {
    return standaloneRuntime.refreshLiveCex()
  }
  try {
    const res = await fetch('/api/state', { signal: AbortSignal.timeout(4500) })
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    return (await res.json()) as TapeStateSnapshot
  } catch {
    runtimeStaticMode = true
    return standaloneRuntime.refreshLiveCex()
  }
}

export function subscribeStateStream(onUpdate: (state: TapeStateSnapshot) => void): () => void {
  if (runtimeStaticMode) {
    return standaloneRuntime.subscribe(onUpdate)
  }

  let closed = false
  const es = new EventSource('/api/stream')
  es.onmessage = (evt) => {
    if (closed) return
    try {
      const next = JSON.parse(evt.data) as TapeStateSnapshot
      onUpdate(next)
    } catch {
      // Ignore malformed SSE frame
    }
  }
  es.onerror = () => {
    if (closed) return
    es.close()
    runtimeStaticMode = true
    standaloneRuntime.subscribe(onUpdate)
  }

  return () => {
    closed = true
    es.close()
  }
}

export async function executeStagedAction(action: StagedAction): Promise<ExecuteActionResponse> {
  if (runtimeStaticMode) {
    return standaloneRuntime.execute(action)
  }
  const res = await fetch('/api/actions/execute', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action }),
    signal: AbortSignal.timeout(6000),
  })
  return (await res.json()) as ExecuteActionResponse
}

export async function sendVoiceCommand(payload: {
  transcript?: string
  pcmBase64?: string
}): Promise<VoiceCommandResponse> {
  if (runtimeStaticMode) {
    return standaloneRuntime.handleVoice(payload)
  }
  const res = await fetch('/api/voice/command', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(12000),
  })
  return (await res.json()) as VoiceCommandResponse
}

export async function pushInboundTelegram(
  sender: string,
  chatName: string,
  text: string,
): Promise<TapeStateSnapshot> {
  if (runtimeStaticMode) {
    return standaloneRuntime.injectTelegram(sender, chatName, text)
  }
  const res = await fetch('/api/telegram/inbound', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ sender, chatName, text }),
    signal: AbortSignal.timeout(5000),
  })
  const json = (await res.json()) as { state: TapeStateSnapshot }
  return json.state
}

export async function triggerManualRefresh(): Promise<TapeStateSnapshot> {
  if (runtimeStaticMode) {
    return standaloneRuntime.refreshLiveCex()
  }
  const res = await fetch('/api/refresh', {
    method: 'POST',
    signal: AbortSignal.timeout(8000),
  })
  return (await res.json()) as TapeStateSnapshot
}
