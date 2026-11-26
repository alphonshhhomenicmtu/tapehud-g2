# Concrete API & SDK Feature Requests (TapeHUD G2)

As requested in the Even Realities Hackathon submission guidelines (*"Optional: feature requests, up to 5 things the APIs you used were missing"*), here are five concrete developer improvements surfaced while building **TapeHUD G2** across **Even Hub SDK (`0.0.16`)**, **Even Hub Simulator (`0.9.5`)**, **Interactive Brokers Client Portal**, **Multi-CEX Public L2 APIs (Binance / OKX / Bybit / Coinbase)**, and **Telegram Bot API**:

1. **Even Hub SDK — Native 1-Bit / 4-Bit Raw Bitmap Fast-Path (`updateImageRawData`) Without PNG Framing:**
   Real-time orderbook depth matrices (`276x68` dual tiles) and 2.0-second undo countdown rings update at 5 Hz on wearable displays. Accepting a packed 4-bit grayscale buffer directly (in addition to PNG) would eliminate encoder overhead and shrink BLE/IPC image payloads by ~35% for high-frequency financial HUD tiles.

2. **Even Hub SDK — First-Class Numeric Tabular Font Variant or Right-Aligned Columns:**
   Financial price ladders (`BN / OK / BY / CB` bid/ask columns and equity deltas) rely on vertically aligned decimal places for sub-second glanceability. Adding a tabular-numerals flag or lightweight `textAlign: 'right'` property on `TextContainerProperty` would let HUDs display multi-venue microstructure tables cleanly with half the container budget.

3. **Interactive Brokers Client Portal Gateway — CORS-Configurable Localhost Paper Read-Only Endpoint + Transfer Preview API:**
   Local IBKR Client Portal Gateway (`localhost:5000/v1/api`) requires self-signed TLS and lacks an opt-in CORS allowlist for local wearable companion WebViews, forcing a companion Node proxy. Adding a read-only localhost CORS flag plus a dry-run `/portfolio/{acct}/margin-impact` endpoint for Spot-to-Margin collateral transfers would make hands-free risk management dramatically safer for retail traders.

4. **Multi-CEX Public Market Data (Binance / OKX / Bybit / Coinbase) — Unified Cross-Asset Top-5 Depth Batch Endpoint:**
   Comparing L2 orderbook imbalance across `BTC`, `ETH`, and `SOL` on 4 exchanges currently requires 12 separate HTTP depth requests per poll cycle (or 4 distinct WebSocket protocol adapters). A standardized `GET /v5/market/books?symbols=BTC,ETH,SOL&depth=5` batch endpoint across major exchanges would slash mobile battery and wearable polling latency by >65%.

5. **Telegram Bot API — Structured Inline Action Callbacks for Wearable Companion Bridges:**
   When a trading alert arrives in Telegram (`"NVDA earnings T-18h — Move $500 spot -> margin?"`), wearable HUDs want to present a single-tap safe reply or action confirmation without parsing free-form text. Exposing a lightweight `metadata` / `action_hint` JSON field on bot alerts (invisible to standard chat text, readable by authorized wearable clients) would make two-way Telegram-to-glasses workflows deterministic and immune to ambiguity.
