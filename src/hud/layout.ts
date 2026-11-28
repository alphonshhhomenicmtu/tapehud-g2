import {
  CreateStartUpPageContainer,
  ImageContainerProperty,
  MenuContainerProperty,
  MenuItemProperty,
  RebuildPageContainer,
  TextContainerProperty,
} from '@evenrealities/even_hub_sdk'
import { measureTextWrap, pxTruncate } from '@evenrealities/pretext'
import { formatUsdPrice, VENUE_META } from '../../shared/microstructure.js'
import {
  sessionWriteLabel,
  type CexSpreadSignal,
  type EquityQuoteSignal,
  type HudChannel,
  type PriceAlertRule,
  type SessionAccountState,
  type StagedAction,
  type TapeCard,
  type TapeStateSnapshot,
  type TelegramBridgeState,
  type ThresholdAlert,
} from '../../shared/types.js'
import { renderVoiceMeter } from './audio.js'
import {
  renderCexDepthMatrixTiles,
  renderEquityCandlesTiles,
  renderMarginGaugeTiles,
  renderUndoCountdownRing,
  type RenderedImageSlot,
} from './chartRaster.js'

export const G2_CANVAS_W = 576
export const G2_CANVAS_H = 288
export const MAX_TEXT_CONTAINER_BYTES = 999

export const MENU_IDS = {
  ALL_TAPE: 1,
  EQUITIES: 2,
  CEX_SPREADS: 3,
  SESSION_MARGIN: 4,
  ALERTS_TELEGRAM: 5,
  QUICK_SPOT_TO_MARGIN: 6,
  SEND_TG_DIGEST: 7,
  TOGGLE_OPTICS: 8,
} as const

export type HudScreenKind = 'feed' | 'actions' | 'confirm' | 'voice'
export type ConfirmPhase = 'idle' | 'armed' | 'committing' | 'done'
export type HudLayoutKey =
  | 'feed-chart'
  | 'feed-text'
  | 'actions'
  | 'confirm'
  | 'voice'

export interface HudRenderModel {
  screen: HudScreenKind
  channel: HudChannel
  borderlessOptics: boolean
  transferSizeUsd: number
  state: TapeStateSnapshot
  cards: TapeCard[]
  cardIndex: number
  actions: StagedAction[]
  actionIndex: number
  stagedAction: StagedAction | null
  confirmSelection: 'yes' | 'no'
  confirmPhase: ConfirmPhase
  confirmArmed: boolean
  confirmRemainingMs: number
  confirmTotalMs: number
  voiceActive: boolean
  voiceStatusLine: string
  voiceDurationMs: number
  voiceLevel: number
  voiceTick: number
  activeAlert: ThresholdAlert | null
  toast: string | null
}

export interface RenderedSlot {
  containerID: number
  containerName: string
  content: string
  textColor: number
  xPosition: number
  yPosition: number
  width: number
  height: number
  borderWidth: number
  borderColor: number
  borderRadius: number
  paddingLength: number
  isEventCapture: number
}

export interface BuiltHudPage {
  layoutKey: HudLayoutKey
  slots: RenderedSlot[]
  imageSlots: RenderedImageSlot[]
  menuObject: MenuContainerProperty
}

const encoder = new TextEncoder()

/**
 * Strips any glyph outside ASCII + Even G2 LVGL firmware-verified symbol set
 * so 0 "glyph dsc. not found" warnings ever occur on hardware or simulator.
 */
const ALLOWED_NON_ASCII = new Set([
  '·',
  '↕',
  '≡',
  '─',
  '━',
  '■',
  '▲',
  '▶',
  '▼',
  '◀',
  '○',
  '●',
  '★',
])

export function sanitizeLvglText(input: string): string {
  let out = ''
  for (const ch of input) {
    const code = ch.charCodeAt(0)
    if (ch === '\n' || (code >= 0x20 && code <= 0x7e) || ALLOWED_NON_ASCII.has(ch)) {
      out += ch
    } else if (ch === '—' || ch === '–') {
      out += '-'
    } else if (ch === '→') {
      out += '->'
    } else if (ch === '±') {
      out += '+/-'
    } else if (ch === '…') {
      out += '...'
    } else {
      out += ' '
    }
  }
  return out
}

