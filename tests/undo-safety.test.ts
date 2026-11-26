import { OsEventTypeList, type EvenHubEvent } from '@evenrealities/even_hub_sdk'
import { describe, expect, it, vi } from 'vitest'
import { SessionLedgerEngine } from '../server/engine/sessionLedger.js'
import { createInitialDemoSessionState } from '../server/feeds/ibkr.js'
import { TelegramAlertBridge } from '../server/telegram/bridge.js'
import { buildSpotToMarginAction } from '../shared/microstructure.js'
import { VERIFIED_CEX_FALLBACK, VERIFIED_EQUITIES_SNAPSHOT } from '../shared/snapshotData.js'
import type { StagedAction, TapeStateSnapshot } from '../shared/types.js'
import { TapeHudController } from '../src/hud/controller.js'
import { normalizeEvenHubEvent } from '../src/hud/events.js'

function makeSnapshot(ledger: SessionLedgerEngine): TapeStateSnapshot {
  return {
    version: '1.0.0',
    generatedAt: new Date().toISOString(),
    equities: VERIFIED_EQUITIES_SNAPSHOT,
    cex: VERIFIED_CEX_FALLBACK,
    session: ledger.getSession(),
    telegram: new TelegramAlertBridge().getState(),
    activeAlerts: [],
    health: {
      equities: { status: 'snapshot', count: 7, updatedAt: null },
      cex: { status: 'live', venuesOnline: 4, updatedAt: null },
      ibkr: { status: 'demo_fallback', url: 'https://127.0.0.1:5000/v1/api' },
      telegram: { mode: 'local_desk', deliveredCount: 0 },
      voice: { sttProvider: 'local_command' },
    },
  }
}

