#!/usr/bin/env node

/**
 * Generate a self-contained HTML report from data/signals.json
 * Usage: node scripts/generate-signals-report.js
 * Output: data/signals-report.html (open in browser)
 */

const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const SIGNALS_PATH = path.join(ROOT, 'data', 'signals.json');
const OUTPUT_PATH = path.join(ROOT, 'data', 'signals-report.html');

const data = JSON.parse(fs.readFileSync(SIGNALS_PATH, 'utf8'));

function fmtK(n) {
  if (n >= 1000000) return (n / 1000000).toFixed(1) + 'M';
  if (n >= 1000) return (n / 1000).toFixed(1) + 'k';
  return String(Math.round(n));
}

function esc(s) {
  return String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

const scanDate = data.scannedAt ? new Date(data.scannedAt).toLocaleString() : 'Unknown';
const generatedAt = new Date().toISOString();
const signals = data.tccSignals || [];
const arbs = data.arbitrage || [];
const eventArbs = data.eventArbitrage || [];
const yesNoArbs = arbs.filter(a => a.type === 'YES_NO_UNDERPRICED' || a.type === 'YES_NO_OVERPRICED');
const spreadArbs = arbs.filter(a => a.type === 'SPREAD_CAPTURE');

const html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>Polymarket Signal Report</title>
<style>
  * { margin: 0; padding: 0; box-sizing: border-box; }
  body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; background: #fff; color: #1a1a1a; padding: 20px; max-width: 1200px; margin: 0 auto; }
  h1 { font-size: 1.8rem; margin-bottom: 4px; }
  .subtitle { color: #666; margin-bottom: 24px; font-size: 0.95rem; }
  .stats { display: grid; grid-template-columns: repeat(auto-fit, minmax(160px, 1fr)); gap: 12px; margin-bottom: 32px; }
  .stat { background: #f8f8f8; border: 1px solid #e0e0e0; border-radius: 8px; padding: 16px; text-align: center; }
  .stat-value { font-size: 1.8rem; font-weight: 700; color: #e67e22; }
  .stat-label { font-size: 0.8rem; color: #666; text-transform: uppercase; letter-spacing: 0.5px; margin-top: 4px; }
  .section { margin-bottom: 32px; }
  .section-header { font-size: 1.2rem; font-weight: 700; margin-bottom: 12px; padding-bottom: 8px; border-bottom: 2px solid #e67e22; display: flex; align-items: center; gap: 8px; }
  .badge { display: inline-block; background: #e67e22; color: #fff; font-size: 0.75rem; padding: 2px 8px; border-radius: 12px; font-weight: 600; }
  table { width: 100%; border-collapse: collapse; font-size: 0.85rem; }
  th { background: #f5f5f5; text-align: left; padding: 10px 12px; font-weight: 600; border-bottom: 2px solid #ddd; position: sticky; top: 0; cursor: pointer; user-select: none; white-space: nowrap; }
  th:hover { background: #eee; }
  th .sort-arrow { font-size: 0.7rem; margin-left: 4px; color: #999; }
  td { padding: 8px 12px; border-bottom: 1px solid #eee; vertical-align: top; }
  tr:hover td { background: #fdf6ee; }
  .score { font-weight: 700; font-size: 1rem; }
  .score-high { color: #27ae60; }
  .score-mid { color: #e67e22; }
  .score-low { color: #888; }
  .flag { display: inline-block; font-size: 0.65rem; padding: 1px 6px; border-radius: 4px; margin: 1px 2px; font-weight: 600; }
  .flag-CATALYST { background: #e8f5e9; color: #2e7d32; }
  .flag-WATCHLIST { background: #e3f2fd; color: #1565c0; }
  .flag-NEWS_ZONE { background: #fff3e0; color: #e65100; }
  .flag-LOW_VOL { background: #fce4ec; color: #c62828; }
  .flag-LOW_LIQ { background: #fce4ec; color: #c62828; }
  .flag-WIDE_SPREAD { background: #fce4ec; color: #c62828; }
  .flag-NO_END_DATE { background: #f3e5f5; color: #6a1b9a; }
  .flag-TOO_FAR_OUT { background: #f3e5f5; color: #6a1b9a; }
  .profit { color: #27ae60; font-weight: 600; }
  .question-cell { max-width: 400px; }
  .question-link { color: #1a1a1a; text-decoration: none; }
  .question-link:hover { color: #e67e22; text-decoration: underline; }
  .filter-bar { margin-bottom: 16px; display: flex; gap: 8px; flex-wrap: wrap; align-items: center; }
  .filter-bar input { padding: 8px 12px; border: 1px solid #ddd; border-radius: 6px; font-size: 0.85rem; width: 260px; }
  .filter-bar select { padding: 8px 12px; border: 1px solid #ddd; border-radius: 6px; font-size: 0.85rem; background: #fff; }
  .filter-bar label { font-size: 0.8rem; color: #666; }
  .tab-bar { display: flex; gap: 4px; margin-bottom: 20px; border-bottom: 2px solid #eee; }
  .tab { padding: 10px 20px; cursor: pointer; font-weight: 600; font-size: 0.9rem; color: #666; border-bottom: 3px solid transparent; margin-bottom: -2px; transition: all 0.15s; }
  .tab:hover { color: #333; }
  .tab.active { color: #e67e22; border-bottom-color: #e67e22; }
  .tab-count { font-size: 0.75rem; background: #f0f0f0; padding: 1px 6px; border-radius: 8px; margin-left: 4px; }
  .tab.active .tab-count { background: #fef0e0; color: #e67e22; }
  .panel { display: none; }
  .panel.active { display: block; }
  .empty { color: #999; padding: 40px; text-align: center; font-size: 0.95rem; }
  .arb-desc { font-size: 0.8rem; color: #555; margin-top: 2px; }
  .event-outcomes { font-size: 0.75rem; color: #777; margin-top: 4px; }
  .event-outcomes span { display: inline-block; background: #f5f5f5; padding: 1px 6px; border-radius: 3px; margin: 1px 2px; }
</style>
</head>
<body>

<h1>Polymarket Signal Report</h1>
<p class="subtitle">Scanned ${esc(scanDate)} &mdash; ${(data.marketsScanned || 0).toLocaleString()} markets in ${((data.scanDuration || 0) / 1000).toFixed(1)}s</p>
<p class="subtitle" style="margin-top:4px; font-size:0.82rem; color:#999;">Report generated: ${generatedAt} &mdash; updates every hour</p>

<div class="stats">
  <div class="stat"><div class="stat-value">${signals.length.toLocaleString()}</div><div class="stat-label">TCC Signals</div></div>
  <div class="stat"><div class="stat-value">${yesNoArbs.length}</div><div class="stat-label">YES/NO Arbs</div></div>
  <div class="stat"><div class="stat-value">${eventArbs.length.toLocaleString()}</div><div class="stat-label">Event Arbs</div></div>
  <div class="stat"><div class="stat-value">${spreadArbs.length}</div><div class="stat-label">Spread Opps</div></div>
  <div class="stat"><div class="stat-value">${(data.marketsScanned || 0).toLocaleString()}</div><div class="stat-label">Markets Scanned</div></div>
</div>

<div class="tab-bar">
  <div class="tab active" data-tab="signals">TCC Signals<span class="tab-count">${signals.length.toLocaleString()}</span></div>
  <div class="tab" data-tab="yesno">YES/NO Arb<span class="tab-count">${yesNoArbs.length}</span></div>
  <div class="tab" data-tab="events">Event Arb<span class="tab-count">${eventArbs.length.toLocaleString()}</span></div>
  <div class="tab" data-tab="spreads">Spread Capture<span class="tab-count">${spreadArbs.length}</span></div>
</div>

<!-- TCC SIGNALS -->
<div class="panel active" id="panel-signals">
  <div class="filter-bar">
    <input type="text" id="signal-search" placeholder="Search markets..." oninput="filterSignals()">
    <select id="signal-flag-filter" onchange="filterSignals()">
      <option value="">All flags</option>
      <option value="CATALYST">CATALYST</option>
      <option value="WATCHLIST">WATCHLIST</option>
      <option value="NEWS_ZONE">NEWS_ZONE</option>
      <option value="LOW_VOL">LOW_VOL</option>
      <option value="LOW_LIQ">LOW_LIQ</option>
      <option value="WIDE_SPREAD">WIDE_SPREAD</option>
    </select>
    <select id="signal-min-score" onchange="filterSignals()">
      <option value="40">Score >= 40</option>
      <option value="50">Score >= 50</option>
      <option value="60">Score >= 60</option>
      <option value="70">Score >= 70</option>
      <option value="80">Score >= 80</option>
    </select>
    <label><span id="signal-visible-count">${signals.length.toLocaleString()}</span> shown</label>
  </div>
  <table id="signals-table">
    <thead><tr>
      <th data-sort="score" data-dir="desc">Score <span class="sort-arrow">&#9660;</span></th>
      <th data-sort="question">Market</th>
      <th data-sort="yesPrice">YES %</th>
      <th data-sort="volume24h">24h Vol</th>
      <th data-sort="liquidity">Liquidity</th>
      <th data-sort="spreadPct">Spread</th>
      <th data-sort="daysToResolve">Resolves</th>
      <th>Flags</th>
    </tr></thead>
    <tbody>
${signals.map(s => {
  const scoreClass = s.score >= 70 ? 'score-high' : s.score >= 55 ? 'score-mid' : 'score-low';
  const flags = (s.flags || []).map(f => `<span class="flag flag-${esc(f)}">${esc(f)}</span>`).join('');
  const polyUrl = `https://polymarket.com/event/${esc(s.slug)}`;
  return `<tr data-score="${s.score}" data-flags="${(s.flags||[]).join(',')}" data-question="${esc(s.question).toLowerCase()}">
    <td><span class="score ${scoreClass}">${s.score}</span></td>
    <td class="question-cell"><a class="question-link" href="${polyUrl}" target="_blank">${esc(s.question)}</a></td>
    <td>${(s.yesPrice * 100).toFixed(1)}%</td>
    <td>$${fmtK(s.volume24h)}</td>
    <td>$${fmtK(s.liquidity)}</td>
    <td>${s.spreadPct !== null ? s.spreadPct + '%' : '-'}</td>
    <td>${s.endDate ? esc(s.endDate) + ' (' + s.daysToResolve + 'd)' : '-'}</td>
    <td>${flags}</td>
  </tr>`;
}).join('\n')}
    </tbody>
  </table>
</div>

<!-- YES/NO ARBS -->
<div class="panel" id="panel-yesno">
${yesNoArbs.length === 0 ? '<div class="empty">No YES/NO arbitrage opportunities found</div>' : `
  <table>
    <thead><tr>
      <th>Type</th>
      <th>Market</th>
      <th>YES</th>
      <th>NO</th>
      <th>Combined</th>
      <th>Profit</th>
      <th>Liquidity</th>
    </tr></thead>
    <tbody>
${yesNoArbs.map(a => {
  const polyUrl = `https://polymarket.com/event/${esc(a.slug)}`;
  return `<tr>
    <td>${a.type === 'YES_NO_UNDERPRICED' ? '&#x1F7E2; Buy Both' : '&#x1F534; Sell Both'}</td>
    <td class="question-cell"><a class="question-link" href="${polyUrl}" target="_blank">${esc(a.question)}</a></td>
    <td>${(a.yesPrice * 100).toFixed(1)}c</td>
    <td>${(a.noPrice * 100).toFixed(1)}c</td>
    <td>${(a.combined * 100).toFixed(1)}c</td>
    <td class="profit">${a.profitPct}%</td>
    <td>$${fmtK(a.liquidity)}</td>
  </tr>`;
}).join('\n')}
    </tbody>
  </table>`}
</div>

<!-- EVENT ARBS -->
<div class="panel" id="panel-events">
  <div class="filter-bar">
    <input type="text" id="event-search" placeholder="Search events..." oninput="filterEvents()">
    <select id="event-min-profit" onchange="filterEvents()">
      <option value="0">All profit %</option>
      <option value="10">Profit >= 10%</option>
      <option value="20">Profit >= 20%</option>
      <option value="30">Profit >= 30%</option>
      <option value="50">Profit >= 50%</option>
    </select>
    <label><span id="event-visible-count">${eventArbs.length.toLocaleString()}</span> shown</label>
  </div>
${eventArbs.length === 0 ? '<div class="empty">No event arbitrage found</div>' : `
  <table id="events-table">
    <thead><tr>
      <th>Type</th>
      <th>Event</th>
      <th>Outcomes</th>
      <th>Total YES</th>
      <th>Profit</th>
    </tr></thead>
    <tbody>
${eventArbs.sort((a,b) => b.profitPct - a.profitPct).map(a => {
  const outcomes = (a.markets || []).slice(0, 4).map(m => `<span>${esc(m.q)} @ ${(m.yes * 100).toFixed(1)}%</span>`).join(' ');
  const more = (a.markets || []).length > 4 ? ` <span>+${a.markets.length - 4} more</span>` : '';
  return `<tr data-profit="${a.profitPct}" data-event="${esc(a.eventSlug).toLowerCase()}">
    <td>${a.type === 'EVENT_UNDERPRICED' ? '&#x1F7E2; Buy All' : '&#x1F534; Sell All'}</td>
    <td>${esc(a.eventSlug)}</td>
    <td>${(a.markets || []).length}</td>
    <td>${(a.totalYes * 100).toFixed(1)}%</td>
    <td class="profit">${a.profitPct}%</td>
  </tr>
  <tr data-profit="${a.profitPct}" data-event="${esc(a.eventSlug).toLowerCase()}"><td colspan="5"><div class="event-outcomes">${outcomes}${more}</div></td></tr>`;
}).join('\n')}
    </tbody>
  </table>`}
</div>

<!-- SPREAD CAPTURE -->
<div class="panel" id="panel-spreads">
${spreadArbs.length === 0 ? '<div class="empty">No spread capture opportunities found</div>' : `
  <table>
    <thead><tr>
      <th>Market</th>
      <th>Bid</th>
      <th>Ask</th>
      <th>Spread</th>
      <th>24h Vol</th>
      <th>Liquidity</th>
    </tr></thead>
    <tbody>
${spreadArbs.map(a => {
  const polyUrl = `https://polymarket.com/event/${esc(a.slug)}`;
  return `<tr>
    <td class="question-cell"><a class="question-link" href="${polyUrl}" target="_blank">${esc(a.question)}</a></td>
    <td>${(a.bestBid * 100).toFixed(1)}c</td>
    <td>${(a.bestAsk * 100).toFixed(1)}c</td>
    <td class="profit">${a.spread}c</td>
    <td>$${fmtK(a.volume24h)}</td>
    <td>$${fmtK(a.liquidity)}</td>
  </tr>`;
}).join('\n')}
    </tbody>
  </table>`}
</div>

<script>
// Tab switching
document.querySelectorAll('.tab').forEach(tab => {
  tab.addEventListener('click', () => {
    document.querySelectorAll('.tab').forEach(t => t.classList.remove('active'));
    document.querySelectorAll('.panel').forEach(p => p.classList.remove('active'));
    tab.classList.add('active');
    document.getElementById('panel-' + tab.dataset.tab).classList.add('active');
  });
});

// Signal filtering
function filterSignals() {
  const q = document.getElementById('signal-search').value.toLowerCase();
  const flag = document.getElementById('signal-flag-filter').value;
  const minScore = parseInt(document.getElementById('signal-min-score').value);
  let count = 0;
  document.querySelectorAll('#signals-table tbody tr').forEach(tr => {
    const score = parseInt(tr.dataset.score);
    const flags = tr.dataset.flags || '';
    const question = tr.dataset.question || '';
    const show = score >= minScore && (!flag || flags.includes(flag)) && (!q || question.includes(q));
    tr.style.display = show ? '' : 'none';
    if (show) count++;
  });
  document.getElementById('signal-visible-count').textContent = count.toLocaleString();
}

// Event filtering
function filterEvents() {
  const q = document.getElementById('event-search').value.toLowerCase();
  const minProfit = parseFloat(document.getElementById('event-min-profit').value);
  let count = 0;
  const rows = document.querySelectorAll('#events-table tbody tr');
  for (let i = 0; i < rows.length; i += 2) {
    const profit = parseFloat(rows[i].dataset.profit);
    const event = rows[i].dataset.event || '';
    const show = profit >= minProfit && (!q || event.includes(q));
    rows[i].style.display = show ? '' : 'none';
    rows[i+1].style.display = show ? '' : 'none';
    if (show) count++;
  }
  document.getElementById('event-visible-count').textContent = count.toLocaleString();
}

// Column sorting for signals table
document.querySelectorAll('#signals-table th[data-sort]').forEach(th => {
  th.addEventListener('click', () => {
    const key = th.dataset.sort;
    const dir = th.dataset.dir === 'asc' ? 'desc' : 'asc';
    document.querySelectorAll('#signals-table th').forEach(h => { h.dataset.dir = ''; h.querySelector('.sort-arrow') && (h.querySelector('.sort-arrow').innerHTML = ''); });
    th.dataset.dir = dir;
    const arrow = th.querySelector('.sort-arrow');
    if (arrow) arrow.innerHTML = dir === 'asc' ? '&#9650;' : '&#9660;';
    const tbody = document.querySelector('#signals-table tbody');
    const rows = Array.from(tbody.querySelectorAll('tr'));
    rows.sort((a, b) => {
      let va = a.querySelector('td:nth-child(' + (th.cellIndex + 1) + ')').textContent.replace(/[\\$%,kMcd]/g, '').trim();
      let vb = b.querySelector('td:nth-child(' + (th.cellIndex + 1) + ')').textContent.replace(/[\\$%,kMcd]/g, '').trim();
      const na = parseFloat(va), nb = parseFloat(vb);
      if (!isNaN(na) && !isNaN(nb)) return dir === 'asc' ? na - nb : nb - na;
      return dir === 'asc' ? va.localeCompare(vb) : vb.localeCompare(va);
    });
    rows.forEach(r => tbody.appendChild(r));
  });
});
</script>
</body>
</html>`;

fs.writeFileSync(OUTPUT_PATH, html);
console.log(`Report generated: ${OUTPUT_PATH}`);
console.log(`Open in browser: file://${OUTPUT_PATH}`);
