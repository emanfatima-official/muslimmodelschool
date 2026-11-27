/* =====================================================================
   Muslim Model High School – School Management Assistant Dashboard
   Vanilla JavaScript. Talks ONLY to this site's own /api/* endpoints.
   The webhook address and all secrets stay on the server (.env).
   ===================================================================== */
'use strict';

const API_BASE = '';            // same server. Leave empty.
const SCHOOL = 'Muslim Model High School';

/* ------------------------------------------------------------ helpers */
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
const fmt = (n) => Number(n || 0).toLocaleString('en-PK');
const pkr = (n) => 'Rs. ' + fmt(Math.round(n || 0));
const num = (v) => { const n = parseFloat(String(v ?? '').replace(/[^0-9.\-]/g, '')); return Number.isFinite(n) ? n : 0; };
const clip = (s, n = 70) => { s = String(s || ''); return s.length > n ? s.slice(0, n - 1) + '…' : s; };
const prefersReduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/** Read a column from a row, ignoring case, spaces and symbols in the header. */
function get(row, ...names) {
  for (const n of names) {
    const k = Object.keys(row).find(h => norm(h) === norm(n));
    if (k !== undefined) return row[k];
  }
  return '';
}
function parseDate(v) {                       // sheets use DD/MM/YYYY
  const s = String(v || '').trim();
  if (!s) return null;
  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (m) return new Date(+m[1], +m[2] - 1, +m[3]);
  m = s.match(/^(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{2,4})/);
  if (m) { let y = +m[3]; if (y < 100) y += 2000; return new Date(y, +m[2] - 1, +m[1]); }
  return null;
}
function parseTime(v) {                       // "10:30 AM" -> minutes, or null
  const m = String(v || '').trim().match(/^(\d{1,2}):(\d{2})\s*(AM|PM)?/i);
  if (!m) return null;
  let h = +m[1]; const ap = (m[3] || '').toUpperCase();
  if (ap === 'PM' && h < 12) h += 12; if (ap === 'AM' && h === 12) h = 0;
  return h * 60 + +m[2];
}
const dayKey = (d) => d ? d.getFullYear() * 10000 + (d.getMonth() + 1) * 100 + d.getDate() : 0;
const sameDay = (a, b) => a && b && dayKey(a) === dayKey(b);
const today0 = () => { const t = new Date(); return new Date(t.getFullYear(), t.getMonth(), t.getDate()); };
const showDate = (d) => d ? `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear()}` : '';
const shortDay = (d) => d ? d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short' }) : '';
const longDate = (iso) => iso ? new Date(iso).toLocaleString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: true }).replace(',', ' •') : null;
function ago(date) {
  const s = Math.max(0, (Date.now() - date.getTime()) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return Math.floor(s / 60) + 'm ago';
  if (s < 86400) return Math.floor(s / 3600) + 'h ago';
  if (s < 86400 * 7) return Math.floor(s / 86400) + 'd ago';
  return shortDay(date);
}
const isStatus = (v, re) => re.test(String(v || '').toLowerCase());

function badge(status) {
  const s = String(status || '').trim();
  if (!s) return '';
  const l = s.toLowerCase();
  let c = 'b-none';
  if (/^(paid|present|approved|confirmed|active|completed|cleared|logged)$/.test(l)) c = 'b-ok';
  else if (/(absent|reject|cancel|unpaid|overdue)/.test(l)) c = 'b-bad';
  else if (/(pending|late|partial|review|new|waiting)/.test(l)) c = 'b-warn';
  else if (/(leave)/.test(l)) c = 'b-info';
  return `<span class="badge ${c}">${esc(s)}</span>`;
}
function toast(msg, kind) {
  const t = $('#toast');
  t.textContent = msg; t.className = 'toast show ' + (kind || '');
  clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove('show'), 3500);
}

/* ------------------------------------------------------------- state */
const S = {
  day: null,
  raw: { fee: [], attendance: [], admission: [], appointment: [], leave: [], knowledge: [], conversations: [] },
  errors: {},
  status: { agent: 'unknown', api: 'unknown', agentMessage: '', apiMessage: '', lastSync: null },
  testResult: null,
  testing: false,
  loaded: false,
  loading: false,
  loadError: '',
  view: 'dashboard',
  limits: {},          // table row limits
  attDate: '',
  m: null,             // computed metrics
  timer: null
};

/* --------------------------------------------------------------- API */
async function api(path, opts = {}) {
  let res;
  try {
    res = await fetch(API_BASE + path, {
      method: opts.method || 'GET',
      credentials: 'same-origin',
      headers: opts.body ? { 'Content-Type': 'application/json' } : undefined,
      body: opts.body ? JSON.stringify(opts.body) : undefined
    });
  } catch (_) {
    const e = new Error('Cannot reach the dashboard server. Make sure it is running.'); e.code = 'network'; throw e;
  }
  let data = null;
  try { data = await res.json(); } catch (_) { /* not JSON */ }
  if (res.status === 401 && path !== '/api/login') { const e = new Error('Your session has ended. Please log in again.'); e.code = 'auth'; throw e; }
  if (!res.ok) { const e = new Error((data && data.error) || 'Request failed (' + res.status + ')'); e.code = (data && data.code) || 'http'; e.data = data; e.status = res.status; throw e; }
  return data || {};
}

/* ============================================================= LOGIN */
const loginScreen = $('#loginScreen'), appEl = $('#app');

function showLogin(message) {
  stopAutoRefresh();
  appEl.hidden = true; loginScreen.hidden = false;
  $('#password').value = '';
  const err = $('#loginError');
  if (message) { err.textContent = message; err.hidden = false; } else err.hidden = true;
  setTimeout(() => $('#password').focus(), 50);
}
function showApp() {
  loginScreen.hidden = true; appEl.hidden = false;
  $('#todayLabel').textContent = new Date().toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: '2-digit', year: 'numeric' });
  go(S.view, true);
  loadData();
  applyAutoRefresh();
}

$('#togglePw').addEventListener('click', () => {
  const inp = $('#password'), show = inp.type === 'password';
  inp.type = show ? 'text' : 'password';
  $('#togglePw').setAttribute('aria-pressed', String(show));
  $('#togglePw').setAttribute('aria-label', show ? 'Hide password' : 'Show password');
  $('#togglePw i').className = show ? 'fa-regular fa-eye' : 'fa-regular fa-eye-slash';
  inp.focus();
});

$('#loginForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const pw = $('#password').value;
  const err = $('#loginError'), btn = $('#loginBtn'), card = $('#loginForm');
  if (!pw) { err.textContent = 'Please enter the password.'; err.hidden = false; return; }
  err.hidden = true; btn.disabled = true;
  $('span', btn).textContent = 'Checking…'; $('i', btn).className = 'fa-solid fa-spinner spin';
  try {
    await api('/api/login', { method: 'POST', body: { password: pw } });
    $('#password').value = '';
    showApp();
  } catch (ex) {
    err.textContent = ex.message; err.hidden = false;
    card.classList.remove('shake'); void card.offsetWidth; card.classList.add('shake');
    $('#password').select();
  } finally {
    btn.disabled = false; $('span', btn).textContent = 'Login'; $('i', btn).className = 'fa-solid fa-right-to-bracket';
  }
});

async function logout() {
  try { await api('/api/logout', { method: 'POST' }); } catch (_) { /* ignore */ }
  S.loaded = false; S.m = null; S.testResult = null;
  S.raw = { fee: [], attendance: [], admission: [], appointment: [], leave: [], knowledge: [], conversations: [] };
  showLogin();
}
$('#logoutBtn').addEventListener('click', logout);
$('#logoutBtn2').addEventListener('click', logout);

/* ========================================================= NAVIGATION */
const VIEW_TITLES = { dashboard: 'Dashboard', fees: 'Fee Records', admissions: 'Admissions', attendance: 'Attendance', leaves: 'Leaves', appointments: 'Appointments', parents: 'Parent Contact', reports: 'Reports', agent: 'Agent Configuration', school: 'School Settings', notifications: 'Notifications' };
function go(view, silent) {
  if (!VIEW_TITLES[view]) view = 'dashboard';
  S.view = view;
  $$('.view').forEach(v => { v.hidden = v.id !== 'view-' + view; });
  $$('#nav button[data-view]').forEach(b => b.classList.toggle('active', b.dataset.view === view));
  const inSettings = ['agent', 'school', 'notifications'].includes(view);
  const grp = $('#settingsGroup');
  if (inSettings) { grp.classList.add('open'); $('#settingsToggle').setAttribute('aria-expanded', 'true'); }
  document.title = VIEW_TITLES[view] + ' – ' + SCHOOL;
  document.body.classList.remove('nav-open');
  if (!silent) window.scrollTo({ top: 0, behavior: prefersReduced ? 'auto' : 'smooth' });
  renderView(view);
}
$$('#nav button[data-view]').forEach(b => b.addEventListener('click', () => go(b.dataset.view)));
$('#settingsToggle').addEventListener('click', () => {
  const g = $('#settingsGroup'); g.classList.toggle('open');
  $('#settingsToggle').setAttribute('aria-expanded', String(g.classList.contains('open')));
});
$('#menuBtn').addEventListener('click', () => document.body.classList.add('nav-open'));
$('#scrim').addEventListener('click', () => document.body.classList.remove('nav-open'));
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') { document.body.classList.remove('nav-open'); closeUserMenu(); } });
function closeUserMenu() { $('#userPop').hidden = true; $('#userBtn').setAttribute('aria-expanded', 'false'); }
$('#userBtn').addEventListener('click', (e) => { e.stopPropagation(); const p = $('#userPop'); p.hidden = !p.hidden; $('#userBtn').setAttribute('aria-expanded', String(!p.hidden)); });
document.addEventListener('click', (e) => { if (!e.target.closest('.user-menu')) closeUserMenu(); });
$('#refreshBtn').addEventListener('click', () => { closeUserMenu(); loadData(true); });
document.addEventListener('click', (e) => {            // "View details" style links
  const l = e.target.closest('[data-go]'); if (l) { e.preventDefault(); go(l.dataset.go); }
});

