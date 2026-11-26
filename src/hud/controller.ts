import {
  AudioInputSource,
  ImageRawDataUpdate,
  TextContainerUpgrade,
  type EvenAppBridge,
  type EvenHubEvent,
} from '@evenrealities/even_hub_sdk'
import {
  buildSpotToMarginAction,
  computeMarginMetrics,
  formatUsdPrice,
} from '../../shared/microstructure.js'
import type {
  ExecuteActionResponse,
  HudChannel,
  StagedAction,
  TapeCard,
  TapeStateSnapshot,
  ThresholdAlert,
} from '../../shared/types.js'
import { executeStagedAction, sendVoiceCommand } from '../api/client.js'
import { GlassesAudioCapture } from './audio.js'
import { normalizeEvenHubEvent, type NormalizedHudGesture } from './events.js'
import {
  buildHudPage,
  MENU_IDS,
  toRebuildPageContainer,
  toStartUpPageContainer,
  type BuiltHudPage,
  type ConfirmPhase,
  type HudLayoutKey,
  type HudRenderModel,
  type HudScreenKind,
} from './layout.js'

export const TRANSFER_SIZE_PRESETS = [250, 500, 1000, 2500] as const
export const UNDO_SAFETY_WINDOW_MS = 2000

export interface HudSnapshotListener {
  (view: { model: HudRenderModel; page: BuiltHudPage; bridgeConnected: boolean }): void
}

export interface TapeHudControllerOptions {
  undoWindowMs?: number
  executeActionFn?: (action: StagedAction) => Promise<ExecuteActionResponse>
}

export class TapeHudController {
  private readonly bridge: EvenAppBridge | null
  private state: TapeStateSnapshot
  private screen: HudScreenKind = 'feed'
  private channel: HudChannel = 'all'
  private borderlessOptics = true
  private transferSizeIdx = 1 // Default $500 (exact Track 3 prompt!)
  private cardIndex = 0
  private actions: StagedAction[] = []
  private actionIndex = 0
  private stagedAction: StagedAction | null = null
  private confirmSelection: 'yes' | 'no' = 'yes'

  // Commit-locked 2.0s Undo Countdown Ring state machine (idle -> armed -> committing -> done)
  private readonly undoWindowMs: number
  private confirmPhase: ConfirmPhase = 'idle'
  private confirmCommitId = 0
  private confirmArmedUntil: number | null = null
  private confirmTickTimer: ReturnType<typeof setInterval> | null = null
  private confirmCommitTimer: ReturnType<typeof setTimeout> | null = null

  private readonly executeActionFn: (action: StagedAction) => Promise<ExecuteActionResponse>

  private voiceCapture = new GlassesAudioCapture()
  private voiceStatusLine = 'Hold temple or use Companion Voice Bar to dictate.'
  private voiceTick = 0
  private voiceTimer: ReturnType<typeof setInterval> | null = null
  private toast: string | null = null
  private toastTimer: ReturnType<typeof setTimeout> | null = null

  private pageInitialized = false
  private currentLayoutKey: HudLayoutKey | null = null
  private lastRenderedContents = new Map<number, string>()
  private lastRenderedImages = new Map<number, string>()
  private renderQueue: Promise<void> = Promise.resolve()
  private listeners = new Set<HudSnapshotListener>()
  private unsubscribeBridge: (() => void) | null = null
  private isForeground = true

  constructor(
    bridge: EvenAppBridge | null,
    initialState: TapeStateSnapshot,
    options: TapeHudControllerOptions = {},
  ) {
    this.bridge = bridge
    this.state = initialState
    this.undoWindowMs = options.undoWindowMs ?? UNDO_SAFETY_WINDOW_MS
    this.executeActionFn = options.executeActionFn ?? executeStagedAction
  }

  public async mount(): Promise<void> {
    if (this.bridge) {
      this.unsubscribeBridge = this.bridge.onEvenHubEvent((event) => {
        void this.handleRawEvent(event)
      })
    }
    await this.syncDisplay(true)
  }

