'use strict';
/* =====================================================================
   Muslim Model High School – dashboard backend (no dependencies)
   Needs Node.js 18 or newer.   Start:  node server.js

   The webhook URL and every secret live ONLY here (in the .env file).
   The browser never sees them: it only talks to /api/* on this server.
   ===================================================================== */
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

/* ---------------------------------------------------------------- .env */
(function loadEnv() {
  let text = '';
  try { text = fs.readFileSync(path.join(__dirname, '.env'), 'utf8'); }
  catch (_) { console.warn('[config] No .env file found next to server.js (using real environment variables only).'); return; }
  const found = {}, seen = new Set();
  for (const line of text.replace(/^\ufeff/, '').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Za-z0-9_]+)\s*=\s*(.*?)\s*$/);      // comment lines (#...) never match
    if (!m) continue;
    if (seen.has(m[1])) console.warn('[config] ' + m[1] + ' appears more than once in .env - the LAST one is used.');
    seen.add(m[1]);
    found[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
  for (const k of Object.keys(found)) if (!(k in process.env)) process.env[k] = found[k];
})();

const CFG = {
  port: Number(process.env.PORT) || 3000,
  host: process.env.HOST || '127.0.0.1',
  password: process.env.DASHBOARD_PASSWORD || '',
  sessionSecret: process.env.SESSION_SECRET || crypto.randomBytes(32).toString('hex'),
  sessionHours: Number(process.env.SESSION_HOURS) || 8,
  n8nUrl: process.env.N8N_WEBHOOK_URL || '',
  n8nKey: process.env.N8N_API_KEY || '',
  cacheMs: (Number(process.env.CACHE_SECONDS) || 60) * 1000,
  waToken: process.env.WHATSAPP_TOKEN || '',
  waPhoneId: process.env.WHATSAPP_PHONE_NUMBER_ID || '',
  secureCookie: process.env.COOKIE_SECURE === '1'
};
const configured = !!(CFG.password && CFG.n8nUrl && CFG.n8nKey);
if (!configured) console.warn('[config] DASHBOARD_PASSWORD, N8N_WEBHOOK_URL and N8N_API_KEY must be set in .env');
if (!process.env.SESSION_SECRET) console.warn('[config] SESSION_SECRET is not set: logins will reset every time the server restarts');

/* --------------------------------------------------- connection state */
const state = {
  agent: 'unknown',      // connected | disconnected | unknown
  api: 'unknown',        // active | inactive | unknown
  agentMessage: '',
  apiMessage: '',
  lastSync: null,        // ISO string of the last successful sync
  lastCheck: null
};
let cache = null;        // { at, payload }

function publicStatus() {
  return {
    agent: state.agent, api: state.api,
    agentMessage: state.agentMessage, apiMessage: state.apiMessage,
    lastSync: state.lastSync, lastCheck: state.lastCheck
  };
}

/* ------------------------------------------------------------ n8n call */
function fail(code, message, ms) { return { ok: false, ms: ms || 0, error: { code, message } }; }

async function callN8n() {
  const started = Date.now();
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 40000);
  try {
    const u = new URL(CFG.n8nUrl);
    u.searchParams.set('key', CFG.n8nKey);
    const res = await fetch(u, { signal: ctrl.signal, headers: { accept: 'application/json' } });
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch (_) { /* not JSON */ }
    if (Array.isArray(json)) json = (json[0] && json[0].json) || json[0];
    const ms = Date.now() - started;
    if (res.status === 401 || res.status === 403 || (json && json.error === 'Unauthorized'))
      return fail('auth', 'The workflow rejected the access key. Check N8N_API_KEY in .env and the Check Key node in n8n.', ms);
    if (res.status === 404)
      return fail('inactive', 'The workflow is not active, or the webhook path is wrong.', ms);
    if (res.status >= 500)
      return fail('workflow', 'The workflow ran into an error. Open n8n → Executions and look for the red node.', ms);
    if (!res.ok || !json || json.ok !== true || typeof json.data !== 'object')
      return fail('invalid', 'The workflow answered, but not with the expected dashboard data.', ms);
    return { ok: true, ms, json };
  } catch (e) {
    const ms = Date.now() - started;
    if (e && e.name === 'AbortError') return fail('timeout', 'The workflow did not answer within 40 seconds.', ms);
    return fail('network', 'The server could not reach the workflow. Check the internet connection and the URL in .env.', ms);
  } finally {
    clearTimeout(timer);
  }
}