export function clampBytes(raw: string, maxBytes = MAX_TEXT_CONTAINER_BYTES): string {
  const safe = sanitizeLvglText(raw)
  if (encoder.encode(safe).byteLength <= maxBytes) return safe
  let lo = 0
  let hi = safe.length
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2)
    if (encoder.encode(safe.slice(0, mid)).byteLength <= maxBytes) {
      lo = mid
    } else {
      hi = mid - 1
    }
  }
  return safe.slice(0, lo)
}

export function fitSingleLine(text: string, maxPx: number): string {
  const flat = sanitizeLvglText(text).replace(/\s+/g, ' ').trim()
  return pxTruncate(flat, maxPx)
}

export function wrapToLines(text: string, maxPx: number, maxLines: number): string[] {
  const cleaned = sanitizeLvglText(text).replace(/\s+/g, ' ').trim()
  if (!cleaned) return []
  if (measureTextWrap(cleaned, maxPx).lineCount <= 1) return [cleaned]

  const words = cleaned.split(' ')
  const lines: string[] = []
  let current = ''

  for (let i = 0; i < words.length; i += 1) {
    const w = words[i]
    const candidate = current ? `${current} ${w}` : w
    if (measureTextWrap(candidate, maxPx).lineCount <= 1) {
      current = candidate
    } else {
      if (current) lines.push(current)
      if (lines.length >= maxLines - 1) {
        const rest = [w, ...words.slice(i + 1)].join(' ')
        lines.push(pxTruncate(rest, maxPx))
        return lines
      }
      current = pxTruncate(w, maxPx)
    }
  }
  if (current) lines.push(current)
  return lines.slice(0, maxLines)
}

export function buildContextMenu(): MenuContainerProperty {
  return new MenuContainerProperty({
    menuItems: [
      new MenuItemProperty({ itemID: MENU_IDS.ALL_TAPE, itemName: 'All Tape' }),
      new MenuItemProperty({ itemID: MENU_IDS.EQUITIES, itemName: 'US Equities' }),
      new MenuItemProperty({ itemID: MENU_IDS.CEX_SPREADS, itemName: '4-CEX L2 Spread' }),
      new MenuItemProperty({ itemID: MENU_IDS.SESSION_MARGIN, itemName: 'Session & Margin' }),
      new MenuItemProperty({ itemID: MENU_IDS.ALERTS_TELEGRAM, itemName: 'Alerts & Telegram' }),
      new MenuItemProperty({ itemID: MENU_IDS.QUICK_SPOT_TO_MARGIN, itemName: 'Move $500 Spot->Mgn' }),
      new MenuItemProperty({ itemID: MENU_IDS.SEND_TG_DIGEST, itemName: 'Send TG Digest' }),
      new MenuItemProperty({ itemID: MENU_IDS.TOGGLE_OPTICS, itemName: 'Toggle Optics' }),
    ],
  })
}

function buildHeaderLine(model: HudRenderModel, leftTag: string, rightTag: string): string {
  const idxTag =
    model.cards.length > 0 ? `${model.cardIndex + 1}/${model.cards.length}` : '0/0'
  return fitSingleLine(`TAPEHUD G2 · ${leftTag} · ${rightTag} · ${idxTag}`, 552)
}