  public destroy(): void {
    this.unsubscribeBridge?.()
    this.unsubscribeBridge = null
    this.confirmCommitId += 1
    this.confirmPhase = 'done'
    this.clearUndoTimers()
    if (this.voiceTimer !== null) {
      clearInterval(this.voiceTimer)
      this.voiceTimer = null
    }
    if (this.toastTimer !== null) {
      clearTimeout(this.toastTimer)
      this.toastTimer = null
    }
    if (this.voiceCapture.isActive()) {
      void this.bridge?.audioControl(false)
    }
    this.listeners.clear()
  }

  public subscribe(listener: HudSnapshotListener): () => void {
    this.listeners.add(listener)
    const model = this.buildModel()
    listener({
      model,
      page: buildHudPage(model),
      bridgeConnected: this.bridge !== null,
    })
    return () => {
      this.listeners.delete(listener)
    }
  }

  public getState(): TapeStateSnapshot {
    return this.state
  }

  public getModel(): HudRenderModel {
    return this.buildModel()
  }

  public setState(nextState: TapeStateSnapshot): void {
    this.state = nextState
    const cards = this.getVisibleCards()
    if (this.cardIndex >= cards.length) {
      this.cardIndex = Math.max(0, cards.length - 1)
    }
    void this.syncDisplay(false)
  }

  public setChannel(channel: HudChannel): void {
    this.channel = channel
    this.cardIndex = 0
    this.cancelArmedUndo()
    this.screen = 'feed'
    void this.syncDisplay(false)
  }

  public cycleTransferSize(): number {
    this.transferSizeIdx = (this.transferSizeIdx + 1) % TRANSFER_SIZE_PRESETS.length
    const next = TRANSFER_SIZE_PRESETS[this.transferSizeIdx]
    this.showToast(`Transfer size set to $${next.toLocaleString('en-US')}`)
    if (this.screen === 'actions') {
      this.actions = this.buildActionsForActiveCard()
    }
    void this.syncDisplay(false)
    return next
  }

  public toggleBorderlessOptics(): void {
    this.borderlessOptics = !this.borderlessOptics
    this.showToast(this.borderlessOptics ? 'Optics: Borderless Waveguide' : 'Optics: Framed High-Contrast')
    void this.syncDisplay(true)
  }

  public stageActionOnConfirmGate(action: StagedAction): void {
    this.cancelArmedUndo()
    this.stagedAction = action
    this.confirmSelection = 'yes'
    this.confirmPhase = 'idle'
    this.screen = 'confirm'
    void this.syncDisplay(false)
  }

