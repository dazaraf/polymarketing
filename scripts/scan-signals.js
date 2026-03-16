#!/usr/bin/env node

/**
 * Polymarket Signal Scanner v1.0
 *
 * Standalone Gamma API scanner — separated from fetch-briefing-data.js
 * Scans ALL open markets, scores them against TCC rules, detects arbitrage.
 *
 * Usage:
 *   node scan-signals.js              # full scan, print results
 *   node scan-signals.js --json       # output raw JSON
 *   node scan-signals.js --watch      # continuous scan every 15 min
 *
 * Output: data/signals.json (latest), data/signals-history.json (append log)
 */

const https = require('https');
const fs = require('fs');
const path = require('path');

// ============================================================
// PATHS
// ============================================================

const ROOT = path.join(__dirname, '..');
const DATA_DIR = path.join(ROOT, 'data');
const CONFIG_PATH = path.join(ROOT, 'config', 'briefing-config.json');
const SIGNALS_PATH = path.join(DATA_DIR, 'signals.json');
const SIGNALS_PREV_PATH = path.join(DATA_DIR, 'signals-previous.json');
const HISTORY_PATH = path.join(DATA_DIR, 'signals-history.json');

if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });

// ============================================================
// CONFIG
// ============================================================

const config = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8'));

// TCC Rules — these are law
const TCC = {
  maxEntryOdds: 0.30,        // only enter < 30%
  newsMaxOdds: 0.50,         // news trades only < 50%
  noChaseAbove: 0.70,        // never chase > 70%
  minVolume24h: 5000,        // minimum 24h volume in USD
  minLiquidity: 2000,        // minimum CLOB liquidity
  maxSpread: 0.15,           // max bid-ask spread (15%)
  maxDaysToResolve: 90,      // time-bound: resolves within 90 days
  minScore: 40,              // minimum signal score to report
};

// Catalyst calendar from config
const CATALYSTS = [];
if (config.calendar) {
  for (const dates of [config.calendar.fomc || [], config.calendar.cpi || [], config.calendar.nfp || []]) {
    for (const d of dates) CATALYSTS.push(d);
  }
  for (const e of [...(config.calendar.crypto || []), ...(config.calendar.earnings || []), ...(config.calendar.unlocks || [])]) {
    if (e.date) CATALYSTS.push(e.date);
  }
}

// Watchlist slugs from config (for bonus scoring)
const WATCHLIST_SLUGS = [];
if (config.sections?.polymarket?.categories) {
  for (const cat of Object.values(config.sections.polymarket.categories)) {
    for (const slug of (cat.slugs || [])) WATCHLIST_SLUGS.push(slug);
  }
}

// ============================================================
// HTTP helper
// ============================================================

function fetch(url, timeoutMs = 15000) {
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error(`Timeout: ${url.slice(0, 80)}...`)), timeoutMs);
    https.get(url, { headers: { 'User-Agent': 'PolyScanner/1.0' } }, (res) => {
      let data = '';
      res.on('data', chunk => data += chunk);
      res.on('end', () => {
        clearTimeout(timeout);
        try { resolve(JSON.parse(data)); }
        catch { resolve(data); }
      });
    }).on('error', (err) => {
      clearTimeout(timeout);
      reject(err);
    });
  });
}

// ============================================================
// GAMMA API — fetch all open markets
// ============================================================

async function fetchAllMarkets() {
  console.log('📊 Fetching all open Polymarket markets...');
  const allMarkets = [];
  let offset = 0;
  const limit = 200;

  while (true) {
    try {
      const page = await fetch(`https://gamma-api.polymarket.com/markets?closed=false&limit=${limit}&offset=${offset}`);
      if (!Array.isArray(page) || page.length === 0) break;
      allMarkets.push(...page);
      console.log(`   Fetched ${allMarkets.length} markets (offset ${offset})...`);
      if (page.length < limit) break;
      offset += limit;
    } catch (err) {
      console.log(`   Error at offset ${offset}: ${err.message}`);
      break;
    }
  }

  console.log(`   Total: ${allMarkets.length} open markets\n`);
  return allMarkets;
}

