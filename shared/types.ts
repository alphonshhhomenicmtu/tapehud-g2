export type FeedStatus = 'live' | 'snapshot' | 'degraded' | 'offline'

export type MarketSessionState = 'PRE' | 'REGULAR' | 'POST' | 'CLOSED'

export type CexVenueId = 'binance' | 'okx' | 'bybit' | 'coinbase'

export type CexAssetSymbol = 'BTC' | 'ETH' | 'SOL'

export type EquitySymbol = 'NVDA' | 'AAPL' | 'TSLA' | 'SPY' | 'QQQ' | 'COIN' | 'MSTR'

export type HudChannel = 'all' | 'equities' | 'cex' | 'margin' | 'alerts'

export type SttProvider =
  | 'openai_whisper'
  | 'deepgram'
  | 'local_http'
  | 'local_whisper'
  | 'web_speech'
  | 'local_command'

export interface OhlcBar {
  timeMs: number
  open: number
  high: number
  low: number
  close: number
  volume: number
}

export interface EarningsCatalyst {
  dateIso: string
  timing: 'BMO' | 'AMC' | 'TBD'
  hoursUntil: number | null
  epsEstimate: number | null
  label: string
}

export interface EquityQuoteSignal {
  kind: 'equity'
  id: string
  symbol: EquitySymbol
  companyName: string
  exchange: string
  regularPrice: number
  previousClose: number
  regularChangePct: number
  extendedPrice: number | null
  extendedChangePct: number | null
  session: MarketSessionState
  dayHigh: number
  dayLow: number
  volume: number
  candles15m: OhlcBar[]
  earnings: EarningsCatalyst | null
  source: 'yahoo_live' | 'nasdaq_live' | 'verified_snapshot'
  updatedAt: string
}

export interface OrderbookLevel {
  price: number
  size: number
}

export interface VenueQuote {
  venue: CexVenueId
  label: string
  shortCode: 'BN' | 'OK' | 'BY' | 'CB'
  bid: number
  ask: number
  mid: number
  insideSpreadBps: number
  bidDepthUsd: number
  askDepthUsd: number
  imbalancePct: number // -100..+100
  change24hPct: number | null
  bids: OrderbookLevel[]
  asks: OrderbookLevel[]
  status: 'live' | 'stale' | 'error'
  latencyMs: number
}

export interface CexSpreadSignal {
  kind: 'cex'
  id: string
  asset: CexAssetSymbol
  pairLabel: string
  compositeMid: number
  change24hPct: number
  bestBidVenue: CexVenueId
  bestBidPrice: number
  bestAskVenue: CexVenueId
  bestAskPrice: number
  /** Crossed arb spread: ((bestBid - bestAsk) / compositeMid) * 10000 (positive = executable cross-venue edge) */
  arbBps: number
  /** Mid-to-mid venue dispersion: ((maxMid - minMid) / compositeMid) * 10000 */
  dispersionBps: number
  highestMidVenue: CexVenueId
  lowestMidVenue: CexVenueId
  aggregateImbalancePct: number
  totalBidDepthUsd: number
  totalAskDepthUsd: number
  venues: VenueQuote[]
  updatedAt: string
}

export interface SessionPosition {
  id: string
  symbol: string
  venue: 'IBKR Paper' | 'Binance Testnet' | 'OKX Demo' | 'Coinbase Demo'
  assetClass: 'EQUITY' | 'CRYPTO'
  side: 'LONG' | 'SHORT'
  qty: number
  entryPrice: number
  markPrice: number
  notionalUsd: number
  unrealizedPnlUsd: number
  unrealizedPnlPct: number
  isHedge?: boolean
}

export interface PriceAlertRule {
  id: string
  symbol: string
  kind: 'price_above' | 'price_below' | 'arb_bps_gte'
  threshold: number
  triggered: boolean
  lastValue: number
  createdAt: string
  note: string
}

export const DEMO_SESSION_LABEL = 'DEMO SESSION' as const
export const LOCAL_MIRROR_LABEL = 'LOCAL MIRROR' as const

