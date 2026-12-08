// MYOB Business API connection (OAuth 2.0, post-March-2025 keys with granular scopes).
// Keys come from Vercel: MYOB_CLIENT_ID (the "API Key") and MYOB_CLIENT_SECRET. Nothing here works until both are set.
// Tokens are stored in Supabase (myob_connection) encrypted with a key derived from the client secret,
// so the database alone never holds a usable MYOB login.
const crypto = require('crypto');

const AUTH_URL = process.env.MYOB_AUTH_URL || 'https://secure.myob.com/oauth2/account/authorize/';
const TOKEN_URL = process.env.MYOB_TOKEN_URL || 'https://secure.myob.com/oauth2/v1/authorize';
const API_BASE = process.env.MYOB_API_BASE || 'https://api.myob.com/accountright';
// Items + stock, invoices, customer cards, payroll timesheets. sme-company-file is required for any access.
const SCOPES = process.env.MYOB_SCOPES || 'sme-company-file sme-company-settings sme-inventory sme-sales sme-contacts-customer sme-payroll';

const clientId = () => (process.env.MYOB_CLIENT_ID || '').trim();
const clientSecret = () => (process.env.MYOB_CLIENT_SECRET || '').trim();
const enabled = () => !!(clientId() && clientSecret());

const key = (purpose) => crypto.createHash('sha256').update(`${clientSecret()}|bighands-myob|${purpose}`).digest();

// --- encryption of stored tokens (AES-256-GCM) ---
function seal(obj) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', key('tokens'), iv);
  const enc = Buffer.concat([c.update(JSON.stringify(obj), 'utf8'), c.final()]);
  return [iv, c.getAuthTag(), enc].map((b) => b.toString('base64url')).join('.');
}
function unseal(s) {
  const [iv, tag, enc] = String(s || '').split('.').map((p) => Buffer.from(p, 'base64url'));
  const d = crypto.createDecipheriv('aes-256-gcm', key('tokens'), iv);
  d.setAuthTag(tag);
  return JSON.parse(Buffer.concat([d.update(enc), d.final()]).toString('utf8'));
}

// --- signed "state" so only a login started from our office dashboard can finish ---
function makeState(userId) {
  const body = Buffer.from(JSON.stringify({ u: userId, t: Date.now(), n: crypto.randomBytes(8).toString('hex') })).toString('base64url');
  const sig = crypto.createHmac('sha256', key('state')).update(body).digest('base64url');
  return `${body}.${sig}`;
}
function checkState(state, userId) {
  const [body, sig] = String(state || '').split('.');
  if (!body || !sig) return false;
  const want = crypto.createHmac('sha256', key('state')).update(body).digest('base64url');
  if (want.length !== sig.length || !crypto.timingSafeEqual(Buffer.from(want), Buffer.from(sig))) return false;
  try {
    const p = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
    return p.u === userId && Date.now() - p.t < 30 * 60 * 1000;
  } catch { return false; }
}

function authorizeUrl(redirectUri, state) {
  const q = new URLSearchParams({ client_id: clientId(), redirect_uri: redirectUri, response_type: 'code', scope: SCOPES, prompt: 'consent', state });
  return `${AUTH_URL}?${q}`;
}

async function tokenRequest(fields) {
  const r = await fetch(TOKEN_URL, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
    body: new URLSearchParams({ client_id: clientId(), client_secret: clientSecret(), ...fields }) });
  const data = await r.json().catch(() => ({}));
  if (!r.ok || !data.access_token) throw new Error(data.error_description || data.error || `MYOB login failed (${r.status})`);
  return { access: data.access_token, refresh: data.refresh_token, expiresAt: Date.now() + (Number(data.expires_in) || 1200) * 1000, scope: data.scope || SCOPES };
}
const exchangeCode = (code, redirectUri) => tokenRequest({ grant_type: 'authorization_code', code, redirect_uri: redirectUri });
const refresh = (refreshToken) => tokenRequest({ grant_type: 'refresh_token', refresh_token: refreshToken });

// Call the MYOB Business API for a business. `path` like "Inventory/Item?$top=5".
async function call(accessToken, businessId, path, opts = {}) {
  const r = await fetch(`${API_BASE}/${encodeURIComponent(businessId)}/${path}`, { ...opts,
    headers: { Authorization: `Bearer ${accessToken}`, 'x-myobapi-key': clientId(), 'x-myobapi-version': 'v2', Accept: 'application/json',
      ...(opts.body ? { 'Content-Type': 'application/json' } : {}), ...(opts.headers || {}) } });
  const text = await r.text();
  let data = null; try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  if (!r.ok) {
    const msg = (data && data.Errors && data.Errors[0] && (data.Errors[0].Message || data.Errors[0].Name)) || (data && data.Message) || `MYOB error (${r.status})`;
    const e = new Error(msg); e.status = r.status; throw e;
  }
  return data;
}

module.exports = { enabled, SCOPES, seal, unseal, makeState, checkState, authorizeUrl, exchangeCode, refresh, call };
