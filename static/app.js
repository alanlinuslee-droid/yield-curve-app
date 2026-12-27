{
const DEF = ['EFFR', '2Y', '5Y', '10Y', '20Y', '30Y'];
const BACKS = [
  {m: 1, color: 'var(--blue)'}, {m: 3, color: '#0a8f6a'}, {m: 6, color: '#c77700'},
  {m: 12, color: 'var(--grey)', dash: '6 4'}, {m: 24, color: '#8e5cd9'}, {m: 36, color: '#a0703a', dash: '2 3'},
];
const backName = m => m + (m === 1 ? ' month' : ' months') + ' earlier';
const SPREADS = {'2s10s': ['2Y', '10Y'], '5s30s': ['5Y', '30Y']};
const HC = ['#d16ba5', 'var(--ink)', '#0a8f6a', '#7a3fc4', '#8a5a2b', '#c77700', '#3d8fa3', '#9aa000'];
const RT = ['5Y', '7Y', '10Y', '20Y', '30Y']; // TIPS maturities
const $ = id => document.getElementById(id);
const esc = s => String(s).replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));

let data = null, idx = {}, loadedFrom = 9999, win = [], axis = null, eq = null, eqErr = '';
const yNow = new Date().getFullYear();
const store = (() => { try { return JSON.parse(localStorage.getItem('ycapp4') || '{}'); } catch { return {}; } })();
const state = Object.assign({ref: null, sel: DEF, back: [1, 12], xs: 'even', ylock: false, hist: 'y', from: yNow - 5,
  tab: 'curve', icv: 'be', ih: 'k', em: 'cape', eb: 'nom', er: 1990}, store);
const save = () => { try { localStorage.setItem('ycapp4', JSON.stringify(state)); } catch {} };
const local = /^(localhost|127\.0\.0\.1)$/.test(location.hostname) && location.port === '8765';

// ---------- dates ----------
const ymd = s => s.split('-').map(Number);
const fmt = d => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
function monthsBack(iso, n) {
  const [y, m, d] = ymd(iso), last = new Date(y, m - 1 - n + 1, 0).getDate();
  return fmt(new Date(y, m - 1 - n, Math.min(d, last)));
}
const nice = iso => { const [y, m, d] = ymd(iso); return new Date(y, m - 1, d).toLocaleDateString(undefined, {day: 'numeric', month: 'short', year: 'numeric'}); };
const niceM = ym => { const [y, m] = ymd(ym); return new Date(y, m - 1, 1).toLocaleDateString(undefined, {month: 'short', year: 'numeric'}); };
// accepts 2024-03-15, 2024/3/15, 15/3/2024, 3/15/2024 (if unambiguous), Mar 15 2024, 15 Mar 2024, 202403
function parseDate(s) {
  s = s.trim(); let m;
  if ((m = s.match(/^(\d{4})[-/.](\d{1,2})(?:[-/.](\d{1,2}))?$/))) return mk(+m[1], +m[2], m[3] ? +m[3] : 28);
  if ((m = s.match(/^(\d{4})(\d{2})(\d{2})?$/))) return mk(+m[1], +m[2], m[3] ? +m[3] : 28);
  if ((m = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})$/))) {
    let a = +m[1], b = +m[2], y = +m[3]; if (y < 100) y += y < 50 ? 2000 : 1900;
    const us = navigator.language === 'en-US';
    if (a > 12) return mk(y, b, a); if (b > 12) return mk(y, a, b);
    return us ? mk(y, a, b) : mk(y, b, a);
  }
  const t = Date.parse(s); if (!isNaN(t)) return fmt(new Date(t));
  return null;
}
const mk = (y, m, d) => { const dt = new Date(y, m - 1, d); return dt.getMonth() === m - 1 ? fmt(dt) : null; };

// ---------- data ----------
function search(rows, iso, key) { // index of last row whose key(row) <= iso
  let lo = 0, hi = rows.length - 1, ans = -1;
  while (lo <= hi) { const mid = (lo + hi) >> 1; if (key(rows[mid]) <= iso) { ans = mid; lo = mid + 1; } else hi = mid - 1; }
  return ans;
}
const rowIndexAt = iso => search(data.rows, iso, r => r[0]);
const rowAt = iso => { const i = rowIndexAt(iso); return i < 0 ? null : data.rows[i]; };
const latest = () => data.rows[data.rows.length - 1][0];
const refDate = () => state.ref && state.ref < latest() ? state.ref : latest();
const r2 = v => Math.round(v * 100) / 100;
const raw = (row, k) => row[1][idx[k]] ?? null;
function val(row, k) {
  if (!row) return null;
  if (k in idx) return raw(row, k);
  if (k in SPREADS) { const [a, b] = SPREADS[k].map(t => raw(row, t)); return a == null || b == null ? null : Math.round((b - a) * 100); }
  if (k.startsWith('BE')) { const n = raw(row, k.slice(2)), r = raw(row, 'R' + k.slice(2)); return n == null || r == null ? null : r2(n - r); }
  if (k === '5y5y') { const a = val(row, 'BE5Y'), b = val(row, 'BE10Y'); return a == null || b == null ? null : r2(2 * b - a); }
  return null;
}
const isSpread = k => k in SPREADS;