function recordFailure(err) {
  state.agent = 'disconnected';
  state.api = 'inactive';
  state.agentMessage = err.message;
  state.apiMessage = 'Data could not be loaded.';
  state.lastCheck = new Date().toISOString();
}

function recordSuccess(json) {
  const errors = json.errors || {};
  const failed = Object.keys(errors);
  const now = new Date().toISOString();
  state.agent = 'connected';
  state.agentMessage = 'The AI agent workflow is responding.';
  state.api = failed.length === 0 ? 'active' : 'inactive';
  state.apiMessage = failed.length === 0
    ? 'All school sheets are readable.'
    : 'These sheets could not be read: ' + failed.join(', ') + '.';
  state.lastCheck = now;
  if (failed.length === 0) state.lastSync = now;
  return errors;
}

async function getDashboard(force) {
  if (!force && cache && Date.now() - cache.at < CFG.cacheMs) return { ...cache.payload, cached: true };
  const r = await callN8n();
  if (!r.ok) {
    recordFailure(r.error);
    if (cache) return { ...cache.payload, stale: true, warning: r.error.message };
    const e = new Error(r.error.message); e.code = r.error.code; throw e;
  }
  const errors = recordSuccess(r.json);
  const payload = { ok: true, data: r.json.data, errors, generatedAt: r.json.generatedAt || null, syncedAt: new Date().toISOString() };
  cache = { at: Date.now(), payload };
  return payload;
}

/* ----------------------------------------------------- WhatsApp check */
async function checkWhatsApp() {
  if (!CFG.waToken || !CFG.waPhoneId) return { configured: false, ok: null, message: 'Not configured on the server (optional).' };
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 15000);
  try {
    const res = await fetch('https://graph.facebook.com/v21.0/' + encodeURIComponent(CFG.waPhoneId) + '?fields=display_phone_number,verified_name',
      { headers: { Authorization: 'Bearer ' + CFG.waToken }, signal: ctrl.signal });
    if (res.ok) return { configured: true, ok: true, message: 'Meta WhatsApp Cloud API accepted the credentials.' };
    if (res.status === 401 || res.status === 400 || res.status === 403)
      return { configured: true, ok: false, message: 'Meta WhatsApp Cloud API rejected the token or phone number ID.' };
    return { configured: true, ok: false, message: 'Meta WhatsApp Cloud API answered with an error (' + res.status + ').' };
  } catch (_) {
    return { configured: true, ok: false, message: 'Could not reach Meta WhatsApp Cloud API.' };
  } finally { clearTimeout(timer); }
}