/* ============================================================== DATA */
async function loadData(manual) {
  if (S.loading) return;
  S.loading = true;
  if (!S.loaded) $('#view-dashboard').classList.add('loading');
  try {
    const r = await api('/api/dashboard' + (manual ? '?force=1' : ''));
    for (const k of Object.keys(S.raw)) S.raw[k] = Array.isArray(r.data && r.data[k]) ? r.data[k] : [];
    S.errors = r.errors || {};
    if (r.status) S.status = r.status;
    S.loaded = true; S.loadError = '';
    S.m = compute(S.raw);
    const failed = Object.keys(S.errors);
    if (r.stale) setBanner('warn', 'Showing the last saved data. ' + (r.warning || 'The live connection is down.'));
    else if (failed.length) setBanner('warn', 'Some sheets could not be read: ' + failed.join(', ') + '. Check the matching Read node in n8n.');
    else setBanner('');
    if (manual) toast('Data refreshed', 'ok');
  } catch (ex) {
    if (ex.code === 'auth') { showLogin(ex.message); S.loading = false; return; }
    if (ex.data && ex.data.status) S.status = ex.data.status;
    S.loadError = ex.message;
    setBanner('error', ex.message, true);
  } finally {
    S.loading = false;
    $('#view-dashboard').classList.remove('loading');
    renderAgentPill();
    renderView(S.view);
  }
}
function setBanner(kind, msg, retry) {
  const b = $('#banner');
  if (!kind) { b.innerHTML = ''; return; }
  b.innerHTML = `<div class="banner ${kind}" role="alert"><i class="fa-solid ${kind === 'error' ? 'fa-circle-exclamation' : 'fa-triangle-exclamation'}"></i><span>${esc(msg)}</span>${retry ? '<button type="button" id="retryBtn">Retry</button>' : ''}</div>`;
  const r = $('#retryBtn'); if (r) r.addEventListener('click', () => loadData(true));
}
function applyAutoRefresh() {
  stopAutoRefresh();
  const sec = Number(localStorage.getItem('mmhs_refresh') || 0);
  if (sec > 0) S.timer = setInterval(() => { if (!document.hidden && !appEl.hidden) loadData(); }, sec * 1000);
}
function stopAutoRefresh() { if (S.timer) clearInterval(S.timer); S.timer = null; }

/* ======================================================== COMPUTATION */
function compute(raw) {
  const att = raw.attendance, fee = raw.fee, adm = raw.admission, apt = raw.appointment, lev = raw.leave, conv = raw.conversations;
  const today = today0();
  const m = {};

  /* attendance (today, or the latest recorded day) */
  const dates = [...new Map(att.map(r => parseDate(get(r, 'Date'))).filter(Boolean).map(d => [dayKey(d), d])).values()].sort((a, b) => a - b);
  m.attDates = dates;
  const hasToday = dates.some(d => sameDay(d, today));
  m.attDay = hasToday ? today : dates[dates.length - 1] || null;
  m.attIsToday = hasToday;
  const rowsOn = (d) => att.filter(r => sameDay(parseDate(get(r, 'Date')), d));
  const tally = (rows) => {
    const t = { present: 0, absent: 0, late: 0, leave: 0, other: 0, total: rows.length };
    rows.forEach(r => { const s = String(get(r, 'Status')).toLowerCase();
      if (/present/.test(s)) t.present++; else if (/absent/.test(s)) t.absent++; else if (/late/.test(s)) t.late++; else if (/leave/.test(s)) t.leave++; else t.other++; });
    return t;
  };
  const dayRows = m.attDay ? rowsOn(m.attDay) : [];
  m.att = tally(dayRows);
  m.attPresentAll = m.att.present + m.att.late;       // late students are in school
  m.trend = dates.slice(-7).map(d => { const t = tally(rowsOn(d)); return { date: d, present: t.present + t.late, absent: t.absent, leave: t.leave }; });

  /* students */
  const ids = new Set(att.map(r => get(r, 'Admission ID')).filter(Boolean));
  if (!ids.size) fee.forEach(r => { const n = get(r, 'Student Name'); if (n) ids.add(n); });
  m.students = ids.size;

  /* on leave today: approved/pending leave records covering today + attendance "Leave" */
  const onLeave = new Set();
  lev.forEach(r => {
    const from = parseDate(get(r, 'From Date')), to = parseDate(get(r, 'To Date')) || from;
    if (from && today >= from && today <= to && !/reject|cancel/i.test(get(r, 'Status'))) onLeave.add(norm(get(r, 'Admission ID')) || norm(get(r, 'Student Name')));
  });
  if (m.attIsToday) dayRows.filter(r => /leave/i.test(get(r, 'Status'))).forEach(r => onLeave.add(norm(get(r, 'Admission ID')) || norm(get(r, 'Student Name'))));
  onLeave.delete('');
  m.onLeaveToday = onLeave.size;

  /* fees */
  m.feeTotal = fee.reduce((s, r) => s + num(get(r, 'Total Amount')), 0);
  m.feePaid = fee.reduce((s, r) => s + num(get(r, 'Amount Paid')), 0);
  m.feeDue = fee.reduce((s, r) => s + num(get(r, 'Balance')), 0);
  m.feePct = m.feeTotal ? Math.round(m.feePaid / m.feeTotal * 100) : 0;
  const byStudent = new Map();
  fee.forEach(r => { const k = norm(get(r, 'Student Name')) + '|' + norm(get(r, 'Father Name')) + '|' + norm(get(r, 'Class'));
    byStudent.set(k, (byStudent.get(k) || 0) + num(get(r, 'Balance'))); });
  m.feeCleared = [...byStudent.values()].filter(v => v <= 0).length;
  m.feePending = [...byStudent.values()].filter(v => v > 0).length;
  m.feeMonth = fee.length ? get(fee[fee.length - 1], 'Fee Month') : '';

  /* admissions */
  m.admTotal = adm.length;
  m.admMonth = adm.filter(r => { const d = parseDate(get(r, 'Date')); return d && d.getMonth() === today.getMonth() && d.getFullYear() === today.getFullYear(); }).length;
  m.admInquiries = apt.filter(r => /admission/i.test(get(r, 'Appointment Type'))).length;
  m.admRecent = adm.slice(-5).reverse();

  /* leaves */
  m.leaveTotal = lev.length;
  m.leaveApproved = lev.filter(r => /approved/i.test(get(r, 'Status'))).length;
  m.leavePending = lev.filter(r => /pending/i.test(get(r, 'Status'))).length;
  m.leaveRejected = lev.filter(r => /reject/i.test(get(r, 'Status'))).length;
  m.leaveMonth = lev.filter(r => { const d = parseDate(get(r, 'Request Date')) || parseDate(get(r, 'From Date')); return d && d.getMonth() === today.getMonth() && d.getFullYear() === today.getFullYear(); }).length;

  /* parent contact */
  const phones = (rows) => new Set(rows.map(r => String(get(r, 'WhatsApp Number')).trim()).filter(Boolean));
  m.parentsTotal = phones(conv).size;
  m.parentsToday = phones(conv.filter(r => sameDay(parseDate(get(r, 'Date')), today))).size;
  m.msgTotal = conv.length;
  m.msgToday = conv.filter(r => sameDay(parseDate(get(r, 'Date')), today)).length;
  m.convRecent = conv.slice(-6).reverse();
  const cd = new Map();
  conv.forEach(r => { const d = parseDate(get(r, 'Date')); if (d) cd.set(dayKey(d), { date: d, n: (cd.get(dayKey(d))?.n || 0) + 1 }); });
  m.convTrend = [...cd.values()].sort((a, b) => a.date - b.date).slice(-7);

  /* recent activities, built only from rows that really exist */
  const ev = [];
  const stamp = (d, t) => { if (!d) return null; const x = new Date(d); const mins = parseTime(t); if (mins != null) x.setHours(0, mins, 0, 0); else x.setHours(12, 0, 0, 0); return { when: x, timed: mins != null }; };
  adm.slice(-3).forEach(r => { const s = stamp(parseDate(get(r, 'Date'))); if (s) ev.push({ ...s, icon: 'fa-plus', cls: 'ic-blue', text: 'New Admission: ' + (get(r, 'Student Name') || 'Student') }); });
  lev.slice(-3).forEach(r => { const s = stamp(parseDate(get(r, 'Request Date')) || parseDate(get(r, 'From Date'))); if (s) ev.push({ ...s, icon: 'fa-calendar-check', cls: 'ic-orange', text: 'Leave Applied: ' + (get(r, 'Student Name') || 'Student') }); });
  conv.slice(-3).forEach(r => { const s = stamp(parseDate(get(r, 'Date')), get(r, 'Time')); if (s) ev.push({ ...s, icon: 'fa-phone', cls: 'ic-purple', text: 'Parent Contact: ' + (get(r, 'Parent Name') || get(r, 'WhatsApp Number') || 'Parent') }); });
  apt.slice(-2).forEach(r => { const s = stamp(parseDate(get(r, 'Booking Date')) || parseDate(get(r, 'Date'))); if (s) ev.push({ ...s, icon: 'fa-handshake', cls: 'ic-cyan', text: 'Appointment: ' + (get(r, 'Parent Name') || 'Parent') + (get(r, 'Meet With') ? ' → ' + get(r, 'Meet With') : '') }); });
  fee.forEach(r => { const d = parseDate(get(r, 'Payment Date', 'Paid Date')); if (!d) return; const s = stamp(d);
    const paid = num(get(r, 'Amount Paid')); if (paid > 0) ev.push({ ...s, icon: 'fa-dollar-sign', cls: 'ic-green', text: (num(get(r, 'Balance')) <= 0 ? 'Fee Cleared: ' : 'Fee Received: ') + (get(r, 'Student Name') || 'Student') }); });
  ev.sort((a, b) => b.when - a.when);
  m.activities = ev.slice(0, 6);
  return m;
}