async function load(from, refresh) {
  $('err').style.display = 'none';
  document.body.style.cursor = 'progress';
  try {
    // local Python server: live API. Hosted copy: prebuilt data.json with all years.
    if (!local) from = 1990;
    const r = await fetch(local ? '/api/curves?start=' + from + (refresh ? '&refresh=1' : '') : 'data.json' + (refresh ? '?t=' + Date.now() : ''));
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const j = await r.json();
    if (j.error) throw new Error(j.error);
    data = j; loadedFrom = from;
    idx = {}; j.tenors.forEach((t, i) => idx[t.key] = i); (j.real || []).forEach((t, i) => idx[t.key] = j.tenors.length + i);
    if (!local) setEquity(j.equity, j.equity ? '' : 'Shiller data was not included in this build.');
    else buildEq();
  } catch (e) {
    $('err').textContent = 'Could not load Treasury data: ' + e.message;
    $('err').style.display = 'block';
  } finally { $('loading').style.display = 'none'; document.body.style.cursor = ''; }
}
async function loadEquity(refresh) {
  if (!local) return;
  try {
    const r = await fetch('/api/equity' + (refresh ? '?refresh=1' : '')), j = await r.json();
    if (j.error) throw new Error(j.error);
    setEquity(j, '');
  } catch (e) { setEquity(null, 'Could not load Shiller\'s S&P 500 data: ' + e.message); }
}
let eqRaw = null;
function setEquity(j, err) { eqRaw = j; eqErr = err; buildEq(); }
// reference needs data back to the longest look-back before it, the slider back to state.from
async function ensure() {
  const need = Math.max(data ? data.firstYear : 1990, Math.min(state.from, ymd(refDate())[0]) - Math.ceil(maxBack() / 12));
  if (need < loadedFrom) { $('loading').style.display = 'block'; $('loading').textContent = 'Fetching ' + need + ' onwards from Treasury…'; await load(need); }
}

function curves() {
  const ref = refDate();
  return [{name: 'Reference', short: 'Ref', row: rowAt(ref), color: 'var(--red)', w: 3.5}]
    .concat(BACKS.filter(b => state.back.includes(b.m)).map(b => ({name: backName(b.m), short: b.m + 'M', row: rowAt(monthsBack(ref, b.m)), color: b.color, w: 2.5, dash: b.dash})));
}
const maxBack = () => Math.max(12, ...state.back);
const shownTenors = () => { const t = data.tenors.filter(t => state.sel.includes(t.key)); return t.length ? t : data.tenors.filter(t => DEF.includes(t.key)); };
const bpTxt = n => n == null ? '–' : (n > 0 ? '+' : '') + n;
const ppTxt = n => n == null ? '–' : (n > 0 ? '+' : n < 0 ? '−' : '') + Math.abs(n).toFixed(2);
const cls = n => n > 0 ? 'up' : n < 0 ? 'dn' : '';
const diff = (a, b, k) => { const x = val(a, k), y = val(b, k); if (x == null || y == null) return null; return isSpread(k) ? x - y : Math.round((x - y) * 100); };
const pct = v => v == null ? '–' : v.toFixed(2) + '%';

// ---------- equities (monthly) ----------
// eq: [{ym, P, E, eEst, cape, tr, nom, tips, cpi}], built from Shiller's sheet plus Treasury daily data
function buildEq() {
  eq = null;
  if (!eqRaw || !data) return;
  const nomM = {}, tipsM = {};
  for (const r of data.rows) {
    const ym = r[0].slice(0, 7), n = raw(r, '10Y'), t = raw(r, 'R10Y');
    if (n != null) (nomM[ym] ||= []).push(n);
    if (t != null) (tipsM[ym] ||= []).push(t);
  }
  const avg = a => a ? a.reduce((x, y) => x + y, 0) / a.length : null;
  let lastE = null;
  const rows = eqRaw.rows, out = [];
  rows.forEach(([ym, P, E, cape, tr, gs10, cpi], i) => {
    let eEst = false;
    if (E != null) lastE = E; else if (lastE != null) { E = lastE; eEst = true; }
    const nom = avg(nomM[ym]) ?? gs10, back = i >= 120 ? rows[i - 120][6] : null;
    const infl = back && cpi ? (Math.pow(cpi / back, 0.1) - 1) * 100 : null;
    out.push({ym, P, E, eEst, cape, tr, nom, tips: avg(tipsM[ym]), infl, real: nom != null && infl != null ? nom - infl : null});
  });
  eq = out;
}
const EM = {
  cape: {label: 'CAPE', y: m => m.cape ? 100 / m.cape : null, pe: m => m.cape, name: 'CAPE earnings yield', pename: 'Shiller CAPE'},
  tr: {label: 'TR CAPE', y: m => m.tr ? 100 / m.tr : null, pe: m => m.tr, name: 'TR CAPE earnings yield', pename: 'Total-return CAPE'},
  pe: {label: 'Trailing P/E', y: m => m.E && m.P ? 100 * m.E / m.P : null, pe: m => m.E && m.P ? m.P / m.E : null, name: 'Trailing earnings yield', pename: 'Trailing P/E'},
};
const EB = {
  nom: {label: '10Y', y: m => m.nom, name: '10Y Treasury'},
  tips: {label: '10Y TIPS', y: m => m.tips, name: '10Y TIPS real yield'},
  cpi: {label: '10Y − CPI', y: m => m.real, name: '10Y minus past 10Y inflation'},
};
const eqIndex = iso => eq ? search(eq, iso.slice(0, 7), m => m.ym) : -1;
const eqAt = iso => { const i = eqIndex(iso); return i < 0 ? null : eq[i]; };
const spread = (m, em = state.em, eb = state.eb) => { if (!m) return null; const a = EM[em].y(m), b = EB[eb].y(m); return a == null || b == null ? null : a - b; };
const erangeStart = () => typeof state.er === 'string' ? (yNow - +state.er.slice(1)) + '-01' : state.er + '-01';

// ---------- render ----------
function buildWindow() {
  const from = state.from + '-01-01', i0 = Math.max(0, rowIndexAt(from) + 1);
  win = data.rows.slice(i0);
  const s = $('slider'); s.max = win.length - 1;
  // fixed axis: min/max of shown tenors across the slider window (and the look-backs before it)
  const ts = shownTenors(), back = data.rows.slice(Math.max(0, rowIndexAt(monthsBack(from, maxBack()))));
  let lo = Infinity, hi = -Infinity;
  for (const r of back) for (const t of ts) { const v = r[1][idx[t.key]]; if (v != null) { if (v < lo) lo = v; if (v > hi) hi = v; } }
  axis = [lo, hi];
  // year labels under the slider
  const y0 = +win[0][0].slice(0, 4), y1 = +win[win.length - 1][0].slice(0, 4), every = Math.ceil((y1 - y0 + 1) / Math.max(3, Math.min(12, Math.floor(($('slider').clientWidth || 600) / 52))));
  let h = '';
  for (let y = y0; y <= y1; y++) if ((y - y0) % every === 0) {
    const i = Math.max(0, rowIndexAt(y + '-01-01') + 1 - i0); if (i >= win.length) continue;
    h += `<span style="left:calc(15px + (100% - 30px) * ${(i / (win.length - 1)).toFixed(4)})">${y}</span>`;
  }
  $('years').innerHTML = h;
}

