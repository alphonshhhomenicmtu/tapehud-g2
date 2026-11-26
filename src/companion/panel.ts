import { buildSpotToMarginAction, formatUsdPrice, VENUE_META } from '../../shared/microstructure.js'
import type { HudChannel } from '../../shared/types.js'
import { isStaticBrowserMode, pushInboundTelegram, triggerManualRefresh } from '../api/client.js'
import type { TapeHudController } from '../hud/controller.js'
import { G2_CANVAS_H, G2_CANVAS_W, MENU_IDS, type BuiltHudPage, type HudRenderModel } from '../hud/layout.js'

function escapeHtml(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
}

function drawG2WaveguideCanvas(canvas: HTMLCanvasElement, page: BuiltHudPage): void {
  const ctx = canvas.getContext('2d')
  if (!ctx) return

  ctx.fillStyle = '#040a06'
  ctx.fillRect(0, 0, G2_CANVAS_W, G2_CANVAS_H)

  // Subtle green optical waveguide micro-grid
  ctx.strokeStyle = 'rgba(72, 245, 138, 0.05)'
  ctx.lineWidth = 1
  for (let x = 24; x < G2_CANVAS_W; x += 48) {
    ctx.beginPath()
    ctx.moveTo(x, 0)
    ctx.lineTo(x, G2_CANVAS_H)
    ctx.stroke()
  }

  // Draw Gray4 image tiles in exact G2 phosphor green luminance
  for (const img of page.imageSlots) {
    const imgData = ctx.createImageData(img.width, img.height)
    for (let i = 0; i < img.pixels.length; i += 1) {
      const lum = img.pixels[i]
      if (lum === 0) continue
      const o = i * 4
      imgData.data[o] = Math.round(lum * 0.24)
      imgData.data[o + 1] = lum
      imgData.data[o + 2] = Math.round(lum * 0.48)
      imgData.data[o + 3] = 255
    }
    const off = document.createElement('canvas')
    off.width = img.width
    off.height = img.height
    off.getContext('2d')?.putImageData(imgData, 0, 0)
    ctx.drawImage(off, img.xPosition, img.yPosition)
  }

  // Draw text slots matching Even G2 4-level green monochrome hierarchy
  const colorMap: Record<number, string> = {
    1: '#358c58',
    2: '#55c57e',
    3: '#74e69d',
    4: '#98ffbe',
  }

  for (const slot of page.slots) {
    if (slot.borderWidth > 0) {
      ctx.strokeStyle = colorMap[slot.borderColor] ?? '#55c57e'
      ctx.lineWidth = slot.borderWidth
      ctx.strokeRect(
        slot.xPosition + 0.5,
        slot.yPosition + 0.5,
        slot.width - 1,
        slot.height - 1,
      )
    }
    ctx.fillStyle = colorMap[slot.textColor] ?? '#98ffbe'
    const isHdr = slot.containerName === 'hdr'
    const isFoot = slot.containerName === 'foot'
    ctx.font = isHdr
      ? '600 13px "SF Mono", "Menlo", monospace'
      : isFoot
        ? '500 12px "SF Mono", "Menlo", monospace'
        : '600 15px "SF Mono", "Menlo", monospace'
    const lines = slot.content.split('\n')
    const lineHeight = isHdr || isFoot ? 18 : 26
    let ty = slot.yPosition + slot.paddingLength + (isHdr || isFoot ? 14 : 20)
    for (const line of lines) {
      ctx.fillText(line, slot.xPosition + slot.paddingLength + 4, ty, slot.width - slot.paddingLength * 2 - 8)
      ty += lineHeight
    }
  }
}

