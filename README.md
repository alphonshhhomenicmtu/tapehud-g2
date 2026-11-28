# TapeHUD G2: Wall Street equities and multi-CEX microstructure HUD for Even Realities G2

> **Track:** `4800 Exchanges & Stocks` · **Even Realities Hackathon (`DoraHacks #2477`)**. Best Telegram Integration is a special prize, not a separate track.  
> **Live Zero-Install Web Simulator (GitHub Pages):** https://alphonshhhomenicmtu.github.io/tapehud-g2/  
> **8-Slide Pitch Deck (PDF):** https://alphonshhhomenicmtu.github.io/tapehud-g2/tapehud-deck.pdf ([`docs/tapehud-deck.pdf`](./docs/tapehud-deck.pdf))  
> **1080p Demo Video (YouTube Public):** https://www.youtube.com/watch?v=zXjNW24c8-8 (Mirror: https://drive.google.com/file/d/1tn6uDVpG4y8ryvhvhvEoBmGhXHA2q_i1/view?usp=sharing)  
> **Even Hub Package:** [`tapehud-g2.ehpk`](./tapehud-g2.ehpk) (`io.tapehud.eveng2`, `min_app_version: 2.2.10`, `min_sdk_version: 0.0.16`)

---

## What it shows

**TapeHUD G2** is a read-and-write tape on the Even Realities G2 `576×288` 4-bit green monochrome waveguide. It covers US equities (pre/post and earnings) and four CEX L2 books. Session writes go through a confirm gate and a 2.0s undo ring.

1. **US Equities + Pre/Post-Market + Earnings Tape (`NVDA`, `AAPL`, `TSLA`, `SPY`, `QQQ`, `COIN`, `MSTR`):**
   - Local companion proxy (`:8793`) polls live **Yahoo Finance v8 (`15m` OHLC + pre/post extended hours)** and **Nasdaq earnings calendars**, paired with a deterministic live-verified snapshot fallback (`npm run snapshot`) so GitHub Pages works zero-install with zero broken states.
   - Renders dual `276×68` 4-bit monochrome **15m intraday candlesticks + dashed previous-close reference line** directly via `updateImageRawData`.
2. **Live 4-Venue CEX L2 Spread, Basis & Orderbook Imbalance Scanner (`Binance · OKX · Bybit · Coinbase`):**
   - Polls live CORS-enabled public L2 orderbooks (`BTC`, `ETH`, `SOL`) directly across all 4 venues, computing real-time **Cross-Venue Arb (bps)**, **Venue Mid Dispersion (bps)**, **Inside Spread (bps)**, and **Top-5 L2 Orderbook Imbalance (`OBI`)**.
   - Renders a custom dual `276×68` **Venue Mid Ladder + Mirrored L2 Bid/Ask Imbalance Visualizer** sized for the green waveguide.
3. **Safe Hands-Free Session Actions + Commit-Locked `2.0s` Undo Ring:**
   - Directly implements the official Exchanges & Stocks workflow: **`"Move $500 spot -> margin? Yes / No"`** (plus dynamic `$250 / $500 / $1,000 / $2,500` sizing, reverse `Margin -> Spot`, **`Set +/-2% Price / Arb Alert`**, **`Trim 50% Winner`**, **`Flatten Session Hedge`**, and **`Push Digest -> Telegram`**).
   - Optional **Interactive Brokers Client Portal Gateway (`localhost:5000/v1/api`)** read probe. When `IBKR_GATEWAY_URL` is set and the probe succeeds, session writes stay on a local simulated paper mirror labeled `LOCAL MIRROR` and are not routed as gateway orders. If the gateway is unset or down, the HUD stays on `DEMO SESSION`. No real-money execution. No API keys in `.ehpk`.
   - Every write passes through a **double-bordered Confirm Gate** with a `76×76` **2.0-second Undo Countdown Ring** (`idle -> armed -> committing -> done` state machine guarded by monotonic `commitId`). Tapping again during the 2.0s window cancels immediately with **0 writes**.
4. **Zero-Key Local STT / VAD Voice Command Deck + Two-Way Telegram Alert Bridge:**
   - `LONG_PRESS` captures 16 kHz s16le mono PCM frames (`frame.slice()`), runs local RMS/ZCR silence gating (0 false triggers), and routes through optional Cloud STT -> `LOCAL_STT_URL` -> local `whisper-cli` -> Browser Web Speech / Voice Bar.
   - Hard negation & abort parser blocks phrases like `"Don't move 500 to margin"` or `"Cancel"` with **0 staged writes**.
   - Two-way **Telegram Bridge** (`TELEGRAM_BOT_TOKEN` / `TELEGRAM_CHAT_ID` live Bot API or zero-key Local Alert Desk fallback) delivers threshold triggers, cross-venue arb alerts, and live session PnL digests.

---

## Architecture

