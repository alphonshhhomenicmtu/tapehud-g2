import http, { type IncomingMessage, type ServerResponse } from 'node:http'
import { evaluateThresholdAlerts } from '../shared/microstructure.js'
import { VERIFIED_CEX_FALLBACK, VERIFIED_EQUITIES_SNAPSHOT } from '../shared/snapshotData.js'
import type {
  CexSpreadSignal,
  EquityQuoteSignal,
  ExecuteActionResponse,
  FeedStatus,
  StagedAction,
  TapeStateSnapshot,
  VoiceCommandResponse,
} from '../shared/types.js'
import { SessionLedgerEngine } from './engine/sessionLedger.js'
import { fetchLiveCexSpreads } from './feeds/cex.js'
import { fetchLiveEquitiesTape } from './feeds/equities.js'
import { probeIbkrClientPortal } from './feeds/ibkr.js'
import { TelegramAlertBridge } from './telegram/bridge.js'
import { parseTapeVoiceCommand } from './voice/intent.js'
import { detectRuntimeSttProvider, transcribeGlassesAudioWithFallback } from './voice/localStt.js'

const PORT = Number(process.env.PORT ?? 8793)
const HOST = process.env.HOST ?? '127.0.0.1'

class TapeHubRuntime {
  private equities: EquityQuoteSignal[] = structuredClone(VERIFIED_EQUITIES_SNAPSHOT)
  private equitiesStatus: FeedStatus = 'snapshot'
  private equitiesUpdatedAt: string | null = null
  private equitiesError: string | undefined

  private cex: CexSpreadSignal[] = structuredClone(VERIFIED_CEX_FALLBACK)
  private cexStatus: FeedStatus = 'snapshot'
  private cexVenuesOnline = 0
  private cexUpdatedAt: string | null = null
  private cexError: string | undefined

  private ibkrUrl = process.env.IBKR_GATEWAY_URL?.trim() || 'https://127.0.0.1:5000/v1/api'
  private ibkrConnected = false

  private readonly ledger = new SessionLedgerEngine()
  private readonly telegram = new TelegramAlertBridge()
  private readonly sseClients = new Set<ServerResponse>()

  public async bootstrap(): Promise<void> {
    await Promise.all([this.refreshEquities(), this.refreshCex(), this.refreshIbkrAndTelegram()])
  }

  public async refreshEquities(): Promise<void> {
    try {
      const res = await fetchLiveEquitiesTape()
      this.equities = res.equities
      this.equitiesStatus = res.status
      this.equitiesUpdatedAt = res.updatedAt
      this.equitiesError = undefined
      this.ledger.markToMarket(this.equities, this.cex)
      this.broadcast()
    } catch (err) {
      this.equitiesStatus = 'snapshot'
      this.equitiesError = err instanceof Error ? err.message : String(err)
    }
  }

  public async refreshCex(): Promise<void> {
    try {
      const res = await fetchLiveCexSpreads()
      if (res.venuesOnline > 0) {
        this.cex = res.signals
        this.cexStatus = res.venuesOnline >= 3 ? 'live' : 'degraded'
        this.cexVenuesOnline = res.venuesOnline
        this.cexUpdatedAt = res.updatedAt
        this.cexError = undefined
        this.ledger.markToMarket(this.equities, this.cex)
        this.broadcast()
      }
    } catch (err) {
      this.cexStatus = 'degraded'
      this.cexError = err instanceof Error ? err.message : String(err)
    }
  }