// ============================================================
// MARKET PARSER — normalize raw Gamma data
// ============================================================

function parseMarket(raw) {
  const outcomes = safeJSON(raw.outcomes, []);
  const prices = safeJSON(raw.outcomePrices, []);

  const yesPrice = parseFloat(prices[0] || 0);
  const noPrice = parseFloat(prices[1] || 0);
  const volume24h = parseFloat(raw.volume24hr || 0);
  const totalVolume = parseFloat(raw.volumeNum || 0);
  const liquidity = parseFloat(raw.liquidityClob || 0);
  const bestBid = parseFloat(raw.bestBid || 0);
  const bestAsk = parseFloat(raw.bestAsk || 0);
  const spread = bestAsk > 0 && bestBid > 0 ? bestAsk - bestBid : null;
  const spreadPct = bestAsk > 0 ? spread / bestAsk : null;

  // End date
  let endDate = null;
  let daysToResolve = null;
  if (raw.endDate) {
    endDate = new Date(raw.endDate);
    daysToResolve = Math.ceil((endDate - new Date()) / 86400000);
  }

  return {
    slug: raw.slug || '',
    question: raw.question || '',
    conditionId: raw.conditionId || '',
    outcomes,
    yesPrice,
    noPrice,
    yesNoCombined: yesPrice + noPrice,
    volume24h: Math.round(volume24h),
    totalVolume: Math.round(totalVolume),
    liquidity: Math.round(liquidity),
    bestBid,
    bestAsk,
    spread: spread ? Math.round(spread * 1000) / 1000 : null,
    spreadPct: spreadPct ? Math.round(spreadPct * 1000) / 10 : null,
    endDate: endDate ? endDate.toISOString().split('T')[0] : null,
    daysToResolve,
    description: (raw.description || '').slice(0, 300),
  };
}

function safeJSON(val, fallback) {
  if (Array.isArray(val)) return val;
  if (typeof val === 'string') {
    try { return JSON.parse(val); } catch { return fallback; }
  }
  return fallback;
}

// ============================================================
// SIGNAL SCORING — TCC rules
// ============================================================

function scoreTCC(market) {
  let score = 0;
  const reasons = [];
  const flags = [];

  // 1. Price in range (0-30 points)
  if (market.yesPrice > 0 && market.yesPrice <= TCC.maxEntryOdds) {
    // Lower = better. 5% odds = 30pts, 30% = 10pts
    const priceScore = Math.round(30 * (1 - market.yesPrice / TCC.maxEntryOdds));
    score += priceScore;
    reasons.push(`YES at ${(market.yesPrice * 100).toFixed(1)}% (${priceScore}pts)`);
  } else if (market.yesPrice > TCC.maxEntryOdds && market.yesPrice <= TCC.newsMaxOdds) {
    score += 5;
    reasons.push(`YES at ${(market.yesPrice * 100).toFixed(1)}% — news trade zone only`);
    flags.push('NEWS_ZONE');
  } else {
    return null; // skip markets above 50% — no edge per TCC
  }

  // 2. Volume (0-20 points)
  if (market.volume24h >= TCC.minVolume24h) {
    const volScore = Math.min(20, Math.round(20 * Math.min(market.volume24h / 100000, 1)));
    score += volScore;
    reasons.push(`Vol $${fmtK(market.volume24h)} (${volScore}pts)`);
  } else {
    flags.push('LOW_VOL');
  }

  // 3. Liquidity (0-15 points)
  if (market.liquidity >= TCC.minLiquidity) {
    const liqScore = Math.min(15, Math.round(15 * Math.min(market.liquidity / 50000, 1)));
    score += liqScore;
    reasons.push(`Liq $${fmtK(market.liquidity)} (${liqScore}pts)`);
  } else {
    flags.push('LOW_LIQ');
  }

  // 4. Time-bound (0-15 points)
  if (market.daysToResolve !== null && market.daysToResolve > 0 && market.daysToResolve <= TCC.maxDaysToResolve) {
    const timeScore = Math.round(15 * (1 - market.daysToResolve / TCC.maxDaysToResolve));
    score += timeScore;
    reasons.push(`Resolves in ${market.daysToResolve}d (${timeScore}pts)`);
  } else if (market.daysToResolve === null) {
    flags.push('NO_END_DATE');
  } else if (market.daysToResolve > TCC.maxDaysToResolve) {
    flags.push('TOO_FAR_OUT');
  }

  // 5. Spread (0-10 points)
  if (market.spreadPct !== null && market.spreadPct <= TCC.maxSpread * 100) {
    const spreadScore = Math.round(10 * (1 - (market.spreadPct / 100) / TCC.maxSpread));
    score += spreadScore;
    reasons.push(`Spread ${market.spreadPct}% (${spreadScore}pts)`);
  } else if (market.spreadPct !== null) {
    flags.push('WIDE_SPREAD');
  }

  // 6. Catalyst match (0-10 bonus)
  if (market.endDate && CATALYSTS.includes(market.endDate)) {
    score += 10;
    reasons.push('Catalyst date match (+10)');
    flags.push('CATALYST');
  }

  // 7. Watchlist match (0-5 bonus)
  const onWatchlist = WATCHLIST_SLUGS.some(s => market.slug.includes(s));
  if (onWatchlist) {
    score += 5;
    reasons.push('On watchlist (+5)');
    flags.push('WATCHLIST');
  }

  // Cap at 100
  score = Math.min(100, score);

  return { score, reasons, flags };
}