const press = pairs => { for (const [k, on] of pairs) $(k).setAttribute('aria-pressed', on); };
function render(full) {
  if (!data) return;
  const cs = curves(), r = cs[0], ref = refDate();
  // tabs
  for (const t of ['curve', 'infl', 'eq']) { $('tab-' + t).setAttribute('aria-selected', state.tab === t); $('p-' + t).hidden = state.tab !== t; }
  // reference controls
  if (document.activeElement !== $('refText')) $('refText').value = r.row ? r.row[0] : ref;
  $('refText').classList.remove('bad');
  $('refPick').value = r.row ? r.row[0] : ''; $('refPick').max = latest(); $('refPick').min = data.firstYear + '-01-01';
  const wi = win.findIndex(w => w[0] === (r.row && r.row[0]));
  if (document.activeElement !== $('slider') || full) $('slider').value = wi < 0 ? 0 : wi;
  const eqTab = state.tab === 'eq';
  $('dates').innerHTML = cs.map(c => {
    const m = eqTab ? eqAt(c.row ? c.row[0] : ref) : null, lab = eqTab ? (m ? niceM(m.ym) : 'no data') : c.row ? nice(c.row[0]) : 'no data';
    return `<span style="color:${c.color === 'var(--blue)' ? 'color-mix(in srgb,var(--blue) 60%,var(--bg))' : c.color === 'var(--grey)' ? 'inherit' : c.color}">■</span> ${esc(c.short)}: <b>${esc(lab)}</b>`;
  }).join(' · ');
  $('asof').textContent = 'Latest Treasury close: ' + nice(latest()) + (eqTab && eq ? ' · Shiller data to ' + niceM(eq[eq.length - 1].ym) : '');
  if (state.tab === 'curve') renderCurve(cs, full);
  else if (state.tab === 'infl') renderInfl(cs, full);
  else renderEq(cs);
}

function figsInto(el, keys, cs, label, show) {
  const r = cs[0], olds = cs.slice(1);
  el.innerHTML = keys.map(k => {
    const v = val(r.row, k), ch = olds.map(o => { const d = diff(r.row, o.row, k); return `<em>${o.short} <span class="${cls(d)}" style="display:inline">${bpTxt(d)}</span></em>`; }).join('');
    return `<div class="fig"><span>${label(k)}</span><b>${show(k, v)}</b>${olds.length ? `<div class="chg">${ch}</div>` : ''}</div>`;
  }).join('');
}
function tableInto(el, cs, cols, head, cell) {
  const r = cs[0];
  let h = '<thead><tr><th>Date</th>' + cols.map(head).join('') + '</tr></thead><tbody>';
  for (const c of cs) h += `<tr><td><span style="color:${c.color}">■</span> ${esc(c.name)}<br><span class="meta">${c.row ? esc(nice(c.row[0])) : 'no data'}</span></td>` + cols.map(k => `<td>${cell(c.row, k)}</td>`).join('') + '</tr>';
  for (const o of cs.slice(1))
    h += `<tr class="chgrow"><td>Change ${o.short}, bp</td>` + cols.map(k => { const d = diff(r.row, o.row, k); return `<td class="${cls(d)}">${bpTxt(d)}</td>`; }).join('') + '</tr>';
  el.innerHTML = h + '</tbody>';
}

function renderCurve(cs, full) {
  const r = cs[0], y1row = rowAt(monthsBack(refDate(), 12));
  const d10 = diff(r.row, y1row, '10Y'), s = val(r.row, '2s10s');
  $('title').textContent = d10 == null ? 'US Treasury yield curve' :
    `10Y ${val(r.row, '10Y').toFixed(2)}%, ${bpTxt(d10)} bp in 12M; curve ${s > 0 ? 'upward' : s < 0 ? 'inverted' : 'flat'}`;
  figsInto($('figs'), [...shownTenors().map(t => t.key), '2s10s'], cs,
    k => k === '2s10s' ? '2s10s (10Y − 2Y)' : k === 'EFFR' ? 'Fed funds (EFFR)' : k + ' yield',
    (k, v) => v == null ? '–' : isSpread(k) ? bpTxt(v) + ' bp' : v.toFixed(2) + '%');
  press([['x-even', state.xs === 'even'], ['x-mat', state.xs === 'mat'], ['y-lock', state.ylock], ['y-fit', !state.ylock], ['h-y', state.hist === 'y'], ['h-s', state.hist === 's']]);
  curveChart({svg: $('curve'), wrap: $('curveWrap'), tip: $('tip1'), cs, even: state.xs === 'even', lock: state.ylock && axis,
    ts: shownTenors().map(t => ({key: t.key, years: t.years, label: t.key === '6W' ? '1.5M' : t.key})), maxH: 420});
  tableInto($('tbl'), cs, [...shownTenors().map(t => t.key), '2s10s', '5s30s'],
    k => `<th${isSpread(k) ? ` title="${k === '2s10s' ? '10Y minus 2Y' : '30Y minus 5Y'}, bp"` : ''}>${k === '6W' ? '1.5M' : k}</th>`,
    (row, k) => { const v = val(row, k); return v == null ? '–' : isSpread(k) ? bpTxt(v) : v.toFixed(2); });
  const keys = state.hist === 'y' ? shownTenors().map(t => t.key) : ['2s10s', '5s30s'];
  if (full || !$('hist')._cfg) dailyHist($('hist'), $('histWrap'), $('tip2'), keys, k => k === '6W' ? '1.5M' : k, state.hist === 's');
  else markAll();
}