export function mountCompanionPanel(
  root: HTMLElement,
  controller: TapeHudController,
): () => void {
  root.innerHTML = `
    <div class="th-shell">
      <header class="th-topbar">
        <div class="th-brand">
          <span class="th-dot"></span>
          <div>
            <h1>TapeHUD G2</h1>
            <p>Wall Street Equities · 4-CEX L2 Microstructure · Safe Hands-Free Execution for Even Realities G2</p>
          </div>
        </div>
        <div class="th-badges" id="th-badges"></div>
      </header>

      <section class="th-hero">
        <div class="th-glasses-card">
          <div class="th-glasses-head">
            <span>EVEN G2 WAVEGUIDE (576x288 · 4-BIT GREEN)</span>
            <span id="th-screen-tag" class="th-pill">FEED</span>
          </div>
          <div class="th-lens-frame">
            <canvas id="th-g2-canvas" width="${G2_CANVAS_W}" height="${G2_CANVAS_H}"></canvas>
          </div>
          <div class="th-controls">
            <button data-act="up">↑ Swipe Up</button>
            <button data-act="down">↓ Swipe Down</button>
            <button data-act="click" class="primary">● Tap / Confirm</button>
            <button data-act="double">●● Double Tap</button>
            <button data-act="voice">Hold Voice</button>
            <button data-act="spot2mgn" class="accent">Move $500 Spot -> Margin</button>
            <button data-act="cycle-size">Cycle Transfer Size</button>
            <button data-act="refresh">Refresh Feeds</button>
          </div>
          <div class="th-channels" id="th-channels">
            <button data-ch="all" class="active">All Tape</button>
            <button data-ch="equities">US Equities (7)</button>
            <button data-ch="cex">4-CEX L2 Spreads</button>
            <button data-ch="margin">IBKR / Margin</button>
            <button data-ch="alerts">Alerts &amp; Telegram</button>
          </div>
        </div>

        <div class="th-voice-card">
          <h2>Hands-Free Voice &amp; Safety Deck</h2>
          <p class="th-muted">Every write stages onto the double-bordered Confirm Gate with a commit-locked 2.0s Undo Ring. Negated phrases ("don't move...", "cancel") are hard-blocked with 0 writes.</p>
          <form id="th-voice-form" class="th-voice-form">
            <input id="th-voice-input" type="text" placeholder='Try: "Move $500 spot to margin" or "Alert NVDA above 152"' />
            <button type="submit" class="primary">Stage Intent</button>
            <button type="button" id="th-web-speech-btn">Mic</button>
          </form>
          <div class="th-chips">
            <button type="button" data-voice="Move $500 spot to margin">"Move $500 spot to margin"</button>
            <button type="button" data-voice="Alert NVDA above 152">"Alert NVDA above 152"</button>
            <button type="button" data-voice="Trim 50% NVDA">"Trim 50% NVDA"</button>
            <button type="button" data-voice="Send Telegram digest">"Send Telegram digest"</button>
            <button type="button" data-voice="Don't move 500 to margin" class="warn">"Don't move 500 to margin" (Safety Guard)</button>
          </div>
          <div id="th-session-kpis" class="th-kpis"></div>
        </div>
      </section>

      <section class="th-grid">
        <div class="th-panel">
          <div class="th-panel-head">
            <h3>US Equities · Pre/Post &amp; Earnings Tape</h3>
            <span id="th-eq-badge" class="th-pill">LIVE</span>
          </div>
          <div id="th-eq-table" class="th-table-wrap"></div>
        </div>

        <div class="th-panel">
          <div class="th-panel-head">
            <h3>4-CEX Live L2 Spread &amp; Imbalance Scanner</h3>
            <span id="th-cex-badge" class="th-pill">4/4 LIVE</span>
          </div>
          <div id="th-cex-table" class="th-table-wrap"></div>
        </div>

        <div class="th-panel">
          <div class="th-panel-head">
            <h3>Session Positions &amp; Audit Receipts</h3>
            <span id="th-ibkr-badge" class="th-pill">DEMO SESSION</span>
          </div>
          <div id="th-pos-wrap"></div>
        </div>

        <div class="th-panel">
          <div class="th-panel-head">
            <h3>Telegram Alert Bridge &amp; Active Rules</h3>
            <span id="th-tg-badge" class="th-pill">LOCAL DESK</span>
          </div>
          <div id="th-tg-wrap"></div>
          <form id="th-tg-form" class="th-tg-form">
            <input id="th-tg-input" type="text" placeholder="Simulate inbound Telegram alert (e.g. NVDA spike — move $500 spot to margin)" />
            <button type="submit">Inject TG Alert</button>
          </form>
        </div>
      </section>
    </div>
  `

  const canvas = root.querySelector<HTMLCanvasElement>('#th-g2-canvas')!
  const badgesEl = root.querySelector<HTMLElement>('#th-badges')!
  const screenTagEl = root.querySelector<HTMLElement>('#th-screen-tag')!
  const kpisEl = root.querySelector<HTMLElement>('#th-session-kpis')!
  const eqBadgeEl = root.querySelector<HTMLElement>('#th-eq-badge')!
  const eqTableEl = root.querySelector<HTMLElement>('#th-eq-table')!
  const cexBadgeEl = root.querySelector<HTMLElement>('#th-cex-badge')!
  const cexTableEl = root.querySelector<HTMLElement>('#th-cex-table')!
  const ibkrBadgeEl = root.querySelector<HTMLElement>('#th-ibkr-badge')!
  const posWrapEl = root.querySelector<HTMLElement>('#th-pos-wrap')!
  const tgBadgeEl = root.querySelector<HTMLElement>('#th-tg-badge')!
  const tgWrapEl = root.querySelector<HTMLElement>('#th-tg-wrap')!

  root.querySelectorAll<HTMLButtonElement>('[data-act]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const act = btn.dataset.act
      if (act === 'up') void controller.simulateGesture({ kind: 'scroll_up' })
      else if (act === 'down') void controller.simulateGesture({ kind: 'scroll_down' })
      else if (act === 'click') void controller.simulateGesture({ kind: 'click' })
      else if (act === 'double') void controller.simulateGesture({ kind: 'double_click' })
      else if (act === 'voice') void controller.simulateGesture({ kind: 'long_press' })
      else if (act === 'spot2mgn') {
        const s = controller.getState()
        controller.stageActionOnConfirmGate(
          buildSpotToMarginAction(controller.getModel().transferSizeUsd, s.session, 'companion'),
        )
      } else if (act === 'cycle-size') {
        controller.cycleTransferSize()
      } else if (act === 'refresh') {
        void triggerManualRefresh().then((s) => controller.setState(s))
      }
    })
  })

  root.querySelectorAll<HTMLButtonElement>('[data-ch]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const ch = btn.dataset.ch as HudChannel
      controller.setChannel(ch)
      root.querySelectorAll('[data-ch]').forEach((b) => b.classList.remove('active'))
      btn.classList.add('active')
    })
  })

  const voiceForm = root.querySelector<HTMLFormElement>('#th-voice-form')!
  const voiceInput = root.querySelector<HTMLInputElement>('#th-voice-input')!
  voiceForm.addEventListener('submit', (e) => {
    e.preventDefault()
    const val = voiceInput.value.trim()
    if (!val) return
    void controller.submitVoiceTranscript(val)
    voiceInput.value = ''
  })

  root.querySelectorAll<HTMLButtonElement>('[data-voice]').forEach((chip) => {
    chip.addEventListener('click', () => {
      const phrase = chip.dataset.voice
      if (phrase) void controller.submitVoiceTranscript(phrase)
    })
  })

  const webSpeechBtn = root.querySelector<HTMLButtonElement>('#th-web-speech-btn')!
  webSpeechBtn.addEventListener('click', () => {
    const SpeechRec =
      (window as unknown as { SpeechRecognition?: new () => SpeechRecognitionLike; webkitSpeechRecognition?: new () => SpeechRecognitionLike }).SpeechRecognition ??
      (window as unknown as { webkitSpeechRecognition?: new () => SpeechRecognitionLike }).webkitSpeechRecognition
    if (!SpeechRec) {
      void controller.simulateGesture({ kind: 'long_press' })
      return
    }
    const rec = new SpeechRec()
    rec.lang = 'en-US'
    rec.interimResults = false
    rec.maxAlternatives = 1
    webSpeechBtn.textContent = 'Listening...'
    rec.onresult = (ev) => {
      webSpeechBtn.textContent = 'Mic'
      const text = ev.results?.[0]?.[0]?.transcript?.trim()
      if (text) void controller.submitVoiceTranscript(text)
    }
    rec.onerror = () => {
      webSpeechBtn.textContent = 'Mic'
    }
    rec.start()
  })

  const tgForm = root.querySelector<HTMLFormElement>('#th-tg-form')!
  const tgInput = root.querySelector<HTMLInputElement>('#th-tg-input')!
  tgForm.addEventListener('submit', (e) => {
    e.preventDefault()
    const text = tgInput.value.trim()
    if (!text) return
    tgInput.value = ''
    void pushInboundTelegram('Desk Analyst', 'TapeHUD Session Alerts', text).then((next) => {
      controller.setState(next)
      void controller.simulateGesture({ kind: 'menu_item', itemID: MENU_IDS.ALERTS_TELEGRAM })
    })
  })

  const renderView = ({
    model,
    page,
    bridgeConnected,
  }: {
    model: HudRenderModel
    page: BuiltHudPage
    bridgeConnected: boolean
  }) => {
    drawG2WaveguideCanvas(canvas, page)
    const { state } = model

    screenTagEl.textContent = `${model.screen.toUpperCase()} · ${page.layoutKey}`
    badgesEl.innerHTML = `
      <span class="th-pill ${bridgeConnected ? 'ok' : ''}">${bridgeConnected ? 'EVEN G2 BRIDGE' : isStaticBrowserMode() ? 'WEB SIMULATOR' : 'LOCAL PROXY'}</span>
      <span class="th-pill ${state.health.cex.venuesOnline >= 3 ? 'ok' : ''}">CEX ${state.health.cex.venuesOnline}/4 LIVE</span>
      <span class="th-pill ${state.health.equities.status === 'live' ? 'ok' : ''}">EQUITIES ${state.health.equities.status.toUpperCase()}</span>
      <span class="th-pill">${state.health.telegram.mode === 'live_bot' ? 'TG BOT LIVE' : 'TG LOCAL DESK'}</span>
    `

    const s = state.session
    const pnlSign = s.netSessionPnlUsd >= 0 ? '+' : ''
    kpisEl.innerHTML = `
      <div class="th-kpi"><span>Session PnL</span><strong>${pnlSign}$${s.netSessionPnlUsd.toFixed(2)}</strong></div>
      <div class="th-kpi"><span>Spot Cash</span><strong>$${s.spotCashUsd.toLocaleString('en-US')}</strong></div>
      <div class="th-kpi"><span>Margin Equity</span><strong>$${s.marginCollateralUsd.toLocaleString('en-US')}</strong></div>
      <div class="th-kpi ${s.marginUtilizationPct >= 75 ? 'danger' : ''}"><span>Margin Util</span><strong>${s.marginUtilizationPct.toFixed(1)}%</strong></div>
    `

    eqBadgeEl.textContent = state.health.equities.status.toUpperCase()
    eqTableEl.innerHTML = `
      <table>
        <thead><tr><th>Ticker</th><th>Regular</th><th>Chg</th><th>Ext / Session</th><th>Earnings Catalyst</th></tr></thead>
        <tbody>
          ${state.equities
            .map((eq) => {
              const sign = eq.regularChangePct >= 0 ? '+' : ''
              const cls = eq.regularChangePct >= 0 ? 'pos' : 'neg'
              const ext =
                eq.extendedPrice !== null && eq.extendedChangePct !== null
                  ? `${formatUsdPrice(eq.extendedPrice)} (${eq.extendedChangePct >= 0 ? '+' : ''}${eq.extendedChangePct.toFixed(2)}%)`
                  : eq.session
              return `<tr>
                <td><strong>${eq.symbol}</strong> <span class="th-sub">${escapeHtml(eq.exchange)}</span></td>
                <td>${formatUsdPrice(eq.regularPrice)}</td>
                <td class="${cls}">${sign}${eq.regularChangePct.toFixed(2)}%</td>
                <td>${escapeHtml(ext)}</td>
                <td>${eq.earnings ? escapeHtml(eq.earnings.label) : '—'}</td>
              </tr>`
            })
            .join('')}
        </tbody>
      </table>
    `

    cexBadgeEl.textContent = `${state.health.cex.venuesOnline}/4 VENUES LIVE`
    cexTableEl.innerHTML = state.cex
      .map((cx) => {
        const hi = VENUE_META[cx.highestMidVenue].shortCode
        const lo = VENUE_META[cx.lowestMidVenue].shortCode
        const rows = cx.venues
          .map(
            (v) =>
              `<tr>
                <td><strong>${v.label}</strong></td>
                <td>${v.bid > 0 ? formatUsdPrice(v.bid) : '—'}</td>
                <td>${v.ask > 0 ? formatUsdPrice(v.ask) : '—'}</td>
                <td>${v.insideSpreadBps.toFixed(2)} bps</td>
                <td class="${v.imbalancePct >= 0 ? 'pos' : 'neg'}">${v.imbalancePct >= 0 ? '+' : ''}${v.imbalancePct.toFixed(1)}%</td>
              </tr>`,
          )
          .join('')
        return `
          <div class="th-cex-block">
            <div class="th-cex-head">
              <strong>${cx.pairLabel} · ${formatUsdPrice(cx.compositeMid)}</strong>
              <span class="th-pill ${cx.dispersionBps >= 10 ? 'ok' : ''}">Arb ${cx.arbBps >= 0 ? '+' : ''}${cx.arbBps.toFixed(1)} bps · Basis ${cx.dispersionBps.toFixed(1)} bps (${hi}&gt;${lo})</span>
            </div>
            <table>
              <thead><tr><th>Venue</th><th>Best Bid</th><th>Best Ask</th><th>Inside</th><th>L2 OBI</th></tr></thead>
              <tbody>${rows}</tbody>
            </table>
          </div>
        `
      })
      .join('')

    ibkrBadgeEl.textContent = s.brokerMode === 'IBKR_CLIENT_PORTAL' ? 'IBKR PAPER' : 'DEMO SESSION'
    const posRows = s.positions
      .map(
        (p) => `<tr>
          <td><strong>${p.symbol}</strong> <span class="th-sub">${p.venue}</span></td>
          <td>${p.side} ${p.qty}</td>
          <td>${formatUsdPrice(p.entryPrice)} -> ${formatUsdPrice(p.markPrice)}</td>
          <td class="${p.unrealizedPnlUsd >= 0 ? 'pos' : 'neg'}">${p.unrealizedPnlUsd >= 0 ? '+' : ''}$${p.unrealizedPnlUsd.toFixed(2)}</td>
        </tr>`,
      )
      .join('')
    const receiptItems = s.receipts
      .slice(0, 5)
      .map(
        (r) =>
          `<li><span class="th-pill">${escapeHtml(r.venueMode)}</span> <strong>${escapeHtml(r.title)}</strong> — ${escapeHtml(r.detail)}</li>`,
      )
      .join('')
    posWrapEl.innerHTML = `
      <table>
        <thead><tr><th>Position</th><th>Side / Qty</th><th>Entry -> Mark</th><th>uPnL</th></tr></thead>
        <tbody>${posRows || '<tr><td colspan="4">No open positions</td></tr>'}</tbody>
      </table>
      <h4 class="th-subhead">Confirmed 2.0s-Guarded Receipts (${s.receipts.length})</h4>
      <ul class="th-list">${receiptItems || '<li class="th-muted">No executed writes yet — stage Spot -> Margin above.</li>'}</ul>
    `

    tgBadgeEl.textContent =
      state.telegram.mode === 'live_bot'
        ? `LIVE BOT (${state.telegram.deliveredCount} SENT)`
        : `LOCAL DESK (${state.telegram.deliveredCount} SENT)`
    const alertList = s.alerts
      .map(
        (a) =>
          `<li><span class="th-pill ${a.triggered ? 'ok' : ''}">${a.triggered ? 'TRIGGERED' : 'ARMED'}</span> ${escapeHtml(a.note)} (last ${a.lastValue})</li>`,
      )
      .join('')
    const msgList = state.telegram.messages
      .slice(0, 4)
      .map(
        (m) =>
          `<li><strong>${escapeHtml(m.direction === 'outbound' ? 'OUT -> TG' : m.sender)}:</strong> ${escapeHtml(m.text)}</li>`,
      )
      .join('')
    tgWrapEl.innerHTML = `
      <h4 class="th-subhead">Active Price / Arb Alerts (${s.alerts.length})</h4>
      <ul class="th-list">${alertList || '<li class="th-muted">No active alerts</li>'}</ul>
      <h4 class="th-subhead">Telegram Bridge Stream</h4>
      <ul class="th-list">${msgList}</ul>
    `
  }

  return controller.subscribe(renderView)
}

interface SpeechRecognitionLike {
  lang: string
  interimResults: boolean
  maxAlternatives: number
  onresult: ((ev: { results?: ArrayLike<ArrayLike<{ transcript?: string }>> }) => void) | null
  onerror: (() => void) | null
  start: () => void
}