/* ------------------------------------------------------------ sessions */
const sign = (payload) => crypto.createHmac('sha256', CFG.sessionSecret).update(payload).digest('hex');
function makeToken() {
  const exp = String(Date.now() + CFG.sessionHours * 3600 * 1000);
  return exp + '.' + sign(exp);
}
function validToken(token) {
  if (!token || typeof token !== 'string') return false;
  const [exp, sig] = token.split('.');
  if (!exp || !sig || Number(exp) < Date.now()) return false;
  const good = Buffer.from(sign(exp));
  const got = Buffer.from(sig);
  return good.length === got.length && crypto.timingSafeEqual(good, got);
}
function parseCookies(req) {
  const out = {};
  for (const part of String(req.headers.cookie || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}
const isAuthed = (req) => validToken(parseCookies(req).mmhs_session);
function cookie(value, maxAgeSec, req) {
  const secure = CFG.secureCookie || req.headers['x-forwarded-proto'] === 'https';
  return 'mmhs_session=' + encodeURIComponent(value) + '; Path=/; HttpOnly; SameSite=Strict; Max-Age=' + maxAgeSec + (secure ? '; Secure' : '');
}
const sha = (s) => crypto.createHash('sha256').update(String(s)).digest();
const passwordOk = (given) => CFG.password && crypto.timingSafeEqual(sha(given), sha(CFG.password));

/* --------------------------------------------------- login throttling */
const attempts = new Map();          // ip -> { count, resetAt }
const MAX_FAILS = 5, WINDOW_MS = 10 * 60 * 1000;
function clientIp(req) { return String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim(); }
function lockedFor(ip) {
  const a = attempts.get(ip);
  if (!a) return 0;
  if (a.resetAt < Date.now()) { attempts.delete(ip); return 0; }
  return a.count >= MAX_FAILS ? Math.ceil((a.resetAt - Date.now()) / 60000) : 0;
}
function addFail(ip) {
  const a = attempts.get(ip);
  if (!a || a.resetAt < Date.now()) attempts.set(ip, { count: 1, resetAt: Date.now() + WINDOW_MS });
  else a.count++;
}

/* ------------------------------------------------------------- helpers */
const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'no-referrer',
  'Cache-Control': 'no-store',
  'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline' https://cdnjs.cloudflare.com https://fonts.googleapis.com; font-src 'self' https://cdnjs.cloudflare.com https://fonts.gstatic.com; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'"
};
function send(res, status, body, headers) {
  res.writeHead(status, { ...SECURITY_HEADERS, ...(headers || {}) });
  res.end(body);
}
function json(res, status, obj, headers) {
  send(res, status, JSON.stringify(obj), { 'Content-Type': 'application/json; charset=utf-8', ...(headers || {}) });
}
function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on('data', c => { size += c.length; if (size > 10000) { reject(new Error('too large')); req.destroy(); } else chunks.push(c); });
    req.on('end', () => { try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')); } catch (_) { resolve({}); } });
    req.on('error', reject);
  });
}

const STATIC = {
  '/': ['index.html', 'text/html; charset=utf-8'],
  '/index.html': ['index.html', 'text/html; charset=utf-8'],
  '/style.css': ['style.css', 'text/css; charset=utf-8'],
  '/script.js': ['script.js', 'application/javascript; charset=utf-8']
};

let lastTest = 0;