/* ============================================================ CHARTS */
function niceMax(v) {
  if (v <= 5) return 5;
  const p = Math.pow(10, Math.floor(Math.log10(v))); const n = v / p;
  return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10) * p;
}
/** Grouped bar chart drawn as SVG. series: [{name,color,values}] */
function barChart(el, { labels, series, height = 230 }) {
  const W = 560, H = height, L = 46, R = 10, T = 22, B = 30;
  const max = niceMax(Math.max(1, ...series.flatMap(s => s.values)));
  const ticks = 4, iw = W - L - R, ih = H - T - B;
  const gw = iw / labels.length, bw = Math.min(46, gw * 0.7 / series.length), gap = 6;
  let svg = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(series.map(s => s.name).join(' and '))} chart">`;
  for (let i = 0; i <= ticks; i++) {
    const y = T + ih - (ih * i / ticks), v = Math.round(max * i / ticks * 10) / 10;
    svg += `<line class="grid-line" x1="${L}" x2="${W - R}" y1="${y}" y2="${y}"/><text class="axis" x="${L - 8}" y="${y + 4}" text-anchor="end">${fmt(v)}</text>`;
  }
  labels.forEach((lab, gi) => {
    const gx = L + gi * gw + gw / 2, total = series.length * bw + (series.length - 1) * gap;
    series.forEach((s, si) => {
      const v = s.values[gi] || 0, h = Math.max(v > 0 ? 3 : 0, ih * v / max), x = gx - total / 2 + si * (bw + gap), y = T + ih - h;
      svg += `<rect class="bar-rect" data-tip="${esc(lab + ' · ' + s.name + ': ' + fmt(v))}" x="${x}" y="${y}" width="${bw}" height="${h}" rx="6" fill="${s.color}" style="animation-delay:${(gi * series.length + si) * 70}ms"/>`;
      if (v > 0 && labels.length <= 8) svg += `<text class="val" x="${x + bw / 2}" y="${y - 6}">${fmt(v)}</text>`;
    });
    svg += `<text class="axis" x="${gx}" y="${H - 8}" text-anchor="middle">${esc(lab)}</text>`;
  });
  svg += '</svg>';
  const legend = series.length > 1 || series[0].legend ? `<div class="chart-legend">${series.map(s => `<span><i style="background:${s.color}"></i>${esc(s.name)}</span>`).join('')}</div>` : '';
  el.innerHTML = `<div class="chart">${legend}${svg}</div>`;
}
function donut(pct) {
  const r = 70, c = 2 * Math.PI * r;
  return `<div class="donut"><svg viewBox="0 0 180 180" aria-hidden="true"><circle class="track" cx="90" cy="90" r="${r}"/><circle class="bar" cx="90" cy="90" r="${r}" stroke-dasharray="${prefersReduced ? c * pct / 100 : 0} ${c}" data-final="${c * pct / 100} ${c}"/></svg><div class="center"><b>${pct}%</b><span>Collected</span></div></div>`;
}
function animateDonuts(root) {
  $$('.donut .bar', root).forEach(c => { requestAnimationFrame(() => requestAnimationFrame(() => c.setAttribute('stroke-dasharray', c.dataset.final))); });
}
/* tooltips for bars */
const tip = $('#tip');
document.addEventListener('mouseover', (e) => {
  const t = e.target.closest('[data-tip]'); if (!t) return;
  tip.textContent = t.dataset.tip; tip.classList.add('show');
});
document.addEventListener('mousemove', (e) => {
  if (!tip.classList.contains('show')) return;
  tip.style.left = Math.min(window.innerWidth - tip.offsetWidth - 8, e.clientX + 14) + 'px';
  tip.style.top = (e.clientY + 16) + 'px';
});
document.addEventListener('mouseout', (e) => { if (e.target.closest && e.target.closest('[data-tip]')) tip.classList.remove('show'); });
document.addEventListener('touchstart', (e) => { const t = e.target.closest && e.target.closest('[data-tip]'); if (t) { toast(t.dataset.tip); } }, { passive: true });

/* ====================================================== AGENT STATUS */
function renderAgentPill() {
  const pill = $('#agentPill'), dot = $('.dot', pill), txt = $('#agentPillText');
  const a = S.status.agent;
  dot.className = 'dot ' + (a === 'connected' ? 'on' : a === 'disconnected' ? 'off' : '');
  txt.textContent = a === 'connected' ? 'Agent Online' : a === 'disconnected' ? 'Agent Offline' : 'Agent not checked';
}
function statusBadge(kind, value) {
  const map = {
    connected: ['b-ok', 'Connected'], disconnected: ['b-bad', 'Disconnected'],
    active: ['b-ok', 'Active'], inactive: ['b-bad', 'Inactive'], unknown: ['b-none', 'Not checked']
  };
  const [c, t] = map[value] || map.unknown;
  return `<span class="badge ${c}">${t}</span>`;
}
function agentPanelHTML() {
  const st = S.status, last = longDate(st.lastSync);
  const aCls = st.agent === 'connected' ? 'ok' : st.agent === 'disconnected' ? 'bad' : 'neutral';
  const pCls = st.api === 'active' ? 'ok' : st.api === 'inactive' ? 'bad' : 'neutral';
  const aIcon = st.agent === 'connected' ? 'fa-check' : st.agent === 'disconnected' ? 'fa-xmark' : 'fa-question';
  const pIcon = st.api === 'active' ? 'fa-wifi' : st.api === 'inactive' ? 'fa-triangle-exclamation' : 'fa-question';
  const aSub = st.agent === 'connected' ? 'The AI school assistant is responding properly' : st.agent === 'disconnected' ? (st.agentMessage || 'The AI school assistant is not responding') : 'Press Test Connection to check';
  const pSub = st.api === 'active' ? 'School data connection is working' : st.api === 'inactive' ? (st.apiMessage || 'The data connection has a problem') : 'Press Test Connection to check';
  let result = '';
  if (S.testResult) {
    const r = S.testResult;
    result = `<div class="agent-result"><h4>Test result · ${esc(longDate(r.testedAt) || '')}${r.latencyMs ? ' · ' + r.latencyMs + ' ms' : ''}</h4><ul class="checks">${r.checks.map(c => {
      const cls = c.ok === true ? 'ok' : c.ok === false ? 'bad' : 'skip'; const ic = c.ok === true ? 'fa-circle-check' : c.ok === false ? 'fa-circle-xmark' : 'fa-circle-minus';
      return `<li class="${cls}"><i class="fa-solid ${ic}"></i><div><b>${esc(c.name)}</b><small>${esc(c.message)}</small></div></li>`; }).join('')}</ul></div>`;
  } else if (S.testError) {
    result = `<div class="agent-result"><ul class="checks"><li class="bad"><i class="fa-solid fa-circle-xmark"></i><div><b>Test could not be completed</b><small>${esc(S.testError)}</small></div></li></ul></div>`;
  }
  return `<article class="card agent" aria-label="Agent configuration">
    <div class="agent-head"><i class="fa-solid fa-robot"></i>Agent Configuration<span><i class="fa-solid fa-gear" style="font-size:16px;margin-right:6px"></i>Settings</span></div>
    <div class="agent-body">
      <div class="agent-cell"><div class="status-ic ${aCls}"><i class="fa-solid ${aIcon}"></i></div>
        <div><div class="lbl">Agent Connection Status ${statusBadge('agent', st.agent)}</div><small>${esc(aSub)}</small></div></div>
      <div class="agent-cell"><div class="status-ic ${pCls}"><i class="fa-solid ${pIcon}"></i></div>
        <div><div class="lbl">API Connection Status ${statusBadge('api', st.api)}</div><small>${esc(pSub)}</small></div></div>
      <div class="agent-cell"><div class="status-ic neutral" style="background:transparent;color:var(--navy-700)"><i class="fa-regular fa-clock"></i></div>
        <div><div class="lbl" style="font-weight:600">Last Successful Sync</div><div class="when">${last ? esc(last) : 'No successful sync yet'}</div></div></div>
      <div class="agent-cell act"><button type="button" class="btn-test" data-action="test" ${S.testing ? 'disabled' : ''}><i class="fa-solid fa-rotate ${S.testing ? 'spin' : ''}"></i>${S.testing ? 'Testing…' : 'Test Connection'}</button></div>
    </div>${result}</article>`;
}
function renderAgentSlots() {
  $$('.agent-slot').forEach(s => { if (!s.closest('.view').hidden) s.innerHTML = agentPanelHTML(); });
}
document.addEventListener('click', (e) => { if (e.target.closest('[data-action="test"]')) testConnection(); });