function renderInfl(cs, full) {
  const r = cs[0], y1row = rowAt(monthsBack(refDate(), 12)), be = state.icv === 'be';
  const b10 = val(r.row, 'BE10Y'), d = diff(r.row, y1row, 'BE10Y'), f = val(r.row, '5y5y');
  $('title').textContent = b10 == null ? 'Breakeven inflation (TIPS)' : `10Y breakeven ${b10.toFixed(2)}%, ${bpTxt(d)} bp in 12M; 5y5y ${f == null ? '–' : f.toFixed(2) + '%'}`;
  const noTips = !r.row || val(r.row, 'R10Y') == null;
  $('imsg').hidden = !noTips;
  $('imsg').textContent = noTips ? 'Treasury publishes TIPS real yields from January 2003, so there are no breakevens for this reference date. Move the reference to 2003 or later.' : '';
  press([['i-be', be], ['i-r', !be], ['ih-k', state.ih === 'k'], ['ih-a', state.ih === 'a'], ['ih-r', state.ih === 'r']]);
  figsInto($('ifigs'), ['BE5Y', 'BE10Y', 'BE30Y', '5y5y', 'R10Y', 'R30Y'], cs,
    k => k === '5y5y' ? '5y5y forward breakeven' : k.startsWith('BE') ? k.slice(2) + ' breakeven' : k.slice(1) + ' TIPS real yield', (k, v) => pct(v));
  curveChart({svg: $('icurve'), wrap: $('icurveWrap'), tip: $('tip3'), cs, even: state.xs === 'even', lock: null, maxH: 380,
    ts: RT.map(t => ({key: (be ? 'BE' : 'R') + t, years: +t.slice(0, -1), label: t}))});
  const cols = [...RT.map(t => 'BE' + t), '5y5y', ...RT.map(t => 'R' + t)];
  tableInto($('itbl'), cs, cols,
    k => `<th>${k === '5y5y' ? '5y5y' : k.startsWith('BE') ? 'BE ' + k.slice(2) : 'Real ' + k.slice(1)}</th>`,
    (row, k) => { const v = val(row, k); return v == null ? '–' : v.toFixed(2); });
  const keys = state.ih === 'k' ? ['BE5Y', 'BE10Y', '5y5y'] : state.ih === 'a' ? RT.map(t => 'BE' + t) : RT.map(t => 'R' + t);
  if (full || !$('ihist')._cfg) dailyHist($('ihist'), $('ihistWrap'), $('tip4'), keys, k => k === '5y5y' ? '5y5y' : k.startsWith('BE') ? 'BE' + k.slice(2) : 'R' + k.slice(1), false, true);
  else markAll();
}

