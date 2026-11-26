import { VERIFIED_EQUITIES_SNAPSHOT } from '../../shared/snapshotData.js'
import type {
  EarningsCatalyst,
  EquityQuoteSignal,
  EquitySymbol,
  MarketSessionState,
  OhlcBar,
} from '../../shared/types.js'

export const WATCHED_EQUITIES: readonly EquitySymbol[] = [
  'NVDA',
  'AAPL',
  'TSLA',
  'SPY',
  'QQQ',
  'COIN',
  'MSTR',
]

const COMPANY_META: Record<EquitySymbol, { name: string; exchange: string }> = {
  NVDA: { name: 'NVIDIA Corp.', exchange: 'NASDAQ-GS' },
  AAPL: { name: 'Apple Inc.', exchange: 'NASDAQ-GS' },
  TSLA: { name: 'Tesla, Inc.', exchange: 'NASDAQ-GS' },
  SPY: { name: 'SPDR S&P 500 ETF', exchange: 'NYSE Arca' },
  QQQ: { name: 'Invesco QQQ Trust', exchange: 'NASDAQ-GM' },
  COIN: { name: 'Coinbase Global', exchange: 'NASDAQ-GS' },
  MSTR: { name: 'Strategy Inc.', exchange: 'NASDAQ-GS' },
}

const DEFAULT_EARNINGS: Record<EquitySymbol, EarningsCatalyst | null> = {
  NVDA: {
    dateIso: '2026-11-28',
    timing: 'AMC',
    hoursUntil: 18,
    epsEstimate: 0.89,
    label: 'T-18h EPS $0.89',
  },
  AAPL: {
    dateIso: '2027-01-29',
    timing: 'AMC',
    hoursUntil: null,
    epsEstimate: 2.38,
    label: 'Jan 29 AMC',
  },
  TSLA: {
    dateIso: '2027-01-28',
    timing: 'AMC',
    hoursUntil: null,
    epsEstimate: 0.76,
    label: 'Jan 28 AMC',
  },
  SPY: null,
  QQQ: null,
  COIN: {
    dateIso: '2027-02-18',
    timing: 'AMC',
    hoursUntil: null,
    epsEstimate: 1.42,
    label: 'Feb 18 AMC',
  },
  MSTR: {
    dateIso: '2027-02-04',
    timing: 'AMC',
    hoursUntil: null,
    epsEstimate: -0.12,
    label: 'Feb 04 AMC',
  },
}

interface YahooMeta {
  regularMarketPrice?: number
  chartPreviousClose?: number
  previousClose?: number
  regularMarketDayHigh?: number
  regularMarketDayLow?: number
  regularMarketVolume?: number
  currentTradingPeriod?: {
    pre?: { start?: number; end?: number }
    regular?: { start?: number; end?: number }
    post?: { start?: number; end?: number }
  }
}

interface YahooChartResponse {
  chart?: {
    result?: Array<{
      meta?: YahooMeta
      timestamp?: number[]
      indicators?: {
        quote?: Array<{
          open?: Array<number | null>
          high?: Array<number | null>
          low?: Array<number | null>
          close?: Array<number | null>
          volume?: Array<number | null>
        }>
      }
    }>
  }
}

interface NasdaqEarningsResponse {
  data?: {
    rows?: Array<{
      symbol?: string
      time?: string
      epsForecast?: string
    }>
  }
}

function detectSessionState(meta?: YahooMeta): MarketSessionState {
  const nowSec = Math.floor(Date.now() / 1000)
  const tp = meta?.currentTradingPeriod
  if (tp?.regular?.start && tp?.regular?.end && nowSec >= tp.regular.start && nowSec <= tp.regular.end) {
    return 'REGULAR'
  }
  if (tp?.pre?.start && tp?.pre?.end && nowSec >= tp.pre.start && nowSec <= tp.pre.end) {
    return 'PRE'
  }
  if (tp?.post?.start && tp?.post?.end && nowSec >= tp.post.start && nowSec <= tp.post.end) {
    return 'POST'
  }
  return 'CLOSED'
}

async function fetchNasdaqEarningsMap(): Promise<Map<string, EarningsCatalyst>> {
  const map = new Map<string, EarningsCatalyst>()
  const today = new Date()
  for (let offset = 0; offset <= 3; offset += 1) {
    const dt = new Date(today.getTime() + offset * 86_400_000)
    const dateIso = dt.toISOString().slice(0, 10)
    try {
      const res = await fetch(`https://api.nasdaq.com/api/calendar/earnings?date=${dateIso}`, {
        headers: {
          'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)',
          Accept: 'application/json',
        },
        signal: AbortSignal.timeout(4500),
      })
      if (!res.ok) continue
      const json = (await res.json()) as NasdaqEarningsResponse
      for (const row of json.data?.rows ?? []) {
        const sym = row.symbol?.trim().toUpperCase()
        if (!sym || !WATCHED_EQUITIES.includes(sym as EquitySymbol)) continue
        const timing: EarningsCatalyst['timing'] =
          row.time === 'time-pre-market'
            ? 'BMO'
            : row.time === 'time-after-hours'
              ? 'AMC'
              : 'TBD'
        const epsNum = Number(String(row.epsForecast ?? '').replace(/[^0-9.-]/g, ''))
        const hoursUntil = Math.max(2, offset * 24 + (timing === 'AMC' ? 16 : 8))
        map.set(sym, {
          dateIso,
          timing,
          hoursUntil,
          epsEstimate: Number.isFinite(epsNum) ? epsNum : null,
          label: `T-${hoursUntil}h ${timing}${Number.isFinite(epsNum) ? ` EPS $${epsNum.toFixed(2)}` : ''}`,
        })
      }
    } catch {
      // Non-fatal: fallback earnings hints apply cleanly
    }
  }
  return map
}

