// Chạy: node test/auth-log-quota.test.js
const assert = require('assert');
const session = require('../api/_lib/session');
const sheets = require('../api/_lib/sheets');
const authHandler = require('../api/auth');
const logHandler = require('../api/log');
const extractHandler = require('../api/extract');

function mockRes() {
  return {
    code: 200,
    body: null,
    headers: {},
    status(c) { this.code = c; return this; },
    json(b) { this.body = b; return this; },
    setHeader(k, v) { this.headers[k.toLowerCase()] = v; },
  };
}

let webhookCalls = [];
let webhookQuotaHandler = null;
let geminiStatus = 200;
let tokenInfoReply = null;

global.fetch = async (url, opts) => {
  const u = String(url);
  if (u.startsWith('https://oauth2.googleapis.com/tokeninfo?')) {
    if (!tokenInfoReply || tokenInfoReply.ok === false) {
      return { ok: false, status: 400, json: async () => ({}) };
    }
    return { ok: true, status: 200, json: async () => tokenInfoReply };
  }
  if (u === 'https://script.example.test/exec') {
    const body = JSON.parse(opts.body);
    webhookCalls.push(body);
    if (body.action === 'log') {
      return { ok: true, status: 200, text: async () => JSON.stringify({ ok: true }) };
    }
    if (body.action === 'quota_check') {
      if (webhookQuotaHandler) return webhookQuotaHandler(body);
      return {
        ok: true,
        status: 200,
        text: async () => JSON.stringify({
          ok: true,
          allowed: true,
          globalUsed: 1,
          globalLimit: body.globalLimit,
          userUsed: 1,
          userLimit: body.userLimit,
        }),
      };
    }
    if (body.action === 'quota_status') {
      return {
        ok: true,
        status: 200,
        text: async () => JSON.stringify({
          ok: true,
          globalUsed: 2,
          globalLimit: body.globalLimit,
          userUsed: 1,
          userLimit: body.userLimit,
        }),
      };
    }
    throw new Error('Unexpected webhook action: ' + body.action);
  }
  if (u.startsWith('https://generativelanguage.googleapis.com/')) {
    if (geminiStatus === 429) {
      return {
        ok: false,
        status: 429,
        text: async () => JSON.stringify({ error: { message: 'Quota exceeded' } }),
      };
    }
    return {
      ok: true,
      status: 200,
      text: async () => JSON.stringify({
        candidates: [{
          content: {
            parts: [{
              text: JSON.stringify({
                a_ten: 'CÔNG TY TNHH TEST', a_diachi: 'HN', a_daidien: 'Ông A', a_chucvu: 'Giám đốc',
                a_dienthoai: '', a_mst: '0101234567', a_taikhoan: '', phi_so: '5000000',
                tu_pct: '50', tu_ngay: '5', l1_pct: '35', ban_giao: '', ghi_chu: '',
              }),
            }],
          },
        }],
      }),
    };
  }
  throw new Error('URL không mong đợi: ' + u);
};

function resetEnv() {
  delete process.env.GOOGLE_CLIENT_ID;
  delete process.env.SESSION_SECRET;
  delete process.env.ALLOWED_EMAILS;
  delete process.env.LOG_WEBHOOK_URL;
  delete process.env.LOG_WEBHOOK_SECRET;
  delete process.env.GEMINI_DAILY_LIMIT;
  delete process.env.GEMINI_USER_DAILY_LIMIT;
  delete process.env.GEMINI_MAX_RPM;
  delete process.env.GEMINI_QUOTA_FAIL_CLOSED;
  delete process.env.GEMINI_FREE_ONLY;
  delete process.env.GEMINI_MODEL;
  delete process.env.ACCESS_CODE;
  process.env.GEMINI_API_KEY = 'test-key';
  webhookCalls = [];
  webhookQuotaHandler = null;
  geminiStatus = 200;
  sheets._resetLocalQuota();
}