  public async refreshIbkrAndTelegram(): Promise<void> {
    try {
      const probe = await probeIbkrClientPortal()
      this.ibkrUrl = probe.url
      this.ibkrConnected = probe.reachable && Boolean(probe.accountId)
      this.ledger.applyIbkrProbe(probe)
    } catch {
      this.ibkrConnected = false
    }
    await this.telegram.pollLiveUpdatesIfConfigured()
    this.broadcast()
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
          status: this.equitiesStatus,
          count: this.equities.length,
          updatedAt: this.equitiesUpdatedAt,
          error: this.equitiesError,
        },
        cex: {
          status: this.cexStatus,
          venuesOnline: this.cexVenuesOnline,
          updatedAt: this.cexUpdatedAt,
          error: this.cexError,
        },
        ibkr: {
          status: this.ibkrConnected ? 'connected' : 'demo_fallback',
          url: this.ibkrUrl,
        },
        telegram: {
          mode: telegram.mode,
          deliveredCount: telegram.deliveredCount,
        },
        voice: {
          sttProvider: detectRuntimeSttProvider(),
        },
      },
    }
  }

  public async executeAction(action: StagedAction): Promise<ExecuteActionResponse> {
    if (action.kind === 'push_telegram_digest' || action.kind === 'push_telegram_alert') {
      const snap = this.getSnapshot()
      const topEq = snap.equities[0]
      const topCex = snap.cex[0]
      const bodyText =
        action.messageText?.trim() ||
        `[TapeHUD G2] Session PnL ${snap.session.netSessionPnlUsd >= 0 ? '+' : ''}$${snap.session.netSessionPnlUsd.toFixed(2)} | Margin ${snap.session.marginUtilizationPct.toFixed(1)}% | ${topEq?.symbol ?? 'NVDA'} $${topEq?.regularPrice.toFixed(2) ?? '0'} | ${topCex?.asset ?? 'BTC'} 4-CEX spread ${topCex?.dispersionBps.toFixed(1) ?? '0'} bps`
      const delivery = await this.telegram.sendOutboundAlert(bodyText)
      const receipt = this.ledger.recordTelegramReceipt(
        action.kind,
        action.title,
        delivery.deliveredVia === 'telegram_bot_api'
          ? 'Delivered via live Telegram Bot API'
          : 'Logged on zero-key Local Alert Desk',
        delivery.deliveredVia,
      )
      this.broadcast()
      return { ok: true, receipt, state: this.getSnapshot() }
    }

    const res = this.ledger.executeAction(action, this.equities, this.cex)
    if (!res.ok) {
      return { ok: false, error: res.error, state: this.getSnapshot() }
    }
    this.broadcast()
    return { ok: true, receipt: res.receipt, state: this.getSnapshot() }
  }

  public async handleVoiceCommand(payload: {
    transcript?: string
    pcmBase64?: string
  }): Promise<VoiceCommandResponse> {
    const snapshot = this.getSnapshot()

    if (typeof payload.transcript === 'string' && payload.transcript.trim().length > 0) {
      const parsed = parseTapeVoiceCommand(payload.transcript, snapshot)
      return {
        ok: true,
        transcript: parsed.transcript,
        provider: detectRuntimeSttProvider(),
        audioBytes: 0,
        stagedAction: parsed.stagedAction,
        notice: parsed.notice,
        negated: parsed.negated,
      }
    }

    if (typeof payload.pcmBase64 === 'string' && payload.pcmBase64.length > 0) {
      const pcm = Uint8Array.from(Buffer.from(payload.pcmBase64, 'base64'))
      const stt = await transcribeGlassesAudioWithFallback(pcm)
      if (!stt.transcript) {
        return {
          ok: true,
          transcript: '',
          provider: stt.provider,
          audioBytes: pcm.byteLength,
          stagedAction: null,
          notice: stt.notice,
        }
      }
      const parsed = parseTapeVoiceCommand(stt.transcript, snapshot)
      return {
        ok: true,
        transcript: parsed.transcript,
        provider: stt.provider,
        audioBytes: pcm.byteLength,
        stagedAction: parsed.stagedAction,
        notice: parsed.notice,
        negated: parsed.negated,
      }
    }

    return {
      ok: false,
      transcript: '',
      provider: detectRuntimeSttProvider(),
      audioBytes: 0,
      stagedAction: null,
      notice: 'Missing transcript or pcmBase64 payload.',
    }
  }

  public ingestInboundTelegram(sender: string, chatName: string, text: string) {
    const msg = this.telegram.ingestInbound(sender, chatName, text)
    this.broadcast()
    return { ok: true, message: msg, state: this.getSnapshot() }
  }

  public addSseClient(res: ServerResponse): void {
    this.sseClients.add(res)
    res.write(`data: ${JSON.stringify(this.getSnapshot())}\n\n`)
  }

  public removeSseClient(res: ServerResponse): void {
    this.sseClients.delete(res)
  }

  private broadcast(): void {
    if (this.sseClients.size === 0) return
    const payload = `data: ${JSON.stringify(this.getSnapshot())}\n\n`
    for (const client of this.sseClients) {
      try {
        client.write(payload)
      } catch {
        this.sseClients.delete(client)
      }
    }
  }
}