function renderEq(cs) {
  press([['e-cape', state.em === 'cape'], ['e-tr', state.em === 'tr'], ['e-pe', state.em === 'pe'], ['b-nom', state.eb === 'nom'], ['b-tips', state.eb === 'tips'], ['b-cpi', state.eb === 'cpi']]);
  $('erange').value = String(state.er);
  const M = EM[state.em], B = EB[state.eb];
  $('emsg').hidden = !eqErr && !!eq; $('emsg').textContent = eqErr || (!eq ? 'Loading Shiller S&P 500 data…' : '');
  if (!eq) { $('title').textContent = 'Earnings yield vs 10Y Treasury'; for (const id of ['efigs', 'etbl', 'echart', 'espr']) $(id).innerHTML = ''; return; }
  const ms = cs.map(c => ({...c, m: eqAt(c.row ? c.row[0] : refDate())}));
  const ref = ms[0].m, start = erangeStart();
  const hist = eq.filter(m => m.ym >= start), sp = hist.map(m => spread(m)).filter(v => v != null);
  const now = spread(ref), ey = ref && M.y(ref), by = ref && B.y(ref);
  const below = now == null ? null : sp.filter(v => v < now).length, pr = now == null || !sp.length ? null : Math.round(100 * below / sp.length);
  const mean = sp.length ? sp.reduce((a, b) => a + b, 0) / sp.length : null;
  const since = start <= eq[0].ym ? eq[0].ym.slice(0, 4) : start.slice(0, 4);
  $('title').textContent = now == null ? `${M.name} vs ${B.label}` : `${M.label} yield ${ey.toFixed(2)}% vs ${B.label} ${by.toFixed(2)}%: ${ppTxt(now)} pp`;
  const ch = (f) => ms.slice(1).map(o => { const a = f(ref), b = f(o.m), d = a == null || b == null ? null : Math.round((a - b) * 100); return `<em>${o.short} <span class="${cls(d)}" style="display:inline">${bpTxt(d)}</span></em>`; }).join('');
  const fig = (lab, v, f, sub = '') => `<div class="fig"><span>${lab}</span><b>${v}</b>${sub ? `<span>${sub}</span>` : ''}${ms.length > 1 && f ? `<div class="chg">${ch(f)}</div>` : ''}</div>`;
  const pe = ref && M.pe(ref);
  $('efigs').innerHTML =
    fig(M.name, pct(ey), M.y, `${M.pename} ${pe ? pe.toFixed(1) : '–'}${state.em === 'pe' && ref && ref.eEst ? ' (latest earnings)' : ''}`) +
    fig(B.name, pct(by), B.y) +
    fig('Spread (earnings − bond)', now == null ? '–' : ppTxt(now) + ' pp', spread) +
    fig(`Percentile since ${since}`, pr == null ? '–' : pr + (pr % 10 === 1 && pr !== 11 ? 'st' : pr % 10 === 2 && pr !== 12 ? 'nd' : pr % 10 === 3 && pr !== 13 ? 'rd' : 'th'), null, pr == null ? '' : `of ${sp.length} months: ${pr < 50 ? 'stocks dearer than usual vs bonds' : 'stocks cheaper than usual vs bonds'}`) +
    fig(`Average spread since ${since}`, mean == null ? '–' : ppTxt(mean) + ' pp', null, now == null || mean == null ? '' : `now ${ppTxt(now - mean)} pp vs average`);
  $('eh1').textContent = `${M.name} and ${B.name}, %`;
  $('eh2').textContent = `Spread: ${M.label} earnings yield minus ${B.label}, percentage points`;
  const marks = ms.filter(c => c.m).map(c => ({ym: c.m.ym, color: c.color, w: c.w, dash: c.dash}));
  const pick = iso => { if (+iso.slice(0, 4) >= data.firstYear) jumpTo(monthEnd(iso) > latest() ? latest() : monthEnd(iso)); };
  timeChart({svg: $('echart'), wrap: $('echartWrap'), tip: $('tip5'), rows: hist, date: m => m.ym + '-15', maxH: 300, marks, pick, label: m => niceM(m.ym),
    keys: [{k: 'ey', label: M.label, color: 'var(--red)', v: M.y}, {k: 'b', label: B.label, color: 'var(--ink)', v: B.y}], fmtv: v => v.toFixed(2) + '%'});
  timeChart({svg: $('espr'), wrap: $('esprWrap'), tip: $('tip6'), rows: hist, date: m => m.ym + '-15', maxH: 240, marks, pick, zero: true, avg: mean, label: m => niceM(m.ym),
    keys: [{k: 's', label: 'Spread', color: '#7a3fc4', v: m => spread(m)}], fmtv: v => ppTxt(v) + ' pp'});
  // table: every method at each date
  const cols = [['P/E', m => m.cape, 1, 'CAPE'], ['', m => m.tr, 1, 'TR CAPE'], ['', m => m.E && m.P ? m.P / m.E : null, 1, 'Trailing P/E'],
    ['Yield', EM.cape.y, 2, 'CAPE yield'], ['', EM.tr.y, 2, 'TR CAPE yield'], ['', EM.pe.y, 2, 'Trailing yield'],
    ['Bond', EB.nom.y, 2, '10Y'], ['', EB.tips.y, 2, '10Y TIPS'], ['', EB.cpi.y, 2, '10Y − CPI'],
    ['Spread', spread, 2, `${M.label} − ${B.label}`]];
  let h = '<thead><tr><th>Month</th>' + cols.map(c => `<th>${esc(c[3])}</th>`).join('') + '</tr></thead><tbody>';
  for (const c of ms) h += `<tr><td><span style="color:${c.color}">■</span> ${esc(c.name)}<br><span class="meta">${c.m ? esc(niceM(c.m.ym)) : 'no data'}</span></td>` +
    cols.map(([, f, dp]) => { const v = c.m ? f(c.m) : null; return `<td>${v == null ? '–' : v.toFixed(dp === 1 ? 1 : 2)}</td>`; }).join('') + '</tr>';
  for (const o of ms.slice(1)) h += `<tr class="chgrow"><td>Change ${o.short}</td>` + cols.map(([, f, dp]) => {
    const a = ref ? f(ref) : null, b = o.m ? f(o.m) : null; if (a == null || b == null) return '<td>–</td>';
    const d = dp === 1 ? Math.round((a - b) * 10) / 10 : Math.round((a - b) * 100); return `<td class="${cls(d)}">${dp === 1 ? (d > 0 ? '+' : '') + d.toFixed(1) : bpTxt(d)}</td>`;
  }).join('') + '</tr>';
  $('etbl').innerHTML = h + '</tbody>';
  $('esrc').textContent = 'Source: Robert J. Shiller, shillerdata.com' + (eqRaw.notes && eqRaw.notes.length ? ' (' + eqRaw.notes.join('; ') + ')' : '') + '; U.S. Treasury.';
}
const monthEnd = iso => { const [y, m] = ymd(iso); return fmt(new Date(y, m, 0)); };

const NS = 'http://www.w3.org/2000/svg';
function ticks(lo, hi, n) {
  const step0 = (hi - lo) / n, mag = 10 ** Math.floor(Math.log10(step0)), r = step0 / mag;
  const step = (r < 1.5 ? 1 : r < 3 ? 2 : r < 7 ? 5 : 10) * mag, out = [];
  for (let v = Math.ceil(lo / step) * step; v <= hi + 1e-9; v += step) out.push(+v.toFixed(6));
  return out;
}

