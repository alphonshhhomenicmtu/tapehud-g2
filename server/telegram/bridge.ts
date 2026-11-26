import type { TelegramBridgeMessage, TelegramBridgeState } from '../../shared/types.js'

const KNOWN_SYMBOLS = ['NVDA', 'AAPL', 'TSLA', 'SPY', 'QQQ', 'COIN', 'MSTR', 'BTC', 'ETH', 'SOL']

export function extractLinkedSymbol(text: string): string | null {
  const upper = text.toUpperCase()
  for (const sym of KNOWN_SYMBOLS) {
    const pattern = new RegExp(`\\b\\$?${sym}\\b`)
    if (pattern.test(upper)) return sym
  }
  return null
}

export function extractSuggestedTransferUsd(text: string): number | null {
  const match = text.match(/\$?(\d{2,5})(?:\s*(?:usd|dollars?))?\s*(?:from\s+)?(?:spot\s*(?:to|->)\s*margin|to\s+margin)/i)
  if (!match) return null
  const amount = Number(match[1])
  if (!Number.isFinite(amount) || amount < 50 || amount > 25000) return null
  return Math.round(amount)
}

function readEnv(key: string): string | undefined {
  return typeof process !== 'undefined' && process.env ? process.env[key]?.trim() : undefined
}

export class TelegramAlertBridge {
  private messages: TelegramBridgeMessage[] = []
  private deliveredCount = 0
  private lastDeliveryAt: string | null = null
  private lastUpdateId = 0

  constructor() {
    const now = new Date().toISOString()
    this.messages = [
      {
        id: 'tg-seed-1',
        direction: 'inbound',
        sender: 'Risk Desk Bot',
        chatName: 'TapeHUD Session Alerts',
        text: 'NVDA earnings T-18h & margin at 78%. Move $500 spot to margin before post-market?',
        linkedSymbol: 'NVDA',
        suggestedTransferUsd: 500,
        deliveredVia: this.isLiveBotConfigured() ? 'telegram_bot_api' : 'local_alert_desk',
        timestamp: now,
      },
      {
        id: 'tg-seed-2',
        direction: 'inbound',
        sender: 'CEX Arb Scanner',
        chatName: 'TapeHUD Session Alerts',
        text: 'BTC cross-venue spread crossed 12 bps (OKX vs Coinbase). Check L2 depth.',
        linkedSymbol: 'BTC',
        suggestedTransferUsd: null,
        deliveredVia: this.isLiveBotConfigured() ? 'telegram_bot_api' : 'local_alert_desk',
        timestamp: now,
      },
    ]
  }

  public isLiveBotConfigured(): boolean {
    return Boolean(readEnv('TELEGRAM_BOT_TOKEN') && readEnv('TELEGRAM_CHAT_ID'))
  }

  public getState(): TelegramBridgeState {
    const botConfigured = Boolean(readEnv('TELEGRAM_BOT_TOKEN'))
    const chatConfigured = Boolean(readEnv('TELEGRAM_CHAT_ID'))
    return {
      mode: botConfigured && chatConfigured ? 'live_bot' : 'local_desk',
      botConfigured,
      chatConfigured,
      deliveredCount: this.deliveredCount,
      lastDeliveryAt: this.lastDeliveryAt,
      messages: [...this.messages],
    }
  }

  public ingestInbound(sender: string, chatName: string, text: string): TelegramBridgeMessage {
    const msg: TelegramBridgeMessage = {
      id: `tg-in-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      direction: 'inbound',
      sender: sender.trim() || 'Trading Desk',
      chatName: chatName.trim() || 'TapeHUD Session Alerts',
      text: text.trim(),
      linkedSymbol: extractLinkedSymbol(text),
      suggestedTransferUsd: extractSuggestedTransferUsd(text),
      deliveredVia: this.isLiveBotConfigured() ? 'telegram_bot_api' : 'local_alert_desk',
      timestamp: new Date().toISOString(),
    }
    this.messages.unshift(msg)
    this.messages = this.messages.slice(0, 20)
    return msg
  }

  public async pollLiveUpdatesIfConfigured(): Promise<void> {
    const token = readEnv('TELEGRAM_BOT_TOKEN')
    if (!token) return
    try {
      const url = `https://api.telegram.org/bot${token}/getUpdates?limit=5&timeout=0${this.lastUpdateId > 0 ? `&offset=${this.lastUpdateId + 1}` : ''}`
      const res = await fetch(url, { signal: AbortSignal.timeout(4000) })
      if (!res.ok) return
      const json = (await res.json()) as {
        ok?: boolean
        result?: Array<{
          update_id?: number
          message?: {
            text?: string
            from?: { first_name?: string; username?: string }
            chat?: { title?: string }
          }
        }>
      }
      if (!json.ok || !Array.isArray(json.result)) return
      for (const upd of json.result) {
        if (typeof upd.update_id === 'number') {
          this.lastUpdateId = Math.max(this.lastUpdateId, upd.update_id)
        }
        const text = upd.message?.text?.trim()
        if (!text) continue
        const sender = upd.message?.from?.first_name ?? upd.message?.from?.username ?? 'Telegram User'
        const chatName = upd.message?.chat?.title ?? 'Telegram Direct'
        this.ingestInbound(sender, chatName, text)
      }
    } catch {
      // Non-fatal: bridge keeps existing local desk buffer
    }
  }

  public async sendOutboundAlert(text: string): Promise<{
    deliveredVia: 'telegram_bot_api' | 'local_alert_desk'
    message: TelegramBridgeMessage
  }> {
    const token = readEnv('TELEGRAM_BOT_TOKEN')
    const chatId = readEnv('TELEGRAM_CHAT_ID')
    let deliveredVia: 'telegram_bot_api' | 'local_alert_desk' = 'local_alert_desk'

    if (token && chatId) {
      try {
        const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            chat_id: chatId,
            text,
            disable_web_page_preview: true,
          }),
          signal: AbortSignal.timeout(5000),
        })
        if (res.ok) {
          deliveredVia = 'telegram_bot_api'
        }
      } catch {
        deliveredVia = 'local_alert_desk'
      }
    }

    const now = new Date().toISOString()
    this.deliveredCount += 1
    this.lastDeliveryAt = now

    const message: TelegramBridgeMessage = {
      id: `tg-out-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      direction: 'outbound',
      sender: 'TapeHUD G2',
      chatName: deliveredVia === 'telegram_bot_api' ? 'Telegram Bot API' : 'Local Alert Desk',
      text,
      linkedSymbol: extractLinkedSymbol(text),
      suggestedTransferUsd: null,
      deliveredVia,
      timestamp: now,
    }
    this.messages.unshift(message)
    this.messages = this.messages.slice(0, 20)
    return { deliveredVia, message }
  }
}
