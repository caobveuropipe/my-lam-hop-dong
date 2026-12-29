/**
 * Google Apps Script cho Phần mềm của ta.miee
 * Chức năng:
 * 1) Ghi lịch sử sử dụng & lỗi vào tab "LichSu" (tự tổng hợp sang tab "TongHop").
 * 2) Giữ bộ đếm hạn mức Gemini miễn phí bền vững (không mất khi Vercel restart),
 *    dùng LockService để tránh nhiều người bấm cùng lúc làm vượt tier free.
 *
 * Cách dùng:
 * 1. Tạo 1 file Google Sheet mới.
 * 2. Vào Tiện ích mở rộng (Extensions) -> Apps Script.
 * 3. Xóa code mẫu, dán toàn bộ file này vào.
 * 4. Đổi WEBHOOK_SECRET bên dưới thành 1 chuỗi bí mật ngẫu nhiên của anh.
 * 5. Chạy hàm setupSheets() 1 lần để tự tạo 2 tab "LichSu" và "TongHop".
 * 6. Bấm Triển khai (Deploy) -> Triển khai mới -> Loại: Ứng dụng web (Web app)
 *    - Thực thi với tư cách (Execute as): Tôi (Me)
 *    - Người có quyền truy cập (Who has access): Bất kỳ ai (Anyone)
 * 7. Copy URL Web App dán vào biến LOG_WEBHOOK_URL trên Vercel,
 *    và chuỗi bí mật dán vào LOG_WEBHOOK_SECRET trên Vercel.
 */

const WEBHOOK_SECRET = 'THAY_CHUOI_BI_MAT_CUA_ANH_VAO_DAY';
const SHEET_LOG = 'LichSu';
const SHEET_SUMMARY = 'TongHop';

