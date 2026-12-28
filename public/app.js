(function () {
  var $ = function (id) { return document.getElementById(id); };
  var MAP = { a_ten: 'A_TEN', a_diachi: 'A_DIACHI', a_daidien: 'A_DAIDIEN', a_chucvu: 'A_CHUCVU',
    a_dienthoai: 'A_DIENTHOAI', a_mst: 'A_MST', a_taikhoan: 'A_TAIKHOAN', phi_so: 'PHI_SO',
    tu_pct: 'TU_PCT', tu_ngay: 'TU_NGAY', l1_pct: 'L1_PCT', ban_giao: 'BAN_GIAO' };
  var KEYS = ['SO_HD', 'NGAY', 'THANG', 'NAM'].concat(Object.keys(MAP).map(function (k) { return MAP[k]; }));
  var DEFAULT_BANGIAO = 'Bộ hồ sơ khai thuế, bản backup dữ liệu kế toán, hồ sơ kế toán theo quy định';
  var MAX_PAYLOAD = 4000000; // Vercel giới hạn body ~4.5MB
  var picked = [];
  var authState = { authEnabled: false, googleClientId: '', user: null };
  var gsiInitialized = false;
  var hasLoggedVisit = false;

  function track(feature, action, status, detail, durationMs) {
    if (window.CunTelemetry && window.CunTelemetry.track) {
      window.CunTelemetry.track(feature, action, status, detail, durationMs);
    }
  }
  function getClientId() {
    return (window.CunTelemetry && window.CunTelemetry.getClientId) ? window.CunTelemetry.getClientId() : '';
  }

  /* ---------- Hạn mức Gemini miễn phí ---------- */
  function renderQuota(q) {
    var el = $('quotaInfo');
    if (!el) return;
    if (!q || typeof q.globalLimit !== 'number') { el.hidden = true; return; }
    if (q.globalLimit === 0) {
      el.textContent = 'Chức năng đọc AI đang tạm khóa bởi quản trị viên.';
      el.hidden = false;
      return;
    }
    var msg = 'Hạn mức đọc AI miễn phí hôm nay: ' + (q.globalUsed || 0) + '/' + q.globalLimit + ' lượt';
    if (q.userLimit > 0) msg += ' (của bạn: ' + (q.userUsed || 0) + '/' + q.userLimit + ')';
    el.textContent = msg;
    el.hidden = false;
  }

  /* ---------- Đăng nhập Google OAuth ---------- */
  function currentTabKey() {
    if (!$('panelInvoice').hidden) return currentInvoiceSubTab === 'sales' ? 'hd_ban_ra' : 'hd_mua_vao';
    if (!$('panelMerge').hidden) return 'gop_excel';
    return 'hop_dong';
  }
  function updateUserUI() {
    var u = authState.user;
    if (authState.authEnabled && u) {
      $('authOverlay').hidden = true;
      $('userBar').hidden = false;
      $('userName').textContent = u.name || u.email;
      $('userName').title = u.email;
      if (u.picture) {
        $('userAvatar').src = u.picture;
        $('userAvatar').hidden = false;
      } else {
        $('userAvatar').hidden = true;
      }
      if ($('codeWrap')) $('codeWrap').hidden = true;
      if (!hasLoggedVisit) {
        hasLoggedVisit = true;
        track('he_thong', 'vao_trang', 'ok', currentTabKey());
      }
    } else if (authState.authEnabled && !u) {
      $('userBar').hidden = true;
      $('authOverlay').hidden = false;
      if ($('codeWrap')) $('codeWrap').hidden = true;
      renderGoogleButton();
    } else {
      $('authOverlay').hidden = true;
      $('userBar').hidden = true;
      if ($('codeWrap')) $('codeWrap').hidden = false;
      if (!hasLoggedVisit) {
        hasLoggedVisit = true;
        track('he_thong', 'vao_trang', 'ok', currentTabKey());
      }
    }
  }
  async function handleGoogleCredential(response) {
    var msg = $('authMsg');
    msg.textContent = 'Đang xác thực tài khoản Google…';
    try {
      var resp = await fetch('/api/auth', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({ credential: response.credential, clientId: getClientId() }),
      });
      var j = await resp.json().catch(function () { return {}; });
      if (!resp.ok) throw new Error(j.error || ('Lỗi đăng nhập (' + resp.status + ')'));
      authState.user = j.user;
      msg.textContent = '';
      hasLoggedVisit = false;
      updateUserUI();
      renderQuota(j.quota);
    } catch (e) {
      msg.textContent = e.message;
    }
  }
  function renderGoogleButton(attempt) {
    var tries = attempt || 0;
    var wrap = $('googleBtnWrap');
    var msg = $('authMsg');
    if (!authState.googleClientId) {
      msg.textContent = 'Máy chủ chưa cấu hình GOOGLE_CLIENT_ID.';
      return;
    }
    if (window.google && window.google.accounts && window.google.accounts.id) {
      if (!gsiInitialized) {
        window.google.accounts.id.initialize({
          client_id: authState.googleClientId,
          callback: handleGoogleCredential,
          auto_select: false,
        });
        gsiInitialized = true;
      }
      wrap.innerHTML = '';
      window.google.accounts.id.renderButton(wrap, {
        theme: 'outline',
        size: 'large',
        shape: 'pill',
        text: 'signin_with',
        locale: 'vi',
        width: 280,
      });
      msg.textContent = '';
      return;
    }
    if (tries < 30) {
      setTimeout(function () { renderGoogleButton(tries + 1); }, 200);
    } else {
      msg.textContent = 'Không tải được nút đăng nhập Google. Vui lòng tắt chặn quảng cáo hoặc tải lại trang.';
    }
  }
  async function initAuth() {
    try {
      var resp = await fetch('/api/auth', { credentials: 'same-origin' });
      var j = await resp.json().catch(function () { return {}; });
      authState.authEnabled = Boolean(j.authEnabled);
      authState.googleClientId = j.googleClientId || '';
      authState.user = j.user || null;
      renderQuota(j.quota);
    } catch (e) {
      authState.authEnabled = false;
    }
    updateUserUI();
  }
  $('logoutBtn').onclick = async function () {
    try {
      await fetch('/api/auth', { method: 'DELETE', credentials: 'same-origin' });
      if (window.google && window.google.accounts && window.google.accounts.id) {
        window.google.accounts.id.disableAutoSelect();
      }
    } catch (e) {}
    authState.user = null;
    hasLoggedVisit = false;
    updateUserUI();
  };

  /* ---------- Ngày mặc định, tiền bằng chữ, lũy kế ---------- */
  function today() {
    var t = new Date();
    $('NGAY').value = String(t.getDate()).padStart(2, '0');
    $('THANG').value = String(t.getMonth() + 1).padStart(2, '0');
    $('NAM').value = t.getFullYear();
  }
  function upd() {
    var v = Number($('PHI_SO').value.replace(/\D/g, ''));
    $('chu').textContent = v ? fmtVnd(v) + 'đ – ' + soThanhChu(v) : '';
    var tu = Number($('TU_PCT').value.replace(/\D/g, '') || 0);
    var l1 = Number($('L1_PCT').value.replace(/\D/g, '') || 0);
    var l = tu + l1;
    $('lk').textContent = l > 100
      ? 'Cảnh báo: tổng Tạm ứng + Lần 1 là ' + l + '% (vượt quá 100%)!'
      : 'Lũy kế đến lần 1: ' + l + '% · Lần 2: ' + (100 - l) + '%';
  }
  ['PHI_SO', 'TU_PCT', 'L1_PCT'].forEach(function (i) { $(i).addEventListener('input', upd); });
  KEYS.forEach(function (k) { $(k).addEventListener('input', function () { $(k).classList.remove('auto'); }); });
  function resetDefaults() {
    KEYS.forEach(function (k) { $(k).value = ''; $(k).classList.remove('auto'); });
    $('A_CHUCVU').value = 'Giám đốc'; $('TU_PCT').value = 50; $('TU_NGAY').value = 5; $('L1_PCT').value = 35;
    $('BAN_GIAO').value = DEFAULT_BANGIAO; today(); upd();
  }

  /* ---------- Danh sách file ---------- */
  function renderList() {
    var ul = $('list'); ul.innerHTML = '';
    picked.forEach(function (f, i) {
      var li = document.createElement('li');
      var s = document.createElement('span'); s.textContent = f.name + ' (' + Math.round(f.size / 1024) + ' KB)';
      var b = document.createElement('button'); b.textContent = '×'; b.title = 'Bỏ file';
      b.onclick = function () { picked.splice(i, 1); renderList(); };
      li.appendChild(s); li.appendChild(b); ul.appendChild(li);
    });
  }
  function addFiles(fl) { Array.prototype.forEach.call(fl, function (f) { picked.push(f); }); renderList(); }
  $('pick').onclick = function (e) { e.preventDefault(); $('file').click(); };
  $('file').onchange = function () { addFiles(this.files); this.value = ''; };
  var drop = $('drop');
  ['dragenter', 'dragover'].forEach(function (ev) { drop.addEventListener(ev, function (e) { e.preventDefault(); drop.classList.add('over'); }); });
  ['dragleave', 'drop'].forEach(function (ev) { drop.addEventListener(ev, function (e) { e.preventDefault(); drop.classList.remove('over'); }); });
  drop.addEventListener('drop', function (e) { addFiles(e.dataTransfer.files); });

  /* ---------- Đọc file ở trình duyệt ---------- */
  function toB64(blob) {
    return new Promise(function (res, rej) {
      var r = new FileReader();
      r.onload = function () { res(String(r.result).split(',')[1]); };
      r.onerror = function () { rej(new Error('Không đọc được file')); };
      r.readAsDataURL(blob);
    });
  }
  async function shrinkImage(file) {
    var bmp = await createImageBitmap(file);
    try {
      var s = Math.min(1, 2200 / Math.max(bmp.width, bmp.height));
      var c = document.createElement('canvas'); c.width = Math.round(bmp.width * s); c.height = Math.round(bmp.height * s);
      var ctx = c.getContext('2d'); ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height); ctx.drawImage(bmp, 0, 0, c.width, c.height);
      return c.toDataURL('image/jpeg', 0.88).split(',')[1];
    } finally {
      bmp.close();
    }
  }
  async function buildPayload() {
    var files = [], texts = [];
    for (var i = 0; i < picked.length; i++) {
      var f = picked[i], n = f.name.toLowerCase();
      if (/\.(xlsx|xls|csv)$/.test(n)) {
        var wb = XLSX.read(await f.arrayBuffer());
        texts.push({ name: f.name, text: wb.SheetNames.map(function (s) { return '## Sheet: ' + s + '\n' + XLSX.utils.sheet_to_csv(wb.Sheets[s]); }).join('\n\n') });
      } else if (/\.docx$/.test(n)) {
        var r = await mammoth.extractRawText({ arrayBuffer: await f.arrayBuffer() });
        texts.push({ name: f.name, text: r.value });
      } else if (/^image\//.test(f.type)) {
        var d = await shrinkImage(f);
        files.push({ name: f.name, mimeType: 'image/jpeg', data: d });
      } else if (/\.pdf$/.test(n)) {
        var p = await toB64(f);
        files.push({ name: f.name, mimeType: 'application/pdf', data: p });
      } else {
        throw new Error('Định dạng chưa hỗ trợ: ' + f.name + ' (file .doc cũ hãy lưu lại thành .docx)');
      }
    }
    var link = $('link').value.trim();
    var payload = { files: files, texts: texts, links: link ? [link] : [] };
    var totalBytes = new Blob([JSON.stringify(payload)]).size;
    if (totalBytes > MAX_PAYLOAD) {
      throw new Error('Tổng dung lượng dữ liệu gửi lên quá lớn (giới hạn khoảng 4 MB, hiện ' + (totalBytes / 1048576).toFixed(1) + ' MB). Hãy nén file hoặc giảm bớt tài liệu.');
    }
    return payload;
  }

  /* ---------- Gọi máy chủ ---------- */
  $('read').onclick = async function () {
    var btn = this, rm = $('rmsg'), note = $('note');
    note.hidden = true;
    if (!picked.length && !$('link').value.trim()) { rm.textContent = 'Hãy chọn file hoặc dán link trước.'; return; }
    btn.disabled = true; rm.textContent = 'Đang đọc tài liệu… (có thể mất 10–30 giây)';
    try {
      var payload = await buildPayload();
      var h = { 'Content-Type': 'application/json', 'x-client-id': getClientId() };
      if ($('code').value) h['x-access-code'] = $('code').value;
      var resp = await fetch('/api/extract', { method: 'POST', headers: h, credentials: 'same-origin', body: JSON.stringify(payload) });
      var j = await resp.json().catch(function () { return { error: 'Máy chủ trả về dữ liệu không hợp lệ (mã ' + resp.status + ')' }; });
      if (resp.status === 401 && authState.authEnabled) {
        authState.user = null;
        updateUserUI();
      }
      if (j.quota) renderQuota(j.quota);
      if (!resp.ok) throw new Error(j.error || ('Lỗi ' + resp.status));
      var d = j.data, filled = 0;
      Object.keys(MAP).forEach(function (k) {
        if (d[k]) { var el = $(MAP[k]); el.value = d[k]; el.classList.add('auto'); filled++; }
      });
      upd();
      rm.innerHTML = '<span class="ok">Đã điền ' + filled + ' ô (tô vàng).</span> Hãy soát lại từng ô, nhất là số tiền và mã số thuế.';
      if (d.ghi_chu) { note.textContent = 'Lưu ý từ hệ thống đọc:\n' + d.ghi_chu; note.hidden = false; }
    } catch (e) {
      rm.textContent = 'Lỗi: ' + e.message;
      // Log lỗi xảy ra ở phía trình duyệt (buildPayload thất bại hoặc mất mạng)
      if (!/^(Gemini|Đã |Bạn đã|Hệ thống|Chức năng|Không kiểm tra|Máy chủ|Sai hoặc thiếu|Vui lòng đăng nhập|Link |Chưa có|Định dạng|Lỗi \d)/.test(e.message)) {
        track('hop_dong', 'doc_ai', 'error', e.message);
      } else if (/^Tổng dung lượng/.test(e.message) || /^Định dạng chưa hỗ trợ/.test(e.message)) {
        track('hop_dong', 'doc_ai', 'error', e.message);
      }
    }
    btn.disabled = false;
  };

  /* ---------- Xuất hợp đồng ---------- */
  $('go').onclick = async function () {
    var d = {}; KEYS.forEach(function (k) { d[k] = $(k).value.trim(); });
    d.PHI_SO = d.PHI_SO.replace(/\D/g, '');
    d.TU_PCT = d.TU_PCT.replace(/\D/g, '');
    d.TU_NGAY = d.TU_NGAY.replace(/\D/g, '');
    d.L1_PCT = d.L1_PCT.replace(/\D/g, '');
    if (!d.A_TEN || !d.PHI_SO) { $('msg').textContent = 'Cần nhập ít nhất Tên công ty và Phí dịch vụ.'; return; }
    if (Number(d.TU_PCT || 0) + Number(d.L1_PCT || 0) > 100) { $('msg').textContent = 'Tổng tỷ lệ Tạm ứng và Lần 1 không được vượt quá 100%.'; return; }
    var t0 = performance.now();
    try {
      var tplResp = await fetch('template.docx');
      if (!tplResp.ok) throw new Error('Không tải được file mẫu hợp đồng template.docx (mã ' + tplResp.status + ').');
      var tpl = await tplResp.arrayBuffer();
      var out = await fillContract(JSZip, tpl, d);
      var slug = d.A_TEN.replace(/CÔNG TY (TNHH|CỔ PHẦN)?/i, '').trim().replace(/[^\p{L}\p{N}]+/gu, '_').replace(/^_|_$/g, '').slice(0, 40) || 'KhachHang';
      var name = 'HopDong_' + slug + '.docx';
      var a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([out], { type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' }));
      a.download = name; document.body.appendChild(a); a.click(); a.remove();
      $('msg').innerHTML = '<span class="ok">Đã tạo ' + name + '.</span> Mở bằng Word, Ctrl+P để in.';
      track('hop_dong', 'xuat_word', 'ok', 'Xuất hợp đồng .docx', performance.now() - t0);
    } catch (e) {
      $('msg').textContent = 'Lỗi: ' + e.message;
      track('hop_dong', 'xuat_word', 'error', e.message, performance.now() - t0);
    }
  };
  $('clr').onclick = function () { picked = []; renderList(); $('link').value = ''; $('note').hidden = true; $('rmsg').textContent = ''; resetDefaults(); };

  /* ---------- Chuyển tab chính ---------- */
  var currentInvoiceSubTab = 'purchase';
  function setInvoiceSubTab(sub, syncHash) {
    var isSales = sub === 'sales';
    currentInvoiceSubTab = isSales ? 'sales' : 'purchase';
    $('invoiceFrame').hidden = isSales;
    $('invoiceSalesFrame').hidden = !isSales;
    $('subTabPurchase').classList.toggle('on', !isSales);
    $('subTabSales').classList.toggle('on', isSales);
    $('subTabPurchase').setAttribute('aria-selected', String(!isSales));
    $('subTabSales').setAttribute('aria-selected', String(isSales));
    if (!$('panelInvoice').hidden) {
      document.title = isSales ? 'Phần mềm của Cún iu – Đối chiếu hoá đơn bán ra' : 'Phần mềm của Cún iu – Đối chiếu hoá đơn mua vào';
      if (syncHash) {
        var hash = isSales ? '#check-hoa-don-ban-ra' : '#check-hoa-don';
        if (window.location.hash !== hash) history.replaceState(null, '', hash);
      }
    }
  }
  function setMainTab(name, syncHash) {
    var isInvoice = name === 'invoice';
    var isMerge = name === 'merge';
    var isContract = !isInvoice && !isMerge;
    $('panelContract').hidden = !isContract;
    $('panelInvoice').hidden = !isInvoice;
    $('panelMerge').hidden = !isMerge;
    $('tabBtnContract').classList.toggle('on', isContract);
    $('tabBtnInvoice').classList.toggle('on', isInvoice);
    $('tabBtnMerge').classList.toggle('on', isMerge);
    $('tabBtnContract').setAttribute('aria-selected', String(isContract));
    $('tabBtnInvoice').setAttribute('aria-selected', String(isInvoice));
    $('tabBtnMerge').setAttribute('aria-selected', String(isMerge));
    document.body.classList.toggle('frame-mode', isInvoice || isMerge);
    if (isInvoice) {
      setInvoiceSubTab(currentInvoiceSubTab, syncHash);
    } else if (isMerge) {
      document.title = 'Phần mềm của Cún iu – Gộp file Excel';
      if (syncHash && window.location.hash !== '#gop-file-excel') {
        history.replaceState(null, '', '#gop-file-excel');
      }
    } else {
      document.title = 'Phần mềm của Cún iu';
      if (syncHash && window.location.hash !== '#lam-hop-dong') {
        history.replaceState(null, '', '#lam-hop-dong');
      }
    }
  }
  function syncFromHash() {
    var h = window.location.hash;
    if (h === '#check-hoa-don-ban-ra') {
      currentInvoiceSubTab = 'sales';
      setMainTab('invoice', false);
    } else if (h === '#check-hoa-don' || h === '#check-hoa-don-mua-vao') {
      currentInvoiceSubTab = 'purchase';
      setMainTab('invoice', false);
    } else if (h === '#gop-file-excel') {
      setMainTab('merge', false);
    } else {
      setMainTab('contract', false);
    }
  }
  $('tabBtnContract').onclick = function () { setMainTab('contract', true); track('he_thong', 'chuyen_tab', 'ok', 'hop_dong'); };
  $('tabBtnInvoice').onclick = function () { setMainTab('invoice', true); track('he_thong', 'chuyen_tab', 'ok', currentInvoiceSubTab === 'sales' ? 'hd_ban_ra' : 'hd_mua_vao'); };
  $('tabBtnMerge').onclick = function () { setMainTab('merge', true); track('he_thong', 'chuyen_tab', 'ok', 'gop_excel'); };
  $('subTabPurchase').onclick = function () { setInvoiceSubTab('purchase', true); track('he_thong', 'chuyen_tab', 'ok', 'hd_mua_vao'); };
  $('subTabSales').onclick = function () { setInvoiceSubTab('sales', true); track('he_thong', 'chuyen_tab', 'ok', 'hd_ban_ra'); };
  window.addEventListener('hashchange', syncFromHash);
  syncFromHash();

  resetDefaults();
  initAuth();
})();
