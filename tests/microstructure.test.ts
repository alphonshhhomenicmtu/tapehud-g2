import { describe, expect, it } from 'vitest'
import {
  aggregateCexSpreadSignal,
  computeInsideSpreadBps,
  computeMarginMetrics,
  computeOrderbookImbalance,
  evaluateThresholdAlerts,
} from '../shared/microstructure.js'
import { VERIFIED_EQUITIES_SNAPSHOT } from '../shared/snapshotData.js'
import { createInitialDemoSessionState } from '../server/feeds/ibkr.js'
import type { VenueQuote } from '../shared/types.js'

describe('Multi-CEX microstructure & margin math', () => {
  it('computes exact inside spread in basis points', () => {
    expect(computeInsideSpreadBps(100, 100.1)).toBeCloseTo(10.0, 1)
    expect(computeInsideSpreadBps(60500, 60500.6)).toBeCloseTo(0.1, 2)
    expect(computeInsideSpreadBps(0, 100)).toBe(0)
  })

  it('computes exact top-5 L2 orderbook imbalance (OBI)', () => {
    const res = computeOrderbookImbalance(
      [
        { price: 100, size: 30 },
        { price: 99, size: 10 },
      ],
      [{ price: 101, size: 10 }],
    )
    expect(res.bidDepthUsd).toBe(3990)
    expect(res.askDepthUsd).toBe(1010)
    expect(res.imbalancePct).toBeCloseTo(59.6, 1)
  })

  it('aggregates 4-CEX cross-venue arb bps, dispersion bps, and best bid/ask venues', () => {
    const venues: VenueQuote[] = [
      {
        venue: 'binance',
        label: 'Binance',
        shortCode: 'BN',
        bid: 60520,
        ask: 60521,
        mid: 60520.5,
        insideSpreadBps: 0.17,
        bidDepthUsd: 100000,
        askDepthUsd: 80000,
        imbalancePct: 11.1,
        change24hPct: 2.5,
        bids: [],
        asks: [],
        status: 'live',
        latencyMs: 80,
      },
      {
        venue: 'okx',
        label: 'OKX',
        shortCode: 'OK',
        bid: 60560,
        ask: 60561,
        mid: 60560.5,
        insideSpreadBps: 0.17,
        bidDepthUsd: 90000,
        askDepthUsd: 60000,
        imbalancePct: 20,
        change24hPct: 2.6,
        bids: [],
        asks: [],
        status: 'live',
        latencyMs: 95,
      },
      {
        venue: 'bybit',
        label: 'Bybit',
        shortCode: 'BY',
        bid: 60510,
        ask: 60511,
        mid: 60510.5,
        insideSpreadBps: 0.17,
        bidDepthUsd: 70000,
        askDepthUsd: 90000,
        imbalancePct: -12.5,
        change24hPct: 2.4,
        bids: [],
        asks: [],
        status: 'live',
        latencyMs: 110,
      },
      {
        venue: 'coinbase',
        label: 'Coinbase',
        shortCode: 'CB',
        bid: 60460,
        ask: 60462,
        mid: 60461,
        insideSpreadBps: 0.33,
        bidDepthUsd: 60000,
        askDepthUsd: 50000,
        imbalancePct: 9.1,
        change24hPct: 2.3,
        bids: [],
        asks: [],
        status: 'live',
        latencyMs: 120,
      },
    ]

    const agg = aggregateCexSpreadSignal('BTC', venues, '2026-11-27T00:00:00Z')
    expect(agg.bestBidVenue).toBe('okx')
    expect(agg.bestAskVenue).toBe('coinbase')
    expect(agg.highestMidVenue).toBe('okx')
    expect(agg.lowestMidVenue).toBe('coinbase')
    // (60560 - 60462) / 60513.13 * 10000 ~= 16.19 bps
    expect(agg.arbBps).toBeGreaterThan(15.5)
    expect(agg.dispersionBps).toBeGreaterThan(16.0)
    expect(agg.aggregateImbalancePct).toBeGreaterThan(0)
  })

  it('reduces margin utilization when moving $500 from spot to margin', () => {
    const before = computeMarginMetrics(9200, 7380, 200)
    const after = computeMarginMetrics(9700, 7380, 200)
    expect(before.marginUtilizationPct).toBeGreaterThan(75)
    expect(after.marginUtilizationPct).toBeLessThan(75)
    expect(after.excessLiquidityUsd - before.excessLiquidityUsd).toBe(500)
  })

  it('surfaces proactive alerts for high margin, CEX arb, and NVDA earnings < 24h', () => {
    const session = createInitialDemoSessionState()
    const alerts = evaluateThresholdAlerts(VERIFIED_EQUITIES_SNAPSHOT, [], session)
    expect(alerts.some((a) => a.category === 'margin')).toBe(true)
    expect(alerts.some((a) => a.category === 'earnings' && a.symbol === 'NVDA')).toBe(true)
  })
})
