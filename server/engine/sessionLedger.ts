import {
  checkRuleTriggered,
  computeMarginMetrics,
  formatUsdPrice,
} from '../../shared/microstructure.js'
import {
  sessionWriteLabel,
  type CexSpreadSignal,
  type EquityQuoteSignal,
  type ExecutionReceipt,
  type PriceAlertRule,
  type SessionAccountState,
  type StagedAction,
} from '../../shared/types.js'
import { createInitialDemoSessionState, type IbkrGatewayProbeResult } from '../feeds/ibkr.js'

export class SessionLedgerEngine {
  private session: SessionAccountState

  constructor(initial?: SessionAccountState) {
    this.session = initial ? structuredClone(initial) : createInitialDemoSessionState()
  }

  public getSession(): SessionAccountState {
    return structuredClone(this.session)
  }

  public applyIbkrProbe(probe: IbkrGatewayProbeResult): void {
    this.session.ibkrGatewayReachable = probe.reachable
    if (!probe.reachable || !probe.accountId) {
      this.session.brokerMode = 'DEMO_SESSION'
      return
    }
    this.session.brokerMode = 'IBKR_CLIENT_PORTAL'
    this.session.accountLabel = `Local mirror (${probe.accountId})`
    if (typeof probe.cashUsd === 'number' && Number.isFinite(probe.cashUsd)) {
      this.session.spotCashUsd = Number(probe.cashUsd.toFixed(2))
    }
    if (typeof probe.netLiquidationUsd === 'number' && Number.isFinite(probe.netLiquidationUsd)) {
      this.session.marginCollateralUsd = Number(probe.netLiquidationUsd.toFixed(2))
    }
    if (typeof probe.marginUsedUsd === 'number' && Number.isFinite(probe.marginUsedUsd)) {
      this.session.marginRequirementUsd = Number(probe.marginUsedUsd.toFixed(2))
    }
    if (probe.positions && probe.positions.length > 0) {
      this.session.positions = probe.positions
    }
    this.recomputeMetrics()
  }

  public markToMarket(
    equities: readonly EquityQuoteSignal[],
    cex: readonly CexSpreadSignal[],
  ): void {
    const eqMap = new Map(equities.map((e) => [e.symbol, e]))
    const cexMap = new Map(cex.map((c) => [c.asset, c]))

    for (const pos of this.session.positions) {
      const eq = eqMap.get(pos.symbol as EquityQuoteSignal['symbol'])
      if (eq) {
        const px = eq.extendedPrice ?? eq.regularPrice
        if (px > 0) pos.markPrice = px
      } else {
        const cx = cexMap.get(pos.symbol as CexSpreadSignal['asset'])
        if (cx && cx.compositeMid > 0) {
          pos.markPrice = cx.compositeMid
        }
      }
      const dir = pos.side === 'LONG' ? 1 : -1
      pos.notionalUsd = Number((pos.qty * pos.markPrice).toFixed(2))
      pos.unrealizedPnlUsd = Number(((pos.markPrice - pos.entryPrice) * pos.qty * dir).toFixed(2))
      pos.unrealizedPnlPct =
        pos.entryPrice > 0
          ? Number((((pos.markPrice - pos.entryPrice) / pos.entryPrice) * 100 * dir).toFixed(2))
          : 0
    }

    for (const rule of this.session.alerts) {
      const res = checkRuleTriggered(rule, equities, cex)
      rule.triggered = res.triggered
      rule.lastValue = res.lastValue
    }

    this.recomputeMetrics()
  }

  private recomputeMetrics(): void {
    const unrealized = Number(
      this.session.positions.reduce((acc, p) => acc + p.unrealizedPnlUsd, 0).toFixed(2),
    )
    this.session.sessionUnrealizedPnlUsd = unrealized
    this.session.netSessionPnlUsd = Number(
      (this.session.sessionRealizedPnlUsd + unrealized).toFixed(2),
    )
    const metrics = computeMarginMetrics(
      this.session.marginCollateralUsd,
      this.session.marginRequirementUsd,
      unrealized,
    )
    this.session.marginUtilizationPct = metrics.marginUtilizationPct
    this.session.excessLiquidityUsd = metrics.excessLiquidityUsd
  }

