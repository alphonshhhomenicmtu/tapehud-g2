import {
  sessionWriteLabel,
  type CexAssetSymbol,
  type CexSpreadSignal,
  type CexVenueId,
  type EquityQuoteSignal,
  type OrderbookLevel,
  type PriceAlertRule,
  type SessionAccountState,
  type StagedAction,
  type ThresholdAlert,
  type VenueQuote,
} from './types.js'

export const VENUE_META: Record<
  CexVenueId,
  { label: string; shortCode: 'BN' | 'OK' | 'BY' | 'CB' }
> = {
  binance: { label: 'Binance', shortCode: 'BN' },
  okx: { label: 'OKX', shortCode: 'OK' },
  bybit: { label: 'Bybit', shortCode: 'BY' },
  coinbase: { label: 'Coinbase', shortCode: 'CB' },
}

export function computeInsideSpreadBps(bid: number, ask: number): number {
  if (bid <= 0 || ask <= 0) return 0
  const mid = (bid + ask) / 2
  if (mid <= 0) return 0
  return Number((((ask - bid) / mid) * 10000).toFixed(2))
}

export function computeOrderbookImbalance(
  bids: readonly OrderbookLevel[],
  asks: readonly OrderbookLevel[],
): { bidDepthUsd: number; askDepthUsd: number; imbalancePct: number } {
  let bidDepthUsd = 0
  let askDepthUsd = 0
  for (const lvl of bids) {
    if (Number.isFinite(lvl.price) && Number.isFinite(lvl.size) && lvl.price > 0 && lvl.size > 0) {
      bidDepthUsd += lvl.price * lvl.size
    }
  }
  for (const lvl of asks) {
    if (Number.isFinite(lvl.price) && Number.isFinite(lvl.size) && lvl.price > 0 && lvl.size > 0) {
      askDepthUsd += lvl.price * lvl.size
    }
  }
  const total = bidDepthUsd + askDepthUsd
  const imbalancePct = total > 0 ? Number((((bidDepthUsd - askDepthUsd) / total) * 100).toFixed(1)) : 0
  return {
    bidDepthUsd: Number(bidDepthUsd.toFixed(2)),
    askDepthUsd: Number(askDepthUsd.toFixed(2)),
    imbalancePct,
  }
}

export function aggregateCexSpreadSignal(
  asset: CexAssetSymbol,
  venues: VenueQuote[],
  updatedAt: string,
): CexSpreadSignal {
  const active = venues.filter((v) => v.status === 'live' && v.bid > 0 && v.ask > 0)
  const pool = active.length > 0 ? active : venues.filter((v) => v.bid > 0 && v.ask > 0)

  if (pool.length === 0) {
    return {
      kind: 'cex',
      id: `cex-${asset.toLowerCase()}`,
      asset,
      pairLabel: `${asset}/USD`,
      compositeMid: 0,
      change24hPct: 0,
      bestBidVenue: 'binance',
      bestBidPrice: 0,
      bestAskVenue: 'binance',
      bestAskPrice: 0,
      arbBps: 0,
      dispersionBps: 0,
      highestMidVenue: 'binance',
      lowestMidVenue: 'binance',
      aggregateImbalancePct: 0,
      totalBidDepthUsd: 0,
      totalAskDepthUsd: 0,
      venues,
      updatedAt,
    }
  }

  let bestBid = pool[0]
  let bestAsk = pool[0]
  let highestMid = pool[0]
  let lowestMid = pool[0]
  let sumMid = 0
  let totalBidDepthUsd = 0
  let totalAskDepthUsd = 0
  const changes: number[] = []

  for (const v of pool) {
    sumMid += v.mid
    totalBidDepthUsd += v.bidDepthUsd
    totalAskDepthUsd += v.askDepthUsd
    if (v.bid > bestBid.bid) bestBid = v
    if (v.ask < bestAsk.ask) bestAsk = v
    if (v.mid > highestMid.mid) highestMid = v
    if (v.mid < lowestMid.mid) lowestMid = v
    if (v.change24hPct !== null && Number.isFinite(v.change24hPct)) {
      changes.push(v.change24hPct)
    }
  }

  const compositeMid = Number((sumMid / pool.length).toFixed(asset === 'BTC' ? 2 : 3))
  const arbBps =
    compositeMid > 0 ? Number((((bestBid.bid - bestAsk.ask) / compositeMid) * 10000).toFixed(2)) : 0
  const dispersionBps =
    compositeMid > 0
      ? Number((((highestMid.mid - lowestMid.mid) / compositeMid) * 10000).toFixed(2))
      : 0
  const totalDepth = totalBidDepthUsd + totalAskDepthUsd
  const aggregateImbalancePct =
    totalDepth > 0
      ? Number((((totalBidDepthUsd - totalAskDepthUsd) / totalDepth) * 100).toFixed(1))
      : 0
  const change24hPct =
    changes.length > 0
      ? Number((changes.reduce((a, b) => a + b, 0) / changes.length).toFixed(2))
      : 0

  return {
    kind: 'cex',
    id: `cex-${asset.toLowerCase()}`,
    asset,
    pairLabel: `${asset}/USD`,
    compositeMid,
    change24hPct,
    bestBidVenue: bestBid.venue,
    bestBidPrice: bestBid.bid,
    bestAskVenue: bestAsk.venue,
    bestAskPrice: bestAsk.ask,
    arbBps,
    dispersionBps,
    highestMidVenue: highestMid.venue,
    lowestMidVenue: lowestMid.venue,
    aggregateImbalancePct,
    totalBidDepthUsd: Number(totalBidDepthUsd.toFixed(2)),
    totalAskDepthUsd: Number(totalAskDepthUsd.toFixed(2)),
    venues,
    updatedAt,
  }
}

