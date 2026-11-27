# Supertrend (7, 3) ATM Option Seller — Kite Connect

An automated algorithmic options-selling system built with **Node.js**, **TypeScript**, and the official **Zerodha Kite Connect v5 SDK**. It evaluates the **Supertrend (7, 3)** indicator on closed **5-minute** candles and dynamically sells At-The-Money (ATM) index options with full position lifecycle management.

---

## Trading Strategy

At every 5-minute candle close during NSE/BSE market hours (`09:20` – `15:30 IST`):

| Supertrend (7, 3) | Action | Position Rule |
| --- | --- | --- |
| **GREEN** (Uptrend) | **SELL ATM `PE`** | Hold if already short `PE`; square off `CE` first if reversing from `RED` |
| **RED** (Downtrend) | **SELL ATM `CE`** | Hold if already short `CE`; square off `PE` first if reversing from `GREEN` |

```mermaid
flowchart TD
    A["5m Candle Close (IST aligned + 2s buffer)"] --> B{"Past EOD Square-Off (14:00 IST)?"}
    B -- Yes --> C["Square Off Open Position & Skip Rest of Day"]
    B -- No --> D{"Opening Candle (09:15-09:19 IST)?"}
    D -- Yes --> E["Wait for 09:20 IST Close"]
    D -- No --> F["Fetch Lookback Candles & Compute Supertrend(7, 3)"]
    F --> G{"Matches Open Leg Type?"}
    G -- Yes --> H["HOLD (No Duplicate Entry)"]
    G -- No --> I["BUY Open Opposite Leg (if any) -> Verify COMPLETE"]
    I --> J["Resolve Nearest-Expiry ATM Strike from Live Spot"]
    J --> K["SELL ATM PE / CE -> Verify COMPLETE"]
```

---

## Key Engineering Highlights

- **Accurate Supertrend (7, 3):** Implements Wilder's RMA for ATR and band ratcheting (matching TradingView / Kite charts) with incomplete-candle filtering (`filterClosedCandles`) to prevent mid-candle repainting.
- **No Duplicate Entries:** Tracks both position direction and processed candle timestamps so consecutive `GREEN` or `RED` candles hold the existing short leg even if the underlying spot shifts to a different ATM strike.
- **Order Verification & SEBI Compliance:** Polls `getOrderHistory` to confirm `COMPLETE` fills before mutating position state (preventing phantom positions on rejections), supports `market_protection` for `MARKET` orders, and uses `lastProcessedCandleMs` commit-on-success so transient errors can be retried.
- **Broker Abstraction & Testability:** Decouples Kite SDK calls behind a typed `BrokerClient` interface, enabling deterministic unit testing with mocked order books, candles, and rejections.
- **Timezone-Safe IST Scheduling:** Computes IST market hours (`09:15`–`15:30 IST`), opening candle guard (`09:15`–`09:19 IST`), configurable auto square-off (`14:00 IST` default), and 5-minute candle boundary sleep intervals independent of the host machine's local timezone.
- **Crash Recovery & Dry-Run Mode:** Syncs existing short F&O positions from Kite on startup (`syncOpenPositionFromBroker`) and defaults to `DRY_RUN=true` for safe paper simulation.

---

## Project Structure

```text
src/
├── auth.ts                    # CLI helper to generate daily Kite Connect access_token
├── config.ts                  # Typed env loader with NIFTY/BANKNIFTY/FINNIFTY/MIDCPNIFTY/SENSEX presets
├── index.ts                   # Main candle-aligned execution loop & graceful shutdown
├── types.ts                   # Shared domain interfaces (Candles, Supertrend, Contracts, Positions)
├── indicators/
│   └── supertrend.ts          # Wilder's RMA Supertrend(7, 3) & closed-candle filter
├── kite/
│   └── broker.ts              # BrokerClient interface & KiteConnect v5 wrapper with instrument caching
├── strategy/
│   ├── algo.ts                # Core entry, hold, flip/reversal, EOD square-off & order verification logic
│   └── atmResolver.ts         # Active expiry selection & closest-strike ATM option resolver
├── utils/
│   ├── logger.ts              # Structured timestamped logger
│   └── time.ts                # Timezone-independent IST market & candle-boundary helpers
└── tests/
    ├── algo.test.ts           # Strategy, ATM resolution, dry-run, opening window & rejection tests
    └── supertrend.test.ts     # Indicator math, flips & closed-candle filtering tests
```

---

## Prerequisites

- **Node.js** `>= 20.0.0` (tested on Node `v26.10.0`)
- **Zerodha Kite Connect Developer App** (`KITE_API_KEY` and `KITE_API_SECRET`) with historical data access and F&O (`NFO` / `BFO`) enabled
- **Whitelisted Static IP** on `developers.kite.trade` for live order placement (required under SEBI/exchange retail algo rules)

---

## Setup & Usage

1. **Install dependencies:**
   ```bash
   npm install
   ```

2. **Configure environment:**
   ```bash
   cp .env.example .env
   ```
   Set `KITE_API_KEY` and `KITE_API_SECRET` in `.env`.

3. **Generate daily access token:**
   ```bash
   npm run auth
   # Open the printed Kite login URL, complete 2FA, copy `request_token` from the redirect URL:
   npm run auth -- <REQUEST_TOKEN>
   ```
   Save the printed `KITE_ACCESS_TOKEN` in `.env`.