function buildEquityFeedPage(
  model: HudRenderModel,
  eq: EquityQuoteSignal,
  menuObject: MenuContainerProperty,
): BuiltHudPage {
  const srcTag = eq.source === 'yahoo_live' ? 'LIVE' : 'SNAPSHOT'
  const sign = eq.regularChangePct >= 0 ? '+' : ''
  const extStr =
    eq.extendedPrice !== null && eq.extendedChangePct !== null
      ? ` · ${eq.session} ${formatUsdPrice(eq.extendedPrice)} (${eq.extendedChangePct >= 0 ? '+' : ''}${eq.extendedChangePct.toFixed(2)}%)`
      : ` · ${eq.session}`

  const hdr = buildHeaderLine(model, 'US EQUITIES', srcTag)

  const line1 = fitSingleLine(
    `${eq.symbol} ${formatUsdPrice(eq.regularPrice)} (${sign}${eq.regularChangePct.toFixed(2)}%)${extStr}`,
    546,
  )
  const earnStr = eq.earnings ? `EARN ${eq.earnings.label}` : `${eq.exchange} ETF`
  const line2 = fitSingleLine(
    `Range ${formatUsdPrice(eq.dayLow)}-${formatUsdPrice(eq.dayHigh)} · ${earnStr} · Mgn ${model.state.session.marginUtilizationPct.toFixed(0)}%`,
    546,
  )
  const line3 = model.toast
    ? fitSingleLine(`★ ${model.toast}`, 546)
    : model.activeAlert
      ? fitSingleLine(`▲ ${model.activeAlert.bannerText}`, 546)
      : fitSingleLine(`${eq.companyName} · 15m Intraday Tape + Prev Close Ref`, 546)

  const foot = fitSingleLine(
    '● Tap: Actions / Spot->Mgn   ↕ Swipe: Tape   Hold: Voice   ≡ Menu',
    552,
  )

  return {
    layoutKey: 'feed-chart',
    menuObject,
    imageSlots: renderEquityCandlesTiles(eq, 166),
    slots: [
      {
        containerID: 1,
        containerName: 'hdr',
        xPosition: 8,
        yPosition: 4,
        width: 560,
        height: 32,
        borderWidth: 0,
        borderColor: 0,
        borderRadius: 0,
        paddingLength: 2,
        content: clampBytes(hdr),
        textColor: 2,
        isEventCapture: 0,
      },
      {
        containerID: 2,
        containerName: 'kpi',
        xPosition: 8,
        yPosition: 38,
        width: 560,
        height: 122,
        borderWidth: model.borderlessOptics ? 0 : 1,
        borderColor: model.borderlessOptics ? 0 : 2,
        borderRadius: model.borderlessOptics ? 0 : 8,
        paddingLength: 6,
        content: clampBytes([line1, line2, line3].join('\n')),
        textColor: 4,
        isEventCapture: 1,
      },
      {
        containerID: 3,
        containerName: 'foot',
        xPosition: 8,
        yPosition: 244,
        width: 560,
        height: 38,
        borderWidth: 0,
        borderColor: 0,
        borderRadius: 0,
        paddingLength: 4,
        content: clampBytes(foot),
        textColor: 1,
        isEventCapture: 0,
      },
    ],
  }
}

function buildCexFeedPage(
  model: HudRenderModel,
  cex: CexSpreadSignal,
  menuObject: MenuContainerProperty,
): BuiltHudPage {
  const liveVenues = cex.venues.filter((v) => v.status === 'live').length
  const hdr = buildHeaderLine(model, `4-CEX L2 (${liveVenues}/4 LIVE)`, cex.pairLabel)
  const hiCode = VENUE_META[cex.highestMidVenue].shortCode
  const loCode = VENUE_META[cex.lowestMidVenue].shortCode
  const arbTag =
    cex.arbBps > 0
      ? `ARB +${cex.arbBps.toFixed(1)}bps`
      : `BASIS ${cex.dispersionBps.toFixed(1)}bps`
  const obiSign = cex.aggregateImbalancePct >= 0 ? '+' : ''

  const line1 = fitSingleLine(
    `${cex.pairLabel} ${formatUsdPrice(cex.compositeMid)} · ${arbTag} (${hiCode}>${loCode}) · OBI ${obiSign}${cex.aggregateImbalancePct.toFixed(0)}%`,
    546,
  )

  const venuePairs = cex.venues
    .map((v) => `${v.shortCode} ${v.mid > 0 ? formatUsdPrice(v.mid) : 'ERR'}`)
    .join(' · ')
  const line2 = fitSingleLine(venuePairs, 546)

  const line3 = model.toast
    ? fitSingleLine(`★ ${model.toast}`, 546)
    : model.activeAlert
      ? fitSingleLine(`▲ ${model.activeAlert.bannerText}`, 546)
      : fitSingleLine(
          `Best Bid ${VENUE_META[cex.bestBidVenue].shortCode} ${formatUsdPrice(cex.bestBidPrice)} · Best Ask ${VENUE_META[cex.bestAskVenue].shortCode} ${formatUsdPrice(cex.bestAskPrice)}`,
          546,
        )

  const foot = fitSingleLine(
    '● Tap: Actions   ↕ Swipe: Tape   Hold: Voice   ≡ Menu',
    552,
  )

  return {
    layoutKey: 'feed-chart',
    menuObject,
    imageSlots: renderCexDepthMatrixTiles(cex, 166),
    slots: [
      {
        containerID: 1,
        containerName: 'hdr',
        xPosition: 8,
        yPosition: 4,
        width: 560,
        height: 32,
        borderWidth: 0,
        borderColor: 0,
        borderRadius: 0,
        paddingLength: 2,
        content: clampBytes(hdr),
        textColor: 2,
        isEventCapture: 0,
      },
      {
        containerID: 2,
        containerName: 'kpi',
        xPosition: 8,
        yPosition: 38,
        width: 560,
        height: 122,
        borderWidth: model.borderlessOptics ? 0 : 1,
        borderColor: model.borderlessOptics ? 0 : 2,
        borderRadius: model.borderlessOptics ? 0 : 8,
        paddingLength: 6,
        content: clampBytes([line1, line2, line3].join('\n')),
        textColor: 4,
        isEventCapture: 1,
      },
      {
        containerID: 3,
        containerName: 'foot',
        xPosition: 8,
        yPosition: 244,
        width: 560,
        height: 38,
        borderWidth: 0,
        borderColor: 0,
        borderRadius: 0,
        paddingLength: 4,
        content: clampBytes(foot),
        textColor: 1,
        isEventCapture: 0,
      },
    ],
  }
}