async function fetchSingleYahooEquity(
  symbol: EquitySymbol,
  earningsMap: Map<string, EarningsCatalyst>,
): Promise<EquityQuoteSignal> {
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${symbol}?interval=15m&range=5d&includePrePost=true`
  const res = await fetch(url, {
    headers: { 'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)' },
    signal: AbortSignal.timeout(6500),
  })
  if (!res.ok) {
    throw new Error(`Yahoo ${symbol} HTTP ${res.status}`)
  }
  const json = (await res.json()) as YahooChartResponse
  const result = json.chart?.result?.[0]
  const meta = result?.meta
  const timestamps = result?.timestamp ?? []
  const quote = result?.indicators?.quote?.[0]

  const candles: OhlcBar[] = []
  for (let i = 0; i < timestamps.length; i += 1) {
    const o = quote?.open?.[i]
    const h = quote?.high?.[i]
    const l = quote?.low?.[i]
    const c = quote?.close?.[i]
    const v = quote?.volume?.[i] ?? 0
    if (
      typeof o === 'number' &&
      typeof h === 'number' &&
      typeof l === 'number' &&
      typeof c === 'number' &&
      Number.isFinite(o) &&
      Number.isFinite(h) &&
      Number.isFinite(l) &&
      Number.isFinite(c) &&
      o > 0 &&
      c > 0
    ) {
      candles.push({
        timeMs: timestamps[i] * 1000,
        open: Number(o.toFixed(2)),
        high: Number(h.toFixed(2)),
        low: Number(l.toFixed(2)),
        close: Number(c.toFixed(2)),
        volume: Math.round(typeof v === 'number' ? v : 0),
      })
    }
  }

  const recentCandles = candles.slice(-28)
  const regularPrice = Number(
    (meta?.regularMarketPrice ?? recentCandles.at(-1)?.close ?? 0).toFixed(2),
  )
  const previousClose = Number(
    (meta?.chartPreviousClose ?? meta?.previousClose ?? regularPrice).toFixed(2),
  )
  const regularChangePct =
    previousClose > 0
      ? Number((((regularPrice - previousClose) / previousClose) * 100).toFixed(2))
      : 0

  const lastBarClose = recentCandles.at(-1)?.close ?? regularPrice
  const hasExtendedDiff = Math.abs(lastBarClose - regularPrice) >= 0.02
  const session = detectSessionState(meta)
  const extendedPrice = hasExtendedDiff ? Number(lastBarClose.toFixed(2)) : null
  const extendedChangePct =
    extendedPrice !== null && regularPrice > 0
      ? Number((((extendedPrice - regularPrice) / regularPrice) * 100).toFixed(2))
      : null

  const dayHigh = Number(
    (
      meta?.regularMarketDayHigh ??
      Math.max(...recentCandles.map((b) => b.high), regularPrice)
    ).toFixed(2),
  )
  const dayLow = Number(
    (
      meta?.regularMarketDayLow ??
      Math.min(...recentCandles.map((b) => b.low), regularPrice)
    ).toFixed(2),
  )

  return {
    kind: 'equity',
    id: `eq-${symbol.toLowerCase()}`,
    symbol,
    companyName: COMPANY_META[symbol].name,
    exchange: COMPANY_META[symbol].exchange,
    regularPrice,
    previousClose,
    regularChangePct,
    extendedPrice,
    extendedChangePct,
    session: hasExtendedDiff && session === 'CLOSED' ? 'POST' : session,
    dayHigh,
    dayLow,
    volume: Math.round(meta?.regularMarketVolume ?? 0),
    candles15m: recentCandles,
    earnings: earningsMap.get(symbol) ?? DEFAULT_EARNINGS[symbol],
    source: 'yahoo_live',
    updatedAt: new Date().toISOString(),
  }
}

export async function fetchLiveEquitiesTape(): Promise<{
  equities: EquityQuoteSignal[]
  status: 'live' | 'snapshot' | 'degraded'
  updatedAt: string
}> {
  const earningsMap = await fetchNasdaqEarningsMap()
  const fallbackBySymbol = new Map<EquitySymbol, EquityQuoteSignal>(
    VERIFIED_EQUITIES_SNAPSHOT.map((eq) => [eq.symbol, eq]),
  )

  let liveCount = 0
  const equities = await Promise.all(
    WATCHED_EQUITIES.map(async (sym) => {
      try {
        const live = await fetchSingleYahooEquity(sym, earningsMap)
        if (live.regularPrice > 0) {
          liveCount += 1
          return live
        }
      } catch {
        // Fallback cleanly to live-verified snapshot
      }
      return fallbackBySymbol.get(sym)!
    }),
  )

  const status: 'live' | 'snapshot' | 'degraded' =
    liveCount === WATCHED_EQUITIES.length
      ? 'live'
      : liveCount > 0
        ? 'degraded'
        : 'snapshot'

  return {
    equities,
    status,
    updatedAt: new Date().toISOString(),
  }
}