async function testConnection() {
  if (S.testing) return;
  S.testing = true; S.testError = ''; renderAgentSlots();
  try {
    const r = await api('/api/test-connection', { method: 'POST', body: {} });
    S.testResult = r;
    S.status = { agent: r.agent, api: r.api, agentMessage: r.agentMessage, apiMessage: r.apiMessage, lastSync: r.lastSync, lastCheck: r.lastCheck };
    const good = r.agent === 'connected' && r.api === 'active';
    toast(good ? 'Connection test passed' : 'Connection test found a problem', good ? 'ok' : 'bad');
    if (r.agent === 'connected') loadData();       // data is fresh in the server cache now
  } catch (ex) {
    if (ex.code === 'auth') { showLogin(ex.message); S.testing = false; return; }
    S.testResult = null; S.testError = ex.message; toast(ex.message, 'bad');
  } finally {
    S.testing = false; renderAgentPill(); renderAgentSlots();
  }
}

/* =========================================================== RENDERERS */
function renderView(v) {
  if (appEl.hidden) return;
  ({ dashboard: renderDashboard, fees: renderFees, admissions: renderAdmissions, attendance: renderAttendance, leaves: renderLeaves, appointments: renderAppointments,
     parents: renderParents, reports: renderReports, agent: renderAgentSlots, school: renderSchool, notifications: renderNotifications }[v] || renderDashboard)();
  renderAgentPill();
  renderDayBanner(v);
}
const empty = (t) => `<p class="empty">${esc(t)}</p>`;

function countUp(root) {
  $$('[data-count]', root).forEach(el => {
    const end = Number(el.dataset.count), pre = el.dataset.pre || '';
    if (prefersReduced || !isFinite(end) || end === 0) { el.textContent = pre + fmt(end); return; }
    const start = performance.now(), dur = 900;
    const step = (t) => { const p = Math.min(1, (t - start) / dur), e = 1 - Math.pow(1 - p, 3); el.textContent = pre + fmt(Math.round(end * e)); if (p < 1) requestAnimationFrame(step); };
    requestAnimationFrame(step);
  });
}

/* ------------------------------------------------------ dashboard page */
function renderDashboard() {
  const m = S.m;
  const dash = $('#view-dashboard');
  if (!m) {
    $('#stats').innerHTML = statsHTML(null);
    ['feeCard', 'admCard', 'attCard', 'leaveCard', 'actCard', 'sumCard'].forEach(id => { $('#' + id).innerHTML = S.loadError ? empty('Data not available.') : empty('Loading…'); });
    renderAgentSlots(); return;
  }
  $('#stats').innerHTML = statsHTML(m);
  countUp($('#stats'));
  renderDayCard();

  /* fee */
  $('#feeCard').innerHTML = `<div class="card-head"><i class="fa-solid fa-wallet"></i><h3>Fee Records</h3><a href="#" class="link" data-go="fees">View Details <i class="fa-solid fa-arrow-right"></i></a></div>
    ${S.raw.fee.length ? `<div class="fee-body">${donut(m.feePct)}<div class="legend-list">
      <div class="it"><span class="sw" style="background:#1fbf65"></span><div><small>Collected</small><b>${pkr(m.feePaid)}</b></div></div>
      <div class="it"><span class="sw" style="background:#d8deec"></span><div><small>Pending</small><b>${pkr(m.feeDue)}</b></div></div></div></div>` : empty('No fee records yet.')}`;

  /* admissions */
  $('#admCard').innerHTML = `<div class="card-head"><i class="fa-solid fa-user-graduate"></i><h3>Admissions</h3><a href="#" class="link" data-go="admissions">View Details <i class="fa-solid fa-arrow-right"></i></a></div>
    <div class="big-center"><i class="glyph fa-solid fa-users"></i><b data-count="${m.admMonth}">${fmt(m.admMonth)}</b><span>New Admissions</span><small>(This Month)</small>
    <div class="mini-stats"><div><b>${fmt(m.admTotal)}</b><small>Total</small></div><div><b>${fmt(m.admInquiries)}</b><small>Inquiries</small></div><div><b>${fmt(m.admRecent.length)}</b><small>Recent</small></div></div></div>`;

  /* attendance */
  $('#attCard').innerHTML = `<div class="card-head"><i class="fa-solid fa-chart-simple"></i><h3>Attendance Overview</h3><a href="#" class="link" data-go="attendance">View Details <i class="fa-solid fa-arrow-right"></i></a></div><div id="attChartBox"></div>`;
  if (m.trend.length) {
    const sameOne = m.trend.length === 1;
    barChart($('#attChartBox'), { labels: sameOne ? [m.attIsToday ? 'Today' : shortDay(m.attDay)] : m.trend.map(t => shortDay(t.date)),
      series: [{ name: 'Present', color: '#1677ff', values: m.trend.map(t => t.present), legend: true }, { name: 'Absent', color: '#ffa31a', values: m.trend.map(t => t.absent) }], height: 215 });
  } else $('#attChartBox').innerHTML = empty('No attendance rows yet.');

  /* leaves */
  $('#leaveCard').innerHTML = `<div class="card-head"><i class="fa-solid fa-calendar-check" style="color:#8a45d6"></i><h3>Leave Records</h3><a href="#" class="link" data-go="leaves">View All <i class="fa-solid fa-arrow-right"></i></a></div>
    <div class="big-center"><i class="glyph purple fa-solid fa-clipboard-list"></i><b data-count="${m.leaveTotal}">${fmt(m.leaveTotal)}</b><span>Leave Applications</span><small>${fmt(m.leaveMonth)} this month</small>
    <div class="mini-stats"><div><b>${fmt(m.leaveApproved)}</b><small>Approved</small></div><div><b>${fmt(m.leavePending)}</b><small>Pending</small></div><div><b>${fmt(m.leaveRejected)}</b><small>Rejected</small></div></div></div>`;

  /* activities */
  $('#actCard').innerHTML = `<div class="card-head"><i class="fa-solid fa-comment-dots" style="color:#1677ff"></i><h3>Recent Activities</h3><a href="#" class="link" data-go="parents">View All <i class="fa-solid fa-arrow-right"></i></a></div>
    ${m.activities.length ? `<ul class="activity">${m.activities.map(a => `<li><span class="ic ${a.cls}"><i class="fa-solid ${a.icon}"></i></span><span class="tx">${esc(a.text)}</span><time>${a.timed ? ago(a.when) : showDate(a.when)}</time></li>`).join('')}</ul>` : empty('No activity recorded yet.')}`;

  /* summary */
  const rows = [['fa-check', 'ic-green', 'Fee Cleared', m.feeCleared], ['fa-clock', 'ic-orange', 'Fee Pending', m.feePending], ['fa-users', 'ic-blue', 'Admissions', m.admTotal],
    ['fa-user-xmark', 'ic-purple', 'Absent Today', m.att.absent], ['fa-calendar-day', 'ic-cyan', 'On Leave', m.onLeaveToday]];
  $('#sumCard').innerHTML = `<div class="card-head"><i class="fa-solid fa-star" style="color:#f5b301"></i><h3>Quick Summary</h3></div>
    <ul class="summary">${rows.map(r => `<li><span class="ic ${r[1]}"><i class="fa-solid ${r[0]}"></i></span>${r[2]}<b>${fmt(r[3])}</b></li>`).join('')}</ul>`;
  animateDonuts(dash);
  renderAgentSlots();
}
function statsHTML(m) {
  const cards = [
    ['s-blue', 'fa-users', 'Total Students', m && m.students, '', m ? 'in attendance records' : ''],
    ['s-green', 'fa-circle-check', 'Present Today', m && m.attPresentAll, '', m ? dayLabel(m) : ''],
    ['s-orange', 'fa-circle-xmark', 'Absent Today', m && m.att.absent, '', m ? dayLabel(m) : ''],
    ['s-purple', 'fa-calendar-days', 'On Leave', m && m.onLeaveToday, '', m ? 'students on leave today' : ''],
    ['s-cyan', 'fa-phone', 'Parent Contacted', m && m.parentsTotal, '', m ? m.parentsToday + ' today' : ''],
    ['s-forest', 'fa-sack-dollar', 'Total Fees Due', m && m.feeDue, 'Rs. ', m ? 'pending balance' : '']
  ];
  return cards.map(c => `<div class="stat ${c[0]}"><i class="ico fa-solid ${c[1]}"></i><div class="num" ${m ? `data-count="${c[3]}" data-pre="${c[4]}"` : ''}>${m ? c[4] + fmt(c[3]) : '–'}</div><div class="lbl">${c[2]}</div><div class="hint">${esc(c[5])}</div></div>`).join('');
}
const dayLabel = (m) => m.attDay ? (m.attIsToday ? 'today' : 'last record ' + showDate(m.attDay)) : 'no attendance yet';