function buildMarginFeedPage(
  model: HudRenderModel,
  account: SessionAccountState,
  menuObject: MenuContainerProperty,
): BuiltHudPage {
  const modeTag = sessionWriteLabel(account.brokerMode)
  const hdr = buildHeaderLine(model, 'SESSION RISK', modeTag)
  const pnlSign = account.netSessionPnlUsd >= 0 ? '+' : ''
  const line1 = fitSingleLine(
    `Session PnL ${pnlSign}$${account.netSessionPnlUsd.toFixed(2)} · Margin ${account.marginUtilizationPct.toFixed(1)}% · Spot $${account.spotCashUsd.toLocaleString('en-US')}`,
    546,
  )

  const posSummary = account.positions
    .slice(0, 3)
    .map((p) => {
      const s = p.unrealizedPnlUsd >= 0 ? '+' : ''
      return `${p.symbol} ${p.side[0]} ${s}$${p.unrealizedPnlUsd.toFixed(0)}`
    })
    .join(' · ')
  const line2 = fitSingleLine(posSummary || 'No open paper positions', 546)

  const latestRcpt = account.receipts[0]
  const line3 = model.toast
    ? fitSingleLine(`★ ${model.toast}`, 546)
    : latestRcpt
      ? fitSingleLine(`Last: ${latestRcpt.title} (${latestRcpt.venueMode})`, 546)
      : fitSingleLine(
          `Tap -> Move $${model.transferSizeUsd} Spot->Margin? Yes / No`,
          546,
        )

  const foot = fitSingleLine(
    '● Tap: Spot->Margin / Trim / Hedge   ↕ Swipe: Tape   Hold: Voice',
    552,
  )

  return {
    layoutKey: 'feed-chart',
    menuObject,
    imageSlots: renderMarginGaugeTiles(account, 166),
    slots: [
      {
        containerID: 1,
        containerName: 'hdr',
        xPosition: 8,
        yPosition: 4,
        width: 560,
        height: 32,
        borderWidth: 0,
        borderColor: 0,
        borderRadius: 0,
        paddingLength: 2,
        content: clampBytes(hdr),
        textColor: 2,
        isEventCapture: 0,
      },
      {
        containerID: 2,
        containerName: 'kpi',
        xPosition: 8,
        yPosition: 38,
        width: 560,
        height: 122,
        borderWidth: model.borderlessOptics ? 0 : 1,
        borderColor: model.borderlessOptics ? 0 : 2,
        borderRadius: model.borderlessOptics ? 0 : 8,
        paddingLength: 6,
        content: clampBytes([line1, line2, line3].join('\n')),
        textColor: 4,
        isEventCapture: 1,
      },
      {
        containerID: 3,
        containerName: 'foot',
        xPosition: 8,
        yPosition: 244,
        width: 560,
        height: 38,
        borderWidth: 0,
        borderColor: 0,
        borderRadius: 0,
        paddingLength: 4,
        content: clampBytes(foot),
        textColor: 1,
        isEventCapture: 0,
      },
    ],
  }
}

