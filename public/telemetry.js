(function () {
  var STORAGE_KEY = 'cun_client_id';
  var MAX_ERRORS_PER_LOAD = 5;
  var errorCount = 0;

  function getClientId() {
    try {
      var id = localStorage.getItem(STORAGE_KEY);
      if (id) return id;
      id = 'c_' + Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
      localStorage.setItem(STORAGE_KEY, id);
      return id;
    } catch (e) {
      return 'c_ephemeral';
    }
  }

  function inferFeature() {
    var p = String(window.location.pathname || '').toLowerCase();
    if (p.indexOf('check-hoa-don-ban-ra') !== -1) return 'hd_ban_ra';
    if (p.indexOf('check-hoa-don') !== -1) return 'hd_mua_vao';
    if (p.indexOf('gop-file-excel') !== -1) return 'gop_excel';
    return 'he_thong';
  }

  function track(feature, action, status, detail, durationMs) {
    try {
      var body = JSON.stringify({
        feature: feature || inferFeature(),
        action: String(action || 'khac').slice(0, 50),
        status: status === 'error' ? 'error' : 'ok',
        detail: String(detail || '').slice(0, 500),
        durationMs: typeof durationMs === 'number' && isFinite(durationMs) ? Math.max(0, Math.round(durationMs)) : '',
        clientId: getClientId(),
      });
      fetch('/api/log', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        keepalive: true,
        body: body,
      }).catch(function () {});
    } catch (e) {
      // Không để lỗi log ảnh hưởng thao tác người dùng
    }
  }

  window.addEventListener('error', function (ev) {
    if (errorCount >= MAX_ERRORS_PER_LOAD) return;
    errorCount++;
    var msg = (ev && ev.message) ? ev.message : 'Lỗi JavaScript không xác định';
    var loc = (ev && ev.filename) ? (' @ ' + ev.filename.split('/').pop() + ':' + (ev.lineno || 0)) : '';
    track(inferFeature(), 'loi_js', 'error', msg + loc);
  });

  window.addEventListener('unhandledrejection', function (ev) {
    if (errorCount >= MAX_ERRORS_PER_LOAD) return;
    errorCount++;
    var r = ev && ev.reason;
    var msg = r && r.message ? r.message : String(r || 'Promise rejection');
    track(inferFeature(), 'loi_js', 'error', msg);
  });

  window.CunTelemetry = {
    getClientId: getClientId,
    track: track,
  };
})();