function jsonOut(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

function getOrSetupSheets() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let logSheet = ss.getSheetByName(SHEET_LOG);
  if (!logSheet) {
    logSheet = ss.insertSheet(SHEET_LOG);
    logSheet.appendRow([
      'Thời gian (VN)',
      'Email',
      'Họ tên',
      'Chức năng',
      'Thao tác',
      'Trạng thái',
      'Chi tiết / Lỗi',
      'Thời lượng (ms)',
      'Thiết bị',
    ]);
    logSheet.setFrozenRows(1);
    logSheet.getRange('A1:I1').setFontWeight('bold').setBackground('#e8f0fe');
    logSheet.setColumnWidth(1, 155);
    logSheet.setColumnWidth(2, 210);
    logSheet.setColumnWidth(3, 160);
    logSheet.setColumnWidth(4, 110);
    logSheet.setColumnWidth(5, 110);
    logSheet.setColumnWidth(6, 90);
    logSheet.setColumnWidth(7, 360);
    logSheet.setColumnWidth(8, 110);
    logSheet.setColumnWidth(9, 130);
  }

  let sumSheet = ss.getSheetByName(SHEET_SUMMARY);
  if (!sumSheet) {
    sumSheet = ss.insertSheet(SHEET_SUMMARY);
    sumSheet.getRange('A1:C1').merge().setValue('TỔNG HỢP SỬ DỤNG PHẦN MỀM').setFontWeight('bold').setFontSize(14);

    sumSheet.getRange('A3:B8').setValues([
      ['Chỉ số', 'Giá trị'],
      ['Tổng số người dùng (email duy nhất)', '=IFERROR(COUNTA(UNIQUE(FILTER(LichSu!B2:B, LichSu!B2:B<>""))), 0)'],
      ['Số người dùng hôm nay (VN)', '=IFERROR(COUNTA(UNIQUE(FILTER(LichSu!B2:B, LichSu!B2:B<>"", LEFT(TO_TEXT(LichSu!A2:A), 10)=TEXT(TODAY(), "yyyy-MM-dd")))), 0)'],
      ['Tổng lượt thao tác', '=COUNTA(LichSu!D2:D)'],
      ['Tổng số lỗi', '=COUNTIF(LichSu!F2:F, "error")'],
      ['Lượt gọi Gemini hôm nay (giờ Mỹ/PT)', 0],
    ]);
    sumSheet.getRange('A3:B3').setFontWeight('bold').setBackground('#e8f0fe');

    sumSheet.getRange('A10:D15').setValues([
      ['Chức năng', 'Tổng lượt', 'Thành công', 'Lỗi'],
      ['hop_dong', '=COUNTIF(LichSu!D2:D, A11)', '=COUNTIFS(LichSu!D2:D, A11, LichSu!F2:F, "ok")', '=COUNTIFS(LichSu!D2:D, A11, LichSu!F2:F, "error")'],
      ['hd_mua_vao', '=COUNTIF(LichSu!D2:D, A12)', '=COUNTIFS(LichSu!D2:D, A12, LichSu!F2:F, "ok")', '=COUNTIFS(LichSu!D2:D, A12, LichSu!F2:F, "error")'],
      ['hd_ban_ra', '=COUNTIF(LichSu!D2:D, A13)', '=COUNTIFS(LichSu!D2:D, A13, LichSu!F2:F, "ok")', '=COUNTIFS(LichSu!D2:D, A13, LichSu!F2:F, "error")'],
      ['gop_excel', '=COUNTIF(LichSu!D2:D, A14)', '=COUNTIFS(LichSu!D2:D, A14, LichSu!F2:F, "ok")', '=COUNTIFS(LichSu!D2:D, A14, LichSu!F2:F, "error")'],
      ['he_thong', '=COUNTIF(LichSu!D2:D, A15)', '=COUNTIFS(LichSu!D2:D, A15, LichSu!F2:F, "ok")', '=COUNTIFS(LichSu!D2:D, A15, LichSu!F2:F, "error")'],
    ]);
    sumSheet.getRange('A10:D10').setFontWeight('bold').setBackground('#e8f0fe');

    sumSheet.getRange('A17').setValue('THỐNG KÊ THEO NHÂN VIÊN & CHỨC NĂNG').setFontWeight('bold');
    sumSheet.getRange('A18').setFormula(
      '=IFERROR(QUERY(LichSu!A2:F, "select B, C, count(D) where B <> \'\' group by B, C pivot D label B \'Email\', C \'Họ tên\'", 0), "Chưa có dữ liệu")'
    );

    sumSheet.getRange('A38').setValue('20 LỖI GẦN NHẤT').setFontWeight('bold');
    sumSheet.getRange('A39').setFormula(
      '=IFERROR(QUERY(LichSu!A2:G, "select A, B, C, D, E, G where F = \'error\' order by A desc limit 20 label A \'Thời gian\', B \'Email\', C \'Họ tên\', D \'Chức năng\', E \'Thao tác\', G \'Chi tiết lỗi\'", 0), "Chưa có lỗi nào")'
    );

    sumSheet.setColumnWidth(1, 260);
    sumSheet.setColumnWidth(2, 180);
    sumSheet.setColumnWidth(3, 120);
    sumSheet.setColumnWidth(4, 120);
    sumSheet.setColumnWidth(5, 120);
    sumSheet.setColumnWidth(6, 360);
  }

  return { logSheet, sumSheet };
}

function setupSheets() {
  getOrSetupSheets();
}

function pruneOldQuotaKeys(props, currentDateKey) {
  const all = props.getProperties();
  const keysToDelete = [];
  for (const k in all) {
    if (k.startsWith('g_day_') && k.slice(6, 16) < currentDateKey && !isWithinDays(k.slice(6, 16), currentDateKey, 2)) {
      keysToDelete.push(k);
    } else if (k.startsWith('u_day_') && !isWithinDays(k.slice(6, 16), currentDateKey, 2)) {
      keysToDelete.push(k);
    } else if (k.startsWith('g_min_') && k.slice(6, 16) !== currentDateKey) {
      keysToDelete.push(k);
    }
  }
  keysToDelete.forEach(k => props.deleteProperty(k));
}

function isWithinDays(dateStr, refDateStr, maxDays) {
  const d = Date.parse(dateStr + 'T00:00:00Z');
  const r = Date.parse(refDateStr + 'T00:00:00Z');
  if (!Number.isFinite(d) || !Number.isFinite(r)) return false;
  return (r - d) <= maxDays * 86400000;
}