function buildAlertsTelegramPage(
  model: HudRenderModel,
  telegram: TelegramBridgeState,
  alerts: PriceAlertRule[],
  menuObject: MenuContainerProperty,
): BuiltHudPage {
  const tgTag = telegram.mode === 'live_bot' ? 'TG BOT LIVE' : 'TG LOCAL DESK'
  const hdr = buildHeaderLine(model, 'ALERTS & TG', tgTag)

  const latestMsg = telegram.messages[0]
  const bodyLines: string[] = []
  if (latestMsg) {
    const dir = latestMsg.direction === 'outbound' ? 'SENT' : latestMsg.sender
    bodyLines.push(fitSingleLine(`TG [${dir}]:`, 544))
    bodyLines.push(...wrapToLines(latestMsg.text, 544, 2))
  } else {
    bodyLines.push('No Telegram messages yet.')
  }

  const alertLine =
    alerts.length > 0
      ? alerts
          .slice(0, 2)
          .map((a) => `${a.triggered ? '▲' : '○'} ${a.note}`)
          .join(' · ')
      : 'No active price/spread alerts armed.'

  const subContent = model.toast
    ? fitSingleLine(`★ ${model.toast}`, 548)
    : fitSingleLine(`Alerts (${alerts.length}): ${alertLine}`, 548)

  const foot = fitSingleLine(
    '● Tap: Push TG Digest / Spot->Mgn   ↕ Swipe: Tape   ≡ Menu',
    552,
  )

  return {
    layoutKey: 'feed-text',
    menuObject,
    imageSlots: [],
    slots: [
      {
        containerID: 1,
        containerName: 'hdr',
        xPosition: 8,
        yPosition: 4,
        width: 560,
        height: 32,
        borderWidth: 0,
        borderColor: 0,
        borderRadius: 0,
        paddingLength: 2,
        content: clampBytes(hdr),
        textColor: 2,
        isEventCapture: 0,
      },
      {
        containerID: 2,
        containerName: 'body',
        xPosition: 8,
        yPosition: 40,
        width: 560,
        height: 146,
        borderWidth: model.borderlessOptics ? 0 : 1,
        borderColor: model.borderlessOptics ? 0 : 2,
        borderRadius: model.borderlessOptics ? 0 : 8,
        paddingLength: 8,
        content: clampBytes(bodyLines.slice(0, 4).join('\n')),
        textColor: 4,
        isEventCapture: 1,
      },
      {
        containerID: 3,
        containerName: 'sub',
        xPosition: 8,
        yPosition: 192,
        width: 560,
        height: 46,
        borderWidth: 0,
        borderColor: 0,
        borderRadius: 0,
        paddingLength: 6,
        content: clampBytes(subContent),
        textColor: 3,
        isEventCapture: 0,
      },
      {
        containerID: 4,
        containerName: 'foot',
        xPosition: 8,
        yPosition: 244,
        width: 560,
        height: 38,
        borderWidth: 0,
        borderColor: 0,
        borderRadius: 0,
        paddingLength: 4,
        content: clampBytes(foot),
        textColor: 1,
        isEventCapture: 0,
      },
    ],
  }
}

function buildActionsPage(model: HudRenderModel, menuObject: MenuContainerProperty): BuiltHudPage {
  const hdr = fitSingleLine(
    `ACTIONS · Transfer Size $${model.transferSizeUsd.toLocaleString('en-US')} · Margin ${model.state.session.marginUtilizationPct.toFixed(1)}%`,
    552,
  )

  const start = Math.max(0, Math.min(model.actionIndex - 1, Math.max(0, model.actions.length - 4)))
  const visible = model.actions.slice(start, start + 4)
  const lines = visible.map((act, offset) => {
    const idx = start + offset
    const marker = idx === model.actionIndex ? '▶' : '○'
    return fitSingleLine(`${marker} ${act.title}`, 540)
  })

  const selected = model.actions[model.actionIndex]
  const detail = selected
    ? fitSingleLine(`${selected.safetyLabel} · ${selected.detailLine}`, 548)
    : 'No action selected.'

  const foot = fitSingleLine(
    '↕ Swipe: Choose   ● Tap: Confirm Gate (2.0s Undo)   ●● Back',
    552,
  )

  return {
    layoutKey: 'actions',
    menuObject,
    imageSlots: [],
    slots: [
      {
        containerID: 1,
        containerName: 'hdr',
        xPosition: 8,
        yPosition: 4,
        width: 560,
        height: 32,
        borderWidth: 0,
        borderColor: 0,
        borderRadius: 0,
        paddingLength: 2,
        content: clampBytes(hdr),
        textColor: 2,
        isEventCapture: 0,
      },
      {
        containerID: 2,
        containerName: 'list',
        xPosition: 8,
        yPosition: 40,
        width: 560,
        height: 152,
        borderWidth: 1,
        borderColor: 3,
        borderRadius: 8,
        paddingLength: 8,
        content: clampBytes(lines.join('\n')),
        textColor: 4,
        isEventCapture: 1,
      },
      {
        containerID: 3,
        containerName: 'meta',
        xPosition: 8,
        yPosition: 196,
        width: 560,
        height: 44,
        borderWidth: 0,
        borderColor: 0,
        borderRadius: 0,
        paddingLength: 6,
        content: clampBytes(detail),
        textColor: 3,
        isEventCapture: 0,
      },
      {
        containerID: 4,
        containerName: 'foot',
        xPosition: 8,
        yPosition: 244,
        width: 560,
        height: 38,
        borderWidth: 0,
        borderColor: 0,
        borderRadius: 0,
        paddingLength: 4,
        content: clampBytes(foot),
        textColor: 1,
        isEventCapture: 0,
      },
    ],
  }
}