/* ---------------------------------------------------------- tables */
function tableHTML(cols, rows, key, emptyText) {
  if (!rows.length) return empty(emptyText || 'No records found.');
  const limit = S.limits[key] || 50, shown = rows.slice(0, limit);
  return `<table><thead><tr>${cols.map(c => `<th class="${c.num ? 'num' : ''}">${esc(c.label)}</th>`).join('')}</tr></thead><tbody>${shown.map(r => `<tr>${cols.map(c => {
    const v = c.get ? c.get(r) : get(r, ...c.keys); const cls = (c.num ? 'num ' : '') + (c.wrap ? 'wrap' : '');
    return `<td class="${cls.trim()}">${c.badge ? badge(v) : c.money ? esc(fmt(num(v))) : esc(v)}</td>`; }).join('')}</tr>`).join('')}</tbody></table>
    ${rows.length > limit ? `<button class="more" data-more="${key}">Show more (${rows.length - limit} left)</button>` : ''}`;
}
document.addEventListener('click', (e) => { const b = e.target.closest('[data-more]'); if (b) { S.limits[b.dataset.more] = (S.limits[b.dataset.more] || 50) + 100; renderView(S.view); } });
const searchRows = (rows, q) => { q = q.trim().toLowerCase(); return q ? rows.filter(r => Object.values(r).join(' ').toLowerCase().includes(q)) : rows; };
function kpis(el, items) { el.innerHTML = items.map(i => `<div class="kpi ${i[2] || ''}"><small>${esc(i[0])}</small><b>${i[1]}</b></div>`).join(''); }
function bindSearch(id, handler) { const el = $('#' + id); if (!el.dataset.bound) { el.dataset.bound = '1'; el.addEventListener('input', handler); el.addEventListener('change', handler); } }

