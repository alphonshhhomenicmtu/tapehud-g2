import { describe, expect, it } from 'vitest'
import { createInitialDemoSessionState } from '../server/feeds/ibkr.js'
import { TelegramAlertBridge } from '../server/telegram/bridge.js'
import { buildSpotToMarginAction, evaluateThresholdAlerts } from '../shared/microstructure.js'
import { VERIFIED_CEX_FALLBACK, VERIFIED_EQUITIES_SNAPSHOT } from '../shared/snapshotData.js'
import type { TapeStateSnapshot } from '../shared/types.js'
import {
  buildHudPage,
  G2_CANVAS_H,
  G2_CANVAS_W,
  MAX_TEXT_CONTAINER_BYTES,
  type BuiltHudPage,
  type HudRenderModel,
} from '../src/hud/layout.js'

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

const encoder = new TextEncoder()

function assertValidG2Page(page: BuiltHudPage): void {
  expect(page.menuObject.menuItems?.length ?? 0).toBeLessThanOrEqual(10)

  for (const slot of page.slots) {
    expect(encoder.encode(slot.content).byteLength).toBeLessThanOrEqual(MAX_TEXT_CONTAINER_BYTES)
    expect(slot.textColor).toBeGreaterThanOrEqual(0)
    expect(slot.textColor).toBeLessThanOrEqual(4)
    expect(slot.xPosition).toBeGreaterThanOrEqual(0)
    expect(slot.yPosition).toBeGreaterThanOrEqual(0)
    expect(slot.xPosition + slot.width).toBeLessThanOrEqual(G2_CANVAS_W)
    expect(slot.yPosition + slot.height).toBeLessThanOrEqual(G2_CANVAS_H)

    // Verify 0 unsupported glyphs and 0 CJK characters
    for (const ch of slot.content) {
      const code = ch.charCodeAt(0)
      const ok = ch === '\n' || (code >= 0x20 && code <= 0x7e) || ALLOWED_NON_ASCII.has(ch)
      expect(ok, `Disallowed LVGL char "${ch}" (U+${code.toString(16)}) in ${slot.containerName}`).toBe(true)
    }
  }

  for (const img of page.imageSlots) {
    expect(img.width).toBeGreaterThanOrEqual(20)
    expect(img.width).toBeLessThanOrEqual(288)
    expect(img.height).toBeGreaterThanOrEqual(20)
    expect(img.height).toBeLessThanOrEqual(144)
    expect(img.xPosition + img.width).toBeLessThanOrEqual(G2_CANVAS_W)
    expect(img.yPosition + img.height).toBeLessThanOrEqual(G2_CANVAS_H)
    // Verify valid PNG magic bytes
    expect(Array.from(img.pngBytes.subarray(0, 8))).toEqual([137, 80, 78, 71, 13, 10, 26, 10])
  }
}

describe('Even G2 576x288 HUD layout invariants, PNG raster tiles & LVGL glyph safety', () => {
  const session = createInitialDemoSessionState()
  const telegram = new TelegramAlertBridge().getState()
  const activeAlerts = evaluateThresholdAlerts(
    VERIFIED_EQUITIES_SNAPSHOT,
    VERIFIED_CEX_FALLBACK,
    session,
  )

  const state: TapeStateSnapshot = {
    version: '1.0.0',
    generatedAt: new Date().toISOString(),
    equities: VERIFIED_EQUITIES_SNAPSHOT,
    cex: VERIFIED_CEX_FALLBACK,
    session,
    telegram,
    activeAlerts,
    health: {
      equities: { status: 'live', count: 7, updatedAt: null },
      cex: { status: 'live', venuesOnline: 4, updatedAt: null },
      ibkr: { status: 'demo_fallback', url: 'https://127.0.0.1:5000/v1/api' },
      telegram: { mode: 'local_desk', deliveredCount: 0 },
      voice: { sttProvider: 'local_command' },
    },
  }

  const baseModel: HudRenderModel = {
    screen: 'feed',
    channel: 'all',
    borderlessOptics: true,
    transferSizeUsd: 500,
    state,
    cards: [
      VERIFIED_EQUITIES_SNAPSHOT[0],
      VERIFIED_CEX_FALLBACK[0],
      { kind: 'margin_summary', id: 'margin-session', account: session },
      { kind: 'telegram_bridge', id: 'telegram-alerts', telegram, alerts: session.alerts },
    ],
    cardIndex: 0,
    actions: [buildSpotToMarginAction(500, session, 'tap')],
    actionIndex: 0,
    stagedAction: buildSpotToMarginAction(500, session, 'tap'),
    confirmSelection: 'yes',
    confirmPhase: 'idle',
    confirmArmed: false,
    confirmRemainingMs: 2000,
    confirmTotalMs: 2000,
    voiceActive: true,
    voiceStatusLine: 'Listening on Even G2 16 kHz mic array...',
    voiceDurationMs: 1200,
    voiceLevel: 0.65,
    voiceTick: 4,
    activeAlert: activeAlerts[0] ?? null,
    toast: null,
  }

  it('validates all 4 feed views (Equities, 4-CEX L2, Margin Gauge, Alerts/TG)', () => {
    for (let idx = 0; idx < 4; idx += 1) {
      const page = buildHudPage({ ...baseModel, screen: 'feed', cardIndex: idx })
      assertValidG2Page(page)
      if (idx < 3) {
        expect(page.imageSlots.length).toBe(2)
      }
    }
  })

  it('validates Actions, Confirm Gate (idle + armed 2.0s Undo Ring), and Voice Deck', () => {
    assertValidG2Page(buildHudPage({ ...baseModel, screen: 'actions' }))
    const idleConfirm = buildHudPage({ ...baseModel, screen: 'confirm', confirmArmed: false })
    assertValidG2Page(idleConfirm)
    expect(idleConfirm.imageSlots.length).toBe(1)

    const armedConfirm = buildHudPage({
      ...baseModel,
      screen: 'confirm',
      confirmPhase: 'armed',
      confirmArmed: true,
      confirmRemainingMs: 1300,
    })
    assertValidG2Page(armedConfirm)
    expect(armedConfirm.imageSlots[0].fingerprint).not.toBe(idleConfirm.imageSlots[0].fingerprint)

    assertValidG2Page(buildHudPage({ ...baseModel, screen: 'voice' }))
  })
})