function handleQuotaCheck(body) {
  const props = PropertiesService.getScriptProperties();
  const dateKey = String(body.dateKey || '').slice(0, 10);
  const minuteKey = String(body.minuteKey || '').slice(0, 16);
  const email = String(body.email || 'anonymous').toLowerCase().slice(0, 160);
  const globalLimit = Math.max(0, Number(body.globalLimit ?? 18));
  const userLimit = Math.max(0, Number(body.userLimit ?? 5));
  const minuteLimit = Math.max(0, Number(body.minuteLimit ?? 5));

  const gKey = 'g_day_' + dateKey;
  const uKey = 'u_day_' + dateKey + '_' + email;
  const mKey = 'g_min_' + minuteKey;

  const globalUsed = Number(props.getProperty(gKey) || 0);
  const userUsed = Number(props.getProperty(uKey) || 0);
  const minuteUsed = Number(props.getProperty(mKey) || 0);

  if (globalLimit === 0) {
    return { ok: true, allowed: false, reason: 'locked', globalUsed, globalLimit, userUsed, userLimit };
  }
  if (globalUsed >= globalLimit) {
    return { ok: true, allowed: false, reason: 'global_daily', globalUsed, globalLimit, userUsed, userLimit };
  }
  if (userLimit > 0 && userUsed >= userLimit) {
    return { ok: true, allowed: false, reason: 'user_daily', globalUsed, globalLimit, userUsed, userLimit };
  }
  if (minuteLimit > 0 && minuteUsed >= minuteLimit) {
    return { ok: true, allowed: false, reason: 'rpm', globalUsed, globalLimit, userUsed, userLimit };
  }

  const nextGlobal = globalUsed + 1;
  const nextUser = userUsed + 1;
  const nextMinute = minuteUsed + 1;

  props.setProperty(gKey, String(nextGlobal));
  props.setProperty(uKey, String(nextUser));
  props.setProperty(mKey, String(nextMinute));

  if (props.getProperty('last_prune') !== dateKey) {
    pruneOldQuotaKeys(props, dateKey);
    props.setProperty('last_prune', dateKey);
  }

  try {
    const { sumSheet } = getOrSetupSheets();
    sumSheet.getRange('B8').setValue(nextGlobal);
  } catch (err) {
    // Không chặn nếu ghi ô hiển thị lỗi
  }

  return {
    ok: true,
    allowed: true,
    globalUsed: nextGlobal,
    globalLimit,
    userUsed: nextUser,
    userLimit,
  };
}

function handleQuotaStatus(body) {
  const props = PropertiesService.getScriptProperties();
  const dateKey = String(body.dateKey || '').slice(0, 10);
  const email = String(body.email || 'anonymous').toLowerCase().slice(0, 160);
  const globalLimit = Math.max(0, Number(body.globalLimit ?? 18));
  const userLimit = Math.max(0, Number(body.userLimit ?? 5));
  return {
    ok: true,
    globalUsed: Number(props.getProperty('g_day_' + dateKey) || 0),
    globalLimit,
    userUsed: Number(props.getProperty('u_day_' + dateKey + '_' + email) || 0),
    userLimit,
  };
}

function doGet() {
  return jsonOut({ ok: true, status: 'ready' });
}

function doPost(e) {
  let body;
  try {
    body = JSON.parse((e && e.postData && e.postData.contents) || '{}');
  } catch (err) {
    return jsonOut({ ok: false, error: 'invalid_json' });
  }

  if (!WEBHOOK_SECRET || WEBHOOK_SECRET === 'THAY_CHUOI_BI_MAT_CUA_ANH_VAO_DAY') {
    return jsonOut({ ok: false, error: 'secret_not_configured' });
  }
  if (body.secret !== WEBHOOK_SECRET) {
    return jsonOut({ ok: false, error: 'unauthorized' });
  }

  const lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) {
    return jsonOut({ ok: false, error: 'busy' });
  }
  try {
    if (body.action === 'quota_check') {
      return jsonOut(handleQuotaCheck(body));
    }
    if (body.action === 'quota_status') {
      return jsonOut(handleQuotaStatus(body));
    }
    if (body.action === 'log') {
      const entry = body.entry || {};
      const { logSheet } = getOrSetupSheets();
      const nowVN = Utilities.formatDate(new Date(), 'Asia/Ho_Chi_Minh', 'yyyy-MM-dd HH:mm:ss');
      logSheet.appendRow([
        nowVN,
        String(entry.email || ''),
        String(entry.name || ''),
        String(entry.feature || 'he_thong'),
        String(entry.action || 'khac'),
        String(entry.status || 'ok'),
        String(entry.detail || ''),
        entry.durationMs === '' || entry.durationMs == null ? '' : Number(entry.durationMs),
        String(entry.clientId || ''),
      ]);
      return jsonOut({ ok: true });
    }
    return jsonOut({ ok: false, error: 'unknown_action' });
  } finally {
    lock.releaseLock();
  }
}