function renderFees() {
  const m = S.m; if (!m) { $('#feeTable').innerHTML = empty(S.loadError || 'Loading…'); return; }
  kpis($('#feeKpis'), [['Total fee collected', pkr(m.feePaid), 'green'], ['Total pending fees', pkr(m.feeDue), 'red'], ['Collection', m.feePct + '%'],
    ['Students cleared', fmt(m.feeCleared), 'green'], ['Students with pending fees', fmt(m.feePending), 'orange']]);
  const draw = () => {
    let rows = searchRows(S.raw.fee, $('#feeSearch').value);
    const f = $('#feeFilter').value;
    if (f === 'pending') rows = rows.filter(r => num(get(r, 'Balance')) > 0); else if (f === 'cleared') rows = rows.filter(r => num(get(r, 'Balance')) <= 0);
    $('#feeCount').textContent = rows.length + ' of ' + S.raw.fee.length + ' records';
    $('#feeTable').innerHTML = tableHTML([{ label: 'Student', keys: ['Student Name'] }, { label: 'Father', keys: ['Father Name'] }, { label: 'Class', keys: ['Class'] }, { label: 'Month', keys: ['Fee Month'] },
      { label: 'Total', keys: ['Total Amount'], money: true, num: true }, { label: 'Paid', keys: ['Amount Paid'], money: true, num: true }, { label: 'Balance', keys: ['Balance'], money: true, num: true },
      { label: 'Status', keys: ['Fee Status'], badge: true }], rows, 'fee', 'No fee records found.');
  };
  bindSearch('feeSearch', () => { S.limits.fee = 50; draw(); }); bindSearch('feeFilter', () => { S.limits.fee = 50; draw(); }); draw();
}
function renderAdmissions() {
  const m = S.m; if (!m) { $('#admTable').innerHTML = empty(S.loadError || 'Loading…'); return; }
  kpis($('#admKpis'), S.day ? [['Admissions on this day', fmt(S.raw.admission.filter(r => inDay(get(r, 'Date'))).length), 'green'], ['Total new admissions', fmt(m.admTotal)], ['Admission inquiries', fmt(m.admInquiries), 'purple']]
    : [['Total new admissions', fmt(m.admTotal)], ['This month', fmt(m.admMonth), 'green'], ['Admission inquiries', fmt(m.admInquiries), 'purple']]);
  const draw = () => {
    const rows = searchRows(S.raw.admission.filter(r => inDay(get(r, 'Date'))), $('#admSearch').value).slice().reverse();
    $('#admCount').textContent = rows.length + ' of ' + S.raw.admission.length + ' records';
    $('#admTable').innerHTML = tableHTML([{ label: 'ID', keys: ['Admission ID'] }, { label: 'Date', keys: ['Date'] }, { label: 'Student', keys: ['Student Name'] }, { label: 'Father', keys: ['Father Name'] },
      { label: 'Class', keys: ['Class Applied'] }, { label: 'Gender', keys: ['Gender'] }, { label: 'WhatsApp', keys: ['Whatsapp Number'] }, { label: 'Status', keys: ['Status'], badge: true }], rows, 'adm', 'No admission records yet.');
  };
  bindSearch('admSearch', () => { S.limits.adm = 50; draw(); }); draw();
}
function renderAttendance() {
  const m = S.m; if (!m) { $('#attTable').innerHTML = empty(S.loadError || 'Loading…'); return; }
  const dayAtt = S.day ? S.raw.attendance.filter(r => sameDay(parseDate(get(r, 'Date')), S.day)) : [], dC = (re) => dayAtt.filter(r => re.test(String(get(r, 'Status')).toLowerCase())).length;
  kpis($('#attKpis'), S.day ? [['Present', fmt(dC(/^present$/)), 'green'], ['Absent', fmt(dC(/absent/)), 'orange'], ['On leave', fmt(dC(/leave/)), 'purple'], ['Day shown', showDate(S.day)]]
    : [['Present', fmt(m.attPresentAll), 'green'], ['Absent', fmt(m.att.absent), 'orange'], ['On leave', fmt(m.att.leave), 'purple'], ['Day shown', m.attDay ? showDate(m.attDay) : '–']]);
  if (m.trend.length) barChart($('#attTrend'), { labels: m.trend.map(t => shortDay(t.date)), series: [{ name: 'Present', color: '#1677ff', values: m.trend.map(t => t.present) }, { name: 'Absent', color: '#ffa31a', values: m.trend.map(t => t.absent) }, { name: 'Leave', color: '#9b51e0', values: m.trend.map(t => t.leave) }] });
  else $('#attTrend').innerHTML = empty('No attendance rows yet.');
  const sel = $('#attDate');
  if (!sel.dataset.filled || sel.dataset.n !== String(m.attDates.length)) {
    sel.innerHTML = m.attDates.slice().reverse().map(d => `<option value="${dayKey(d)}">${showDate(d)}</option>`).join('') || '<option value="">No dates</option>';
    sel.dataset.filled = '1'; sel.dataset.n = String(m.attDates.length);
    if (m.attDay) sel.value = String(dayKey(m.attDay));
  }
  const dk = S.day ? String(dayKey(S.day)) : '';
  if (sel.dataset.day !== dk) {                 // follow the header calendar
    sel.dataset.day = dk;
    const want = dk || (m.attDay ? String(dayKey(m.attDay)) : '');
    if (want && ![...sel.options].some(o => o.value === want)) sel.insertAdjacentHTML('afterbegin', `<option value="${want}">${showDate(S.day || m.attDay)}</option>`);
    if (want) sel.value = want;
  }
  const draw = () => {
    let rows = S.raw.attendance.filter(r => String(dayKey(parseDate(get(r, 'Date')))) === sel.value);
    const st = $('#attStatus').value; if (st) rows = rows.filter(r => new RegExp(st, 'i').test(get(r, 'Status')));
    rows = searchRows(rows, $('#attSearch').value);
    $('#attCount').textContent = rows.length + ' students';
    $('#attTable').innerHTML = tableHTML([{ label: 'ID', keys: ['Admission ID'] }, { label: 'Student', keys: ['Student Name'] }, { label: 'Father', keys: ['Father Name'] }, { label: 'Class', keys: ['Class'] },
      { label: 'Status', keys: ['Status'], badge: true }, { label: 'Time in', keys: ['Time In'] }], rows, 'att', 'No attendance rows for this day.');
  };
  ['attSearch', 'attDate', 'attStatus'].forEach(id => bindSearch(id, () => { S.limits.att = 50; draw(); })); draw();
}
function renderLeaves() {
  const m = S.m; if (!m) { $('#leaveTable').innerHTML = empty(S.loadError || 'Loading…'); return; }
  const lvBase = S.raw.leave.filter(leaveOnDay), lvC = (re) => lvBase.filter(r => re.test(String(get(r, 'Status')).toLowerCase())).length;
  kpis($('#leaveKpis'), S.day ? [['Leaves on this day', fmt(lvBase.length)], ['Approved', fmt(lvC(/approved/)), 'green'], ['Pending', fmt(lvC(/pending/)), 'orange'], ['Rejected', fmt(lvC(/reject/)), 'red']]
    : [['Total leave applications', fmt(m.leaveTotal)], ['Approved leaves', fmt(m.leaveApproved), 'green'], ['Pending applications', fmt(m.leavePending), 'orange'], ['Rejected', fmt(m.leaveRejected), 'red']]);
  const draw = () => {
    let rows = searchRows(lvBase, $('#leaveSearch').value); const st = $('#leaveStatus').value; if (st) rows = rows.filter(r => new RegExp(st, 'i').test(get(r, 'Status')));
    rows = rows.slice().reverse(); $('#leaveCount').textContent = rows.length + ' of ' + S.raw.leave.length + ' records';
    $('#leaveTable').innerHTML = tableHTML([{ label: 'ID', keys: ['Leave ID'] }, { label: 'Student', keys: ['Student Name'] }, { label: 'Class', keys: ['Class'] }, { label: 'Type', keys: ['Leave Type'] },
      { label: 'From', keys: ['From Date'] }, { label: 'To', keys: ['To Date'] }, { label: 'Days', keys: ['Total Days'] }, { label: 'Reason', keys: ['Reason'], wrap: true }, { label: 'Status', keys: ['Status'], badge: true }], rows, 'leave', 'No leave requests yet.');
  };
  bindSearch('leaveSearch', () => { S.limits.leave = 50; draw(); }); bindSearch('leaveStatus', () => { S.limits.leave = 50; draw(); }); draw();
}
/* --------------------------------------------------- day filter */
// S.day = the date picked in the header calendar (null = show everything)
const inDay = (v) => !S.day || sameDay(parseDate(v), S.day);
const leaveOnDay = (r) => {
  if (!S.day) return true;
  const a = parseDate(get(r, 'From Date')), b = parseDate(get(r, 'To Date')) || a;
  return !!a && a <= S.day && S.day <= b;
};
const dayLabelLong = (d) => d.toLocaleDateString('en-GB', { weekday: 'long', day: '2-digit', month: 'long', year: 'numeric' });
const DAY_VIEWS = ['dashboard', 'fees', 'admissions', 'attendance', 'leaves', 'appointments', 'parents'];
function renderDayBanner(v) {
  const el = $('#dayBanner'); if (!el) return;
  const on = !!S.day && DAY_VIEWS.includes(v);
  el.hidden = !on; $('#calBtn').classList.toggle('filtered', !!S.day);
  $('#calClear').hidden = !S.day;
  if (!on) return;
  const note = v === 'fees' ? ' <small>(fee records are not tied to a date, so all are shown)</small>' : '';
  $('#dayBannerText').innerHTML = 'Showing records for <b>' + esc(dayLabelLong(S.day)) + '</b>' + note;
}
function setDay(d) {
  S.day = d || null; S.limits = {};
  if (S.day) CAL.sel = S.day;
  renderView(S.view);
  if (CAL.open) calRender();
}
function renderDayCard() {
  const el = $('#dayCard'); if (!el) return;
  if (!S.day) { el.hidden = true; el.innerHTML = ''; return; }
  const att = S.raw.attendance.filter(r => sameDay(parseDate(get(r, 'Date')), S.day));
  const c = (re) => att.filter(r => re.test(String(get(r, 'Status')).toLowerCase())).length;
  const chips = [['Appointments', S.raw.appointment.filter(r => inDay(get(r, 'Date', 'Appointment Date'))).length], ['Leaves', S.raw.leave.filter(leaveOnDay).length],
    ['Present', c(/^present$/)], ['Absent', c(/absent/)], ['New admissions', S.raw.admission.filter(r => inDay(get(r, 'Date'))).length], ['Messages', S.raw.conversations.filter(r => inDay(get(r, 'Date'))).length]];
  el.hidden = false;
  el.innerHTML = `<div class="card-head"><i class="fa-regular fa-calendar-check"></i><h3>Records for ${esc(showDate(S.day))}</h3><button type="button" class="link" id="dayCardClear">Show all dates</button></div>
    <div class="day-kpis">${chips.map(x => `<div><small>${x[0]}</small><b>${fmt(x[1])}</b></div>`).join('')}</div>
    <div class="cal-day" style="border:0;padding:0;max-height:none">${calDayHTML(S.day)}</div>`;
}
document.addEventListener('click', (e) => { if (e.target.closest('#dayClear, #dayCardClear, #calClear')) setDay(null); });

