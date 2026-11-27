# Supertrend (7, 3) Kite Connect ATM Option Seller

Automated Node.js + TypeScript trading algorithm that connects to Zerodha Kite Connect, computes the **Supertrend (7, 3)** indicator on **5-minute candles**, and sells ATM options:

- **Supertrend is GREEN** → **SELL ATM PE** option
- **Supertrend is RED** → **SELL ATM CE** option
- Automatically **squares off** the opposite leg before opening the new leg on a trend reversal, and avoids duplicate entries while holding a matching leg.

## Setup

1. Install dependencies:
   ```bash
   npm install
   ```

2. Create `.env` from `.env.example`:
   ```bash
   cp .env.example .env
   ```
   Fill in `KITE_API_KEY` and `KITE_API_SECRET`.

3. Generate your daily `KITE_ACCESS_TOKEN`:
   ```bash
   npm run auth
   # Open the printed Kite login URL, sign in, copy `request_token` from redirect URL, then:
   npm run auth -- <REQUEST_TOKEN>
   ```
   Paste the resulting `KITE_ACCESS_TOKEN` into `.env`.

## Running

- **Paper / Dry-run mode** (`DRY_RUN=true` by default in `.env.example`):
  ```bash
  npm run dev
  ```
- **Run a single evaluation cycle**:
  ```bash
  npm run dev -- --once
  ```
- **Live trading**: Set `DRY_RUN=false` in `.env`, build, and run:
  ```bash
  npm run build
  npm start
  ```

## Tests

```bash
npm test
```

## Configuration (`.env`)

| Variable | Default | Description |
| --- | --- | --- |
| `UNDERLYING` | `NIFTY` | Preset (`NIFTY`, `BANKNIFTY`, `FINNIFTY`, `MIDCPNIFTY`, `SENSEX`) |
| `SUPERTREND_PERIOD` | `7` | Supertrend ATR period |
| `SUPERTREND_MULTIPLIER` | `3` | Supertrend multiplier |
| `CANDLE_MINUTES` | `5` | Candle timeframe in minutes |
| `LOTS` | `1` | Number of option lots to sell |
| `PRODUCT` | `MIS` | `MIS` (intraday) or `NRML` |
| `ORDER_TYPE` | `MARKET` | `MARKET` or `LIMIT` |
| `EXPIRY_OFFSET` | `0` | `0` for nearest expiry, `1` for next expiry |
| `ENTER_ON_START` | `true` | Enter immediately on startup signal or wait for next flip |
| `SQUARE_OFF_TIME_IST` | `15:20` | Auto square-off time in IST (blank to disable) |
| `DRY_RUN` | `true` | Simulates orders when `true`; places live orders when `false` |