// ============================================================
// ARBITRAGE DETECTION
// ============================================================

function detectArbitrage(markets) {
  const arbs = [];

  // --- Type 1: Single market YES+NO < $1 ---
  for (const m of markets) {
    if (m.yesPrice > 0 && m.noPrice > 0) {
      const combined = m.yesPrice + m.noPrice;
      if (combined < 0.98) {
        const profit = (1 - combined) * 100;
        arbs.push({
          type: 'YES_NO_UNDERPRICED',
          slug: m.slug,
          question: m.question,
          yesPrice: m.yesPrice,
          noPrice: m.noPrice,
          combined: Math.round(combined * 1000) / 1000,
          profitPct: Math.round(profit * 10) / 10,
          liquidity: m.liquidity,
          volume24h: m.volume24h,
          description: `Buy YES @ ${(m.yesPrice * 100).toFixed(1)}¢ + NO @ ${(m.noPrice * 100).toFixed(1)}¢ = ${(combined * 100).toFixed(1)}¢ → guaranteed ${profit.toFixed(1)}% profit`,
        });
      }
    }
  }

  // --- Type 2: Wide spread capture opportunities ---
  for (const m of markets) {
    if (m.bestBid > 0 && m.bestAsk > 0 && m.spread !== null) {
      const spreadCapture = m.spread;
      // Interesting if spread > 5¢ AND market has some volume
      if (spreadCapture > 0.05 && m.volume24h > 1000 && m.liquidity > 1000) {
        arbs.push({
          type: 'SPREAD_CAPTURE',
          slug: m.slug,
          question: m.question,
          bestBid: m.bestBid,
          bestAsk: m.bestAsk,
          spread: Math.round(spreadCapture * 1000) / 10,
          spreadPct: m.spreadPct,
          liquidity: m.liquidity,
          volume24h: m.volume24h,
          description: `Bid ${(m.bestBid * 100).toFixed(1)}¢ / Ask ${(m.bestAsk * 100).toFixed(1)}¢ — ${(spreadCapture * 100).toFixed(1)}¢ spread on $${fmtK(m.volume24h)} daily vol`,
        });
      }
    }
  }

  // --- Type 3: YES+NO > $1.02 (overpriced — can sell both sides) ---
  for (const m of markets) {
    if (m.yesPrice > 0 && m.noPrice > 0) {
      const combined = m.yesPrice + m.noPrice;
      if (combined > 1.02) {
        const profit = (combined - 1) * 100;
        arbs.push({
          type: 'YES_NO_OVERPRICED',
          slug: m.slug,
          question: m.question,
          yesPrice: m.yesPrice,
          noPrice: m.noPrice,
          combined: Math.round(combined * 1000) / 1000,
          profitPct: Math.round(profit * 10) / 10,
          liquidity: m.liquidity,
          volume24h: m.volume24h,
          description: `Sell YES @ ${(m.yesPrice * 100).toFixed(1)}¢ + NO @ ${(m.noPrice * 100).toFixed(1)}¢ = ${(combined * 100).toFixed(1)}¢ → ${profit.toFixed(1)}% profit`,
        });
      }
    }
  }

  // Sort each type by profitability
  arbs.sort((a, b) => (b.profitPct || b.spread || 0) - (a.profitPct || a.spread || 0));

  return arbs;
}