export function computeMarginMetrics(
  marginCollateralUsd: number,
  marginRequirementUsd: number,
  unrealizedPnlUsd: number,
): { marginUtilizationPct: number; excessLiquidityUsd: number } {
  const effectiveEquity = Math.max(1, marginCollateralUsd + unrealizedPnlUsd)
  const marginUtilizationPct = Number(((marginRequirementUsd / effectiveEquity) * 100).toFixed(1))
  const excessLiquidityUsd = Number((effectiveEquity - marginRequirementUsd).toFixed(2))
  return { marginUtilizationPct, excessLiquidityUsd }
}

export function buildSpotToMarginAction(
  amountUsd: number,
  session: SessionAccountState,
  source: StagedAction['source'],
): StagedAction {
  const clampedAmount = Math.max(50, Math.min(25000, Math.round(amountUsd)))
  const afterMargin = computeMarginMetrics(
    session.marginCollateralUsd + clampedAmount,
    session.marginRequirementUsd,
    session.sessionUnrealizedPnlUsd,
  )
  return {
    id: `spot-to-margin-${clampedAmount}-${Date.now()}`,
    kind: 'transfer_spot_to_margin',
    title: `Move $${clampedAmount.toLocaleString('en-US')} Spot -> Margin`,
    questionPrompt: `Move $${clampedAmount.toLocaleString('en-US')} spot -> margin? Yes / No`,
    detailLine: `Mgn ${session.marginUtilizationPct.toFixed(1)}%->${afterMargin.marginUtilizationPct.toFixed(1)}% | Spot left $${Math.max(0, session.spotCashUsd - clampedAmount).toLocaleString('en-US')}`,
    amountUsd: clampedAmount,
    safetyLabel: sessionWriteLabel(session.brokerMode),
    source,
  }
}