function buildConfirmPage(model: HudRenderModel, menuObject: MenuContainerProperty): BuiltHudPage {
  const action = model.stagedAction
  const armed = model.confirmArmed
  const hdr = fitSingleLine(
    armed
      ? `ARMED · TAP AGAIN TO UNDO (${(model.confirmRemainingMs / 1000).toFixed(1)}s)`
      : `CONFIRM GATE · ${action?.safetyLabel ?? 'DEMO SESSION'} · 2.0s UNDO RING`,
    552,
  )

  const promptLine = fitSingleLine(action?.questionPrompt ?? 'Confirm action? Yes / No', 446)
  const detailLines = wrapToLines(action?.detailLine ?? 'Protected by 2.0s undo safety window.', 446, 2)

  let choiceLine = ''
  if (armed) {
    choiceLine = fitSingleLine('■ ARMED: Tap NOW to Cancel (0 writes)', 446)
  } else if (model.confirmSelection === 'yes') {
    choiceLine = fitSingleLine('[ ▶ YES / ARM 2.0s ]    ○ NO / CANCEL', 446)
  } else {
    choiceLine = fitSingleLine('○ YES / ARM 2.0s    [ ▶ NO / CANCEL ]', 446)
  }

  const foot = fitSingleLine(
    armed
      ? '● Tap / ●● Double-Tap: ABORT IMMEDIATELY (0 writes)'
      : '↕ Swipe: Toggle Yes/No   ● Tap: Arm 2.0s Ring   ●● Cancel',
    552,
  )

  return {
    layoutKey: 'confirm',
    menuObject,
    imageSlots: [
      renderUndoCountdownRing(
        model.confirmRemainingMs,
        model.confirmTotalMs,
        armed,
        476,
        96,
      ),
    ],
    slots: [
      {
        containerID: 1,
        containerName: 'hdr',
        xPosition: 8,
        yPosition: 4,
        width: 560,
        height: 32,
        borderWidth: 0,
        borderColor: 0,
        borderRadius: 0,
        paddingLength: 2,
        content: clampBytes(hdr),
        textColor: 4,
        isEventCapture: 0,
      },
      {
        containerID: 2,
        containerName: 'gate',
        xPosition: 8,
        yPosition: 42,
        width: 460,
        height: 194,
        borderWidth: 2,
        borderColor: armed ? 4 : 3,
        borderRadius: 10,
        paddingLength: 8,
        content: clampBytes([promptLine, ...detailLines, choiceLine].join('\n')),
        textColor: 4,
        isEventCapture: 1,
      },
      {
        containerID: 3,
        containerName: 'foot',
        xPosition: 8,
        yPosition: 244,
        width: 560,
        height: 38,
        borderWidth: 0,
        borderColor: 0,
        borderRadius: 0,
        paddingLength: 4,
        content: clampBytes(foot),
        textColor: 1,
        isEventCapture: 0,
      },
    ],
  }
}

