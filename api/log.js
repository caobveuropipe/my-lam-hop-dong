const { isAuthEnabled, getSession } = require('./_lib/session');
const { sendSheetLog } = require('./_lib/sheets');

const ALLOWED_FEATURES = new Set(['he_thong', 'hop_dong', 'hd_mua_vao', 'hd_ban_ra', 'gop_excel']);
const IGNORED_ACTIONS = new Set(['vao_trang', 'chuyen_tab']);
const MAX_BODY_BYTES = 16384;

function isSameOrigin(req) {
  const origin = req.headers && req.headers.origin;
  const host = req.headers && req.headers.host;
  if (!origin || !host) return true;
  try {
    const originHost = new URL(origin).host.toLowerCase();
    return originHost === String(host).toLowerCase();
  } catch {
    return false;
  }
}

async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Chỉ hỗ trợ POST' });
  }
  if (!isSameOrigin(req)) {
    return res.status(403).json({ error: 'Nguồn yêu cầu không hợp lệ.' });
  }

  const session = getSession(req);
  if (isAuthEnabled() && !session) {
    return res.status(401).json({ error: 'Chưa đăng nhập' });
  }

  let body;
  try {
    const raw = typeof req.body === 'string' ? req.body : JSON.stringify(req.body || {});
    if (Buffer.byteLength(raw, 'utf8') > MAX_BODY_BYTES) {
      return res.status(413).json({ error: 'Dữ liệu log quá lớn.' });
    }
    body = typeof req.body === 'string' ? JSON.parse(raw) : (req.body || {});
  } catch {
    return res.status(400).json({ error: 'Dữ liệu JSON không hợp lệ.' });
  }

  const featureRaw = String(body.feature || 'he_thong').trim();
  const feature = ALLOWED_FEATURES.has(featureRaw) ? featureRaw : 'he_thong';
  const action = String(body.action || 'khac').trim().slice(0, 50) || 'khac';
  if (IGNORED_ACTIONS.has(action)) {
    return res.status(200).json({ ok: true, skipped: true });
  }
  const status = body.status === 'error' ? 'error' : 'ok';
  const detail = String(body.detail || '').slice(0, 500);
  const durationMs = body.durationMs !== '' && body.durationMs != null && Number.isFinite(Number(body.durationMs))
    ? Math.max(0, Math.round(Number(body.durationMs)))
    : '';
  const clientId = String(body.clientId || '').trim().slice(0, 64);

  await sendSheetLog({
    email: session ? session.email : 'khach',
    name: session ? session.name : 'Khách',
    feature,
    action,
    status,
    detail,
    durationMs,
    clientId,
  });

  return res.status(200).json({ ok: true });
}

module.exports = handler;
