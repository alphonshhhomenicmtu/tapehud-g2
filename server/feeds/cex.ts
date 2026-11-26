import {
  aggregateCexSpreadSignal,
  computeInsideSpreadBps,
  computeOrderbookImbalance,
  VENUE_META,
} from '../../shared/microstructure.js'
import type {
  CexAssetSymbol,
  CexSpreadSignal,
  CexVenueId,
  OrderbookLevel,
  VenueQuote,
} from '../../shared/types.js'

const ASSETS: readonly CexAssetSymbol[] = ['BTC', 'ETH', 'SOL']

const BINANCE_SYMBOLS: Record<CexAssetSymbol, string> = {
  BTC: 'BTCUSDT',
  ETH: 'ETHUSDT',
  SOL: 'SOLUSDT',
}

const OKX_INST_IDS: Record<CexAssetSymbol, string> = {
  BTC: 'BTC-USDT',
  ETH: 'ETH-USDT',
  SOL: 'SOL-USDT',
}

const COINBASE_PRODUCTS: Record<CexAssetSymbol, string> = {
  BTC: 'BTC-USD',
  ETH: 'ETH-USD',
  SOL: 'SOL-USD',
}

function parseLevels(raw: unknown): OrderbookLevel[] {
  if (!Array.isArray(raw)) return []
  const levels: OrderbookLevel[] = []
  for (const row of raw.slice(0, 5)) {
    if (!Array.isArray(row) || row.length < 2) continue
    const price = Number(row[0])
    const size = Number(row[1])
    if (Number.isFinite(price) && Number.isFinite(size) && price > 0 && size > 0) {
      levels.push({ price, size })
    }
  }
  return levels
}

function buildVenueQuote(
  venue: CexVenueId,
  bids: OrderbookLevel[],
  asks: OrderbookLevel[],
  fallbackBid: number,
  fallbackAsk: number,
  change24hPct: number | null,
  latencyMs: number,
): VenueQuote {
  const sortedBids = [...bids].sort((a, b) => b.price - a.price)
  const sortedAsks = [...asks].sort((a, b) => a.price - b.price)
  const bid = sortedBids[0]?.price ?? fallbackBid
  const ask = sortedAsks[0]?.price ?? fallbackAsk
  const mid = bid > 0 && ask > 0 ? Number(((bid + ask) / 2).toFixed(bid >= 1000 ? 2 : 3)) : 0
  const insideSpreadBps = computeInsideSpreadBps(bid, ask)
  const depth = computeOrderbookImbalance(sortedBids, sortedAsks)
  const meta = VENUE_META[venue]
  return {
    venue,
    label: meta.label,
    shortCode: meta.shortCode,
    bid,
    ask,
    mid,
    insideSpreadBps,
    bidDepthUsd: depth.bidDepthUsd,
    askDepthUsd: depth.askDepthUsd,
    imbalancePct: depth.imbalancePct,
    change24hPct,
    bids: sortedBids,
    asks: sortedAsks,
    status: bid > 0 && ask > 0 ? 'live' : 'error',
    latencyMs,
  }
}

function buildErrorVenue(venue: CexVenueId, latencyMs: number): VenueQuote {
  const meta = VENUE_META[venue]
  return {
    venue,
    label: meta.label,
    shortCode: meta.shortCode,
    bid: 0,
    ask: 0,
    mid: 0,
    insideSpreadBps: 0,
    bidDepthUsd: 0,
    askDepthUsd: 0,
    imbalancePct: 0,
    change24hPct: null,
    bids: [],
    asks: [],
    status: 'error',
    latencyMs,
  }
}

async function fetchJson<T>(url: string, timeoutMs = 5500): Promise<T> {
  const res = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) })
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} for ${url}`)
  }
  return (await res.json()) as T
}

async function fetchBinance(asset: CexAssetSymbol, changeMap: Map<string, number>): Promise<VenueQuote> {
  const t0 = Date.now()
  try {
    const sym = BINANCE_SYMBOLS[asset]
    const depth = await fetchJson<{ bids?: unknown[]; asks?: unknown[] }>(
      `https://data-api.binance.vision/api/v3/depth?symbol=${sym}&limit=5`,
    )
    const bids = parseLevels(depth.bids)
    const asks = parseLevels(depth.asks)
    return buildVenueQuote(
      'binance',
      bids,
      asks,
      0,
      0,
      changeMap.get(sym) ?? null,
      Date.now() - t0,
    )
  } catch {
    return buildErrorVenue('binance', Date.now() - t0)
  }
}