// a curve across maturities for each date in cs
function curveChart({svg, wrap, tip: tipEl, cs, ts, even, lock, maxH}) {
  const W = svg.clientWidth || 800, H = Math.round(Math.min(maxH, Math.max(260, W * 0.62))), m = {l: 48, r: 150, t: 16, b: 34};
  if (W < 560) m.r = 16;
  const live = cs.filter(c => c.row && ts.some(t => val(c.row, t.key) != null));
  const pos = even ? ts.map((_, i) => i / Math.max(1, ts.length - 1)) : ts.map(t => Math.sqrt(t.years / 30));
  const X = p => m.l + p * (W - m.l - m.r);
  let lo, hi;
  if (lock) { [lo, hi] = lock; const pad = (hi - lo) * 0.06; lo -= pad; hi += pad; }
  else { const v = live.flatMap(c => ts.map(t => val(c.row, t.key))).filter(v => v != null); if (!v.length) { svg.innerHTML = ''; return; } const a = Math.min(...v), z = Math.max(...v), st = z - a < 1.2 ? 10 : 2; // snap to 0.1 for narrow ranges, else 0.5
    lo = Math.floor((a - 0.04 - (z - a) * 0.05) * st) / st; hi = Math.ceil((z + 0.04 + (z - a) * 0.05) * st) / st; }
  const Y = v => m.t + (hi - v) / (hi - lo) * (H - m.t - m.b);
  let s = '<g class="grid">';
  for (const v of ticks(lo, hi, 6)) s += `<line x1="${m.l}" x2="${W - m.r}" y1="${Y(v)}" y2="${Y(v)}"/><text x="${m.l - 8}" y="${Y(v) + 4}" text-anchor="end">${v.toFixed(lo < 1 && hi - lo < 2 ? 2 : 1)}</text>`;
  s += '</g>';
  if (lo < 0 && hi > 0) s += `<line x1="${m.l}" x2="${W - m.r}" y1="${Y(0)}" y2="${Y(0)}" stroke="var(--ink)"/>`;
  ts.forEach((t, i) => {
    const show = even || ts.length <= 6 || !['6W', '2M', '4M', '1M', '3Y', '7Y'].includes(t.key);
    if (show && (ts.length <= 8 || W > 520 || i % 2 === 0 || i === ts.length - 1)) s += `<text x="${X(pos[i])}" y="${H - 10}" text-anchor="middle">${t.label}</text>`;
  });
  const ends = [];
  [...live].reverse().forEach(c => {
    let d = '', last = null;
    ts.forEach((t, i) => { const v = val(c.row, t.key); if (v == null) return; d += (d ? 'L' : 'M') + X(pos[i]).toFixed(1) + ',' + Y(v).toFixed(1); last = Y(v); });
    s += `<path d="${d}" fill="none" stroke="${c.color}" stroke-width="${c.w}" ${c.dash ? `stroke-dasharray="${c.dash}"` : ''}/>`;
    ts.forEach((t, i) => { const v = val(c.row, t.key); if (v != null) s += `<circle cx="${X(pos[i])}" cy="${Y(v)}" r="${c.w + 0.5}" fill="${c.color}"/>`; });
    if (last != null && m.r > 100) ends.push({c, y: last});
  });
  // labels at the right end of each curve, pushed apart so they never overlap
  ends.sort((a, b) => a.y - b.y);
  const gap = ends.length > 5 ? 31 : 34;
  ends.forEach((e, i) => { if (i && e.y - ends[i - 1].y < gap) e.y = ends[i - 1].y + gap; });
  // if the stack runs past the bottom, push it back up (but not above the top)
  for (let i = ends.length - 1, lim = H - m.b - 14; i >= 0; i--, lim -= gap) if (ends[i].y > lim) ends[i].y = Math.max(m.t + 4, lim);
  ends.forEach(e => s += `<text x="${W - m.r + 12}" y="${e.y - 2}" style="fill:${e.c.color};font-weight:700">${esc(e.c.name)}</text><text x="${W - m.r + 12}" y="${e.y + 14}">${esc(nice(e.c.row[0]))}</text>`);
  s += `<line class="hov" y1="${m.t}" y2="${H - m.b}" stroke="var(--grey)" stroke-dasharray="3 3" style="display:none"/>`;
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`); svg.setAttribute('height', H);
  svg.innerHTML = s;
  const hov = svg.querySelector('.hov');
  svg.onmousemove = e => {
    const rc = svg.getBoundingClientRect(), x = (e.clientX - rc.left) * W / rc.width;
    let bi = 0; pos.forEach((p, i) => { if (Math.abs(X(p) - x) < Math.abs(X(pos[bi]) - x)) bi = i; });
    const t = ts[bi]; hov.setAttribute('x1', X(pos[bi])); hov.setAttribute('x2', X(pos[bi])); hov.style.display = '';
    tip(tipEl, wrap, X(pos[bi]) * rc.width / W, e.clientY - rc.top, `<b>${t.label}</b><br>` + live.map((c, n) => {
      const v = val(c.row, t.key), d = n ? diff(live[0].row, c.row, t.key) : null;
      return `<span style="color:${c.color}">■</span> ${esc(c.name)} (${esc(nice(c.row[0]))}): ${v == null ? '–' : v.toFixed(2) + '%'}${d == null ? '' : ', change ' + bpTxt(d) + ' bp'}`;
    }).join('<br>'));
  };
  svg.onmouseleave = () => { tipEl.style.display = 'none'; hov.style.display = 'none'; };
}
function tip(el, wrap, x, y, html) {
  el.innerHTML = html; el.style.display = 'block';
  const w = el.offsetWidth, ww = wrap.clientWidth;
  el.style.left = Math.max(0, Math.min(ww - w, x + 14 > ww - w ? x - w - 14 : x + 14)) + 'px';
  el.style.top = Math.max(0, y - el.offsetHeight / 2) + 'px';
}

// daily history over the slider window; click or drag sets the reference
function dailyHist(svg, wrap, tipEl, keys, label, bp, skipEmpty) {
  let rows = win;
  if (skipEmpty) { const i = rows.findIndex(r => keys.some(k => val(r, k) != null)); rows = i < 0 ? [] : rows.slice(i); }
  timeChart({svg, wrap, tip: tipEl, rows, date: r => r[0], maxH: 300, zero: bp, label: r => nice(r[0]),
    keys: keys.map((k, i) => ({k, label: label(k), color: HC[i % HC.length], v: r => val(r, k)})),
    fmtv: v => bp ? bpTxt(v) + ' bp' : v.toFixed(2) + '%', bpAxis: bp, daily: true,
    marks: null, pick: iso => { const row = rowAt(iso); if (row) setRef(row[0]); }});
}

// generic time-series chart: cfg.rows sorted by cfg.date(row) (ISO date strings)
function timeChart(cfg) {
  const {svg, wrap, rows, date, keys, maxH} = cfg;
  svg._cfg = cfg;
  const W = svg.clientWidth || 800, H = Math.round(Math.min(maxH, Math.max(200, W * 0.55))), m = {l: 48, r: 70, t: 12, b: 28};
  if (rows.length < 2) { svg.innerHTML = `<text x="${W / 2}" y="40" text-anchor="middle">No data for this range</text>`; svg.setAttribute('viewBox', `0 0 ${W} 60`); svg.setAttribute('height', 60); cfg.X = null; return; }
  const t0 = Date.parse(date(rows[0])), t1 = Date.parse(date(rows[rows.length - 1]));
  const X = iso => m.l + (Date.parse(iso) - t0) / (t1 - t0) * (W - m.l - m.r);
  const vs = rows.flatMap(r => keys.map(k => k.v(r))).filter(v => v != null);
  if (!vs.length) { svg.innerHTML = `<text x="${W / 2}" y="40" text-anchor="middle">No data for this range</text>`; cfg.X = null; return; }
  let lo = Math.min(...vs), hi = Math.max(...vs); if (cfg.zero) { lo = Math.min(lo, 0); hi = Math.max(hi, 0); }
  const pad = (hi - lo) * 0.06 || 1; lo -= pad; hi += pad;
  const Y = v => m.t + (hi - v) / (hi - lo) * (H - m.t - m.b);
  Object.assign(cfg, {X, m, W, H, t0, t1});
  let s = '<g class="grid">';
  for (const v of ticks(lo, hi, 5)) s += `<line x1="${m.l}" x2="${W - m.r}" y1="${Y(v)}" y2="${Y(v)}"/><text x="${m.l - 8}" y="${Y(v) + 4}" text-anchor="end">${cfg.bpAxis ? v : +v.toFixed(2)}</text>`;
  s += '</g>';
  const y0 = +date(rows[0]).slice(0, 4), y1 = +date(rows[rows.length - 1]).slice(0, 4), every0 = Math.ceil((y1 - y0 + 1) / Math.max(2, Math.floor(W / 70)));
  const every = every0 <= 2 ? every0 : every0 <= 5 ? 5 : every0 <= 10 ? 10 : every0 <= 20 ? 20 : 25;
  for (let y = Math.ceil(y0 / every) * every; y <= y1; y++) if (y % every === 0 && y + '-01-01' >= date(rows[0])) s += `<text x="${X(y + '-01-02')}" y="${H - 8}" text-anchor="middle">${y}</text>`;
  if (cfg.zero && lo < 0 && hi > 0) s += `<line x1="${m.l}" x2="${W - m.r}" y1="${Y(0)}" y2="${Y(0)}" stroke="var(--ink)"/>`;
  if (cfg.avg != null) s += `<line x1="${m.l}" x2="${W - m.r}" y1="${Y(cfg.avg)}" y2="${Y(cfg.avg)}" stroke="var(--grey)" stroke-dasharray="6 4"/><text x="${W - m.r + 6}" y="${Y(cfg.avg) + 4}">avg</text>`;
  const stepN = Math.max(1, Math.floor(rows.length / (W * 2))), labs = [];
  keys.forEach(k => {
    let d = '', pen = false, lv = null;
    for (let i = 0; i < rows.length; i += stepN) { const v = k.v(rows[i]); if (v == null) { pen = false; continue; } d += (pen ? 'L' : 'M') + X(date(rows[i])).toFixed(1) + ',' + Y(v).toFixed(1); pen = true; lv = v; }
    s += `<path d="${d}" fill="none" stroke="${k.color}" stroke-width="${cfg.daily ? 1.6 : 1.8}"/>`;
    if (lv != null) labs.push({k: k.label, c: k.color, y: Y(lv)});
  });
  labs.sort((a, b) => a.y - b.y);
  labs.forEach((l, i) => { if (i && l.y - labs[i - 1].y < 15) l.y = labs[i - 1].y + 15; });
  labs.forEach(l => s += `<text x="${W - m.r + 6}" y="${l.y + 4}" style="fill:${l.c};font-weight:700">${esc(l.k)}</text>`);
  s += `<g class="marks"></g><line class="hov" y1="${m.t}" y2="${H - m.b}" stroke="var(--grey)" stroke-dasharray="3 3" style="display:none"/>
        <rect x="${m.l}" y="${m.t}" width="${W - m.l - m.r}" height="${H - m.t - m.b}" fill="transparent" style="cursor:ew-resize"/>`;
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`); svg.setAttribute('height', H);
  svg.innerHTML = s;
  mark(svg);
  const at = e => {
    const rc = svg.getBoundingClientRect(), x = (e.clientX - rc.left) * W / rc.width;
    const iso = new Date(Math.max(t0, Math.min(t1, t0 + (x - m.l) / (W - m.l - m.r) * (t1 - t0)))).toISOString().slice(0, 10);
    const i = search(rows, iso, date);
    // nearest of the two neighbours
    const j = i < rows.length - 1 && (i < 0 || Date.parse(date(rows[i + 1])) - Date.parse(iso) < Date.parse(iso) - Date.parse(date(rows[i]))) ? i + 1 : Math.max(0, i);
    return {iso, row: rows[j]};
  };
  let dragging = false;
  svg.onpointerdown = e => { dragging = true; svg.setPointerCapture(e.pointerId); cfg.pick(at(e).iso); };
  svg.onpointerup = svg.onpointercancel = () => { dragging = false; };
  svg.onpointermove = e => {
    const {iso, row} = at(e);
    if (dragging) { cfg.pick(iso); return; }
    const rc = svg.getBoundingClientRect(), hv = svg.querySelector('.hov'), x = X(date(row));
    hv.setAttribute('x1', x); hv.setAttribute('x2', x); hv.style.display = '';
    tip(cfg.tip, wrap, x * rc.width / W, e.clientY - rc.top,
      `<b>${esc(cfg.label(row))}</b><br>` + keys.map(k => { const v = k.v(row); return `<span style="color:${k.color}">■</span> ${esc(k.label)}: ${v == null ? '–' : cfg.fmtv(v)}`; }).join('<br>'));
  };
  svg.onpointerleave = () => { cfg.tip.style.display = 'none'; const hv = svg.querySelector('.hov'); if (hv) hv.style.display = 'none'; };
}
// vertical lines at the reference and earlier dates
function mark(svg) {
  const cfg = svg._cfg, g = svg.querySelector('.marks'); if (!cfg || !cfg.X || !g) return;
  const {X, m, H, t0, t1} = cfg;
  const ms = cfg.marks ? cfg.marks.map(k => ({...k, iso: k.ym + '-15'})) : [...curves()].reverse().filter(c => c.row).map(c => ({iso: c.row[0], color: c.color, w: c.w, dash: c.dash}));
  g.innerHTML = ms.filter(k => { const t = Date.parse(k.iso); return t >= t0 && t <= t1; })
    .map(k => `<line x1="${X(k.iso)}" x2="${X(k.iso)}" y1="${m.t}" y2="${H - m.b}" stroke="${k.color}" stroke-width="${k.w - 0.5}" ${k.dash ? `stroke-dasharray="${k.dash}"` : ''}/>`).join('');
}
const markAll = () => { for (const id of ['hist', 'ihist']) mark($(id)); };