function buildVoicePage(model: HudRenderModel, menuObject: MenuContainerProperty): BuiltHudPage {
  const sec = (model.voiceDurationMs / 1000).toFixed(1)
  const meter = renderVoiceMeter(model.voiceLevel, model.voiceTick)
  const hdr = fitSingleLine(
    `VOICE DECK · ${model.voiceActive ? 'LISTENING 16kHz' : 'STANDBY'} · ${sec}s · ${model.state.health.voice.sttProvider}`,
    552,
  )

  const lines = [
    fitSingleLine(`MIC ${meter}  ${model.voiceActive ? 'LIVE PCM + VAD' : 'READY'}`, 540),
    ...wrapToLines(model.voiceStatusLine, 540, 2),
    fitSingleLine('Try: "Move 500 spot to margin" | "Alert NVDA above 152"', 540),
  ]

  const foot = fitSingleLine(
    'Release: Parse -> Confirm Gate   ●● Double-Tap: Exit',
    552,
  )

  return {
    layoutKey: 'voice',
    menuObject,
    imageSlots: [],
    slots: [
      {
        containerID: 1,
        containerName: 'hdr',
        xPosition: 8,
        yPosition: 4,
        width: 560,
        height: 32,
        borderWidth: 0,
        borderColor: 0,
        borderRadius: 0,
        paddingLength: 2,
        content: clampBytes(hdr),
        textColor: 2,
        isEventCapture: 0,
      },
      {
        containerID: 2,
        containerName: 'mic',
        xPosition: 8,
        yPosition: 42,
        width: 560,
        height: 194,
        borderWidth: 2,
        borderColor: 4,
        borderRadius: 10,
        paddingLength: 10,
        content: clampBytes(lines.slice(0, 4).join('\n')),
        textColor: 4,
        isEventCapture: 1,
      },
      {
        containerID: 3,
        containerName: 'foot',
        xPosition: 8,
        yPosition: 244,
        width: 560,
        height: 38,
        borderWidth: 0,
        borderColor: 0,
        borderRadius: 0,
        paddingLength: 4,
        content: clampBytes(foot),
        textColor: 1,
        isEventCapture: 0,
      },
    ],
  }
}

export function buildHudPage(model: HudRenderModel): BuiltHudPage {
  const menuObject = buildContextMenu()

  if (model.screen === 'voice') return buildVoicePage(model, menuObject)
  if (model.screen === 'confirm') return buildConfirmPage(model, menuObject)
  if (model.screen === 'actions') return buildActionsPage(model, menuObject)

  const card = model.cards[model.cardIndex] ?? model.cards[0]
  if (!card) {
    return buildAlertsTelegramPage(
      model,
      model.state.telegram,
      model.state.session.alerts,
      menuObject,
    )
  }

  if (card.kind === 'equity') return buildEquityFeedPage(model, card, menuObject)
  if (card.kind === 'cex') return buildCexFeedPage(model, card, menuObject)
  if (card.kind === 'margin_summary') return buildMarginFeedPage(model, card.account, menuObject)
  return buildAlertsTelegramPage(model, card.telegram, card.alerts, menuObject)
}

export function toStartUpPageContainer(page: BuiltHudPage): CreateStartUpPageContainer {
  const imageObject =
    page.imageSlots.length > 0
      ? page.imageSlots.map(
          (img) =>
            new ImageContainerProperty({
              containerID: img.containerID,
              containerName: img.containerName,
              xPosition: img.xPosition,
              yPosition: img.yPosition,
              width: img.width,
              height: img.height,
            }),
        )
      : undefined

  return new CreateStartUpPageContainer({
    containerTotalNum: page.slots.length + (imageObject?.length ?? 0),
    textObject: page.slots.map((slot) => new TextContainerProperty(slot)),
    imageObject,
    menuObject: page.menuObject,
  })
}

export function toRebuildPageContainer(page: BuiltHudPage): RebuildPageContainer {
  const imageObject =
    page.imageSlots.length > 0
      ? page.imageSlots.map(
          (img) =>
            new ImageContainerProperty({
              containerID: img.containerID,
              containerName: img.containerName,
              xPosition: img.xPosition,
              yPosition: img.yPosition,
              width: img.width,
              height: img.height,
            }),
        )
      : undefined

  return new RebuildPageContainer({
    containerTotalNum: page.slots.length + (imageObject?.length ?? 0),
    textObject: page.slots.map((slot) => new TextContainerProperty(slot)),
    imageObject,
    menuObject: page.menuObject,
  })
}
