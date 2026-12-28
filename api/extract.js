// Vercel Serverless Function: nhận file/văn bản/link -> Gemini -> JSON các trường hợp đồng.
// Khóa API chỉ nằm ở biến môi trường của Vercel, không bao giờ lộ ra trình duyệt.

const { isAuthEnabled, getSession } = require('./_lib/session');
const {
  sendSheetLog,
  checkAndConsumeGeminiQuota,
  markLocalQuotaExhausted,
} = require('./_lib/sheets');

const DEFAULT_MODEL = 'gemini-flash-latest';
const GEMINI_BASE = 'https://generativelanguage.googleapis.com/v1beta/models';
const FALLBACK_STATUSES = new Set([404, 429, 503]);
const ALLOWED_MIME = new Set(['application/pdf', 'image/png', 'image/jpeg', 'image/webp']);
const MAX_TEXT = 150000; // ký tự cho mỗi nguồn văn bản
const MAX_TOTAL_TEXT = 250000; // tổng ký tự văn bản + link cho mỗi lượt đọc AI

const STR = { type: 'STRING' };
const SCHEMA = {
  type: 'OBJECT',
  properties: {
    a_ten: STR, a_diachi: STR, a_daidien: STR, a_chucvu: STR,
    a_dienthoai: STR, a_mst: STR, a_taikhoan: STR,
    phi_so: STR, tu_pct: STR, tu_ngay: STR, l1_pct: STR, ban_giao: STR,
    ghi_chu: STR,
  },
  required: ['a_ten', 'a_diachi', 'a_daidien', 'a_chucvu', 'a_dienthoai', 'a_mst', 'a_taikhoan',
             'phi_so', 'tu_pct', 'tu_ngay', 'l1_pct', 'ban_giao', 'ghi_chu'],
};

const PROMPT = `Bạn là trợ lý nhập liệu cho công ty dịch vụ kế toán AFT Long Tín (Bên B).
Từ các tài liệu đính kèm (thông tin đăng ký doanh nghiệp của KHÁCH HÀNG và/hoặc báo giá), hãy trích xuất thông tin để điền hợp đồng dịch vụ. KHÁCH HÀNG chính là Bên A.

Quy tắc:
- Bên A là khách hàng. TUYỆT ĐỐI không lấy thông tin của AFT Long Tín (MST 0108542343) hay của Bên B.
- Nếu tài liệu có "Khối thông tin cũ" và "Khối thông tin mới" (công bố thay đổi đăng ký doanh nghiệp), dùng thông tin MỚI.
- a_ten: tên công ty viết bằng tiếng Việt. a_diachi: địa chỉ trụ sở chính.
- a_daidien: người đại diện theo pháp luật, thêm "Ông" nếu giới tính Nam, "Bà" nếu Nữ, ví dụ "Ông Nguyễn Văn A". Viết hoa chữ cái đầu mỗi từ (không viết hoa toàn bộ).
- a_chucvu: chức danh của người đại diện (ví dụ "Giám đốc").
- a_mst: mã số doanh nghiệp / mã số thuế của khách, chỉ gồm chữ số (có thể có dấu gạch ngang nếu là mã chi nhánh).
- a_dienthoai, a_taikhoan: chỉ điền nếu có trong tài liệu, nếu không để chuỗi rỗng.
- phi_so: phí dịch vụ CUỐI CÙNG khách phải trả chưa VAT (ưu tiên dòng "tổng sau giảm giá" nếu có), chỉ chữ số, không dấu chấm phẩy, ví dụ "90000000".
- tu_pct: % tạm ứng sau khi ký. tu_ngay: số ngày phải tạm ứng kể từ khi ký. l1_pct: % thanh toán lần 1 (tiếp theo). Chỉ trả về con số.
- ban_giao: danh sách hồ sơ khách nhận khi bàn giao (nếu có), viết ngắn gọn, không có dấu chấm cuối.
- KHÔNG đoán. Không có trong tài liệu thì trả chuỗi rỗng "".
- ghi_chu: ghi ngắn gọn bằng tiếng Việt mọi điểm không chắc chắn, mâu thuẫn giữa các tài liệu, hoặc chữ mờ khó đọc. Nếu không có vấn đề thì để rỗng.`;

function googleExportUrl(link) {
  const m = String(link).trim().match(/^https:\/\/docs\.google\.com\/(document|spreadsheets)(?:\/u\/\d+)?\/d\/([\w-]{20,})/);
  if (!m) return null;
  return m[1] === 'document'
    ? `https://docs.google.com/document/d/${m[2]}/export?format=txt`
    : `https://docs.google.com/spreadsheets/d/${m[2]}/export?format=csv`;
}

async function fetchGoogleDoc(link) {
  const url = googleExportUrl(link);
  if (!url) throw new Error('Link không hợp lệ. Chỉ hỗ trợ link Google Docs hoặc Google Sheets (docs.google.com).');
  const r = await fetch(url, { redirect: 'follow' });
  const type = r.headers.get('content-type') || '';
  if (!r.ok || type.includes('text/html')) {
    throw new Error('Không đọc được link. Hãy chia sẻ tài liệu ở chế độ "Bất kỳ ai có đường liên kết" (người xem).');
  }
  return (await r.text()).slice(0, MAX_TEXT);
}