// ---------- reference changes ----------
let pending = null;
function setRef(iso, full) {
  state.ref = iso >= latest() ? null : iso;
  if (pending) cancelAnimationFrame(pending);
  pending = requestAnimationFrame(() => { pending = null; render(full); });
  clearTimeout(setRef.t); setRef.t = setTimeout(save, 300);
}
async function jumpTo(iso) {
  state.ref = iso >= latest() ? null : iso;
  const before = loadedFrom;
  if (ymd(refDate())[0] < state.from) state.from = ymd(refDate())[0];
  await ensure(); save();
  if (loadedFrom !== before || $('from').value != state.from) { fillFrom(); buildWindow(); }
  render(true);
}
function step(n) {
  const i = rowIndexAt(refDate()), j = Math.max(0, Math.min(data.rows.length - 1, i + n));
  jumpTo(data.rows[j][0]);
}

$('slider').addEventListener('input', e => setRef(win[+e.target.value][0]));
$('refText').addEventListener('keydown', e => { if (e.key === 'Enter') commitText(); });
$('refText').addEventListener('change', commitText);
function commitText() {
  const d = parseDate($('refText').value);
  if (!d) { $('refText').classList.add('bad'); return; }
  $('refText').blur(); jumpTo(d);
}
$('refPick').addEventListener('change', e => { if (e.target.value) jumpTo(e.target.value); });
$('prev').onclick = () => step(-1);
$('next').onclick = () => step(1);
$('latest').onclick = () => jumpTo(latest());
document.addEventListener('keydown', e => {
  if (!data || e.target.matches('input,select,textarea')) return;
  if (e.key === 'ArrowLeft') { step(e.shiftKey ? -21 : -1); e.preventDefault(); }
  if (e.key === 'ArrowRight') { step(e.shiftKey ? 21 : 1); e.preventDefault(); }
});
const opt = (id, key, v, rebuild) => { $(id).onclick = () => { state[key] = v; save(); if (rebuild) buildWindow(); render(true); }; };
const seg = (a, b, key, va, vb) => { opt(a, key, va); opt(b, key, vb); };
function drawBacks() {
  $('backs').innerHTML = BACKS.map(b => `<label class="tk"><input type="checkbox" value="${b.m}" ${state.back.includes(b.m) ? 'checked' : ''}><i style="background:${b.color === 'var(--grey)' ? 'var(--bg)' : b.color}"></i>${b.m}M</label>`).join('');
}
$('backs').addEventListener('change', async () => {
  state.back = [...$('backs').querySelectorAll('input:checked')].map(i => +i.value);
  save(); await ensure(); buildWindow(); render(true);
});
function drawTicks() {
  $('ticks').innerHTML = data.tenors.map(t => `<label class="tk"><input type="checkbox" value="${t.key}" ${state.sel.includes(t.key) ? 'checked' : ''}>${t.key === '6W' ? '1.5M' : t.key}</label>`).join('');
}
$('ticks').addEventListener('change', () => {
  const on = [...$('ticks').querySelectorAll('input:checked')].map(i => i.value);
  if (!on.length) { drawTicks(); return; } // keep at least one
  state.sel = on; save(); buildWindow(); render(true);
});
const setSel = keys => { state.sel = keys; save(); drawTicks(); buildWindow(); render(true); };
$('t-all').onclick = () => setSel(data.tenors.map(t => t.key));
$('t-def').onclick = () => setSel(DEF);
seg('x-even', 'x-mat', 'xs', 'even', 'mat');
seg('y-lock', 'y-fit', 'ylock', true, false);
seg('h-y', 'h-s', 'hist', 'y', 's');
seg('i-be', 'i-r', 'icv', 'be', 'r');
opt('ih-k', 'ih', 'k'); opt('ih-a', 'ih', 'a'); opt('ih-r', 'ih', 'r');
opt('e-cape', 'em', 'cape'); opt('e-tr', 'em', 'tr'); opt('e-pe', 'em', 'pe');
opt('b-nom', 'eb', 'nom'); opt('b-tips', 'eb', 'tips'); opt('b-cpi', 'eb', 'cpi');
for (const t of ['curve', 'infl', 'eq']) $('tab-' + t).onclick = () => { state.tab = t; save(); render(true); };
$('erange').innerHTML = [[1881, '1881'], [1950, '1950'], [1990, '1990'], [2003, '2003 (TIPS)'], ['L20', 'last 20 years'], ['L10', 'last 10 years']]
  .map(([v, l]) => `<option value="${v}">${l}</option>`).join('');