// ============================================================
// MULTI-OUTCOME EVENT ARB DETECTION
// ============================================================

async function detectEventArbs(allRawMarkets) {
  // Group markets by event — multiple outcomes in same event can sum to != 100%
  const events = {};
  for (const raw of allRawMarkets) {
    const eventSlug = raw.groupItemTitle || raw.eventSlug || '';
    if (!eventSlug) continue;
    if (!events[eventSlug]) events[eventSlug] = [];
    const prices = safeJSON(raw.outcomePrices, []);
    const yesPrice = parseFloat(prices[0] || 0);
    if (yesPrice > 0) {
      events[eventSlug].push({
        slug: raw.slug,
        question: raw.question,
        yesPrice,
      });
    }
  }

  const arbs = [];
  for (const [eventSlug, markets] of Object.entries(events)) {
    if (markets.length < 2) continue;
    const totalYes = markets.reduce((sum, m) => sum + m.yesPrice, 0);
    // In a mutually exclusive event, all YES prices should sum to ~1.00
    // If significantly under or over, there's an arb
    if (totalYes < 0.92 && markets.length >= 3) {
      arbs.push({
        type: 'EVENT_UNDERPRICED',
        eventSlug,
        markets: markets.map(m => ({ q: m.question.slice(0, 80), yes: m.yesPrice })),
        totalYes: Math.round(totalYes * 1000) / 1000,
        profitPct: Math.round((1 - totalYes) * 1000) / 10,
        description: `${markets.length} outcomes sum to ${(totalYes * 100).toFixed(1)}% — buy all YES for guaranteed ${((1 - totalYes) * 100).toFixed(1)}% profit`,
      });
    }
    if (totalYes > 1.08 && markets.length >= 3) {
      arbs.push({
        type: 'EVENT_OVERPRICED',
        eventSlug,
        markets: markets.map(m => ({ q: m.question.slice(0, 80), yes: m.yesPrice })),
        totalYes: Math.round(totalYes * 1000) / 1000,
        profitPct: Math.round((totalYes - 1) * 1000) / 10,
        description: `${markets.length} outcomes sum to ${(totalYes * 100).toFixed(1)}% — sell all YES for guaranteed ${((totalYes - 1) * 100).toFixed(1)}% profit`,
      });
    }
  }

  return arbs;
}

// ============================================================
// CHANGE DETECTION — compare to previous scan
// ============================================================

function detectChanges(currentSignals, previousSignals) {
  if (!previousSignals || !previousSignals.tccSignals) return { newSignals: currentSignals, movers: [] };

  const prevMap = {};
  for (const s of previousSignals.tccSignals) prevMap[s.slug] = s;

  const newSignals = [];
  const movers = [];

  for (const s of currentSignals) {
    const prev = prevMap[s.slug];
    if (!prev) {
      newSignals.push(s);
    } else {
      const priceDelta = Math.abs(s.yesPrice - prev.yesPrice);
      const scoreDelta = s.score - prev.score;
      if (priceDelta >= 0.05 || Math.abs(scoreDelta) >= 10) {
        movers.push({
          ...s,
          prevYesPrice: prev.yesPrice,
          priceDelta: Math.round((s.yesPrice - prev.yesPrice) * 1000) / 1000,
          prevScore: prev.score,
          scoreDelta,
        });
      }
    }
  }

  return { newSignals, movers };
}

// ============================================================
// OUTPUT FORMATTING
// ============================================================