describe('Commit-locked 2.0s Undo Ring, Ledger Safety & EvenHub Protobuf CLICK_EVENT', () => {
  it('resolves omitted protobuf CLICK_EVENT=0 strictly inside present envelopes', () => {
    expect(normalizeEvenHubEvent({} as EvenHubEvent)).toEqual({ kind: 'ignore' })
    expect(normalizeEvenHubEvent({ sysEvent: {} } as unknown as EvenHubEvent)).toEqual({
      kind: 'click',
    })
    expect(normalizeEvenHubEvent({ textEvent: {} } as unknown as EvenHubEvent)).toEqual({
      kind: 'click',
    })
    expect(
      normalizeEvenHubEvent({
        audioEvent: { audioPcm: new Uint8Array([1, 2, 3, 4]) },
      } as unknown as EvenHubEvent).kind,
    ).toBe('audio_pcm')
    expect(
      normalizeEvenHubEvent({
        textEvent: { eventType: OsEventTypeList.DOUBLE_CLICK_EVENT },
      } as unknown as EvenHubEvent),
    ).toEqual({ kind: 'double_click' })
    expect(
      normalizeEvenHubEvent({
        menuItemClickEvent: { itemID: 6 },
      } as unknown as EvenHubEvent),
    ).toEqual({ kind: 'menu_item', itemID: 6 })
  })

  it('cancels an armed Spot->Margin transfer on second tap with ZERO writes even after timer window', async () => {
    vi.useFakeTimers()
    try {
      const ledger = new SessionLedgerEngine(createInitialDemoSessionState())
      const execSpy = vi.fn(async (action: StagedAction) => {
        const res = ledger.executeAction(action, VERIFIED_EQUITIES_SNAPSHOT, VERIFIED_CEX_FALLBACK)
        return {
          ok: res.ok,
          receipt: res.ok ? res.receipt : undefined,
          error: res.ok ? undefined : res.error,
          state: makeSnapshot(ledger),
        }
      })

      const ctrl = new TapeHudController(null, makeSnapshot(ledger), {
        undoWindowMs: 2000,
        executeActionFn: execSpy,
      })
      await ctrl.mount()

      const action = buildSpotToMarginAction(500, ctrl.getState().session, 'tap')
      ctrl.stageActionOnConfirmGate(action)
      expect(ctrl.getModel().screen).toBe('confirm')
      expect(ctrl.getModel().confirmArmed).toBe(false)

      // Tap #1 arms 2.0s countdown
      await ctrl.simulateGesture({ kind: 'click' })
      expect(ctrl.getModel().confirmArmed).toBe(true)
      expect(execSpy).not.toHaveBeenCalled()

      // Advance 700ms into countdown, then Tap #2 cancels immediately!
      await vi.advanceTimersByTimeAsync(700)
      await ctrl.simulateGesture({ kind: 'click' })
      expect(ctrl.getModel().confirmArmed).toBe(false)
      expect(ctrl.getModel().screen).toBe('feed')

      // Advance past original 2.0s deadline -> commitId guard ensures 0 writes!
      await vi.advanceTimersByTimeAsync(3000)
      expect(execSpy).not.toHaveBeenCalled()
      expect(ctrl.getState().session.spotCashUsd).toBe(14500)
      expect(ctrl.getState().session.marginCollateralUsd).toBe(9200)
      ctrl.destroy()
    } finally {
      vi.useRealTimers()
    }
  })

  it('commits Spot->Margin $500 exactly once after uninterrupted 2.0s countdown', async () => {
    vi.useFakeTimers()
    try {
      const ledger = new SessionLedgerEngine(createInitialDemoSessionState())
      const execSpy = vi.fn(async (action: StagedAction) => {
        const res = ledger.executeAction(action, VERIFIED_EQUITIES_SNAPSHOT, VERIFIED_CEX_FALLBACK)
        return {
          ok: res.ok,
          receipt: res.ok ? res.receipt : undefined,
          error: res.ok ? undefined : res.error,
          state: makeSnapshot(ledger),
        }
      })

      const ctrl = new TapeHudController(null, makeSnapshot(ledger), {
        undoWindowMs: 2000,
        executeActionFn: execSpy,
      })
      await ctrl.mount()

      const action = buildSpotToMarginAction(500, ctrl.getState().session, 'tap')
      ctrl.stageActionOnConfirmGate(action)

      // Arm 2.0s countdown
      await ctrl.simulateGesture({ kind: 'click' })
      expect(ctrl.getModel().confirmArmed).toBe(true)

      // Let full 2.0s elapse
      await vi.advanceTimersByTimeAsync(2100)
      expect(execSpy).toHaveBeenCalledTimes(1)
      expect(ctrl.getState().session.spotCashUsd).toBe(14000)
      expect(ctrl.getState().session.marginCollateralUsd).toBe(9700)
      expect(ctrl.getState().session.receipts.length).toBe(1)
      expect(ctrl.getModel().screen).toBe('feed')
      ctrl.destroy()
    } finally {
      vi.useRealTimers()
    }
  })

  it('prevents overdraft transfers in SessionLedgerEngine', () => {
    const ledger = new SessionLedgerEngine(createInitialDemoSessionState())
    const badSpot = ledger.executeAction(
      {
        id: 'over-spot',
        kind: 'transfer_spot_to_margin',
        title: 'Overdraft Spot',
        questionPrompt: 'Move $99999?',
        detailLine: 'Test',
        amountUsd: 99999,
        safetyLabel: 'DEMO',
        source: 'tap',
      },
      VERIFIED_EQUITIES_SNAPSHOT,
      VERIFIED_CEX_FALLBACK,
    )
    expect(badSpot.ok).toBe(false)

    const badMargin = ledger.executeAction(
      {
        id: 'over-margin',
        kind: 'transfer_margin_to_spot',
        title: 'Overdraft Margin',
        questionPrompt: 'Move $50000?',
        detailLine: 'Test',
        amountUsd: 50000,
        safetyLabel: 'DEMO',
        source: 'tap',
      },
      VERIFIED_EQUITIES_SNAPSHOT,
      VERIFIED_CEX_FALLBACK,
    )
    expect(badMargin.ok).toBe(false)
  })
})