(async () => {
  // 1) Session sign/verify/tamper/expired & whitelist
  resetEnv();
  process.env.SESSION_SECRET = 'super-secret-key-for-tests-123456';
  const tok = session.signSession({ email: 'Lan@Example.com', name: 'Chị Lan', picture: 'https://img/1' });
  const parsed = session.verifySessionToken(tok);
  assert.strictEqual(parsed.email, 'lan@example.com');
  assert.strictEqual(parsed.name, 'Chị Lan');
  assert.strictEqual(session.verifySessionToken(tok + 'x'), null, 'token bị sửa phải bị từ chối');
  const expiredTok = session.signSession({ email: 'a@b.com', name: 'A' }, -10);
  assert.strictEqual(session.verifySessionToken(expiredTok), null, 'token hết hạn phải bị từ chối');
  assert.strictEqual(session.isAllowedEmail('anyone@gmail.com'), true, 'mặc định mở cho mọi email');
  process.env.ALLOWED_EMAILS = 'a@gmail.com, b@gmail.com';
  assert.strictEqual(session.isAllowedEmail('A@gmail.com'), true);
  assert.strictEqual(session.isAllowedEmail('c@gmail.com'), false);

  // 2) parseNonNegInt preserves 0
  assert.strictEqual(sheets.parseNonNegInt('0', 18), 0);
  assert.strictEqual(sheets.parseNonNegInt('', 18), 18);
  assert.strictEqual(sheets.parseNonNegInt(undefined, 18), 18);
  assert.strictEqual(sheets.parseNonNegInt('5', 18), 5);

  // 3) auth API: GET, POST valid, POST wrong aud, POST whitelist 403, DELETE
  resetEnv();
  process.env.GOOGLE_CLIENT_ID = 'client-123.apps.googleusercontent.com';
  process.env.SESSION_SECRET = 'super-secret-key-for-tests-123456';
  process.env.LOG_WEBHOOK_URL = 'https://script.example.test/exec';
  process.env.LOG_WEBHOOK_SECRET = 'wh-secret';

  let res = mockRes();
  await authHandler({ method: 'GET', headers: {} }, res);
  assert.strictEqual(res.code, 200);
  assert.strictEqual(res.body.authEnabled, true);
  assert.strictEqual(res.body.user, null);

  tokenInfoReply = {
    aud: 'client-123.apps.googleusercontent.com',
    iss: 'https://accounts.google.com',
    email: 'Minh@gmail.com',
    email_verified: 'true',
    name: 'Nguyễn Minh',
    picture: 'https://pic/minh',
    exp: Math.floor(Date.now() / 1000) + 3600,
  };
  res = mockRes();
  await authHandler({ method: 'POST', headers: { 'x-forwarded-proto': 'https' }, body: { credential: 'idtok', clientId: 'c_1' } }, res);
  assert.strictEqual(res.code, 200, JSON.stringify(res.body));
  assert.strictEqual(res.body.user.email, 'minh@gmail.com');
  assert.ok(String(res.headers['set-cookie']).includes('HttpOnly'));
  assert.ok(String(res.headers['set-cookie']).includes('Secure'));
  assert.ok(webhookCalls.some(c => c.action === 'log' && c.entry.action === 'dang_nhap' && c.entry.email === 'minh@gmail.com'));
  const cookieHeader = String(res.headers['set-cookie']).split(';')[0];

  // GET with cookie returns user + quota
  res = mockRes();
  await authHandler({ method: 'GET', headers: { cookie: cookieHeader } }, res);
  assert.strictEqual(res.body.user.email, 'minh@gmail.com');
  assert.strictEqual(res.body.quota.globalUsed, 2);

  // Wrong aud rejected
  tokenInfoReply = { ...tokenInfoReply, aud: 'wrong-client' };
  res = mockRes();
  await authHandler({ method: 'POST', headers: {}, body: { credential: 'idtok' } }, res);
  assert.strictEqual(res.code, 401);

  // Whitelist rejects unauthorized email
  tokenInfoReply = { ...tokenInfoReply, aud: 'client-123.apps.googleusercontent.com', email: 'stranger@gmail.com' };
  process.env.ALLOWED_EMAILS = 'minh@gmail.com';
  res = mockRes();
  await authHandler({ method: 'POST', headers: {}, body: { credential: 'idtok' } }, res);
  assert.strictEqual(res.code, 403);
  delete process.env.ALLOWED_EMAILS;

  // DELETE clears cookie
  res = mockRes();
  await authHandler({ method: 'DELETE', headers: { cookie: cookieHeader } }, res);
  assert.strictEqual(res.code, 200);
  assert.ok(String(res.headers['set-cookie']).includes('Max-Age=0'));

  // 4) log API: requires auth when enabled, uses verified session email (ignores spoofed email)
  webhookCalls = [];
  res = mockRes();
  await logHandler({ method: 'POST', headers: {}, body: { feature: 'hd_mua_vao', action: 'so_sanh' } }, res);
  assert.strictEqual(res.code, 401);

  res = mockRes();
  await logHandler({
    method: 'POST',
    headers: { cookie: cookieHeader, origin: 'https://app.vercel.app', host: 'app.vercel.app' },
    body: { email: 'hacker@evil.com', feature: 'hd_mua_vao', action: 'so_sanh', status: 'ok', detail: '10 HĐ', durationMs: 120 },
  }, res);
  assert.strictEqual(res.code, 200);
  const logged = webhookCalls.find(c => c.action === 'log');
  assert.strictEqual(logged.entry.email, 'minh@gmail.com', 'phải dùng email từ cookie đã ký, không tin body');
  assert.strictEqual(logged.entry.feature, 'hd_mua_vao');

  // Bỏ qua vao_trang và chuyen_tab (không ghi vào Google Sheet)
  webhookCalls = [];
  for (const ignored of ['vao_trang', 'chuyen_tab']) {
    res = mockRes();
    await logHandler({
      method: 'POST',
      headers: { cookie: cookieHeader, origin: 'https://app.vercel.app', host: 'app.vercel.app' },
      body: { feature: 'he_thong', action: ignored, status: 'ok', detail: 'hop_dong' },
    }, res);
    assert.strictEqual(res.code, 200);
    assert.strictEqual(res.body.skipped, true);
  }
  assert.strictEqual(webhookCalls.length, 0, 'không được ghi vao_trang hoặc chuyen_tab sang webhook');

  // Cross-origin rejected
  res = mockRes();
  await logHandler({
    method: 'POST',
    headers: { cookie: cookieHeader, origin: 'https://evil.example', host: 'app.vercel.app' },
    body: { feature: 'hd_mua_vao', action: 'so_sanh' },
  }, res);
  assert.strictEqual(res.code, 403);

  // 5) extract API: OAuth required, Pro model blocked, pickFlashModel never returns Pro
  res = mockRes();
  await extractHandler({ method: 'POST', headers: {}, body: { texts: [{ name: 'a', text: 'b' }] } }, res);
  assert.strictEqual(res.code, 401);

  process.env.GEMINI_MODEL = 'gemini-2.5-pro';
  res = mockRes();
  await extractHandler({ method: 'POST', headers: { cookie: cookieHeader }, body: { texts: [{ name: 'a', text: 'b' }] } }, res);
  assert.strictEqual(res.code, 400);
  assert.ok(/miễn phí/.test(res.body.error));
  delete process.env.GEMINI_MODEL;

  assert.strictEqual(
    extractHandler.pickFlashModel([{ name: 'models/gemini-2.5-pro', supportedGenerationMethods: ['generateContent'] }], new Set()),
    null,
    'pickFlashModel không được phép fallback sang model Pro'
  );

  // 6) extract API: quota lock (GEMINI_DAILY_LIMIT=0)
  process.env.GEMINI_DAILY_LIMIT = '0';
  res = mockRes();
  await extractHandler({ method: 'POST', headers: { cookie: cookieHeader }, body: { texts: [{ name: 'a', text: 'b' }] } }, res);
  assert.strictEqual(res.code, 429);
  assert.ok(/tạm khóa/.test(res.body.error));
  delete process.env.GEMINI_DAILY_LIMIT;

  // 7) extract API: webhook quota denied
  webhookQuotaHandler = () => ({
    ok: true,
    status: 200,
    text: async () => JSON.stringify({ ok: true, allowed: false, reason: 'user_daily', globalUsed: 5, globalLimit: 18, userUsed: 5, userLimit: 5 }),
  });
  res = mockRes();
  await extractHandler({ method: 'POST', headers: { cookie: cookieHeader }, body: { texts: [{ name: 'a', text: 'b' }] } }, res);
  assert.strictEqual(res.code, 429);
  assert.ok(/5\/5/.test(res.body.error));

  // 8) extract API: fail-closed when quota webhook throws
  webhookQuotaHandler = () => { throw new Error('network down'); };
  res = mockRes();
  await extractHandler({ method: 'POST', headers: { cookie: cookieHeader }, body: { texts: [{ name: 'a', text: 'b' }] } }, res);
  assert.strictEqual(res.code, 503);
  assert.ok(/Không kiểm tra được hạn mức/.test(res.body.error));

  // 9) extract API: success returns data + quota and logs to Google Sheets
  webhookQuotaHandler = null;
  webhookCalls = [];
  res = mockRes();
  await extractHandler({ method: 'POST', headers: { cookie: cookieHeader }, body: { texts: [{ name: 'bao-gia.xlsx', text: '5000000' }] } }, res);
  assert.strictEqual(res.code, 200, JSON.stringify(res.body));
  assert.strictEqual(res.body.quota.globalUsed, 1);
  assert.ok(webhookCalls.some(c => c.action === 'quota_check' && c.email === 'minh@gmail.com'));
  assert.ok(webhookCalls.some(c => c.action === 'log' && c.entry.feature === 'hop_dong' && c.entry.action === 'doc_ai' && c.entry.status === 'ok'));

  // 10) extract API: upstream 429 activates local circuit breaker
  geminiStatus = 429;
  res = mockRes();
  await extractHandler({ method: 'POST', headers: { cookie: cookieHeader }, body: { texts: [{ name: 'a', text: 'b' }] } }, res);
  assert.strictEqual(res.code, 429);
  webhookCalls = [];
  geminiStatus = 200;
  res = mockRes();
  await extractHandler({ method: 'POST', headers: { cookie: cookieHeader }, body: { texts: [{ name: 'a', text: 'b' }] } }, res);
  assert.strictEqual(res.code, 429, 'circuit breaker phải chặn lượt kế tiếp trong ngày');
  assert.ok(!webhookCalls.some(c => c.action === 'quota_check'));

  // 11) Local in-memory quota fallback caps RPM and per-user daily when webhook unset
  resetEnv();
  process.env.GEMINI_USER_DAILY_LIMIT = '2';
  process.env.GEMINI_MAX_RPM = '5';
  let q1 = await sheets.checkAndConsumeGeminiQuota({ email: 'u1@gmail.com' });
  let q2 = await sheets.checkAndConsumeGeminiQuota({ email: 'u1@gmail.com' });
  let q3 = await sheets.checkAndConsumeGeminiQuota({ email: 'u1@gmail.com' });
  assert.strictEqual(q1.allowed, true);
  assert.strictEqual(q2.allowed, true);
  assert.strictEqual(q3.allowed, false);
  assert.strictEqual(q3.reason, 'user_daily');

  console.log('Tất cả kiểm tra auth/log/quota đạt.');
})().catch(e => {
  console.error('THẤT BẠI:', e);
  process.exit(1);
});