function isFreeTierFlashModel(name) {
  const n = String(name || '').trim();
  if (n === 'gemini-flash-latest' || n === 'gemini-flash-lite-latest') return true;
  return /^gemini-\d+(?:\.\d+)?-flash(?:-lite)?$/.test(n);
}

function isDisallowedPaidModel(name) {
  const n = String(name || '').trim().toLowerCase();
  return /(^|-)pro(\b|-)/.test(n) || /(^|-)ultra(\b|-)/.test(n);
}

function pickFlashModel(models, exclude) {
  const skip = exclude instanceof Set ? exclude : new Set(exclude ? [exclude] : []);
  const names = (models || [])
    .filter(m => (m.supportedGenerationMethods || []).includes('generateContent'))
    .map(m => String(m.name || '').replace(/^models\//, ''))
    .filter(n => n && !skip.has(n));
  for (const preferred of ['gemini-flash-latest', 'gemini-flash-lite-latest']) {
    if (names.includes(preferred)) return preferred;
  }
  const stableFlash = names
    .filter(n => /^gemini-\d+(?:\.\d+)?-flash(?:-lite)?$/.test(n))
    .sort((a, b) => {
      const va = a.match(/^gemini-(\d+)(?:\.(\d+))?/);
      const vb = b.match(/^gemini-(\d+)(?:\.(\d+))?/);
      const diff = (Number(vb[1]) - Number(va[1])) || (Number(vb[2] || 0) - Number(va[2] || 0));
      if (diff) return diff;
      return Number(a.endsWith('-lite')) - Number(b.endsWith('-lite'));
    });
  // Chỉ trả về model Flash/Flash-Lite để không bao giờ tự rơi sang model trả phí (Pro/Ultra)
  return stableFlash[0] || null;
}

async function callGemini(model, key, parts) {
  const r = await fetch(
    `${GEMINI_BASE}/${model}:generateContent`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
      body: JSON.stringify({
        contents: [{ role: 'user', parts }],
        generationConfig: { temperature: 0, responseMimeType: 'application/json', responseSchema: SCHEMA },
      }),
    }
  );
  const rawText = await r.text();
  let j;
  try { j = JSON.parse(rawText); } catch {
    throw new Error(`Gemini trả về phản hồi không hợp lệ (HTTP ${r.status}).`);
  }
  return { r, j };
}

function cleanDigits(v) { return String(v || '').replace(/\D/g, ''); }
function clean(raw) {
  const o = {};
  for (const k of Object.keys(SCHEMA.properties)) o[k] = String(raw[k] == null ? '' : raw[k]).trim();
  o.phi_so = cleanDigits(o.phi_so);
  o.tu_pct = cleanDigits(o.tu_pct);
  o.tu_ngay = cleanDigits(o.tu_ngay);
  o.l1_pct = cleanDigits(o.l1_pct);
  return o;
}

async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Chỉ hỗ trợ POST' });

  const session = getSession(req);
  const code = process.env.ACCESS_CODE;
  const hasValidCode = Boolean(code && req.headers['x-access-code'] === code);
  if (isAuthEnabled()) {
    if (!session && !hasValidCode) {
      return res.status(401).json({ error: 'Vui lòng đăng nhập bằng Google để sử dụng chức năng đọc AI.' });
    }
  } else if (code && !hasValidCode) {
    return res.status(401).json({ error: 'Sai hoặc thiếu mã truy cập.' });
  }

  const key = (process.env.GEMINI_API_KEY || '').trim();
  if (!key) return res.status(500).json({ error: 'Máy chủ chưa cấu hình GEMINI_API_KEY.' });

  const startedAt = Date.now();
  const clientId = String(req.headers['x-client-id'] || '').trim().slice(0, 64);
  const logEmail = session ? session.email : (hasValidCode ? 'access-code' : 'khach');
  const logName = session ? session.name : (hasValidCode ? 'Mã truy cập' : 'Khách');

  try {
    const model = (process.env.GEMINI_MODEL || DEFAULT_MODEL).trim() || DEFAULT_MODEL;
    if (process.env.GEMINI_FREE_ONLY !== 'false' && isDisallowedPaidModel(model)) {
      throw new Error('Đã khóa ở gói miễn phí (chỉ cho phép model Flash/Flash-Lite).');
    }

    const body = typeof req.body === 'string' ? JSON.parse(req.body) : (req.body || {});
    const parts = [{ text: PROMPT }];
    let n = 0;
    let fileCount = 0;
    let textCount = 0;
    let linkCount = 0;
    let totalTextLen = 0;

    for (const f of body.files || []) {
      if (!ALLOWED_MIME.has(f.mimeType)) throw new Error('Định dạng không hỗ trợ: ' + f.name);
      parts.push({ text: `--- File: ${f.name} ---` });
      parts.push({ inlineData: { mimeType: f.mimeType, data: f.data } });
      n++;
      fileCount++;
    }
    for (const t of body.texts || []) {
      const remaining = Math.max(0, MAX_TOTAL_TEXT - totalTextLen);
      if (!remaining) break;
      const slice = String(t.text || '').slice(0, Math.min(MAX_TEXT, remaining));
      totalTextLen += slice.length;
      parts.push({ text: `--- Nội dung file: ${t.name} ---\n${slice}` });
      n++;
      textCount++;
    }
    for (const link of body.links || []) {
      const text = await fetchGoogleDoc(link);
      const remaining = Math.max(0, MAX_TOTAL_TEXT - totalTextLen);
      const slice = text.slice(0, remaining);
      totalTextLen += slice.length;
      parts.push({ text: `--- Nội dung link Google: ${link} ---\n${slice}` });
      n++;
      linkCount++;
    }
    if (!n) throw new Error('Chưa có tài liệu nào để đọc.');

    // Khóa hạn mức tier free trước khi gọi Gemini
    const quota = await checkAndConsumeGeminiQuota({ email: logEmail });
    if (!quota.allowed) {
      await sendSheetLog({
        email: logEmail,
        name: logName,
        feature: 'hop_dong',
        action: 'doc_ai',
        status: 'error',
        detail: 'Chặn hạn mức: ' + quota.message,
        durationMs: Date.now() - startedAt,
        clientId,
      });
      return res.status(quota.statusCode || 429).json({
        error: quota.message,
        quota: {
          globalUsed: quota.globalUsed,
          globalLimit: quota.globalLimit,
          userUsed: quota.userUsed,
          userLimit: quota.userLimit,
        },
      });
    }

    const tried = new Set([model]);
    let usedModel = model;
    let { r, j } = await callGemini(model, key, parts);
    if (FALLBACK_STATUSES.has(r.status) && !tried.has('gemini-flash-lite-latest')) {
      tried.add('gemini-flash-lite-latest');
      usedModel = 'gemini-flash-lite-latest';
      ({ r, j } = await callGemini('gemini-flash-lite-latest', key, parts));
    }
    // Chỉ dò thêm model khi gặp 404/503; không retry lần 3 khi 429 để tránh dồn request vào tier free
    if (r.status === 404 || r.status === 503) {
      const listResp = await fetch(GEMINI_BASE, { headers: { 'x-goog-api-key': key } });
      if (listResp.ok) {
        const list = await listResp.json();
        const next = pickFlashModel(list.models, tried);
        if (next) {
          tried.add(next);
          usedModel = next;
          ({ r, j } = await callGemini(next, key, parts));
        }
      }
    }
    if (r.status === 429) {
      markLocalQuotaExhausted();
      const msg = 'Gemini đã chạm giới hạn gói miễn phí (429). Vui lòng thử lại sau hoặc chờ qua ngày mới.';
      await sendSheetLog({
        email: logEmail,
        name: logName,
        feature: 'hop_dong',
        action: 'doc_ai',
        status: 'error',
        detail: msg + ` (model ${usedModel})`,
        durationMs: Date.now() - startedAt,
        clientId,
      });
      return res.status(429).json({ error: msg });
    }
    if (!r.ok) throw new Error('Gemini báo lỗi: ' + (j.error && j.error.message || r.status));
    const text = ((j.candidates || [])[0]?.content?.parts || []).filter(p => !p.thought).map(p => p.text || '').join('');
    if (!text) throw new Error('Gemini không trả về nội dung (có thể bị chặn bởi bộ lọc an toàn).');

    const cleaned = clean(JSON.parse(text));
    await sendSheetLog({
      email: logEmail,
      name: logName,
      feature: 'hop_dong',
      action: 'doc_ai',
      status: 'ok',
      detail: `${n} tài liệu (${fileCount} file, ${textCount} văn bản, ${linkCount} link) · model ${usedModel} · lượt ${quota.globalUsed}/${quota.globalLimit}`,
      durationMs: Date.now() - startedAt,
      clientId,
    });
    return res.status(200).json({
      data: cleaned,
      quota: {
        globalUsed: quota.globalUsed,
        globalLimit: quota.globalLimit,
        userUsed: quota.userUsed,
        userLimit: quota.userLimit,
      },
    });
  } catch (e) {
    const errMsg = e.message || String(e);
    await sendSheetLog({
      email: logEmail,
      name: logName,
      feature: 'hop_dong',
      action: 'doc_ai',
      status: 'error',
      detail: errMsg,
      durationMs: Date.now() - startedAt,
      clientId,
    });
    return res.status(400).json({ error: errMsg });
  }
}

module.exports = handler;
module.exports.googleExportUrl = googleExportUrl;
module.exports.pickFlashModel = pickFlashModel;
module.exports.clean = clean;
module.exports.isFreeTierFlashModel = isFreeTierFlashModel;