  public executeAction(
    action: StagedAction,
    equities: readonly EquityQuoteSignal[],
    cex: readonly CexSpreadSignal[],
  ): { ok: true; receipt: ExecutionReceipt } | { ok: false; error: string } {
    const venueMode: ExecutionReceipt['venueMode'] = sessionWriteLabel(this.session.brokerMode)
    const now = new Date().toISOString()

    if (action.kind === 'transfer_spot_to_margin') {
      const amount = Math.round(action.amountUsd ?? 500)
      if (!Number.isFinite(amount) || amount <= 0) {
        return { ok: false, error: 'Transfer amount must be positive.' }
      }
      if (amount > this.session.spotCashUsd) {
        return {
          ok: false,
          error: `Insufficient Spot cash ($${this.session.spotCashUsd.toFixed(0)} available).`,
        }
      }
      const prevUtil = this.session.marginUtilizationPct
      this.session.spotCashUsd = Number((this.session.spotCashUsd - amount).toFixed(2))
      this.session.marginCollateralUsd = Number(
        (this.session.marginCollateralUsd + amount).toFixed(2),
      )
      this.recomputeMetrics()
      const receipt: ExecutionReceipt = {
        id: `rcpt-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        actionKind: action.kind,
        title: `Moved $${amount.toLocaleString('en-US')} Spot -> Margin`,
        detail: `Util ${prevUtil.toFixed(1)}% -> ${this.session.marginUtilizationPct.toFixed(1)}% | Spot $${this.session.spotCashUsd.toLocaleString('en-US')}`,
        venueMode,
        timestamp: now,
      }
      this.pushReceipt(receipt)
      return { ok: true, receipt }
    }

    if (action.kind === 'transfer_margin_to_spot') {
      const amount = Math.round(action.amountUsd ?? 500)
      if (!Number.isFinite(amount) || amount <= 0) {
        return { ok: false, error: 'Transfer amount must be positive.' }
      }
      if (amount > Math.max(0, this.session.excessLiquidityUsd)) {
        return {
          ok: false,
          error: `Transfer exceeds excess margin liquidity ($${this.session.excessLiquidityUsd.toFixed(0)}).`,
        }
      }
      const prevUtil = this.session.marginUtilizationPct
      this.session.marginCollateralUsd = Number(
        (this.session.marginCollateralUsd - amount).toFixed(2),
      )
      this.session.spotCashUsd = Number((this.session.spotCashUsd + amount).toFixed(2))
      this.recomputeMetrics()
      const receipt: ExecutionReceipt = {
        id: `rcpt-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        actionKind: action.kind,
        title: `Moved $${amount.toLocaleString('en-US')} Margin -> Spot`,
        detail: `Util ${prevUtil.toFixed(1)}% -> ${this.session.marginUtilizationPct.toFixed(1)}% | Spot $${this.session.spotCashUsd.toLocaleString('en-US')}`,
        venueMode,
        timestamp: now,
      }
      this.pushReceipt(receipt)
      return { ok: true, receipt }
    }

    if (action.kind === 'set_price_alert') {
      const symbol = (action.symbol ?? 'NVDA').toUpperCase()
      const kind = action.alertDirection ?? 'price_above'
      const threshold = Number(action.threshold ?? 0)
      if (!Number.isFinite(threshold) || threshold <= 0) {
        return { ok: false, error: 'Invalid alert threshold.' }
      }
      const rule: PriceAlertRule = {
        id: `alert-${symbol.toLowerCase()}-${Date.now()}`,
        symbol,
        kind,
        threshold,
        triggered: false,
        lastValue: threshold,
        createdAt: now,
        note:
          kind === 'arb_bps_gte'
            ? `${symbol} arb >= ${threshold.toFixed(1)} bps`
            : `${symbol} ${kind === 'price_above' ? '>=' : '<='} ${formatUsdPrice(threshold)}`,
      }
      const evalRes = checkRuleTriggered(rule, equities, cex)
      rule.triggered = evalRes.triggered
      rule.lastValue = evalRes.lastValue
      this.session.alerts.unshift(rule)
      this.session.alerts = this.session.alerts.slice(0, 12)
      const receipt: ExecutionReceipt = {
        id: `rcpt-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        actionKind: action.kind,
        title: `Armed Alert: ${rule.note}`,
        detail: rule.triggered ? 'Condition already met!' : `Live watch active (${this.session.alerts.length} total)`,
        venueMode,
        timestamp: now,
      }
      this.pushReceipt(receipt)
      return { ok: true, receipt }
    }

    if (action.kind === 'clear_alerts') {
      const cleared = this.session.alerts.length
      this.session.alerts = []
      const receipt: ExecutionReceipt = {
        id: `rcpt-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        actionKind: action.kind,
        title: `Cleared ${cleared} Active Alert${cleared === 1 ? '' : 's'}`,
        detail: 'Alert watch buffer reset cleanly.',
        venueMode,
        timestamp: now,
      }
      this.pushReceipt(receipt)
      return { ok: true, receipt }
    }

    if (action.kind === 'trim_position') {
      const sym = action.symbol?.toUpperCase()
      const idx = this.session.positions.findIndex(
        (p) => (action.positionId && p.id === action.positionId) || (sym && p.symbol === sym),
      )
      const target = idx >= 0 ? this.session.positions[idx] : this.session.positions[0]
      if (!target) {
        return { ok: false, error: 'No open position available to trim.' }
      }
      const pct = Math.max(10, Math.min(100, action.pct ?? 50))
      const ratio = pct / 100
      const realized = Number((target.unrealizedPnlUsd * ratio).toFixed(2))
      const releasedMargin = Number((target.notionalUsd * ratio * 0.35).toFixed(2))
      this.session.sessionRealizedPnlUsd = Number(
        (this.session.sessionRealizedPnlUsd + realized).toFixed(2),
      )
      this.session.marginRequirementUsd = Math.max(
        500,
        Number((this.session.marginRequirementUsd - releasedMargin).toFixed(2)),
      )
      if (pct >= 99) {
        this.session.positions = this.session.positions.filter((p) => p.id !== target.id)
      } else {
        target.qty = Number((target.qty * (1 - ratio)).toFixed(4))
        target.notionalUsd = Number((target.qty * target.markPrice).toFixed(2))
        target.unrealizedPnlUsd = Number((target.unrealizedPnlUsd * (1 - ratio)).toFixed(2))
      }
      this.recomputeMetrics()
      const receipt: ExecutionReceipt = {
        id: `rcpt-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        actionKind: action.kind,
        title: `Trimmed ${pct}% ${target.symbol}`,
        detail: `Realized ${realized >= 0 ? '+' : ''}$${realized.toFixed(2)} | Util ${this.session.marginUtilizationPct.toFixed(1)}%`,
        venueMode,
        timestamp: now,
      }
      this.pushReceipt(receipt)
      return { ok: true, receipt }
    }

    if (action.kind === 'flatten_hedge') {
      const hedgeIdx = this.session.positions.findIndex((p) => p.isHedge || p.side === 'SHORT')
      const target = hedgeIdx >= 0 ? this.session.positions[hedgeIdx] : this.session.positions.at(-1)
      if (!target) {
        return { ok: false, error: 'No active hedge position to flatten.' }
      }
      this.session.sessionRealizedPnlUsd = Number(
        (this.session.sessionRealizedPnlUsd + target.unrealizedPnlUsd).toFixed(2),
      )
      this.session.marginRequirementUsd = Math.max(
        500,
        Number((this.session.marginRequirementUsd - target.notionalUsd * 0.3).toFixed(2)),
      )
      this.session.positions = this.session.positions.filter((p) => p.id !== target.id)
      this.recomputeMetrics()
      const receipt: ExecutionReceipt = {
        id: `rcpt-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        actionKind: action.kind,
        title: `Flattened ${target.symbol} ${target.side} Hedge`,
        detail: `Booked ${target.unrealizedPnlUsd >= 0 ? '+' : ''}$${target.unrealizedPnlUsd.toFixed(2)} | Util ${this.session.marginUtilizationPct.toFixed(1)}%`,
        venueMode,
        timestamp: now,
      }
      this.pushReceipt(receipt)
      return { ok: true, receipt }
    }

    return { ok: false, error: `Unsupported ledger action: ${action.kind}` }
  }

  public recordTelegramReceipt(
    actionKind: 'push_telegram_digest' | 'push_telegram_alert',
    title: string,
    detail: string,
    deliveredVia: 'telegram_bot_api' | 'local_alert_desk',
  ): ExecutionReceipt {
    const receipt: ExecutionReceipt = {
      id: `rcpt-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      actionKind,
      title,
      detail,
      venueMode: deliveredVia === 'telegram_bot_api' ? 'LIVE TG BOT' : 'LOCAL TG DESK',
      timestamp: new Date().toISOString(),
    }
    this.pushReceipt(receipt)
    return receipt
  }

  private pushReceipt(receipt: ExecutionReceipt): void {
    this.session.receipts.unshift(receipt)
    this.session.receipts = this.session.receipts.slice(0, 15)
  }
}