async function readJsonBody<T>(req: IncomingMessage): Promise<T> {
  const chunks: Buffer[] = []
  let total = 0
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
    total += buf.byteLength
    if (total > 2 * 1024 * 1024) {
      throw new Error('Request payload exceeds 2 MB safety limit')
    }
    chunks.push(buf)
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim()
  return (raw ? JSON.parse(raw) : {}) as T
}

function sendJson(res: ServerResponse, status: number, data: unknown): void {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
  })
  res.end(JSON.stringify(data))
}

const runtime = new TapeHubRuntime()

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url ?? '/', `http://${HOST}:${PORT}`)

  if (req.method === 'OPTIONS') {
    res.writeHead(204, {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type',
    })
    res.end()
    return
  }

  try {
    if (req.method === 'GET' && url.pathname === '/api/health') {
      const snap = runtime.getSnapshot()
      sendJson(res, 200, { ok: true, version: snap.version, health: snap.health })
      return
    }

    if (req.method === 'GET' && url.pathname === '/api/state') {
      sendJson(res, 200, runtime.getSnapshot())
      return
    }

    if (req.method === 'GET' && url.pathname === '/api/stream') {
      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache',
        Connection: 'keep-alive',
        'Access-Control-Allow-Origin': '*',
      })
      runtime.addSseClient(res)
      req.on('close', () => runtime.removeSseClient(res))
      return
    }

    if (req.method === 'POST' && url.pathname === '/api/actions/execute') {
      const body = await readJsonBody<{ action?: StagedAction }>(req)
      if (!body.action) {
        sendJson(res, 400, { ok: false, error: 'Missing action payload' })
        return
      }
      const result = await runtime.executeAction(body.action)
      sendJson(res, result.ok ? 200 : 400, result)
      return
    }

    if (req.method === 'POST' && url.pathname === '/api/voice/command') {
      const body = await readJsonBody<{ transcript?: string; pcmBase64?: string }>(req)
      const result = await runtime.handleVoiceCommand(body)
      sendJson(res, result.ok ? 200 : 400, result)
      return
    }

    if (req.method === 'POST' && url.pathname === '/api/telegram/inbound') {
      const body = await readJsonBody<{ sender?: string; chatName?: string; text?: string }>(req)
      if (!body.text?.trim()) {
        sendJson(res, 400, { ok: false, error: 'Missing text' })
        return
      }
      const result = runtime.ingestInboundTelegram(
        body.sender ?? 'Risk Desk',
        body.chatName ?? 'TapeHUD Session Alerts',
        body.text,
      )
      sendJson(res, 200, result)
      return
    }

    if (req.method === 'POST' && url.pathname === '/api/refresh') {
      await runtime.bootstrap()
      sendJson(res, 200, runtime.getSnapshot())
      return
    }

    sendJson(res, 404, { ok: false, error: `Not found: ${url.pathname}` })
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    sendJson(res, 500, { ok: false, error: msg })
  }
})

async function start() {
  console.log('[TapeHUD] Booting live Equities + 4-CEX + IBKR + Telegram proxy...')
  await runtime.bootstrap()
  const snap = runtime.getSnapshot()
  console.log(
    `[TapeHUD] Initial sync complete | Equities=${snap.health.equities.status}(${snap.equities.length}) | CEX=${snap.health.cex.status}(${snap.health.cex.venuesOnline}/4 venues) | IBKR=${snap.health.ibkr.status} | TG=${snap.health.telegram.mode}`,
  )

  server.listen(PORT, HOST, () => {
    console.log(`[TapeHUD] Proxy listening on http://${HOST}:${PORT}`)
  })

  setInterval(() => void runtime.refreshCex(), 6_000)
  setInterval(() => void runtime.refreshEquities(), 25_000)
  setInterval(() => void runtime.refreshIbkrAndTelegram(), 15_000)
}

void start()
