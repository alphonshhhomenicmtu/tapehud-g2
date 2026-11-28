import { computeMarginMetrics } from '../../shared/microstructure.js'
import type { SessionAccountState, SessionPosition } from '../../shared/types.js'

export interface IbkrGatewayProbeResult {
  reachable: boolean
  url: string
  accountId: string | null
  netLiquidationUsd?: number
  marginUsedUsd?: number
  cashUsd?: number
  positions?: SessionPosition[]
}

/**
 * Optional Interactive Brokers Client Portal read probe.
 * Calls the gateway only when IBKR_GATEWAY_URL is set. Session writes stay on the
 * local ledger and are labeled LOCAL MIRROR. They are not sent as gateway orders.
 * An unset env var returns unreachable and the HUD stays on DEMO SESSION.
 */
function readEnv(key: string): string | undefined {
  return typeof process !== 'undefined' && process.env ? process.env[key]?.trim() : undefined
}

export async function probeIbkrClientPortal(): Promise<IbkrGatewayProbeResult> {
  const rawUrl = readEnv('IBKR_GATEWAY_URL') || 'https://127.0.0.1:5000/v1/api'
  const explicit = Boolean(readEnv('IBKR_GATEWAY_URL'))
  if (!explicit) {
    return { reachable: false, url: rawUrl, accountId: null }
  }

  try {
    const statusRes = await fetch(`${rawUrl}/iserver/auth/status`, {
      signal: AbortSignal.timeout(2200),
    })
    if (!statusRes.ok) {
      return { reachable: false, url: rawUrl, accountId: null }
    }
    const authJson = (await statusRes.json()) as { authenticated?: boolean }
    if (!authJson.authenticated) {
      return { reachable: false, url: rawUrl, accountId: null }
    }

    const acctRes = await fetch(`${rawUrl}/portfolio/accounts`, {
      signal: AbortSignal.timeout(2500),
    })
    const accounts = acctRes.ok
      ? ((await acctRes.json()) as Array<{ accountId?: string; id?: string }>)
      : []
    const accountId =
      readEnv('IBKR_ACCOUNT_ID') || accounts[0]?.accountId || accounts[0]?.id || null
    if (!accountId) {
      return { reachable: true, url: rawUrl, accountId: null }
    }

    const [summaryRes, posRes] = await Promise.all([
      fetch(`${rawUrl}/portfolio/${accountId}/summary`, { signal: AbortSignal.timeout(2500) }),
      fetch(`${rawUrl}/portfolio/${accountId}/positions/0`, { signal: AbortSignal.timeout(2500) }),
    ])

    let netLiquidationUsd: number | undefined
    let marginUsedUsd: number | undefined
    let cashUsd: number | undefined
    if (summaryRes.ok) {
      const summary = (await summaryRes.json()) as Record<string, { amount?: number }>
      netLiquidationUsd = summary.netliquidation?.amount
      marginUsedUsd = summary.initmarginreq?.amount ?? summary.maintmarginreq?.amount
      cashUsd = summary.totalcashvalue?.amount
    }

    const positions: SessionPosition[] = []
    if (posRes.ok) {
      const rawPos = (await posRes.json()) as Array<{
        conid?: number
        contractDesc?: string
        position?: number
        avgPrice?: number
        mktPrice?: number
        mktValue?: number
        unrealizedPnl?: number
      }>
      for (const row of rawPos.slice(0, 6)) {
        const qty = Number(row.position ?? 0)
        if (!Number.isFinite(qty) || qty === 0) continue
        const entry = Number(row.avgPrice ?? 0)
        const mark = Number(row.mktPrice ?? entry)
        const notional = Math.abs(Number(row.mktValue ?? qty * mark))
        const pnl = Number(row.unrealizedPnl ?? (mark - entry) * qty)
        const pct = entry > 0 ? ((mark - entry) / entry) * 100 * (qty > 0 ? 1 : -1) : 0
        positions.push({
          id: `ibkr-${row.conid ?? row.contractDesc ?? positions.length}`,
          symbol: String(row.contractDesc ?? 'STK').split(' ')[0],
          venue: 'IBKR Paper',
          assetClass: 'EQUITY',
          side: qty > 0 ? 'LONG' : 'SHORT',
          qty: Math.abs(qty),
          entryPrice: Number(entry.toFixed(2)),
          markPrice: Number(mark.toFixed(2)),
          notionalUsd: Number(notional.toFixed(2)),
          unrealizedPnlUsd: Number(pnl.toFixed(2)),
          unrealizedPnlPct: Number(pct.toFixed(2)),
        })
      }
    }

    return {
      reachable: true,
      url: rawUrl,
      accountId,
      netLiquidationUsd,
      marginUsedUsd,
      cashUsd,
      positions,
    }
  } catch {
    return { reachable: false, url: rawUrl, accountId: null }
  }
}