/** Receipt and confirm-gate tag for a session write. IBKR probe mode still writes only this local ledger. */
export function sessionWriteLabel(
  brokerMode: 'IBKR_CLIENT_PORTAL' | 'DEMO_SESSION',
): typeof DEMO_SESSION_LABEL | typeof LOCAL_MIRROR_LABEL {
  return brokerMode === 'IBKR_CLIENT_PORTAL' ? LOCAL_MIRROR_LABEL : DEMO_SESSION_LABEL
}

export interface ExecutionReceipt {
  id: string
  actionKind: StagedActionKind
  title: string
  detail: string
  venueMode: 'DEMO SESSION' | 'LOCAL MIRROR' | 'LIVE TG BOT' | 'LOCAL TG DESK'
  timestamp: string
}

export interface SessionAccountState {
  brokerMode: 'IBKR_CLIENT_PORTAL' | 'DEMO_SESSION'
  accountLabel: string
  ibkrGatewayReachable: boolean
  spotCashUsd: number
  marginCollateralUsd: number
  marginRequirementUsd: number
  /** marginRequirementUsd / (marginCollateralUsd + unrealizedPnl) * 100 */
  marginUtilizationPct: number
  excessLiquidityUsd: number
  sessionRealizedPnlUsd: number
  sessionUnrealizedPnlUsd: number
  netSessionPnlUsd: number
  positions: SessionPosition[]
  alerts: PriceAlertRule[]
  receipts: ExecutionReceipt[]
}

export interface TelegramBridgeMessage {
  id: string
  direction: 'inbound' | 'outbound'
  sender: string
  chatName: string
  text: string
  linkedSymbol: string | null
  suggestedTransferUsd: number | null
  deliveredVia: 'telegram_bot_api' | 'local_alert_desk'
  timestamp: string
}

export interface TelegramBridgeState {
  mode: 'live_bot' | 'local_desk'
  botConfigured: boolean
  chatConfigured: boolean
  deliveredCount: number
  lastDeliveryAt: string | null
  messages: TelegramBridgeMessage[]
}

export interface ThresholdAlert {
  id: string
  severity: 'HIGH' | 'WARN'
  category: 'margin' | 'arb' | 'equity' | 'earnings' | 'price_alert'
  symbol: string
  bannerText: string
  recommendedAction: StagedAction
}

export type StagedActionKind =
  | 'transfer_spot_to_margin'
  | 'transfer_margin_to_spot'
  | 'set_price_alert'
  | 'clear_alerts'
  | 'trim_position'
  | 'flatten_hedge'
  | 'push_telegram_digest'
  | 'push_telegram_alert'

export interface StagedAction {
  id: string
  kind: StagedActionKind
  title: string
  questionPrompt: string
  detailLine: string
  symbol?: string
  amountUsd?: number
  alertDirection?: 'price_above' | 'price_below' | 'arb_bps_gte'
  threshold?: number
  positionId?: string
  pct?: number
  messageText?: string
  safetyLabel: string
  source: 'tap' | 'voice' | 'menu' | 'alert' | 'companion'
}

export type TapeCard =
  | EquityQuoteSignal
  | CexSpreadSignal
  | {
      kind: 'margin_summary'
      id: 'margin-session'
      account: SessionAccountState
    }
  | {
      kind: 'telegram_bridge'
      id: 'telegram-alerts'
      telegram: TelegramBridgeState
      alerts: PriceAlertRule[]
    }

export interface TapeHealthStatus {
  equities: { status: FeedStatus; count: number; updatedAt: string | null; error?: string }
  cex: { status: FeedStatus; venuesOnline: number; updatedAt: string | null; error?: string }
  ibkr: { status: 'connected' | 'demo_fallback'; url: string }
  telegram: { mode: 'live_bot' | 'local_desk'; deliveredCount: number }
  voice: { sttProvider: SttProvider }
}

export interface TapeStateSnapshot {
  version: string
  generatedAt: string
  equities: EquityQuoteSignal[]
  cex: CexSpreadSignal[]
  session: SessionAccountState
  telegram: TelegramBridgeState
  activeAlerts: ThresholdAlert[]
  health: TapeHealthStatus
}

export interface ExecuteActionResponse {
  ok: boolean
  receipt?: ExecutionReceipt
  error?: string
  state: TapeStateSnapshot
}

export interface VoiceCommandResponse {
  ok: boolean
  transcript: string
  provider: SttProvider
  audioBytes: number
  stagedAction: StagedAction | null
  notice: string
  negated?: boolean
}