4. **Run in Paper / Dry-Run mode (`DRY_RUN=true` by default):**
   ```bash
   npm run dev
   ```
   Optional CLI flags:
   - `--once` — Run a single evaluation cycle and exit
   - `--ignore-market-hours` — Bypass the `09:15`–`15:30 IST` market-hours check for off-market testing

5. **Run in Live Trading mode:**
   Set `DRY_RUN=false` in `.env`, then build and start:
   ```bash
   npm run build
   npm start
   ```

---

## Deploying on a DigitalOcean Droplet (Ubuntu)

1. **Create a Droplet:** Choose Ubuntu 24.04 LTS in the **Bangalore (`blr1`)** region (\$6/mo 1 GB RAM recommended).
2. **Configure Kite App:** On `developers.kite.trade`:
   - Whitelist the Droplet's public IPv4 address under your Kite Connect profile.
   - Set your Kite App **Redirect URL** to `http://<DROPLET_IP>:3000/callback`.
3. **Open Port 3000 (if UFW firewall is enabled):**
   ```bash
   sudo ufw allow 3000/tcp
   ```
4. **Install Node.js 22 & PM2:**
   ```bash
   curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
   sudo apt-get install -y nodejs git
   sudo npm install -g pm2
   ```
5. **Clone, Configure, Build & Start:**
   ```bash
   git clone <YOUR_GITHUB_REPO_URL>
   cd supertrend-trading
   cp .env.example .env
   nano .env   # Fill KITE_API_KEY, KITE_API_SECRET, LOTS, DRY_RUN=false, SQUARE_OFF_TIME_IST=14:00
   npm install
   npm run build
   pm2 start ecosystem.config.cjs
   pm2 save
   ```
6. **1-Click Daily Morning Login (after 7:30 AM IST, before 09:15 IST):**
   - Open `http://<DROPLET_IP>:3000/login` in your phone/desktop browser and complete Zerodha 2FA.
   - Kite redirects to `/callback`, which automatically exchanges `request_token`, saves `KITE_ACCESS_TOKEN` to `.env`, and updates the live running algo in memory—no SSH or restart needed!
   - Check status anytime at `http://<DROPLET_IP>:3000/health`.

---

## Configuration (`.env`)

| Variable | Default | Description |
| --- | --- | --- |
| `UNDERLYING` | `NIFTY` | Preset (`NIFTY`, `BANKNIFTY`, `FINNIFTY`, `MIDCPNIFTY`, `SENSEX`) |
| `SPOT_EXCHANGE` | *(from preset)* | Spot exchange override (e.g. `NSE`, `BSE`) |
| `SPOT_TRADINGSYMBOL` | *(from preset)* | Spot symbol override (e.g. `NIFTY 50`) |
| `DERIVATIVES_EXCHANGE` | *(from preset)* | Options exchange override (`NFO` or `BFO`) |
| `SUPERTREND_PERIOD` | `7` | Supertrend ATR period |
| `SUPERTREND_MULTIPLIER` | `3` | Supertrend ATR multiplier |
| `CANDLE_MINUTES` | `5` | Candle timeframe in minutes (`1`, `3`, `5`, `10`, `15`, `30`, `60`) |
| `LOTS` | `1` | Number of option lots per trade |
| `PRODUCT` | `MIS` | Margin product (`MIS` or `NRML`) |
| `ORDER_TYPE` | `MARKET` | Order type (`MARKET` or `LIMIT`) |
| `MARKET_PROTECTION` | `-1` | Market protection % for `MARKET` orders (`-1` = system auto, or `> 0` to `100`) |
| `EXPIRY_OFFSET` | `0` | `0` = nearest active expiry, `1` = next expiry |
| `LOOKBACK_DAYS` | `7` | Calendar days of historical candles fetched for ATR convergence |
| `ENTER_ON_START` | `true` | Enter immediately on startup trend or wait for next flip |
| `TRADING_START_TIME_IST` | `09:15` | Trading start time in IST (`HH:MM`) |
| `SQUARE_OFF_TIME_IST` | `14:00` | Auto square-off time in IST (`HH:MM`, blank to disable) |
| `ORDER_TAG` | `ST73ATM` | Kite order tag (alphanumeric, max 20 chars) |
| `DRY_RUN` | `true` | Simulates orders when `true`; places live orders when `false` |
| `AUTH_SERVER_PORT` | `3000` | Port for built-in `/login`, `/callback`, `/health` server (`0` disables) |
| `AUTH_SERVER_HOST` | `0.0.0.0` | Bind host for built-in HTTP server |
| `AUTH_CALLBACK_PATH` | `/callback` | OAuth callback path matching Kite App Redirect URL |

---

## Testing & Verification

```bash
npm run typecheck
npm run build
npm test
```

Uses Node's built-in `node:test` runner with mocked broker responses to verify Supertrend math, closed-candle filtering, ATM strike selection, opening-window behavior, hold/flip transitions, order rejection handling, and startup position sync.

---

## Disclaimer

This project is provided for educational and portfolio purposes. Algorithmic options selling carries substantial financial risk. Always test thoroughly in `DRY_RUN=true` mode before deploying live capital.