```
Even G2 Glasses (576x288 4-bit Green Waveguide, Even Hub SDK 0.0.16)
  │  Gestures (Swipe / Tap / Double-Tap / Long-Press 16kHz PCM / Context Menu)
  ▼
TapeHudController (src/hud/controller.ts + layout.ts + chartRaster.ts)
  ├── Dual 276x68 Gray4 PNG Tiles (15m Candles, 4-CEX L2 Imbalance, Margin Gauge)
  ├── 76x76 2.0s Commit-Locked Undo Countdown Ring
  └── Serialized Render Queue (in-place textContainerUpgrade + fingerprinted image updates)
  │
  ├── Live Proxy Mode (:8793) ───► server/index.ts (SSE + REST)
  │     ├── server/feeds/equities.ts  (Yahoo Finance v8 + Nasdaq Earnings + Snapshot fallback)
  │     ├── server/feeds/cex.ts       (Binance + OKX + Bybit + Coinbase L2 Orderbooks)
  │     ├── server/feeds/ibkr.ts      (Optional IBKR read probe; writes stay LOCAL MIRROR or DEMO SESSION)
  │     ├── server/telegram/bridge.ts (Telegram Bot API + Zero-Key Local Alert Desk)
  │     └── server/voice/{intent,localStt}.ts (VAD + Negation Guard + Zero-Key Local STT)
  │
  └── Static GitHub Pages Mode (VITE_STATIC_PREVIEW=true)
        ├── Direct CORS Live 4-CEX L2 Orderbooks (Binance, OKX, Bybit, Coinbase)
        ├── Live-Verified US Equities & Earnings Snapshot (SNAPSHOT badge)
        └── Full In-Browser Paper Ledger + Confirm Gate + 2.0s Undo Ring + Local TG Desk
```

---

## Verified Simulator Screenshots (`evenhub-simulator@0.9.5`)

Every screenshot below is captured live from the official Even Hub Simulator (`evenhub-simulator@0.9.5`, `bridge=even-g2`, **0 console errors**, **0 LVGL missing glyphs**):

| Screen | Capture | What It Demonstrates |
|---|---|---|
| **01 · US Equities Tape** | ![Equities Tape](docs/screenshots/01-equities-nvda-15m-candles.png) | Live `NVDA` price, earnings `T-18h`, proactive `MARGIN` alert banner, dual `276×68` 15m candlesticks |
| **02 · 4-CEX L2 Spread** | ![4-CEX L2](docs/screenshots/02-cex-4venue-l2-spread.png) | Live Binance / OKX / Bybit / Coinbase `BTC` arb & basis bps + Venue Mid Ladder + L2 OBI bars |
| **03 · Session Margin Gauge** | ![Margin Gauge](docs/screenshots/03-session-margin-gauge.png) | Net session PnL, `75% WARN` utilization bar, Spot vs Margin split. Default tag is `DEMO SESSION`. A connected IBKR probe tags the local ledger `LOCAL MIRROR`. This PNG still shows the older `IBKR Paper` tag. |
| **04 · Alerts & Telegram** | ![Alerts & TG](docs/screenshots/04-alerts-telegram-bridge.png) | Two-way Telegram Risk Desk message + live armed equity & CEX spread rules |
| **06 · Confirm Gate** | ![Confirm Gate](docs/screenshots/06-confirm-spot-to-margin-gate.png) | Double-bordered `"Move $500 spot -> margin? Yes / No"` gate with standby `2.0S SAFE` ring |
| **07 · Armed Undo Ring** | ![Armed Ring](docs/screenshots/07-armed-undo-countdown-ring.png) | Live draining `76×76` 2.0s Undo Countdown Ring. Tap again to cancel with 0 writes |
| **09 · Post-Transfer Margin** | ![Updated Margin](docs/screenshots/09-margin-updated-post-transfer.png) | Updated Spot & Margin balances + lowered Margin Utilization immediately after confirmed transfer |
| **11 · Voice Command Deck** | ![Voice Deck](docs/screenshots/11-voice-command-deck.png) | `LONG_PRESS` 16 kHz PCM audio capture with live RMS meter & zero-key VAD/STT |
| **12 · Companion Console** | ![Companion Console](docs/screenshots/12-companion-webview.png) | Companion WebView and the zero-install GitHub Pages simulator |

---

## Quick Start

```bash
# 1. Install dependencies
npm install

# 2. Run local live proxy (:8793) + Companion WebView (:5179)
npm run dev

# 3. Verify TypeScript, Vitest suite, .ehpk package, static Pages build & official simulator
npm run typecheck
npm test
npm run pack
npm run build:pages
npm run verify:sim
```

### Optional Live Integrations (`.env`)

Zero API keys are required to run TapeHUD G2. To connect live external paper/bot backends, copy `.env.example` to `.env`:

- `IBKR_GATEWAY_URL=https://127.0.0.1:5000/v1/api`: reads a local Interactive Brokers Client Portal paper account. Session transfers stay on the local ledger and display as `LOCAL MIRROR`. The gateway is not sent an order. Unset, the HUD stays `DEMO SESSION`.
- `TELEGRAM_BOT_TOKEN` & `TELEGRAM_CHAT_ID`: switches the Telegram Alert Bridge from zero-key `LOCAL DESK` to live Telegram Bot API delivery (`sendMessage` + `getUpdates`).
- `LOCAL_STT_URL` / `LOCAL_WHISPER_BIN`: routes 16 kHz G2 microphone PCM to a local zero-key Whisper endpoint or binary (`whisper-cli`).

---

## API & SDK Feature Requests

See [`docs/API-FEEDBACK.md`](./docs/API-FEEDBACK.md) for five concrete developer requests across Even Hub SDK `0.0.16`, IBKR Client Portal, Multi-CEX L2 APIs, and Telegram Bot API.

---

## Open-Source & Pre-Existing Libraries Disclosure

In accordance with hackathon disclosure guidelines, TapeHUD G2 was built from scratch during the hackathon period using the following standard pre-existing open-source packages:

- `@evenrealities/even_hub_sdk` (`^0.0.16`), `@evenrealities/pretext` (`^0.1.4`), `@evenrealities/evenhub-cli` (`^0.2.0`), `@evenrealities/evenhub-simulator` (`^0.9.5`)
- `vite` (`^6.4.6`), `typescript` (`^5.9.3`), `vitest` (`^3.2.7`), `tsx` (`^4.23.15`), `concurrently` (`^9.2.5`)

---

## License

MIT