$('erange').onchange = e => { const v = e.target.value; state.er = v.startsWith('L') ? v : +v; save(); render(true); };
$('from').onchange = async e => { state.from = +e.target.value; save(); await ensure(); buildWindow(); render(true); };
$('refresh').onclick = async () => { await Promise.all([load(loadedFrom, true), loadEquity(true)]); buildWindow(); render(true); };
let lastW = 0; // redraw only when the width changes (height changes on every render)
const ro = new ResizeObserver(() => { const w = document.querySelector('main').clientWidth; if (data && w !== lastW) { lastW = w; buildWindow(); render(true); } });
ro.observe(document.querySelector('main'));

function fillFrom() {
  const opts = new Set([1, 2, 3, 5, 10, 15, 20, 30].map(n => yNow - n).concat([1990, state.from]));
  $('from').innerHTML = [...opts].filter(y => y >= 1990).sort((a, b) => b - a).map(y => `<option value="${y}">${y}</option>`).join('');
  $('from').value = state.from;
}

(async () => {
  fillFrom();
  for (const t of ['curve', 'infl', 'eq']) $('p-' + t).hidden = state.tab !== t;
  const eqp = loadEquity(false);
  await load(Math.max(1990, Math.min(state.from, state.ref ? ymd(state.ref)[0] : yNow) - 1));
  if (!data) return;
  await ensure();
  drawTicks(); drawBacks(); buildWindow(); render(true);
  await eqp; buildEq(); render(true);
})();
}
