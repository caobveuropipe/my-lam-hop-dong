const {
  SESSION_TTL_SEC,
  getSessionSecret,
  isAuthEnabled,
  isAllowedEmail,
  signSession,
  getSession,
  buildSessionCookie,
  buildClearCookie,
} = require('./_lib/session');
const { sendSheetLog, getGeminiQuotaStatus } = require('./_lib/sheets');

async function verifyGoogleCredential(credential, expectedClientId) {
  const resp = await fetch(
    `https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(credential)}`
  );
  if (!resp.ok) {
    throw new Error('Mã đăng nhập Google không hợp lệ hoặc đã hết hạn.');
  }
  const info = await resp.json();
  const validIss = info.iss === 'https://accounts.google.com' || info.iss === 'accounts.google.com';
  const verified = info.email_verified === true || info.email_verified === 'true';
  const notExpired = Number(info.exp) * 1000 > Date.now();
  if (info.aud !== expectedClientId || !validIss || !verified || !info.email || !notExpired) {
    throw new Error('Xác thực tài khoản Google không hợp lệ.');
  }
  return {
    email: String(info.email).trim().toLowerCase(),
    name: String(info.name || info.given_name || info.email).trim(),
    picture: String(info.picture || '').trim(),
  };
}

function parseBody(req) {
  if (typeof req.body === 'string') return JSON.parse(req.body || '{}');
  return req.body || {};
}

async function handler(req, res) {
  const authEnabled = isAuthEnabled();
  const googleClientId = (process.env.GOOGLE_CLIENT_ID || '').trim();

  if (req.method === 'GET') {
    const session = getSession(req);
    const shouldLoadQuota = Boolean(session) || !authEnabled;
    const quota = shouldLoadQuota
      ? await getGeminiQuotaStatus({ email: session ? session.email : 'anonymous' }).catch(() => null)
      : null;
    return res.status(200).json({
      authEnabled,
      googleClientId,
      user: session ? { email: session.email, name: session.name, picture: session.picture } : null,
      quota,
    });
  }

  if (req.method === 'POST') {
    if (!authEnabled) {
      return res.status(400).json({ error: 'Máy chủ chưa bật đăng nhập Google (GOOGLE_CLIENT_ID).' });
    }
    if (!getSessionSecret()) {
      return res.status(500).json({ error: 'Máy chủ chưa cấu hình SESSION_SECRET.' });
    }
    let body;
    try {
      body = parseBody(req);
    } catch {
      return res.status(400).json({ error: 'Dữ liệu gửi lên không hợp lệ.' });
    }
    const credential = String(body.credential || '').trim();
    const clientId = String(body.clientId || '').trim().slice(0, 64);
    if (!credential) {
      return res.status(400).json({ error: 'Thiếu thông tin đăng nhập từ Google.' });
    }

    let googleUser;
    try {
      googleUser = await verifyGoogleCredential(credential, googleClientId);
    } catch (e) {
      return res.status(401).json({ error: e.message || 'Đăng nhập Google thất bại.' });
    }

    if (!isAllowedEmail(googleUser.email)) {
      await sendSheetLog({
        email: googleUser.email,
        name: googleUser.name,
        feature: 'he_thong',
        action: 'dang_nhap',
        status: 'error',
        detail: 'Email chưa được cấp quyền',
        clientId,
      });
      return res.status(403).json({
        error: `Tài khoản ${googleUser.email} chưa được cấp quyền sử dụng phần mềm.`,
      });
    }

    const token = signSession(googleUser, SESSION_TTL_SEC);
    res.setHeader('Set-Cookie', buildSessionCookie(req, token, SESSION_TTL_SEC));
    await sendSheetLog({
      email: googleUser.email,
      name: googleUser.name,
      feature: 'he_thong',
      action: 'dang_nhap',
      status: 'ok',
      detail: 'Đăng nhập Google thành công',
      clientId,
    });
    const quota = await getGeminiQuotaStatus({ email: googleUser.email }).catch(() => null);
    return res.status(200).json({ user: googleUser, quota });
  }

  if (req.method === 'DELETE') {
    const session = getSession(req);
    res.setHeader('Set-Cookie', buildClearCookie(req));
    if (session) {
      await sendSheetLog({
        email: session.email,
        name: session.name,
        feature: 'he_thong',
        action: 'dang_xuat',
        status: 'ok',
        detail: 'Đăng xuất',
      });
    }
    return res.status(200).json({ ok: true });
  }

  return res.status(405).json({ error: 'Phương thức không được hỗ trợ.' });
}

module.exports = handler;
module.exports.verifyGoogleCredential = verifyGoogleCredential;
