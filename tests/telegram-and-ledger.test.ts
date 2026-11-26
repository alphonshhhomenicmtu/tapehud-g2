import { describe, expect, it } from 'vitest'
import { SessionLedgerEngine } from '../server/engine/sessionLedger.js'
import { createInitialDemoSessionState } from '../server/feeds/ibkr.js'
import {
  extractLinkedSymbol,
  extractSuggestedTransferUsd,
  TelegramAlertBridge,
} from '../server/telegram/bridge.js'
import { VERIFIED_CEX_FALLBACK, VERIFIED_EQUITIES_SNAPSHOT } from '../shared/snapshotData.js'

describe('Telegram Alert Bridge & Session Ledger Workflows', () => {
  it('extracts equity/crypto symbols and suggested spot->margin amounts from Telegram alerts', () => {
    expect(extractLinkedSymbol('NVDA earnings T-18h, watch breakout')).toBe('NVDA')
    expect(extractLinkedSymbol('BTC basis widened to 14 bps across OKX/CB')).toBe('BTC')
    expect(extractLinkedSymbol('General macro headline')).toBeNull()

    expect(extractSuggestedTransferUsd('Move $500 spot to margin before bell')).toBe(500)
    expect(extractSuggestedTransferUsd('Transfer 1250 from spot -> margin now')).toBe(1250)
    expect(extractSuggestedTransferUsd('No transfer suggested')).toBeNull()
  })

  it('ingests inbound desk messages and delivers outbound alerts cleanly in Local Alert Desk mode', async () => {
    const bridge = new TelegramAlertBridge()
    const inbound = bridge.ingestInbound(
      'Risk Desk',
      'TapeHUD Session Alerts',
      'COIN vol spiking — move $500 spot to margin?',
    )
    expect(inbound.linkedSymbol).toBe('COIN')
    expect(inbound.suggestedTransferUsd).toBe(500)

    const out = await bridge.sendOutboundAlert('[TapeHUD G2] Margin safe at 73.7% after $500 top-up.')
    expect(out.deliveredVia).toBe('local_alert_desk')
    expect(bridge.getState().deliveredCount).toBe(1)
    expect(bridge.getState().messages[0].direction).toBe('outbound')
  })

  it('arms and clears price/arb alerts cleanly in SessionLedgerEngine', () => {
    const ledger = new SessionLedgerEngine(createInitialDemoSessionState())
    const initialCount = ledger.getSession().alerts.length

    const setRes = ledger.executeAction(
      {
        id: 'arm-tsla',
        kind: 'set_price_alert',
        title: 'Alert TSLA >= $400',
        questionPrompt: 'Arm TSLA alert?',
        detailLine: 'Test',
        symbol: 'TSLA',
        alertDirection: 'price_above',
        threshold: 400,
        safetyLabel: 'ALERT ENGINE',
        source: 'tap',
      },
      VERIFIED_EQUITIES_SNAPSHOT,
      VERIFIED_CEX_FALLBACK,
    )
    expect(setRes.ok).toBe(true)
    expect(ledger.getSession().alerts.length).toBe(initialCount + 1)

    const clearRes = ledger.executeAction(
      {
        id: 'clr-all',
        kind: 'clear_alerts',
        title: 'Clear alerts',
        questionPrompt: 'Clear all?',
        detailLine: 'Test',
        safetyLabel: 'ALERT ENGINE',
        source: 'voice',
      },
      VERIFIED_EQUITIES_SNAPSHOT,
      VERIFIED_CEX_FALLBACK,
    )
    expect(clearRes.ok).toBe(true)
    expect(ledger.getSession().alerts.length).toBe(0)
  })

  it('trims 50% winner and flattens session hedge while lowering margin requirement', () => {
    const ledger = new SessionLedgerEngine(createInitialDemoSessionState())
    const beforeReq = ledger.getSession().marginRequirementUsd

    const trimRes = ledger.executeAction(
      {
        id: 'trim-nvda',
        kind: 'trim_position',
        title: 'Trim 50% NVDA',
        questionPrompt: 'Trim 50% NVDA?',
        detailLine: 'Test',
        symbol: 'NVDA',
        pct: 50,
        safetyLabel: 'DEMO SESSION',
        source: 'tap',
      },
      VERIFIED_EQUITIES_SNAPSHOT,
      VERIFIED_CEX_FALLBACK,
    )
    expect(trimRes.ok).toBe(true)
    const nvdaAfter = ledger.getSession().positions.find((p) => p.symbol === 'NVDA')
    expect(nvdaAfter?.qty).toBe(20)
    expect(ledger.getSession().marginRequirementUsd).toBeLessThan(beforeReq)

    const flatRes = ledger.executeAction(
      {
        id: 'flat-hedge',
        kind: 'flatten_hedge',
        title: 'Flatten BTC hedge',
        questionPrompt: 'Flatten hedge?',
        detailLine: 'Test',
        safetyLabel: 'DEMO SESSION',
        source: 'tap',
      },
      VERIFIED_EQUITIES_SNAPSHOT,
      VERIFIED_CEX_FALLBACK,
    )
    expect(flatRes.ok).toBe(true)
    expect(ledger.getSession().positions.some((p) => p.isHedge)).toBe(false)
  })

  it('supports reverse Margin -> Spot transfers within excess liquidity bounds', () => {
    const ledger = new SessionLedgerEngine(createInitialDemoSessionState())
    const beforeSpot = ledger.getSession().spotCashUsd
    const res = ledger.executeAction(
      {
        id: 'm2s-500',
        kind: 'transfer_margin_to_spot',
        title: 'Move $500 Margin -> Spot',
        questionPrompt: 'Return $500?',
        detailLine: 'Test',
        amountUsd: 500,
        safetyLabel: 'DEMO SESSION',
        source: 'tap',
      },
      VERIFIED_EQUITIES_SNAPSHOT,
      VERIFIED_CEX_FALLBACK,
    )
    expect(res.ok).toBe(true)
    expect(ledger.getSession().spotCashUsd).toBe(beforeSpot + 500)
  })
})