/* -------------------------------------------------------------- router */
const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://localhost');
    const p = url.pathname;

    /* static files (only these three) */
    if (req.method === 'GET' && STATIC[p]) {
      const [file, type] = STATIC[p];
      return send(res, 200, fs.readFileSync(path.join(__dirname, file)), { 'Content-Type': type });
    }

    if (!p.startsWith('/api/')) return send(res, 404, 'Not found', { 'Content-Type': 'text/plain' });
    if (!configured) return json(res, 500, { ok: false, error: 'The server is not configured yet. Fill in the .env file and restart.' });

    /* ---- session ---- */
    if (p === '/api/session' && req.method === 'GET') return json(res, 200, { authenticated: isAuthed(req) });

    if (p === '/api/login' && req.method === 'POST') {
      const ip = clientIp(req);
      const wait = lockedFor(ip);
      if (wait) return json(res, 429, { ok: false, error: 'Too many wrong attempts. Try again in ' + wait + ' minute(s).' });
      const body = await readBody(req);
      if (typeof body.password === 'string' && passwordOk(body.password)) {
        attempts.delete(ip);
        return json(res, 200, { ok: true }, { 'Set-Cookie': cookie(makeToken(), CFG.sessionHours * 3600, req) });
      }
      addFail(ip);
      return json(res, 401, { ok: false, error: 'Incorrect password. Please try again.' });
    }

    if (p === '/api/logout' && req.method === 'POST') return json(res, 200, { ok: true }, { 'Set-Cookie': cookie('', 0, req) });

    /* everything below needs a valid session */
    if (!isAuthed(req)) return json(res, 401, { ok: false, error: 'Please log in.' });

    if (p === '/api/status' && req.method === 'GET') return json(res, 200, { ok: true, ...publicStatus() });

    if (p === '/api/dashboard' && req.method === 'GET') {
      try {
        const payload = await getDashboard(url.searchParams.get('force') === '1' && Date.now() - lastTest > 5000);
        return json(res, 200, { ...payload, status: publicStatus() });
      } catch (e) {
        return json(res, 502, { ok: false, error: e.message || 'Could not load the school data.', code: e.code || 'error', status: publicStatus() });
      }
    }

    if (p === '/api/test-connection' && req.method === 'POST') {
      if (Date.now() - lastTest < 4000) return json(res, 429, { ok: false, error: 'Please wait a few seconds before testing again.' });
      lastTest = Date.now();
      const r = await callN8n();
      const checks = [];
      if (!r.ok) {
        recordFailure(r.error);
        checks.push({ name: 'AI agent workflow', ok: false, message: r.error.message, ms: r.ms });
        checks.push({ name: 'School data (Google Sheets)', ok: false, message: 'Skipped because the workflow could not be reached.' });
      } else {
        const errors = recordSuccess(r.json);
        cache = { at: Date.now(), payload: { ok: true, data: r.json.data, errors, generatedAt: r.json.generatedAt || null, syncedAt: new Date().toISOString() } };
        checks.push({ name: 'AI agent workflow', ok: true, message: 'The workflow answered correctly.', ms: r.ms });
        const failed = Object.keys(errors);
        checks.push({ name: 'School data (Google Sheets)', ok: failed.length === 0, message: state.apiMessage });
      }
      const wa = await checkWhatsApp();
      if (wa.configured) {
        checks.push({ name: 'WhatsApp Cloud API', ok: wa.ok, message: wa.message });
        if (!wa.ok && state.api === 'active') { state.api = 'inactive'; state.apiMessage = wa.message; }
      } else {
        checks.push({ name: 'WhatsApp Cloud API', ok: null, message: wa.message });
      }
      return json(res, 200, { ok: true, ...publicStatus(), checks, latencyMs: r.ms, testedAt: new Date().toISOString() });
    }

    return json(res, 404, { ok: false, error: 'Unknown endpoint.' });
  } catch (e) {
    console.error('[error]', e && e.message);
    return json(res, 500, { ok: false, error: 'Something went wrong on the server.' });
  }
});

server.on('error', (e) => {
  if (e && e.code === 'EADDRINUSE') {
    console.error('\n[error] Port ' + CFG.port + ' is already in use. Another copy of this server is probably still running.');
    console.error('        Close it (Ctrl + C in its terminal) or run:  taskkill /F /IM node.exe   and start again.\n');
  } else console.error('[error]', e && e.message);
  process.exit(1);
});

server.listen(CFG.port, CFG.host, () => {
  const info = (v) => v ? 'set (' + v.length + ' characters)' : 'MISSING';
  console.log('[config] DASHBOARD_PASSWORD : ' + info(CFG.password));
  console.log('[config] N8N_API_KEY        : ' + info(CFG.n8nKey));
  console.log('[config] N8N_WEBHOOK_URL    : ' + (CFG.n8nUrl ? 'set' : 'MISSING'));
  console.log('[config] SESSION_SECRET     : ' + (process.env.SESSION_SECRET ? 'set' : 'not set (logins reset on restart)'));
  console.log('Muslim Model High School dashboard running at http://' + (CFG.host === '0.0.0.0' ? 'localhost' : CFG.host) + ':' + CFG.port);
});