function printSignals(signals, arbs, eventArbs, changes) {
  const divider = '═'.repeat(60);

  console.log(`\n${divider}`);
  console.log(`  🔍 POLYMARKET SIGNAL SCAN — ${new Date().toISOString().split('T')[0]}`);
  console.log(`${divider}\n`);

  // --- TCC Signals ---
  if (signals.length === 0) {
    console.log('📭 No TCC signals found matching criteria.\n');
  } else {
    console.log(`🎯 TCC SIGNALS (${signals.length} found)\n`);
    for (const s of signals.slice(0, 20)) {
      const flags = s.flags.length > 0 ? ` [${s.flags.join(', ')}]` : '';
      console.log(`  📊 ${s.question}`);
      console.log(`     Score: ${s.score}/100 | YES: ${(s.yesPrice * 100).toFixed(1)}%${flags}`);
      console.log(`     Vol: $${fmtK(s.volume24h)} | Liq: $${fmtK(s.liquidity)} | Spread: ${s.spreadPct !== null ? s.spreadPct + '%' : 'N/A'}`);
      if (s.endDate) console.log(`     Resolves: ${s.endDate} (${s.daysToResolve}d)`);
      console.log(`     ${s.reasons.join(' · ')}`);
      console.log('');
    }
  }

  // --- Arbitrage ---
  const yesNoArbs = arbs.filter(a => a.type === 'YES_NO_UNDERPRICED' || a.type === 'YES_NO_OVERPRICED');
  const spreadArbs = arbs.filter(a => a.type === 'SPREAD_CAPTURE');

  if (yesNoArbs.length > 0) {
    console.log(`${divider}`);
    console.log(`💰 YES/NO ARBITRAGE (${yesNoArbs.length} found)\n`);
    for (const a of yesNoArbs.slice(0, 10)) {
      console.log(`  ${a.type === 'YES_NO_UNDERPRICED' ? '🟢' : '🔴'} ${a.question}`);
      console.log(`     ${a.description}`);
      console.log(`     Liq: $${fmtK(a.liquidity)} | Vol: $${fmtK(a.volume24h)}`);
      console.log('');
    }
  }

  if (eventArbs.length > 0) {
    console.log(`${divider}`);
    console.log(`🎲 EVENT ARBITRAGE (${eventArbs.length} found)\n`);
    for (const a of eventArbs.slice(0, 10)) {
      console.log(`  ${a.type === 'EVENT_UNDERPRICED' ? '🟢' : '🔴'} ${a.eventSlug}`);
      console.log(`     ${a.description}`);
      for (const m of a.markets.slice(0, 5)) {
        console.log(`       → ${m.q} @ ${(m.yes * 100).toFixed(1)}%`);
      }
      if (a.markets.length > 5) console.log(`       ... +${a.markets.length - 5} more`);
      console.log('');
    }
  }

  if (spreadArbs.length > 0) {
    console.log(`${divider}`);
    console.log(`📈 SPREAD CAPTURE (${spreadArbs.length} found — top 10)\n`);
    for (const a of spreadArbs.slice(0, 10)) {
      console.log(`  💸 ${a.question}`);
      console.log(`     ${a.description}`);
      console.log('');
    }
  }

  // --- Changes from last scan ---
  if (changes.newSignals.length > 0) {
    console.log(`${divider}`);
    console.log(`🆕 NEW SIGNALS SINCE LAST SCAN (${changes.newSignals.length})\n`);
    for (const s of changes.newSignals.slice(0, 5)) {
      console.log(`  ⚡ ${s.question} — Score: ${s.score} | YES: ${(s.yesPrice * 100).toFixed(1)}%`);
    }
    console.log('');
  }

  if (changes.movers.length > 0) {
    console.log(`${divider}`);
    console.log(`📉 BIG MOVERS SINCE LAST SCAN (${changes.movers.length})\n`);
    for (const m of changes.movers.slice(0, 5)) {
      const dir = m.priceDelta > 0 ? '↑' : '↓';
      console.log(`  ${dir} ${m.question}`);
      console.log(`     YES: ${(m.prevYesPrice * 100).toFixed(1)}% → ${(m.yesPrice * 100).toFixed(1)}% (${m.priceDelta > 0 ? '+' : ''}${(m.priceDelta * 100).toFixed(1)}%) | Score: ${m.prevScore} → ${m.score}`);
    }
    console.log('');
  }

  // Summary
  console.log(`${divider}`);
  console.log(`📋 SUMMARY`);
  console.log(`   TCC signals: ${signals.length} (score ≥${TCC.minScore})`);
  console.log(`   YES/NO arbs: ${yesNoArbs.length}`);
  console.log(`   Event arbs:  ${eventArbs.length}`);
  console.log(`   Spread opps: ${spreadArbs.length}`);
  console.log(`   New signals: ${changes.newSignals.length}`);
  console.log(`   Big movers:  ${changes.movers.length}`);
  console.log(`${divider}\n`);
}

