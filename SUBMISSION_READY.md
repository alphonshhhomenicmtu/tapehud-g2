# TapeHUD G2 — DoraHacks Submission Ready (Build #2)

> Ready for 90-second copy-paste submission to **Even Realities Hackathon (`DoraHacks #2477`)**.

---

## DoraHacks Portal Fields

- **BUIDL Name**: `TapeHUD G2`
- **Track**: `03 · Exchanges & Stocks` (4800) + `Best Telegram Integration`
- **Tagline**: `Institutional US equities + 4-CEX L2 microstructure tape & commit-locked 2.0s Undo Ring HUD for Even Realities G2.`
- **Live Demo / Web Simulator**: `https://alphonshhhomenicmtu.github.io/tapehud-g2/`
- **8-Slide Pitch Deck (PDF)**: `https://alphonshhhomenicmtu.github.io/tapehud-g2/tapehud-deck.pdf`
- **GitHub Repository**: `https://github.com/alphonshhhomenicmtu/tapehud-g2`
- **1080p Demo Video (YouTube Public)**: `https://www.youtube.com/watch?v=zXjNW24c8-8`
- **Google Drive Mirror**: `https://drive.google.com/file/d/1tn6uDVpG4y8ryvhvhvEoBmGhXHA2q_i1/view?usp=sharing`
- **Even Hub Package**: `tapehud-g2.ehpk` (`io.tapehud.eveng2`, `min_app_version: 2.2.10`, `min_sdk_version: 0.0.16`)

---

## Markdown Description (Copy-Paste)

**TapeHUD G2** brings a complete **read-and-write institutional trading tape** onto the Even Realities G2 `576×288` 4-bit green monochrome waveguide:

1. **US Equities + Pre/Post-Market + Earnings Tape (`NVDA`, `AAPL`, `TSLA`, `SPY`, `QQQ`, `COIN`, `MSTR`)**:
   - Local companion proxy (`:8793`) polls live **Yahoo Finance v8 (`15m` OHLC + pre/post extended hours)** and **Nasdaq earnings calendars**, paired with a deterministic live-verified snapshot fallback so GitHub Pages works zero-install with zero broken states.
   - Renders dual `276×68` 4-bit monochrome **15m intraday candlesticks + dashed previous-close reference line** via `updateImageRawData`.
2. **Live 4-Venue CEX L2 Spread, Basis & Orderbook Imbalance Scanner (`Binance · OKX · Bybit · Coinbase`)**:
   - Polls live CORS-enabled public L2 orderbooks (`BTC`, `ETH`, `SOL`) across all 4 venues, computing real-time **Cross-Venue Arb (bps)**, **Venue Mid Dispersion (bps)**, **Inside Spread (bps)**, and **Top-5 L2 Orderbook Imbalance (`OBI`)**.
3. **Safe Hands-Free Session Actions + Commit-Locked `2.0s` Undo Ring**:
   - Implements `"Move $500 spot -> margin? Yes / No"` (plus `$250 / $500 / $1,000 / $2,500`, reverse `Margin -> Spot`, `Set +/-2% Price / Arb Alert`, `Trim 50% Winner`, `Flatten Session Hedge`, and `Push Digest -> Telegram`).
   - Every write passes through a double-bordered Confirm Gate with a `76×76` **2.0-second Undo Countdown Ring** (`idle -> armed -> committing -> done`). Tapping again during the 2.0s window cancels immediately with 0 writes.
4. **Zero-Key Local STT / VAD Voice Command Deck + Two-Way Telegram Alert Bridge**:
   - `LONG_PRESS` captures 16 kHz s16le mono PCM frames with local RMS/ZCR silence gating, negation guard (`"Don't move 500 to margin"`), and two-way Telegram Bot API / Local Alert Desk delivery.
5. **Verification**:
   - `npm run typecheck`, `npm test`, `npm run pack` (`tapehud-g2.ehpk`), `npm run build:pages`, and `evenhub-simulator@0.9.5` (`0` console errors, `0` LVGL missing glyphs).