  public async submitVoiceTranscript(transcript: string): Promise<void> {
    this.voiceStatusLine = `Parsing "${transcript}"...`
    void this.syncDisplay(false)
    try {
      const res = await sendVoiceCommand({ transcript })
      this.voiceStatusLine = res.notice
      if (res.stagedAction) {
        this.stageActionOnConfirmGate(res.stagedAction)
      } else {
        this.showToast(res.negated ? 'Voice negated (0 writes)' : res.notice)
        this.screen = 'feed'
        void this.syncDisplay(false)
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      this.voiceStatusLine = `Voice error: ${msg}`
      this.showToast(`Voice error: ${msg}`)
      void this.syncDisplay(false)
    }
  }

  public async simulateGesture(gesture: NormalizedHudGesture): Promise<void> {
    await this.handleGesture(gesture)
  }

  public async handleRawEvent(event: EvenHubEvent): Promise<void> {
    const gesture = normalizeEvenHubEvent(event)
    if (gesture.kind === 'ignore') return
    await this.handleGesture(gesture)
  }

  private getTransferSizeUsd(): number {
    return TRANSFER_SIZE_PRESETS[this.transferSizeIdx]
  }

  private getVisibleCards(): TapeCard[] {
    const eqs = this.state.equities
    const cexs = this.state.cex
    const marginCard: TapeCard = {
      kind: 'margin_summary',
      id: 'margin-session',
      account: this.state.session,
    }
    const tgCard: TapeCard = {
      kind: 'telegram_bridge',
      id: 'telegram-alerts',
      telegram: this.state.telegram,
      alerts: this.state.session.alerts,
    }

    if (this.channel === 'equities') return [...eqs]
    if (this.channel === 'cex') return [...cexs]
    if (this.channel === 'margin') return [marginCard]
    if (this.channel === 'alerts') return [tgCard]

    // Default 'all' channel puts the 4 flagship pillars first:
    // 1. NVDA (US Equities + Earnings + 15m Candles)
    // 2. BTC 4-CEX L2 Spread & Imbalance Matrix
    // 3. Session Risk & IBKR/Demo Margin Gauge
    // 4. Alerts & Telegram Bridge
    // Followed by remaining US equities & ETH/SOL CEX pairs
    const ordered: TapeCard[] = []
    if (eqs[0]) ordered.push(eqs[0])
    if (cexs[0]) ordered.push(cexs[0])
    ordered.push(marginCard)
    ordered.push(tgCard)
    for (const eq of eqs.slice(1)) ordered.push(eq)
    for (const cx of cexs.slice(1)) ordered.push(cx)
    return ordered
  }

  private buildActionsForActiveCard(): StagedAction[] {
    const cards = this.getVisibleCards()
    const card = cards[this.cardIndex] ?? cards[0]
    const transferUsd = this.getTransferSizeUsd()
    const actions: StagedAction[] = []

    // Primary Track 3 flagship action ALWAYS accessible at top of action sheet:
    actions.push(buildSpotToMarginAction(transferUsd, this.state.session, 'tap'))

    if (card?.kind === 'equity') {
      const px = card.extendedPrice ?? card.regularPrice
      const upTarget = Number((px * 1.02).toFixed(2))
      const downTarget = Number((px * 0.98).toFixed(2))
      actions.push({
        id: `alert-up-${card.symbol}-${Date.now()}`,
        kind: 'set_price_alert',
        title: `Set Alert ${card.symbol} >= ${formatUsdPrice(upTarget)} (+2%)`,
        questionPrompt: `Arm alert ${card.symbol} >= ${formatUsdPrice(upTarget)}? Yes / No`,
        detailLine: `Last ${formatUsdPrice(px)} | Fires HUD banner + Telegram bridge`,
        symbol: card.symbol,
        alertDirection: 'price_above',
        threshold: upTarget,
        safetyLabel: 'ALERT ENGINE',
        source: 'tap',
      })
      actions.push({
        id: `alert-dn-${card.symbol}-${Date.now()}`,
        kind: 'set_price_alert',
        title: `Set Alert ${card.symbol} <= ${formatUsdPrice(downTarget)} (-2%)`,
        questionPrompt: `Arm downside alert ${card.symbol} <= ${formatUsdPrice(downTarget)}?`,
        detailLine: `Last ${formatUsdPrice(px)} | Downside protection alert`,
        symbol: card.symbol,
        alertDirection: 'price_below',
        threshold: downTarget,
        safetyLabel: 'ALERT ENGINE',
        source: 'tap',
      })
    } else if (card?.kind === 'cex') {
      actions.push({
        id: `alert-arb-${card.asset}-${Date.now()}`,
        kind: 'set_price_alert',
        title: `Arm ${card.asset} Arb Alert >= 12 bps`,
        questionPrompt: `Arm ${card.asset} 4-CEX arb alert >= 12 bps? Yes / No`,
        detailLine: `Current basis ${card.dispersionBps.toFixed(1)} bps across 4 CEXs`,
        symbol: card.asset,
        alertDirection: 'arb_bps_gte',
        threshold: 12,
        safetyLabel: 'ALERT ENGINE',
        source: 'tap',
      })
      actions.push({
        id: `tg-cex-${card.asset}-${Date.now()}`,
        kind: 'push_telegram_alert',
        title: `Push ${card.asset} 4-CEX Spread -> Telegram`,
        questionPrompt: `Push ${card.asset} L2 spread (${card.dispersionBps.toFixed(1)} bps) to TG?`,
        detailLine: `Best Bid ${formatUsdPrice(card.bestBidPrice)} / Ask ${formatUsdPrice(card.bestAskPrice)}`,
        symbol: card.asset,
        messageText: `[TapeHUD G2] ${card.asset} 4-CEX Spread ${card.dispersionBps.toFixed(1)} bps | OBI ${card.aggregateImbalancePct}% | Mid ${formatUsdPrice(card.compositeMid)}`,
        safetyLabel: this.state.telegram.mode === 'live_bot' ? 'LIVE TG BOT' : 'LOCAL TG DESK',
        source: 'tap',
      })
    }

    const topPos = this.state.session.positions[0]
    if (topPos) {
      actions.push({
        id: `trim-50-${topPos.symbol}-${Date.now()}`,
        kind: 'trim_position',
        title: `Trim 50% ${topPos.symbol} Winner`,
        questionPrompt: `Trim 50% of ${topPos.symbol} (${topPos.side})? Yes / No`,
        detailLine: `Marks ${topPos.unrealizedPnlUsd >= 0 ? '+' : ''}$${(topPos.unrealizedPnlUsd * 0.5).toFixed(2)} realized & frees margin`,
        symbol: topPos.symbol,
        positionId: topPos.id,
        pct: 50,
        safetyLabel: this.state.session.brokerMode === 'IBKR_CLIENT_PORTAL' ? 'IBKR PAPER' : 'DEMO SESSION',
        source: 'tap',
      })
    }

    const hedge = this.state.session.positions.find((p) => p.isHedge || p.side === 'SHORT')
    if (hedge) {
      actions.push({
        id: `flatten-hedge-${Date.now()}`,
        kind: 'flatten_hedge',
        title: `Flatten ${hedge.symbol} Session Hedge`,
        questionPrompt: `Flatten ${hedge.symbol} ${hedge.side} hedge? Yes / No`,
        detailLine: `Notional $${hedge.notionalUsd.toFixed(0)} | Releases margin req`,
        safetyLabel: this.state.session.brokerMode === 'IBKR_CLIENT_PORTAL' ? 'IBKR PAPER' : 'DEMO SESSION',
        source: 'tap',
      })
    }

    const afterReverse = computeMarginMetrics(
      Math.max(100, this.state.session.marginCollateralUsd - transferUsd),
      this.state.session.marginRequirementUsd,
      this.state.session.sessionUnrealizedPnlUsd,
    )
    actions.push({
      id: `margin-to-spot-${transferUsd}-${Date.now()}`,
      kind: 'transfer_margin_to_spot',
      title: `Move $${transferUsd.toLocaleString('en-US')} Margin -> Spot`,
      questionPrompt: `Return $${transferUsd.toLocaleString('en-US')} margin -> spot? Yes / No`,
      detailLine: `Margin util: ${this.state.session.marginUtilizationPct.toFixed(1)}% -> ${afterReverse.marginUtilizationPct.toFixed(1)}%`,
      amountUsd: transferUsd,
      safetyLabel: this.state.session.brokerMode === 'IBKR_CLIENT_PORTAL' ? 'IBKR PAPER' : 'DEMO SESSION',
      source: 'tap',
    })

    actions.push({
      id: `tg-digest-${Date.now()}`,
      kind: 'push_telegram_digest',
      title: 'Push Session PnL Digest -> Telegram',
      questionPrompt: 'Send live Equities + 4-CEX digest to Telegram?',
      detailLine: `PnL ${this.state.session.netSessionPnlUsd >= 0 ? '+' : ''}$${this.state.session.netSessionPnlUsd.toFixed(2)} | Margin ${this.state.session.marginUtilizationPct.toFixed(1)}%`,
      safetyLabel: this.state.telegram.mode === 'live_bot' ? 'LIVE TG BOT' : 'LOCAL TG DESK',
      source: 'tap',
    })

    return actions
  }

  private getTopAlert(): ThresholdAlert | null {
    return this.state.activeAlerts[0] ?? null
  }

  private async handleGesture(gesture: NormalizedHudGesture): Promise<void> {
    if (gesture.kind === 'audio_pcm') {
      if (this.voiceCapture.isActive()) {
        this.voiceCapture.pushPcm(gesture.pcm)
      }
      return
    }

    if (gesture.kind === 'foreground_change') {
      if (this.isForeground === gesture.entered) return
      this.isForeground = gesture.entered
      if (gesture.entered) {
        await this.syncDisplay(true)
      }
      return
    }

    if (gesture.kind === 'system_exit') {
      this.cancelArmedUndo()
      return
    }

    if (gesture.kind === 'menu_item') {
      await this.handleMenuSelection(gesture.itemID)
      return
    }

    if (gesture.kind === 'long_press') {
      await this.startVoiceCapture()
      return
    }

    if (gesture.kind === 'long_press_release') {
      if (this.screen === 'voice' && this.voiceCapture.isActive()) {
        await this.finishVoiceCapture()
      }
      return
    }

    if (this.screen === 'voice') {
      if (gesture.kind === 'double_click') {
        await this.abortVoiceCapture()
      }
      return
    }

    if (this.screen === 'confirm') {
      await this.handleConfirmGesture(gesture)
      return
    }

    if (this.screen === 'actions') {
      await this.handleActionsGesture(gesture)
      return
    }

    // Feed screen gestures
    const cards = this.getVisibleCards()
    if (gesture.kind === 'scroll_down') {
      if (cards.length > 0) {
        this.cardIndex = (this.cardIndex + 1) % cards.length
      }
      await this.syncDisplay(false)
      return
    }

    if (gesture.kind === 'scroll_up') {
      if (cards.length > 0) {
        this.cardIndex = (this.cardIndex - 1 + cards.length) % cards.length
      }
      await this.syncDisplay(false)
      return
    }

    if (gesture.kind === 'click') {
      this.actions = this.buildActionsForActiveCard()
      this.actionIndex = 0
      this.screen = 'actions'
      await this.syncDisplay(false)
      return
    }

    if (gesture.kind === 'double_click') {
      if (this.channel !== 'all') {
        this.channel = 'all'
        this.cardIndex = 0
        await this.syncDisplay(false)
      } else if (this.bridge) {
        await this.bridge.shutDownPageContainer(1)
      }
    }
  }

  private async handleActionsGesture(gesture: NormalizedHudGesture): Promise<void> {
    if (gesture.kind === 'scroll_down') {
      if (this.actions.length > 0) {
        this.actionIndex = (this.actionIndex + 1) % this.actions.length
      }
      await this.syncDisplay(false)
      return
    }
    if (gesture.kind === 'scroll_up') {
      if (this.actions.length > 0) {
        this.actionIndex = (this.actionIndex - 1 + this.actions.length) % this.actions.length
      }
      await this.syncDisplay(false)
      return
    }
    if (gesture.kind === 'click') {
      const selected = this.actions[this.actionIndex]
      if (selected) {
        this.stageActionOnConfirmGate(selected)
      }
      return
    }
    if (gesture.kind === 'double_click') {
      this.screen = 'feed'
      await this.syncDisplay(false)
    }
  }

  private async handleConfirmGesture(gesture: NormalizedHudGesture): Promise<void> {
    // If armed, ANY tap or double-tap cancels immediately with ZERO writes!
    if (this.confirmPhase === 'armed') {
      if (gesture.kind === 'click' || gesture.kind === 'double_click') {
        this.cancelArmedUndo()
        this.showToast('UNDO: Action cancelled (0 writes)')
        this.screen = 'feed'
        await this.syncDisplay(false)
      }
      return
    }

    if (this.confirmPhase === 'committing') return

    if (gesture.kind === 'scroll_up' || gesture.kind === 'scroll_down') {
      this.confirmSelection = this.confirmSelection === 'yes' ? 'no' : 'yes'
      await this.syncDisplay(false)
      return
    }

    if (gesture.kind === 'double_click') {
      this.stagedAction = null
      this.confirmPhase = 'idle'
      this.screen = 'feed'
      this.showToast('Cancelled (0 writes)')
      await this.syncDisplay(false)
      return
    }

    if (gesture.kind === 'click') {
      if (this.confirmSelection === 'no' || !this.stagedAction) {
        this.stagedAction = null
        this.confirmPhase = 'idle'
        this.screen = 'feed'
        this.showToast('Cancelled (0 writes)')
        await this.syncDisplay(false)
        return
      }
      this.armCommitLockedUndoRing()
    }
  }

  private armCommitLockedUndoRing(): void {
    if (!this.stagedAction || this.confirmPhase !== 'idle') return
    this.clearUndoTimers()
    this.confirmCommitId += 1
    const commitId = this.confirmCommitId
    this.confirmPhase = 'armed'
    this.confirmArmedUntil = Date.now() + this.undoWindowMs
    void this.syncDisplay(false)

    this.confirmTickTimer = setInterval(() => {
      if (this.confirmCommitId !== commitId || this.confirmPhase !== 'armed') {
        this.clearUndoTimers()
        return
      }
      void this.syncDisplay(false)
    }, 180)

    this.confirmCommitTimer = setTimeout(() => {
      void this.commitArmedAction(commitId)
    }, this.undoWindowMs)
  }

  private async commitArmedAction(commitId: number): Promise<void> {
    if (this.confirmCommitId !== commitId || this.confirmPhase !== 'armed' || !this.stagedAction) {
      return
    }
    this.confirmPhase = 'committing'
    this.clearUndoTimers()
    const actionToRun = this.stagedAction

    try {
      const result = await this.executeActionFn(actionToRun)
      if (this.confirmCommitId !== commitId) return
      this.confirmPhase = 'done'
      this.stagedAction = null
      this.state = result.state
      this.screen = 'feed'
      if (result.ok && result.receipt) {
        this.showToast(`${result.receipt.title}`)
      } else {
        this.showToast(`Blocked: ${result.error ?? 'Unknown error'}`)
      }
      await this.syncDisplay(false)
    } catch (err) {
      if (this.confirmCommitId !== commitId) return
      this.confirmPhase = 'idle'
      this.screen = 'feed'
      this.showToast(`Execution error: ${err instanceof Error ? err.message : String(err)}`)
      await this.syncDisplay(false)
    }
  }

  private cancelArmedUndo(): void {
    this.confirmCommitId += 1
    this.confirmPhase = 'idle'
    this.confirmArmedUntil = null
    this.clearUndoTimers()
  }

  private clearUndoTimers(): void {
    if (this.confirmTickTimer !== null) {
      clearInterval(this.confirmTickTimer)
      this.confirmTickTimer = null
    }
    if (this.confirmCommitTimer !== null) {
      clearTimeout(this.confirmCommitTimer)
      this.confirmCommitTimer = null
    }
  }

  private async handleMenuSelection(itemID: number): Promise<void> {
    this.cancelArmedUndo()
    switch (itemID) {
      case MENU_IDS.ALL_TAPE:
        this.setChannel('all')
        return
      case MENU_IDS.EQUITIES:
        this.setChannel('equities')
        return
      case MENU_IDS.CEX_SPREADS:
        this.setChannel('cex')
        return
      case MENU_IDS.SESSION_MARGIN:
        this.setChannel('margin')
        return
      case MENU_IDS.ALERTS_TELEGRAM:
        this.setChannel('alerts')
        return
      case MENU_IDS.QUICK_SPOT_TO_MARGIN: {
        const act = buildSpotToMarginAction(this.getTransferSizeUsd(), this.state.session, 'menu')
        this.stageActionOnConfirmGate(act)
        return
      }
      case MENU_IDS.SEND_TG_DIGEST: {
        this.stageActionOnConfirmGate({
          id: `menu-tg-digest-${Date.now()}`,
          kind: 'push_telegram_digest',
          title: 'Push Session PnL Digest -> Telegram',
          questionPrompt: 'Send live Equities + 4-CEX digest to Telegram?',
          detailLine: `PnL ${this.state.session.netSessionPnlUsd >= 0 ? '+' : ''}$${this.state.session.netSessionPnlUsd.toFixed(2)} | Margin ${this.state.session.marginUtilizationPct.toFixed(1)}%`,
          safetyLabel: this.state.telegram.mode === 'live_bot' ? 'LIVE TG BOT' : 'LOCAL TG DESK',
          source: 'menu',
        })
        return
      }
      case MENU_IDS.TOGGLE_OPTICS:
        this.toggleBorderlessOptics()
        return
      default:
        return
    }
  }

  private async startVoiceCapture(): Promise<void> {
    this.cancelArmedUndo()
    this.screen = 'voice'
    this.voiceCapture.start()
    this.voiceTick = 0
    this.voiceStatusLine = 'Listening on Even G2 16 kHz mic array...'
    if (this.bridge) {
      try {
        await this.bridge.audioControl(true, AudioInputSource.Glasses)
      } catch {
        // Simulator without physical mic still shows Voice HUD cleanly
      }
    }
    if (this.voiceTimer !== null) clearInterval(this.voiceTimer)
    this.voiceTimer = setInterval(() => {
      this.voiceTick += 1
      void this.syncDisplay(false)
    }, 220)
    await this.syncDisplay(false)
  }

  private async finishVoiceCapture(): Promise<void> {
    if (this.voiceTimer !== null) {
      clearInterval(this.voiceTimer)
      this.voiceTimer = null
    }
    if (this.bridge) {
      try {
        await this.bridge.audioControl(false)
      } catch {
        // Ignore host audio teardown warning
      }
    }
    const audio = this.voiceCapture.stopAndEncodeBase64()
    if (audio.bytes === 0) {
      this.voiceStatusLine = 'No PCM frames received (use Companion Voice Bar in simulator).'
      await this.syncDisplay(false)
      return
    }
    this.voiceStatusLine = `Running local VAD & STT (${(audio.durationMs / 1000).toFixed(1)}s)...`
    await this.syncDisplay(false)
    try {
      const res = await sendVoiceCommand({ pcmBase64: audio.base64 })
      this.voiceStatusLine = res.notice
      if (res.stagedAction) {
        this.stageActionOnConfirmGate(res.stagedAction)
      } else {
        this.showToast(res.notice)
        await this.syncDisplay(false)
      }
    } catch (err) {
      this.voiceStatusLine = `Voice STT failed: ${err instanceof Error ? err.message : String(err)}`
      await this.syncDisplay(false)
    }
  }

  private async abortVoiceCapture(): Promise<void> {
    if (this.voiceTimer !== null) {
      clearInterval(this.voiceTimer)
      this.voiceTimer = null
    }
    if (this.voiceCapture.isActive()) {
      this.voiceCapture.stopAndEncodeBase64()
      if (this.bridge) {
        try {
          await this.bridge.audioControl(false)
        } catch {
          // ignore
        }
      }
    }
    this.screen = 'feed'
    await this.syncDisplay(false)
  }

  private showToast(message: string): void {
    this.toast = message
    if (this.toastTimer !== null) clearTimeout(this.toastTimer)
    this.toastTimer = setTimeout(() => {
      this.toast = null
      void this.syncDisplay(false)
    }, 4500)
  }

  private buildModel(): HudRenderModel {
    const cards = this.getVisibleCards()
    const safeIdx = cards.length > 0 ? Math.min(this.cardIndex, cards.length - 1) : 0
    const remaining =
      this.confirmPhase === 'armed' && this.confirmArmedUntil !== null
        ? Math.max(0, this.confirmArmedUntil - Date.now())
        : this.undoWindowMs

    return {
      screen: this.screen,
      channel: this.channel,
      borderlessOptics: this.borderlessOptics,
      transferSizeUsd: this.getTransferSizeUsd(),
      state: this.state,
      cards,
      cardIndex: safeIdx,
      actions: this.actions,
      actionIndex: this.actionIndex,
      stagedAction: this.stagedAction,
      confirmSelection: this.confirmSelection,
      confirmPhase: this.confirmPhase,
      confirmArmed: this.confirmPhase === 'armed',
      confirmRemainingMs: remaining,
      confirmTotalMs: this.undoWindowMs,
      voiceActive: this.voiceCapture.isActive(),
      voiceStatusLine: this.voiceStatusLine,
      voiceDurationMs: this.voiceCapture.getDurationMs(),
      voiceLevel: this.voiceCapture.getLevel(),
      voiceTick: this.voiceTick,
      activeAlert: this.getTopAlert(),
      toast: this.toast,
    }
  }

  private syncDisplay(forceRebuild: boolean): Promise<void> {
    this.renderQueue = this.renderQueue
      .then(async () => {
        const model = this.buildModel()
        const page = buildHudPage(model)

        for (const listener of this.listeners) {
          listener({ model, page, bridgeConnected: this.bridge !== null })
        }

        if (!this.bridge) return

        if (!this.pageInitialized) {
          await this.bridge.createStartUpPageContainer(toStartUpPageContainer(page))
          this.pageInitialized = true
          this.currentLayoutKey = page.layoutKey
          this.lastRenderedContents.clear()
          this.lastRenderedImages.clear()
          for (const slot of page.slots) {
            this.lastRenderedContents.set(slot.containerID, slot.content)
          }
          await this.flushImageSlots(page, true)
          return
        }

        if (forceRebuild || this.currentLayoutKey !== page.layoutKey) {
          await this.bridge.rebuildPageContainer(toRebuildPageContainer(page))
          this.currentLayoutKey = page.layoutKey
          this.lastRenderedContents.clear()
          this.lastRenderedImages.clear()
          for (const slot of page.slots) {
            this.lastRenderedContents.set(slot.containerID, slot.content)
          }
          await this.flushImageSlots(page, true)
          return
        }

        for (const slot of page.slots) {
          const prev = this.lastRenderedContents.get(slot.containerID)
          if (prev !== slot.content) {
            await this.bridge.textContainerUpgrade(
              new TextContainerUpgrade({
                containerID: slot.containerID,
                containerName: slot.containerName,
                contentOffset: 0,
                contentLength: slot.content.length,
                content: slot.content,
              }),
            )
            this.lastRenderedContents.set(slot.containerID, slot.content)
          }
        }
        await this.flushImageSlots(page, false)
      })
      .catch((err) => {
        console.warn('[TapeHUD] Display sync warning:', err)
      })
    return this.renderQueue
  }

  private async flushImageSlots(page: BuiltHudPage, force: boolean): Promise<void> {
    if (!this.bridge) return
    for (const img of page.imageSlots) {
      const prev = this.lastRenderedImages.get(img.containerID)
      if (!force && prev === img.fingerprint) continue
      await this.bridge.updateImageRawData(
        new ImageRawDataUpdate({
          containerID: img.containerID,
          containerName: img.containerName,
          imageData: img.pngBytes,
        }),
      )
      this.lastRenderedImages.set(img.containerID, img.fingerprint)
    }
  }
}