export function evaluateThresholdAlerts(
  equities: readonly EquityQuoteSignal[],
  cex: readonly CexSpreadSignal[],
  session: SessionAccountState,
): ThresholdAlert[] {
  const alerts: ThresholdAlert[] = []

  // 1. Margin utilization alert (> 75%)
  if (session.marginUtilizationPct >= 75) {
    alerts.push({
      id: `margin-high-${Math.round(session.marginUtilizationPct)}`,
      severity: 'HIGH',
      category: 'margin',
      symbol: 'MARGIN',
      bannerText: `MARGIN ${session.marginUtilizationPct.toFixed(1)}% HIGH - Tap: Move $500 Spot->Mgn`,
      recommendedAction: buildSpotToMarginAction(500, session, 'alert'),
    })
  }

  // 2. Triggered user price/spread alerts
  for (const rule of session.alerts) {
    if (rule.triggered) {
      alerts.push({
        id: `triggered-${rule.id}`,
        severity: 'HIGH',
        category: 'price_alert',
        symbol: rule.symbol,
        bannerText: `ALERT HIT ${rule.symbol}: ${rule.note}`,
        recommendedAction: {
          id: `tg-alert-${rule.id}`,
          kind: 'push_telegram_alert',
          title: `Push ${rule.symbol} Alert -> Telegram`,
          questionPrompt: `Push ${rule.symbol} trigger to Telegram?`,
          detailLine: `${rule.note} | Last: ${rule.lastValue}`,
          symbol: rule.symbol,
          messageText: `[TapeHUD G2] ALERT HIT: ${rule.symbol} (${rule.note}, last=${rule.lastValue})`,
          safetyLabel: 'TELEGRAM BRIDGE',
          source: 'alert',
        },
      })
    }
  }

  // 3. Cross-venue CEX arb / dispersion >= 10 bps
  const topArb = [...cex].sort((a, b) => b.dispersionBps - a.dispersionBps)[0]
  if (topArb && (topArb.arbBps >= 8 || topArb.dispersionBps >= 10)) {
    const hi = VENUE_META[topArb.highestMidVenue].shortCode
    const lo = VENUE_META[topArb.lowestMidVenue].shortCode
    const spreadLabel =
      topArb.arbBps > 0
        ? `ARB +${topArb.arbBps.toFixed(1)}bps`
        : `BASIS ${topArb.dispersionBps.toFixed(1)}bps`
    alerts.push({
      id: `cex-arb-${topArb.asset}`,
      severity: topArb.arbBps >= 10 || topArb.dispersionBps >= 12 ? 'HIGH' : 'WARN',
      category: 'arb',
      symbol: topArb.asset,
      bannerText: `${topArb.asset} ${spreadLabel} (${hi} vs ${lo})`,
      recommendedAction: {
        id: `tg-arb-${topArb.asset}`,
        kind: 'push_telegram_alert',
        title: `Push ${topArb.asset} Spread -> TG`,
        questionPrompt: `Send ${topArb.asset} ${spreadLabel} alert to Telegram?`,
        detailLine: `${hi} $${topArb.bestBidPrice.toLocaleString('en-US')} vs ${lo} $${topArb.bestAskPrice.toLocaleString('en-US')}`,
        symbol: topArb.asset,
        messageText: `[TapeHUD G2] ${topArb.asset} ${spreadLabel} across ${hi}/${lo} (Bid ${topArb.bestBidPrice}, Ask ${topArb.bestAskPrice})`,
        safetyLabel: 'TELEGRAM BRIDGE',
        source: 'alert',
      },
    })
  }

  // 4. Equity >= 2% move or upcoming earnings < 48h
  for (const eq of equities) {
    const movePct = eq.extendedChangePct ?? eq.regularChangePct
    if (eq.earnings && eq.earnings.hoursUntil !== null && eq.earnings.hoursUntil <= 48) {
      alerts.push({
        id: `earnings-${eq.symbol}`,
        severity: eq.earnings.hoursUntil <= 24 ? 'HIGH' : 'WARN',
        category: 'earnings',
        symbol: eq.symbol,
        bannerText: `${eq.symbol} EARNINGS ${eq.earnings.label} (${eq.earnings.timing})`,
        recommendedAction: buildSpotToMarginAction(500, session, 'alert'),
      })
    } else if (Math.abs(movePct) >= 2.0) {
      const sign = movePct >= 0 ? '+' : ''
      alerts.push({
        id: `move-${eq.symbol}`,
        severity: Math.abs(movePct) >= 4.0 ? 'HIGH' : 'WARN',
        category: 'equity',
        symbol: eq.symbol,
        bannerText: `${eq.symbol} ${sign}${movePct.toFixed(2)}% (${eq.session}) $${(eq.extendedPrice ?? eq.regularPrice).toFixed(2)}`,
        recommendedAction: {
          id: `alert-eq-${eq.symbol}`,
          kind: 'set_price_alert',
          title: `Arm ${eq.symbol} +/-2% Alert`,
          questionPrompt: `Set ${eq.symbol} price alert at +2%?`,
          detailLine: `Current $${(eq.extendedPrice ?? eq.regularPrice).toFixed(2)} -> Target $${((eq.extendedPrice ?? eq.regularPrice) * 1.02).toFixed(2)}`,
          symbol: eq.symbol,
          alertDirection: 'price_above',
          threshold: Number(((eq.extendedPrice ?? eq.regularPrice) * 1.02).toFixed(2)),
          safetyLabel: 'ALERT ENGINE',
          source: 'alert',
        },
      })
    }
  }

  return alerts.slice(0, 6)
}

export function checkRuleTriggered(
  rule: PriceAlertRule,
  equities: readonly EquityQuoteSignal[],
  cex: readonly CexSpreadSignal[],
): { triggered: boolean; lastValue: number } {
  const sym = rule.symbol.toUpperCase()
  const eq = equities.find((e) => e.symbol === sym)
  if (eq) {
    const px = eq.extendedPrice ?? eq.regularPrice
    if (rule.kind === 'price_above') return { triggered: px >= rule.threshold, lastValue: px }
    if (rule.kind === 'price_below') return { triggered: px <= rule.threshold, lastValue: px }
  }
  const cx = cex.find((c) => c.asset === sym)
  if (cx) {
    if (rule.kind === 'arb_bps_gte') {
      const val = Math.max(cx.arbBps, cx.dispersionBps)
      return { triggered: val >= rule.threshold, lastValue: val }
    }
    if (rule.kind === 'price_above') return { triggered: cx.compositeMid >= rule.threshold, lastValue: cx.compositeMid }
    if (rule.kind === 'price_below') return { triggered: cx.compositeMid <= rule.threshold, lastValue: cx.compositeMid }
  }
  return { triggered: rule.triggered, lastValue: rule.lastValue }
}

export function formatUsdPrice(price: number): string {
  if (!Number.isFinite(price)) return '$0.00'
  if (price >= 10000) return `$${price.toLocaleString('en-US', { minimumFractionDigits: 1, maximumFractionDigits: 1 })}`
  if (price >= 100) return `$${price.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
  return `$${price.toFixed(2)}`
}
