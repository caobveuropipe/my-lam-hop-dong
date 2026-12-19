// Chạy: npm test   (không cần khóa API, Gemini và Google Docs được giả lập)
const assert = require('assert');
const handler = require('../api/extract.js');

function mockRes() {
  return { code: 200, body: null, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; } };
}
const geminiReply = {
  a_ten: 'CÔNG TY TNHH MẪU ABC', a_diachi: 'Số 1 Đường Mẫu, Quận Cầu Giấy, TP Hà Nội',
  a_daidien: 'Ông Nguyễn Văn A', a_chucvu: 'Giám đốc', a_dienthoai: '0900000000', a_mst: '0100000000',
  a_taikhoan: '', phi_so: '90.000.000', tu_pct: '50%', tu_ngay: '5 ngày', l1_pct: '35', ban_giao: 'Bộ hồ sơ khai thuế', ghi_chu: '',
};
let lastGeminiBody = null;
let lastGeminiUrl = null;
global.fetch = async (url, opts) => {
  const u = String(url);
  if (u === 'https://generativelanguage.googleapis.com/v1beta/models') {
    assert.ok(opts.headers['x-goog-api-key'], 'phải gửi khóa qua header');
    return {
      ok: true,
      status: 200,
      json: async () => ({
        models: [
          { name: 'models/gemini-2.5-flash', supportedGenerationMethods: ['generateContent'] },
          { name: 'models/gemini-flash-latest', supportedGenerationMethods: ['generateContent'] },
          { name: 'models/gemini-3.5-flash', supportedGenerationMethods: ['generateContent'] },
        ],
      }),
    };
  }
  if (u.startsWith('https://generativelanguage.googleapis.com/')) {
    assert.ok(opts.headers['x-goog-api-key'], 'phải gửi khóa qua header');
    lastGeminiUrl = u;
    if (u.includes('/models/retired-model:generateContent')) {
      return {
        ok: false,
        status: 404,
        text: async () => JSON.stringify({ error: { message: 'Model not found' } }),
      };
    }
    if (u.includes('/models/busy-model:generateContent')) {
      return {
        ok: false,
        status: 503,
        text: async () => JSON.stringify({ error: { message: 'This model is currently experiencing high demand.' } }),
      };
    }
    lastGeminiBody = JSON.parse(opts.body);
    return {
      ok: true,
      status: 200,
      text: async () => JSON.stringify({
        candidates: [{
          content: {
            parts: [
              { thought: true, text: 'suy luận nội bộ' },
              { text: JSON.stringify(geminiReply) },
            ],
          },
        }],
      }),
      json: async () => ({ candidates: [{ content: { parts: [{ text: JSON.stringify(geminiReply) }] } }] }),
    };
  }
  if (String(url).includes('private')) {
    return { ok: true, headers: { get: () => 'text/html; charset=utf-8' }, text: async () => '<html>login</html>' };
  }
  if (String(url).includes('/export?format=txt')) {
    return { ok: true, headers: { get: () => 'text/plain' }, text: async () => 'Nội dung tài liệu Google' };
  }
  throw new Error('URL không mong đợi: ' + url);
};