export function createInitialDemoSessionState(): SessionAccountState {
  const spotCashUsd = 14500
  const marginCollateralUsd = 9200
  const marginRequirementUsd = 7380
  const positions: SessionPosition[] = [
    {
      id: 'pos-nvda-long',
      symbol: 'NVDA',
      venue: 'IBKR Paper',
      assetClass: 'EQUITY',
      side: 'LONG',
      qty: 40,
      entryPrice: 145.6,
      markPrice: 149.3,
      notionalUsd: 5972,
      unrealizedPnlUsd: 148,
      unrealizedPnlPct: 2.54,
    },
    {
      id: 'pos-coin-long',
      symbol: 'COIN',
      venue: 'IBKR Paper',
      assetClass: 'EQUITY',
      side: 'LONG',
      qty: 35,
      entryPrice: 101.2,
      markPrice: 103.72,
      notionalUsd: 3630.2,
      unrealizedPnlUsd: 88.2,
      unrealizedPnlPct: 2.49,
    },
    {
      id: 'pos-btc-hedge',
      symbol: 'BTC',
      venue: 'Binance Testnet',
      assetClass: 'CRYPTO',
      side: 'SHORT',
      qty: 0.08,
      entryPrice: 60610,
      markPrice: 60505,
      notionalUsd: 4840.4,
      unrealizedPnlUsd: 8.4,
      unrealizedPnlPct: 0.17,
      isHedge: true,
    },
  ]

  const sessionUnrealizedPnlUsd = Number(
    positions.reduce((acc, p) => acc + p.unrealizedPnlUsd, 0).toFixed(2),
  )
  const sessionRealizedPnlUsd = 312.5
  const metrics = computeMarginMetrics(
    marginCollateralUsd,
    marginRequirementUsd,
    sessionUnrealizedPnlUsd,
  )

  return {
    brokerMode: 'DEMO_SESSION',
    accountLabel: 'IBKR Paper + CEX Demo',
    ibkrGatewayReachable: false,
    spotCashUsd,
    marginCollateralUsd,
    marginRequirementUsd,
    marginUtilizationPct: metrics.marginUtilizationPct,
    excessLiquidityUsd: metrics.excessLiquidityUsd,
    sessionRealizedPnlUsd,
    sessionUnrealizedPnlUsd,
    netSessionPnlUsd: Number((sessionRealizedPnlUsd + sessionUnrealizedPnlUsd).toFixed(2)),
    positions,
    alerts: [
      {
        id: 'alert-nvda-152',
        symbol: 'NVDA',
        kind: 'price_above',
        threshold: 152.0,
        triggered: false,
        lastValue: 149.3,
        createdAt: new Date().toISOString(),
        note: 'NVDA >= $152',
      },
      {
        id: 'alert-btc-arb-12',
        symbol: 'BTC',
        kind: 'arb_bps_gte',
        threshold: 12.0,
        triggered: true,
        lastValue: 14.0,
        createdAt: new Date().toISOString(),
        note: 'BTC Arb >= 12bps',
      },
    ],
    receipts: [],
  }
}