/* ------------------------------------------------- header calendar */
const CAL = { year: 0, month: 0, sel: null, open: false };
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
function calIndex() {                       // dayKey -> { apt:[rows], leave:[rows], att:[rows] }
  const idx = new Map(), at = (k) => { if (!idx.has(k)) idx.set(k, { apt: [], leave: [], att: [] }); return idx.get(k); };
  (S.raw.appointment || []).forEach(r => { const d = parseDate(get(r, 'Date', 'Appointment Date')); if (d) at(dayKey(d)).apt.push(r); });
  (S.raw.attendance || []).forEach(r => { const d = parseDate(get(r, 'Date')); if (d) at(dayKey(d)).att.push(r); });
  (S.raw.leave || []).forEach(r => {
    const a = parseDate(get(r, 'From Date')), b = parseDate(get(r, 'To Date')) || a; if (!a) return;
    for (let d = new Date(a), n = 0; d <= b && n < 62; d.setDate(d.getDate() + 1), n++) at(dayKey(d)).leave.push(r);
  });
  return idx;
}
function calRender() {
  const idx = calIndex(), t = today0(), y = CAL.year, mo = CAL.month;
  $('#calTitle').textContent = MONTHS[mo] + ' ' + y;
  const first = new Date(y, mo, 1), lead = (first.getDay() + 6) % 7, days = new Date(y, mo + 1, 0).getDate();   // week starts Monday
  let h = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((w, i) => `<div class="wd ${i === 6 ? 'off' : ''}">${w}</div>`).join('');
  for (let i = 0; i < lead; i++) h += '<span class="dy blank"></span>';
  for (let d = 1; d <= days; d++) {
    const dt = new Date(y, mo, d), k = dayKey(dt), e = idx.get(k);
    const dots = e ? `${e.apt.length ? '<i class="d d-apt"></i>' : ''}${e.leave.length ? '<i class="d d-leave"></i>' : ''}${e.att.length ? '<i class="d d-att"></i>' : ''}` : '';
    h += `<button type="button" class="dy${dt.getDay() === 0 ? ' off' : ''}${sameDay(dt, t) ? ' today' : ''}${CAL.sel && sameDay(dt, CAL.sel) ? ' sel' : ''}" data-day="${k}" aria-label="${showDate(dt)}">${d}<span class="dots">${dots}</span></button>`;
  }
  $('#calGrid').innerHTML = h;
  calDetails(idx);
}
function calDayHTML(d, idx) {
  const e = (idx || calIndex()).get(dayKey(d)) || { apt: [], leave: [], att: [] };
  const li = (t, x) => `<div class="li"><time>${esc(t)}</time><span>${x}</span></div>`;
  const sort = (a, b) => (parseTime(get(a, 'Time')) ?? 9999) - (parseTime(get(b, 'Time')) ?? 9999);
  let h = `<h4>${esc(d.toLocaleDateString('en-GB', { weekday: 'long', day: '2-digit', month: 'long', year: 'numeric' }))}${d.getDay() === 0 ? ' • Office closed' : ''}</h4>`;
  h += '<div class="sec"><small>Appointments</small>' + (e.apt.length
    ? e.apt.slice().sort(sort).map(r => li(get(r, 'Time') || '–', `<b>${esc(get(r, 'Parent Name') || 'Parent')}</b>${get(r, 'Meet With') ? ' → ' + esc(get(r, 'Meet With')) : ''}${get(r, 'Appointment Type') ? ' • ' + esc(get(r, 'Appointment Type')) : ''}`)).join('')
    : '<div class="none">No appointments</div>') + '</div>';
  const lv = [...new Map(e.leave.map(r => [get(r, 'Leave ID') || get(r, 'Student Name') + get(r, 'From Date'), r])).values()];
  h += '<div class="sec"><small>Leaves</small>' + (lv.length
    ? lv.slice(0, 6).map(r => li(get(r, 'Class') ? 'Class ' + String(get(r, 'Class')).replace(/^class\s*/i, '') : '–', `${esc(get(r, 'Student Name'))} • ${esc(get(r, 'Leave Type') || 'Leave')} ${badge(get(r, 'Status'))}`)).join('') + (lv.length > 6 ? `<div class="none">+${lv.length - 6} more</div>` : '')
    : '<div class="none">No leaves</div>') + '</div>';
  if (e.att.length) {
    const c = (re) => e.att.filter(r => re.test(String(get(r, 'Status')).toLowerCase())).length;
    h += `<div class="sec"><small>Attendance</small><div class="li"><span>${fmt(e.att.length)} marked • Present ${fmt(c(/^present$/))} • Absent ${fmt(c(/absent/))} • Late ${fmt(c(/late/))} • Leave ${fmt(c(/leave/))}</span></div></div>`;
  } else h += '<div class="sec"><small>Attendance</small><div class="none">Not marked</div></div>';
  return h;
}
function calDetails(idx) { $('#calDay').innerHTML = CAL.sel ? calDayHTML(CAL.sel, idx) : ''; }
function calSet(open) {
  CAL.open = open; $('#calPop').hidden = !open; $('#calBtn').setAttribute('aria-expanded', String(open));
  if (open) { const t = S.day || today0(); CAL.sel = t; CAL.year = t.getFullYear(); CAL.month = t.getMonth(); calRender(); $('#calClear').hidden = !S.day; }
}
$('#calBtn').addEventListener('click', () => calSet(!CAL.open));
$('#calPrev').addEventListener('click', () => { CAL.month--; if (CAL.month < 0) { CAL.month = 11; CAL.year--; } calRender(); });
$('#calNext').addEventListener('click', () => { CAL.month++; if (CAL.month > 11) { CAL.month = 0; CAL.year++; } calRender(); });
$('#calToday').addEventListener('click', () => { const t = today0(); CAL.year = t.getFullYear(); CAL.month = t.getMonth(); setDay(t); });
$('#calGrid').addEventListener('click', (e) => {
  const b = e.target.closest('[data-day]'); if (!b) return;
  const k = +b.dataset.day, d = new Date(Math.floor(k / 10000), Math.floor(k / 100) % 100 - 1, k % 100);
  if (S.day && sameDay(S.day, d)) { CAL.sel = d; setDay(null); } else setDay(d);       // click the same day again = show everything
});
document.addEventListener('click', (e) => { if (CAL.open && !e.target.closest('.cal-wrap')) calSet(false); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && CAL.open) { calSet(false); $('#calBtn').focus(); } });

/* ---------------------------------------------------- appointments */
const APPT_COLS = [
  { label: 'ID', keys: ['Appointment ID', 'Booking ID', 'ID'] },
  { label: 'Booked on', keys: ['Booking Date'] },
  { label: 'Date', keys: ['Date', 'Appointment Date'] },
  { label: 'Time', keys: ['Time', 'Appointment Time'] },
  { label: 'Parent', keys: ['Parent Name'] },
  { label: 'WhatsApp', keys: ['WhatsApp Number', 'Whatsapp Number', 'Phone'] },
  { label: 'Student', keys: ['Student Name'] },
  { label: 'Class', keys: ['Class'] },
  { label: 'Type', keys: ['Appointment Type'] },
  { label: 'Meet with', keys: ['Meet With'] },
  { label: 'Purpose', keys: ['Purpose', 'Reason'], wrap: true },
  { label: 'Status', keys: ['Status'], badge: true }
];
/** Known columns first (in a nice order), then every other column of the sheet, so nothing is hidden. */
function apptColumns(rows) {
  const heads = [...new Set(rows.flatMap(r => Object.keys(r)))].filter(h => h !== 'row_number');
  const used = new Set(), cols = [];
  for (const c of APPT_COLS) {
    const h = heads.find(h => !used.has(h) && c.keys.some(k => norm(k) === norm(h)));
    if (h !== undefined) { used.add(h); cols.push({ ...c, keys: [h] }); }
  }
  heads.filter(h => !used.has(h)).forEach(h => cols.push({ label: h.trim(), keys: [h], wrap: /reason|purpose|note|message|detail/i.test(h) }));
  return cols;
}
function renderAppointments() {
  const m = S.m; if (!m) { $('#aptTable').innerHTML = empty(S.loadError || 'Loading…'); return; }
  const all = S.raw.appointment, t0 = today0(), base = all.filter(r => inDay(get(r, 'Date', 'Appointment Date')));
  const dateOf = (r) => parseDate(get(r, 'Date', 'Appointment Date'));
  const hasStatus = all.some(r => get(r, 'Status') !== '');
  const items = [['Total appointments', fmt(all.length)],
    ['Today', fmt(all.filter(r => sameDay(dateOf(r), t0)).length), 'green'],
    ['Upcoming', fmt(all.filter(r => { const d = dateOf(r); return d && d > t0; }).length), 'purple'],
    ['Admission inquiries', fmt(all.filter(r => /admission/i.test(get(r, 'Appointment Type'))).length), 'orange']];
  if (hasStatus) items.push(['Pending', fmt(all.filter(r => /pending|new|waiting/i.test(get(r, 'Status'))).length), 'red']);
  if (S.day) {
    const bs = base.some(r => get(r, 'Status') !== '');
    const di = [['Appointments on this day', fmt(base.length), 'green'], ['Admission inquiries', fmt(base.filter(r => /admission/i.test(get(r, 'Appointment Type'))).length), 'orange']];
    if (bs) di.push(['Pending', fmt(base.filter(r => /pending|new|waiting/i.test(get(r, 'Status'))).length), 'red']);
    kpis($('#aptKpis'), di);
  } else kpis($('#aptKpis'), items);
  const sel = $('#aptType'), keep = sel.value;
  const types = [...new Set(all.map(r => String(get(r, 'Appointment Type')).trim()).filter(Boolean))].sort();
  sel.innerHTML = '<option value="">All types</option>' + types.map(t => `<option value="${esc(t)}">${esc(t)}</option>`).join('');
  sel.value = types.includes(keep) ? keep : '';
  const draw = () => {
    let rows = searchRows(base, $('#aptSearch').value); const ty = $('#aptType').value;
    if (ty) rows = rows.filter(r => String(get(r, 'Appointment Type')).trim() === ty);
    rows = rows.slice().reverse(); $('#aptCount').textContent = rows.length + ' of ' + all.length + ' appointments';
    $('#aptTable').innerHTML = tableHTML(apptColumns(all), rows, 'apt',
      S.errors.appointment ? 'The appointment sheet could not be read. Check the "Read Appointment" node in n8n.' : 'No appointments booked yet.');
  };
  bindSearch('aptSearch', () => { S.limits.apt = 50; draw(); }); bindSearch('aptType', () => { S.limits.apt = 50; draw(); }); draw();
}