(async () => {
  process.env.GEMINI_API_KEY = 'test-key';
  delete process.env.ACCESS_CODE;

  // 1) Đầy đủ: file + văn bản + link -> làm sạch số liệu
  let res = mockRes();
  await handler({ method: 'POST', headers: {}, body: {
    files: [{ name: 'a.pdf', mimeType: 'application/pdf', data: 'QUJD' }],
    texts: [{ name: 'bao-gia.xlsx', text: 'TỔNG SAU GIẢM GIÁ,90000000' }],
    links: ['https://docs.google.com/document/d/1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789/edit'] } }, res);
  assert.strictEqual(res.code, 200, JSON.stringify(res.body));
  assert.strictEqual(res.body.data.phi_so, '90000000');
  assert.strictEqual(res.body.data.tu_pct, '50');
  assert.strictEqual(res.body.data.tu_ngay, '5');
  const parts = lastGeminiBody.contents[0].parts;
  assert.ok(parts.some(p => p.inlineData && p.inlineData.mimeType === 'application/pdf'));
  assert.ok(parts.some(p => p.text && p.text.includes('Nội dung tài liệu Google')));
  assert.strictEqual(lastGeminiBody.generationConfig.responseMimeType, 'application/json');

  // 2) Link không phải Google -> bị từ chối (chống gọi URL tùy ý)
  res = mockRes();
  await handler({ method: 'POST', headers: {}, body: { links: ['https://evil.example.com/x'] } }, res);
  assert.strictEqual(res.code, 400); assert.ok(/Link không hợp lệ/.test(res.body.error));

  // 3) Tài liệu riêng tư (trả về trang đăng nhập)
  res = mockRes();
  await handler({ method: 'POST', headers: {}, body: { links: ['https://docs.google.com/document/d/private_AbCdEfGhIjKlMnOpQrStUv/edit'] } }, res);
  assert.strictEqual(res.code, 400); assert.ok(/chia sẻ/.test(res.body.error));

  // 4) Mã truy cập
  process.env.ACCESS_CODE = 'abc';
  res = mockRes();
  await handler({ method: 'POST', headers: {}, body: { texts: [{ name: 'x', text: 'y' }] } }, res);
  assert.strictEqual(res.code, 401);
  res = mockRes();
  await handler({ method: 'POST', headers: { 'x-access-code': 'abc' }, body: { texts: [{ name: 'x', text: 'y' }] } }, res);
  assert.strictEqual(res.code, 200);
  delete process.env.ACCESS_CODE;

  // 5) Định dạng không hỗ trợ, không có tài liệu, sai phương thức
  res = mockRes();
  await handler({ method: 'POST', headers: {}, body: { files: [{ name: 'x.exe', mimeType: 'application/x-msdownload', data: 'AA' }] } }, res);
  assert.strictEqual(res.code, 400);
  res = mockRes(); await handler({ method: 'POST', headers: {}, body: {} }, res); assert.strictEqual(res.code, 400);
  res = mockRes(); await handler({ method: 'GET', headers: {} }, res); assert.strictEqual(res.code, 405);

  // 6) Điền hợp đồng bằng đúng lib.js + template.docx trong public/
  const fs = require('fs');
  const { fillContract } = require('../public/lib.js');
  const JSZip = require('jszip');
  const out = await fillContract(JSZip, fs.readFileSync(__dirname + '/../public/template.docx'), {
    SO_HD: '30/2026/HĐDVTV', NGAY: '19', THANG: '12', NAM: '2026', A_TEN: 'công ty tnhh mẫu abc', A_DIACHI: 'Số 1 Đường Mẫu, Quận Cầu Giấy, TP Hà Nội',
    A_DAIDIEN: 'Ông Nguyễn Văn A', A_CHUCVU: 'Giám đốc', A_DIENTHOAI: '0900000000', A_MST: '0100000000', A_TAIKHOAN: '',
    PHI_SO: '90000000', TU_PCT: '50', TU_NGAY: '5', L1_PCT: '35', BAN_GIAO: 'Bộ hồ sơ khai thuế' });
  const xml = await (await JSZip.loadAsync(out)).file('word/document.xml').async('string');
  assert.ok(xml.includes('Chín mươi triệu đồng./.'));
  assert.ok(xml.includes('CÔNG TY TNHH MẪU ABC'));
  assert.ok(!/\{\{\w+\}\}/.test(xml), 'còn sót ký hiệu chưa thay');

  // 7) Link Google có phân đoạn /u/<số>/ (nhiều tài khoản)
  assert.strictEqual(
    handler.googleExportUrl('https://docs.google.com/document/u/0/d/1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789/edit'),
    'https://docs.google.com/document/d/1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789/export?format=txt'
  );
  assert.strictEqual(
    handler.googleExportUrl('https://docs.google.com/spreadsheets/u/1/d/1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789/edit#gid=0'),
    'https://docs.google.com/spreadsheets/d/1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789/export?format=csv'
  );

  // 8) fillContract xử lý chuỗi phần trăm có ký tự '%' mà không ra NaN
  const outPct = await fillContract(JSZip, fs.readFileSync(__dirname + '/../public/template.docx'), {
    SO_HD: '31/2026/HĐDVTV', NGAY: '19', THANG: '12', NAM: '2026', A_TEN: 'CÔNG TY TNHH MẪU ABC', A_DIACHI: 'Hà Nội',
    A_DAIDIEN: 'Ông Nguyễn Văn A', A_CHUCVU: 'Giám đốc', A_DIENTHOAI: '0900000000', A_MST: '0100000000', A_TAIKHOAN: '',
    PHI_SO: '90000000', TU_PCT: '50%', TU_NGAY: '5', L1_PCT: '35%', BAN_GIAO: 'Bộ hồ sơ khai thuế' });
  const xmlPct = await (await JSZip.loadAsync(outPct)).file('word/document.xml').async('string');
  assert.ok(xmlPct.includes('85%'), 'phải tính đúng lũy kế 85%');
  assert.ok(!xmlPct.includes('NaN'), 'không được xuất hiện NaN');

  // 9) Mặc định dùng gemini-flash-latest và bỏ qua phần thought
  assert.ok(lastGeminiUrl.includes('/models/gemini-flash-latest:generateContent'), 'phải mặc định gọi gemini-flash-latest');

  // 10) Tự động fallback sang gemini-flash-lite-latest khi model cấu hình bị 404
  process.env.GEMINI_MODEL = 'retired-model';
  res = mockRes();
  await handler({ method: 'POST', headers: {}, body: { texts: [{ name: 'x', text: 'y' }] } }, res);
  delete process.env.GEMINI_MODEL;
  assert.strictEqual(res.code, 200, JSON.stringify(res.body));
  assert.ok(lastGeminiUrl.includes('/models/gemini-flash-lite-latest:generateContent'), 'phải fallback sang gemini-flash-lite-latest');
  assert.strictEqual(res.body.data.phi_so, '90000000');

  // 10b) Tự động fallback sang gemini-flash-lite-latest khi model bị 503 (high demand)
  process.env.GEMINI_MODEL = 'busy-model';
  res = mockRes();
  await handler({ method: 'POST', headers: {}, body: { texts: [{ name: 'x', text: 'y' }] } }, res);
  delete process.env.GEMINI_MODEL;
  assert.strictEqual(res.code, 200, JSON.stringify(res.body));
  assert.ok(lastGeminiUrl.includes('/models/gemini-flash-lite-latest:generateContent'), 'phải fallback sang gemini-flash-lite-latest khi 503');
  assert.strictEqual(res.body.data.phi_so, '90000000');

  // 11) Kiểm tra thứ tự ưu tiên của pickFlashModel
  const mk = names => names.map(name => ({ name: 'models/' + name, supportedGenerationMethods: ['generateContent'] }));
  assert.strictEqual(
    handler.pickFlashModel(mk(['gemini-3.5-flash', 'gemini-flash-lite-latest', 'gemini-flash-latest']), 'retired-model'),
    'gemini-flash-latest'
  );
  assert.strictEqual(
    handler.pickFlashModel(mk(['gemini-3.5-flash', 'gemini-flash-lite-latest', 'gemini-flash-latest']), 'gemini-flash-latest'),
    'gemini-flash-lite-latest'
  );
  assert.strictEqual(
    handler.pickFlashModel(mk(['gemini-3.5-flash', 'gemini-flash-lite-latest', 'gemini-flash-latest']), new Set(['gemini-flash-latest', 'gemini-flash-lite-latest'])),
    'gemini-3.5-flash'
  );
  assert.strictEqual(
    handler.pickFlashModel(mk([
      'gemini-2.5-flash',
      'gemini-3.5-flash-lite',
      'gemini-3.5-flash',
      'gemini-4.0-flash-preview',
      'gemini-9-flash-tts',
      'gemini-9-flash-image',
      'gemini-3.10-flash',
    ]), 'gemini-3.10-flash'),
    'gemini-3.5-flash'
  );
  assert.strictEqual(
    handler.pickFlashModel(mk(['gemini-3.5-flash', 'gemini-3.10-flash']), 'retired-model'),
    'gemini-3.10-flash'
  );

  console.log('Tất cả kiểm tra đạt.');
})().catch(e => { console.error('THẤT BẠI:', e); process.exit(1); });
