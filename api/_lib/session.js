const crypto = require('crypto');

const COOKIE_NAME = 'cun_session';
const SESSION_TTL_SEC = 90 * 24 * 60 * 60; // 90 ngày

function getSessionSecret() {
  return (process.env.SESSION_SECRET || '').trim();
}

function isAuthEnabled() {
  return Boolean((process.env.GOOGLE_CLIENT_ID || '').trim());
}

function isAllowedEmail(email) {
  const normalized = String(email || '').trim().toLowerCase();
  if (!normalized) return false;
  const rawList = (process.env.ALLOWED_EMAILS || '').trim();
  if (!rawList) return true; // Mặc định mở cho mọi Gmail
  const allowed = new Set(
    rawList
      .split(/[,;\r\n]+/)
      .map(s => s.trim().toLowerCase())
      .filter(Boolean)
  );
  return allowed.has(normalized);
}

function toBase64Url(input) {
  return Buffer.from(input).toString('base64url');
}

function signPayload(payloadB64, secret) {
  return crypto.createHmac('sha256', secret).update(payloadB64).digest('base64url');
}

function signSession(user, ttlSec = SESSION_TTL_SEC) {
  const secret = getSessionSecret();
  if (!secret) {
    throw new Error('Máy chủ chưa cấu hình SESSION_SECRET.');
  }
  const nowSec = Math.floor(Date.now() / 1000);
  const payload = {
    email: String(user.email || '').trim().toLowerCase(),
    name: String(user.name || user.email || '').trim().slice(0, 120),
    picture: String(user.picture || '').trim().slice(0, 500),
    iat: nowSec,
    exp: nowSec + ttlSec,
  };
  const payloadB64 = toBase64Url(JSON.stringify(payload));
  const sigB64 = signPayload(payloadB64, secret);
  return `${payloadB64}.${sigB64}`;
}

function verifySessionToken(token) {
  const secret = getSessionSecret();
  if (!secret || !token || typeof token !== 'string') return null;
  const dot = token.indexOf('.');
  if (dot <= 0 || dot !== token.lastIndexOf('.')) return null;
  const payloadB64 = token.slice(0, dot);
  const sigB64 = token.slice(dot + 1);
  if (!payloadB64 || !sigB64) return null;

  const expectedSig = signPayload(payloadB64, secret);
  const a = Buffer.from(sigB64);
  const b = Buffer.from(expectedSig);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;

  let payload;
  try {
    payload = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8'));
  } catch {
    return null;
  }
  const nowSec = Math.floor(Date.now() / 1000);
  if (!payload || !payload.email || typeof payload.exp !== 'number' || payload.exp <= nowSec) {
    return null;
  }
  return {
    email: String(payload.email),
    name: String(payload.name || payload.email),
    picture: String(payload.picture || ''),
    iat: payload.iat,
    exp: payload.exp,
  };
}

function parseCookies(cookieHeader) {
  const out = {};
  if (!cookieHeader || typeof cookieHeader !== 'string') return out;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (key) out[key] = decodeURIComponent(val);
  }
  return out;
}

function getSession(req) {
  const cookies = parseCookies(req && req.headers ? req.headers.cookie : '');
  const token = cookies[COOKIE_NAME];
  return verifySessionToken(token);
}

function isHttpsRequest(req) {
  const proto = req && req.headers ? String(req.headers['x-forwarded-proto'] || '') : '';
  return proto.split(',')[0].trim() === 'https' || process.env.VERCEL === '1';
}

function buildSessionCookie(req, token, maxAgeSec = SESSION_TTL_SEC) {
  const parts = [
    `${COOKIE_NAME}=${encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${maxAgeSec}`,
  ];
  if (isHttpsRequest(req)) parts.push('Secure');
  return parts.join('; ');
}

function buildClearCookie(req) {
  const parts = [
    `${COOKIE_NAME}=`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    'Max-Age=0',
  ];
  if (isHttpsRequest(req)) parts.push('Secure');
  return parts.join('; ');
}

module.exports = {
  COOKIE_NAME,
  SESSION_TTL_SEC,
  getSessionSecret,
  isAuthEnabled,
  isAllowedEmail,
  signSession,
  verifySessionToken,
  parseCookies,
  getSession,
  buildSessionCookie,
  buildClearCookie,
};