// ============================================================
// HELPERS
// ============================================================

function fmtK(n) {
  if (n >= 1000000) return (n / 1000000).toFixed(1) + 'M';
  if (n >= 1000) return (n / 1000).toFixed(1) + 'k';
  return String(Math.round(n));
}

// ============================================================
// MAIN
// ============================================================

async function scan() {
  const startTime = Date.now();

  // 1. Fetch all markets
  const rawMarkets = await fetchAllMarkets();
  if (rawMarkets.length === 0) {
    console.log('❌ No markets fetched. Exiting.');
    return null;
  }

  // 2. Parse all markets
  const markets = rawMarkets.map(parseMarket);

  // 3. Score against TCC rules
  const tccSignals = [];
  for (const m of markets) {
    const result = scoreTCC(m);
    if (result && result.score >= TCC.minScore) {
      tccSignals.push({ ...m, ...result });
    }
  }
  tccSignals.sort((a, b) => b.score - a.score);

  // 4. Detect arbitrage
  const arbs = detectArbitrage(markets);
  const eventArbs = await detectEventArbs(rawMarkets);

  // 5. Load previous scan for change detection
  let previousSignals = null;
  if (fs.existsSync(SIGNALS_PATH)) {
    try { previousSignals = JSON.parse(fs.readFileSync(SIGNALS_PATH, 'utf8')); } catch {}
  }
  const changes = detectChanges(tccSignals, previousSignals);

  // 6. Save results
  const results = {
    scannedAt: new Date().toISOString(),
    marketsScanned: markets.length,
    scanDuration: Date.now() - startTime,
    tccSignals,
    arbitrage: arbs,
    eventArbitrage: eventArbs,
  };

  // Rotate previous
  if (fs.existsSync(SIGNALS_PATH)) {
    fs.writeFileSync(SIGNALS_PREV_PATH, fs.readFileSync(SIGNALS_PATH, 'utf8'));
  }
  fs.writeFileSync(SIGNALS_PATH, JSON.stringify(results, null, 2));

  // Append to history (keep last 100 scans summary)
  let history = [];
  if (fs.existsSync(HISTORY_PATH)) {
    try { history = JSON.parse(fs.readFileSync(HISTORY_PATH, 'utf8')); } catch {}
  }
  history.push({
    scannedAt: results.scannedAt,
    signalCount: tccSignals.length,
    arbCount: arbs.length,
    eventArbCount: eventArbs.length,
    topSignal: tccSignals[0] ? { slug: tccSignals[0].slug, score: tccSignals[0].score, yesPrice: tccSignals[0].yesPrice } : null,
  });
  if (history.length > 100) history = history.slice(-100);
  fs.writeFileSync(HISTORY_PATH, JSON.stringify(history, null, 2));

  // 7. Output
  const args = process.argv.slice(2);
  if (args.includes('--json')) {
    console.log(JSON.stringify(results, null, 2));
  } else {
    printSignals(tccSignals, arbs, eventArbs, changes);
  }

  return results;
}

// Watch mode
async function watchMode() {
  const INTERVAL = 15 * 60 * 1000; // 15 minutes
  console.log(`👁️  Watch mode — scanning every 15 minutes. Ctrl+C to stop.\n`);
  while (true) {
    await scan();
    console.log(`⏳ Next scan in 15 minutes...\n`);
    await new Promise(r => setTimeout(r, INTERVAL));
  }
}

// Entry point
const args = process.argv.slice(2);
if (args.includes('--watch')) {
  watchMode().catch(console.error);
} else {
  scan().catch(console.error);
}