function renderParents() {
  const m = S.m; if (!m) { $('#parentTable').innerHTML = empty(S.loadError || 'Loading…'); return; }
  const cvBase = S.raw.conversations.filter(r => inDay(get(r, 'Date')));
  kpis($('#parentKpis'), S.day ? [['Parents contacted this day', fmt(new Set(cvBase.map(r => digits(get(r, 'WhatsApp Number', 'Whatsapp Number')) || get(r, 'Parent Name'))).size), 'green'], ['Messages this day', fmt(cvBase.length), 'purple'], ['Total messages logged', fmt(m.msgTotal), 'orange']]
    : [['Total parents contacted', fmt(m.parentsTotal)], ['Parents today', fmt(m.parentsToday), 'green'], ['Messages today', fmt(m.msgToday), 'purple'], ['Messages logged', fmt(m.msgTotal), 'orange']]);
  if (m.convTrend.length) barChart($('#parentTrend'), { labels: m.convTrend.map(t => shortDay(t.date)), series: [{ name: 'Messages', color: '#1677ff', values: m.convTrend.map(t => t.n) }], height: 200 });
  else $('#parentTrend').innerHTML = empty(S.errors.conversations ? 'The conversation log could not be read. Check the "Read Conversations" node in n8n.' : 'No conversations logged yet.');
  const draw = () => {
    const rows = searchRows(cvBase, $('#parentSearch').value).slice().reverse();
    parentRows = rows;
    $('#parentCount').textContent = rows.length + ' of ' + S.raw.conversations.length + ' messages';
    $('#parentTable').innerHTML = tableHTML([{ label: 'Date', keys: ['Date'] }, { label: 'Time', keys: ['Time'] }, { label: 'Parent', keys: ['Parent Name'] }, { label: 'WhatsApp', keys: ['WhatsApp Number'] },
      { label: 'Message', keys: ['Message'], wrap: true }, { label: 'Assistant reply', keys: ['Agent Reply'], wrap: true }], rows, 'parent', 'No conversations logged yet.');
    $$('#parentTable tbody tr').forEach(tr => { tr.tabIndex = 0; tr.title = 'Click to open the full chat'; });
  };
  bindSearch('parentSearch', () => { S.limits.parent = 50; draw(); }); draw();
}

/* ------------------------------------------------- parent chat popup */
let parentRows = [];                       // rows currently shown in the Parent Contact table (same order as the <tr>s)
let chatLastFocus = null;
const digits = (v) => String(v || '').replace(/\D/g, '');

function chatMessagesFor(row) {
  const num = digits(get(row, 'WhatsApp Number', 'Whatsapp Number', 'Phone'));
  const name = String(get(row, 'Parent Name', 'Name')).trim().toLowerCase();
  return S.raw.conversations.filter(r => {
    const n = digits(get(r, 'WhatsApp Number', 'Whatsapp Number', 'Phone'));
    return num ? n === num : String(get(r, 'Parent Name', 'Name')).trim().toLowerCase() === name;   // same sheet order = chat order
  });
}

function openChat(row) {
  if (!row) return;
  const list = chatMessagesFor(row);
  const name = String(get(row, 'Parent Name', 'Name')).trim() || 'Parent';
  const number = String(get(row, 'WhatsApp Number', 'Whatsapp Number', 'Phone')).trim();
  $('#chatTitle').textContent = name;
  $('#chatAvatar').textContent = name.charAt(0).toUpperCase();
  $('#chatSub').textContent = (number ? number + ' • ' : '') + list.length + ' message' + (list.length === 1 ? '' : 's');
  let lastDay = '', html = '';
  for (const r of list) {
    const d = parseDate(get(r, 'Date')), dayTxt = d ? showDate(d) : String(get(r, 'Date') || '').trim();
    if (dayTxt && dayTxt !== lastDay) { html += `<div class="chat-day">${esc(dayTxt)}</div>`; lastDay = dayTxt; }
    const time = esc(get(r, 'Time')), hit = r === row ? ' hit" id="chatHit' : '';
    const msg = String(get(r, 'Message') || '').trim(), rep = String(get(r, 'Agent Reply', 'Assistant reply', 'Reply') || '').trim();
    if (msg) html += `<div class="bubble in${hit}"><span class="who">${esc(String(get(r, 'Parent Name', 'Name')).trim() || 'Parent')}</span>${esc(msg)}<time>${time}</time></div>`;
    if (rep) html += `<div class="bubble out${msg ? '' : hit}"><span class="who">Assistant</span>${esc(rep)}<time>${time}</time></div>`;
  }
  $('#chatBody').innerHTML = html || empty('No messages found for this parent.');
  chatLastFocus = document.activeElement;
  $('#chatModal').hidden = false;
  document.body.style.overflow = 'hidden';
  const target = $('#chatHit'), body = $('#chatBody');
  if (target) body.scrollTop = Math.max(0, target.offsetTop - body.clientHeight / 2 + target.offsetHeight / 2); else body.scrollTop = body.scrollHeight;
  $('.chat-x', $('#chatModal')).focus();
}
function closeChat() {
  const m = $('#chatModal'); if (m.hidden) return;
  m.hidden = true; document.body.style.overflow = '';
  if (chatLastFocus && chatLastFocus.focus) chatLastFocus.focus();
}
$('#parentTable').addEventListener('click', (e) => {
  if (e.target.closest('button, a')) return;                       // "Show more" etc. keep working
  const tr = e.target.closest('tbody tr'); if (!tr) return;
  openChat(parentRows[tr.sectionRowIndex]);
});
$('#parentTable').addEventListener('keydown', (e) => {
  if (e.key !== 'Enter' && e.key !== ' ') return;
  const tr = e.target.closest && e.target.closest('tbody tr'); if (!tr) return;
  e.preventDefault(); openChat(parentRows[tr.sectionRowIndex]);
});
$('#chatModal').addEventListener('click', (e) => { if (e.target.closest('[data-chat-close]')) closeChat(); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeChat(); });

/* --------------------------------------------------------- reports */
const REPORTS = [['fee', 'fa-file-invoice-dollar', 'Fee records'], ['admission', 'fa-user-plus', 'Admissions'], ['attendance', 'fa-clipboard-check', 'Attendance'],
  ['leave', 'fa-calendar-xmark', 'Leave requests'], ['appointment', 'fa-handshake', 'Appointments'], ['conversations', 'fa-comments', 'Parent conversations'], ['knowledge', 'fa-book', 'Knowledge base']];
function renderReports() {
  $('#reportGrid').innerHTML = REPORTS.map(r => `<div class="report"><i class="big fa-solid ${r[1]}"></i><b>${r[2]}</b><small>${fmt(S.raw[r[0]].length)} rows</small><button type="button" data-csv="${r[0]}" ${S.raw[r[0]].length ? '' : 'disabled'}><i class="fa-solid fa-download"></i> Download CSV</button></div>`).join('');
}
document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-csv]'); if (!b) return;
  const rows = S.raw[b.dataset.csv] || []; if (!rows.length) return;
  const heads = [...new Set(rows.flatMap(r => Object.keys(r)))];
  const cell = (v) => { v = String(v ?? ''); if (/^[=+\-@]/.test(v)) v = "'" + v; return '"' + v.replace(/"/g, '""') + '"'; };   // also blocks spreadsheet formula injection
  const csv = '\ufeff' + [heads.map(cell).join(',')].concat(rows.map(r => heads.map(h => cell(r[h])).join(','))).join('\r\n');
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  a.download = 'mmhs-' + b.dataset.csv + '-' + new Date().toISOString().slice(0, 10) + '.csv'; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 1500);
  toast('Download started', 'ok');
});

/* -------------------------------------------------------- settings */
function renderSchool() {
  const sel = $('#autoRefresh'); sel.value = localStorage.getItem('mmhs_refresh') || '0';
  if (!sel.dataset.bound) { sel.dataset.bound = '1'; sel.addEventListener('change', () => { localStorage.setItem('mmhs_refresh', sel.value); applyAutoRefresh(); toast('Saved', 'ok'); }); }
}
function renderNotifications() {
  const m = S.m, items = [];
  if (S.status.agent === 'disconnected') items.push(['ic-red', 'fa-plug-circle-xmark', 'The AI agent is not responding', S.status.agentMessage || 'Open Agent Configuration and run Test Connection.']);
  Object.keys(S.errors).forEach(k => items.push(['ic-orange', 'fa-triangle-exclamation', 'A sheet could not be read: ' + k, String(S.errors[k]).slice(0, 160)]));
  if (m) {
    if (m.leavePending) items.push(['ic-purple', 'fa-calendar-check', m.leavePending + ' leave application(s) waiting for approval', 'Open Leaves to review them.']);
    if (m.feePending) items.push(['ic-orange', 'fa-wallet', m.feePending + ' student(s) have pending fees', 'Total due: ' + pkr(m.feeDue)]);
    if (m.att.absent) items.push(['ic-blue', 'fa-user-xmark', m.att.absent + ' student(s) absent ' + (m.attIsToday ? 'today' : 'on ' + showDate(m.attDay)), 'See the Attendance page for names.']);
    if (!m.attIsToday && m.attDay) items.push(['ic-orange', 'fa-clipboard-question', 'No attendance recorded for today', 'Latest record: ' + showDate(m.attDay)]);
  }
  $('#noticeList').innerHTML = items.length ? items.map(i => `<div class="notice"><span class="ic ${i[0]}"><i class="fa-solid ${i[1]}"></i></span><div><b>${esc(i[2])}</b><small>${esc(i[3])}</small></div></div>`).join('') : empty('Nothing needs attention right now.');
}

/* ============================================================== INIT */
(async function init() {
  $('#todayLabel').textContent = new Date().toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: '2-digit', year: 'numeric' });
  try {
    const s = await api('/api/session');
    if (s.authenticated) showApp(); else showLogin();
  } catch (ex) {
    showLogin(ex.code === 'network' ? ex.message : (ex.message || ''));
  }
})();