async function fetchOkx(asset: CexAssetSymbol): Promise<VenueQuote> {
  const t0 = Date.now()
  try {
    const instId = OKX_INST_IDS[asset]
    const [books, ticker] = await Promise.all([
      fetchJson<{ data?: Array<{ bids?: unknown[]; asks?: unknown[] }> }>(
        `https://www.okx.com/api/v5/market/books?instId=${instId}&sz=5`,
      ),
      fetchJson<{ data?: Array<{ last?: string; open24h?: string; bidPx?: string; askPx?: string }> }>(
        `https://www.okx.com/api/v5/market/ticker?instId=${instId}`,
      ),
    ])
    const book = books.data?.[0]
    const tk = ticker.data?.[0]
    const last = Number(tk?.last ?? 0)
    const open24h = Number(tk?.open24h ?? 0)
    const change24hPct =
      last > 0 && open24h > 0 ? Number((((last - open24h) / open24h) * 100).toFixed(2)) : null
    return buildVenueQuote(
      'okx',
      parseLevels(book?.bids),
      parseLevels(book?.asks),
      Number(tk?.bidPx ?? 0),
      Number(tk?.askPx ?? 0),
      change24hPct,
      Date.now() - t0,
    )
  } catch {
    return buildErrorVenue('okx', Date.now() - t0)
  }
}

async function fetchBybit(asset: CexAssetSymbol): Promise<VenueQuote> {
  const t0 = Date.now()
  try {
    const sym = BINANCE_SYMBOLS[asset]
    const [ob, tk] = await Promise.all([
      fetchJson<{ result?: { b?: unknown[]; a?: unknown[] } }>(
        `https://api.bybit.com/v5/market/orderbook?category=spot&symbol=${sym}&limit=5`,
      ),
      fetchJson<{
        result?: {
          list?: Array<{ bid1Price?: string; ask1Price?: string; price24hPcnt?: string }>
        }
      }>(`https://api.bybit.com/v5/market/tickers?category=spot&symbol=${sym}`),
    ])
    const row = tk.result?.list?.[0]
    const pctRaw = Number(row?.price24hPcnt)
    const change24hPct = Number.isFinite(pctRaw) ? Number((pctRaw * 100).toFixed(2)) : null
    return buildVenueQuote(
      'bybit',
      parseLevels(ob.result?.b),
      parseLevels(ob.result?.a),
      Number(row?.bid1Price ?? 0),
      Number(row?.ask1Price ?? 0),
      change24hPct,
      Date.now() - t0,
    )
  } catch {
    return buildErrorVenue('bybit', Date.now() - t0)
  }
}

async function fetchCoinbase(asset: CexAssetSymbol): Promise<VenueQuote> {
  const t0 = Date.now()
  try {
    const product = COINBASE_PRODUCTS[asset]
    const [book, stats] = await Promise.all([
      fetchJson<{ bids?: unknown[]; asks?: unknown[] }>(
        `https://api.exchange.coinbase.com/products/${product}/book?level=2`,
      ),
      fetchJson<{ open?: string; last?: string }>(
        `https://api.exchange.coinbase.com/products/${product}/stats`,
      ),
    ])
    const open = Number(stats.open ?? 0)
    const last = Number(stats.last ?? 0)
    const change24hPct =
      open > 0 && last > 0 ? Number((((last - open) / open) * 100).toFixed(2)) : null
    return buildVenueQuote(
      'coinbase',
      parseLevels(book.bids),
      parseLevels(book.asks),
      0,
      0,
      change24hPct,
      Date.now() - t0,
    )
  } catch {
    return buildErrorVenue('coinbase', Date.now() - t0)
  }
}

/**
 * Fetches live 4-venue CEX L2 orderbooks & cross-exchange spreads across BTC, ETH, and SOL.
 * CORS-safe on all 4 exchanges, so works identically from Node backend AND GitHub Pages browser.
 */
export async function fetchLiveCexSpreads(): Promise<{
  signals: CexSpreadSignal[]
  venuesOnline: number
  updatedAt: string
}> {
  const changeMap = new Map<string, number>()
  try {
    const tickers = await fetchJson<Array<{ symbol: string; priceChangePercent: string }>>(
      'https://data-api.binance.vision/api/v3/ticker/24hr?symbols=[%22BTCUSDT%22,%22ETHUSDT%22,%22SOLUSDT%22]',
      4500,
    )
    for (const row of tickers) {
      const pct = Number(row.priceChangePercent)
      if (Number.isFinite(pct)) changeMap.set(row.symbol, Number(pct.toFixed(2)))
    }
  } catch {
    // Non-fatal: individual venues still carry 24h change
  }

  const updatedAt = new Date().toISOString()
  const signals = await Promise.all(
    ASSETS.map(async (asset) => {
      const venues = await Promise.all([
        fetchBinance(asset, changeMap),
        fetchOkx(asset),
        fetchBybit(asset),
        fetchCoinbase(asset),
      ])
      return aggregateCexSpreadSignal(asset, venues, updatedAt)
    }),
  )

  const liveVenueSet = new Set<CexVenueId>()
  for (const sig of signals) {
    for (const v of sig.venues) {
      if (v.status === 'live') liveVenueSet.add(v.venue)
    }
  }

  return {
    signals,
    venuesOnline: liveVenueSet.size,
    updatedAt,
  }
}
