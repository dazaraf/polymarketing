# Polymarketing

Polymarket signal scanner — scans all open markets for mispriced odds and arbitrage opportunities.

## What it does

1. **TCC Signals** — Scores markets 0-100 based on price (<30% odds), volume, liquidity, time-to-resolve, spread tightness, catalyst match, and watchlist match
2. **YES/NO Arbitrage** — Finds markets where buying both sides costs <98¢ or selling both sides yields >$1.02
3. **Event Arbitrage** — Finds multi-outcome events where all YES prices sum to <92% or >108%
4. **Spread Capture** — Finds wide bid-ask spreads (>5¢) on liquid markets

## Usage

```bash
# Single scan with formatted output
node scripts/scan-signals.js

# Raw JSON output
node scripts/scan-signals.js --json

# Continuous scan every 15 minutes
node scripts/scan-signals.js --watch

# Generate HTML dashboard
node scripts/scan-signals.js && node scripts/generate-signals-report.js
open data/signals-report.html
```

## Hourly cron (optional)

```bash
# Add to crontab for auto-updates
17 * * * * cd /path/to/polymarketing && node scripts/scan-signals.js --json > /dev/null 2>&1 && node scripts/generate-signals-report.js > /dev/null 2>&1
```

## Output files

| File | Description |
|------|-------------|
| `data/signals.json` | Latest full scan results |
| `data/signals-previous.json` | Previous scan (for change detection) |
| `data/signals-history.json` | Rolling log of last 100 scans |
| `data/signals-report.html` | HTML dashboard (open in browser) |

## Config

Edit `config/briefing-config.json` to customize:
- **Watchlist slugs** — markets to boost in scoring
- **Catalyst calendar** — FOMC, CPI, NFP dates for bonus scoring

## Zero dependencies

Node.js only. No npm install needed. Uses the public [Gamma API](https://gamma-api.polymarket.com) (no auth required).
