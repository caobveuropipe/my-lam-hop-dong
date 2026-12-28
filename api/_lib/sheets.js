const DEFAULT_DAILY_LIMIT = 18;
const DEFAULT_USER_DAILY_LIMIT = 5;
const DEFAULT_MAX_RPM = 5;

const localQuota = {
  dateKey: '',
  minuteKey: '',
  globalDay: 0,
  globalMin: 0,
  usersDay: new Map(),
  exhaustedDateKey: '',
};

function _resetLocalQuota() {
  localQuota.dateKey = '';
  localQuota.minuteKey = '';
  localQuota.globalDay = 0;
  localQuota.globalMin = 0;
  localQuota.usersDay = new Map();
  localQuota.exhaustedDateKey = '';
}

function parseNonNegInt(val, fallback) {
  if (val === undefined || val === null || String(val).trim() === '') return fallback;
  const n = Number(String(val).trim());
  if (!Number.isFinite(n)) return fallback;
  return Math.max(0, Math.floor(n));
}

function getQuotaLimits() {
  return {
    globalLimit: parseNonNegInt(process.env.GEMINI_DAILY_LIMIT, DEFAULT_DAILY_LIMIT),
    userLimit: parseNonNegInt(process.env.GEMINI_USER_DAILY_LIMIT, DEFAULT_USER_DAILY_LIMIT),
    minuteLimit: parseNonNegInt(process.env.GEMINI_MAX_RPM, DEFAULT_MAX_RPM),
  };
}

function ptDateKey(now = new Date()) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Los_Angeles',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
}

function ptMinuteKey(now = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Los_Angeles',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(now);
  const get = t => (parts.find(p => p.type === t) || {}).value || '00';
  const hour = get('hour') === '24' ? '00' : get('hour');
  return `${get('year')}-${get('month')}-${get('day')} ${hour}:${get('minute')}`;
}

function ensureLocalWindow(dateKey, minuteKey) {
  if (localQuota.dateKey !== dateKey) {
    localQuota.dateKey = dateKey;
    localQuota.globalDay = 0;
    localQuota.usersDay = new Map();
  }
  if (localQuota.minuteKey !== minuteKey) {
    localQuota.minuteKey = minuteKey;
    localQuota.globalMin = 0;
  }
}

function markLocalQuotaExhausted() {
  localQuota.exhaustedDateKey = ptDateKey();
}

function friendlyQuotaMessage(res) {
  const gUsed = res.globalUsed != null ? res.globalUsed : 0;
  const gLim = res.globalLimit != null ? res.globalLimit : 0;
  const uUsed = res.userUsed != null ? res.userUsed : 0;
  const uLim = res.userLimit != null ? res.userLimit : 0;
  switch (res.reason) {
    case 'locked':
      return 'Chức năng đọc AI đang tạm khóa bởi quản trị viên.';
    case 'upstream_429':
      return 'Gemini đã chạm giới hạn gói miễn phí hôm nay. Vui lòng thử lại vào ngày mai.';
    case 'global_daily':
      return `Đã dùng hết hạn mức đọc AI miễn phí toàn hệ thống hôm nay (${gUsed}/${gLim} lượt). Hệ thống tự khóa để tránh vượt tier free.`;
    case 'user_daily':
      return `Bạn đã dùng hết hạn mức đọc AI hôm nay (${uUsed}/${uLim} lượt/người). Vui lòng nhập tay hoặc thử lại vào ngày mai.`;
    case 'rpm':
      return 'Hệ thống đang bận do có nhiều lượt đọc AI cùng lúc. Vui lòng chờ 1 phút rồi thử lại.';
    default:
      return 'Đã đạt giới hạn sử dụng đọc AI miễn phí.';
  }
}

async function postWebhook(payload, timeoutMs = 8000) {
  const url = (process.env.LOG_WEBHOOK_URL || '').trim();
  if (!url) return null;
  const secret = (process.env.LOG_WEBHOOK_SECRET || '').trim();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const resp = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...payload, secret }),
      redirect: 'follow',
      signal: controller.signal,
    });
    const text = await resp.text();
    if (!resp.ok) {
      throw new Error(`Webhook HTTP ${resp.status}`);
    }
    return JSON.parse(text);
  } finally {
    clearTimeout(timer);
  }
}

function sanitizeText(val, maxLen) {
  return String(val == null ? '' : val).replace(/[\r\n]+/g, ' ').trim().slice(0, maxLen);
}

async function sendSheetLog(entry) {
  const url = (process.env.LOG_WEBHOOK_URL || '').trim();
  if (!url) return { ok: false, skipped: true };

  const cleanEntry = {
    email: sanitizeText(entry.email, 160),
    name: sanitizeText(entry.name, 120),
    feature: sanitizeText(entry.feature || 'he_thong', 40),
    action: sanitizeText(entry.action || 'khac', 50),
    status: entry.status === 'error' ? 'error' : 'ok',
    detail: sanitizeText(entry.detail, 500),
    durationMs: entry.durationMs !== '' && entry.durationMs != null && Number.isFinite(Number(entry.durationMs))
      ? Math.max(0, Math.round(Number(entry.durationMs)))
      : '',
    clientId: sanitizeText(entry.clientId, 64),
  };

  try {
    const data = await postWebhook({ action: 'log', entry: cleanEntry }, 5000);
    return data || { ok: false };
  } catch {
    return { ok: false, error: 'log_failed' };
  }
}

async function checkAndConsumeGeminiQuota({ email }) {
  const { globalLimit, userLimit, minuteLimit } = getQuotaLimits();
  const userKey = String(email || 'anonymous').trim().toLowerCase() || 'anonymous';
  const dateKey = ptDateKey();
  const minuteKey = ptMinuteKey();

  if (globalLimit === 0) {
    return {
      allowed: false,
      statusCode: 429,
      reason: 'locked',
      message: friendlyQuotaMessage({ reason: 'locked' }),
      globalUsed: 0,
      globalLimit: 0,
      userUsed: 0,
      userLimit,
    };
  }

  ensureLocalWindow(dateKey, minuteKey);
  if (localQuota.exhaustedDateKey === dateKey) {
    return {
      allowed: false,
      statusCode: 429,
      reason: 'upstream_429',
      message: friendlyQuotaMessage({ reason: 'upstream_429' }),
      globalUsed: localQuota.globalDay,
      globalLimit,
      userUsed: localQuota.usersDay.get(userKey) || 0,
      userLimit,
    };
  }

  const webhookUrl = (process.env.LOG_WEBHOOK_URL || '').trim();
  if (webhookUrl) {
    try {
      const res = await postWebhook(
        {
          action: 'quota_check',
          email: userKey,
          dateKey,
          minuteKey,
          globalLimit,
          userLimit,
          minuteLimit,
        },
        7000
      );
      if (!res || typeof res.allowed !== 'boolean') {
        throw new Error('Invalid quota webhook response');
      }
      if (!res.allowed) {
        return {
          allowed: false,
          statusCode: 429,
          reason: res.reason || 'global_daily',
          message: friendlyQuotaMessage({
            reason: res.reason || 'global_daily',
            globalUsed: res.globalUsed,
            globalLimit,
            userUsed: res.userUsed,
            userLimit,
          }),
          globalUsed: res.globalUsed,
          globalLimit,
          userUsed: res.userUsed,
          userLimit,
        };
      }
      return {
        allowed: true,
        globalUsed: res.globalUsed,
        globalLimit,
        userUsed: res.userUsed,
        userLimit,
      };
    } catch {
      const failClosed = process.env.GEMINI_QUOTA_FAIL_CLOSED !== 'false';
      if (failClosed) {
        return {
          allowed: false,
          statusCode: 503,
          reason: 'quota_unavailable',
          message: 'Không kiểm tra được hạn mức miễn phí Gemini (Google Sheets tạm lỗi). Đã tạm khóa gọi AI để tránh vượt hạn mức.',
          globalUsed: 0,
          globalLimit,
          userUsed: 0,
          userLimit,
        };
      }
    }
  }

  // Fallback in-memory counter (dùng khi chưa cấu hình LOG_WEBHOOK_URL hoặc tắt fail-closed)
  const userUsed = localQuota.usersDay.get(userKey) || 0;
  if (localQuota.globalDay >= globalLimit) {
    return {
      allowed: false,
      statusCode: 429,
      reason: 'global_daily',
      message: friendlyQuotaMessage({
        reason: 'global_daily',
        globalUsed: localQuota.globalDay,
        globalLimit,
        userUsed,
        userLimit,
      }),
      globalUsed: localQuota.globalDay,
      globalLimit,
      userUsed,
      userLimit,
    };
  }
  if (userLimit > 0 && userUsed >= userLimit) {
    return {
      allowed: false,
      statusCode: 429,
      reason: 'user_daily',
      message: friendlyQuotaMessage({
        reason: 'user_daily',
        globalUsed: localQuota.globalDay,
        globalLimit,
        userUsed,
        userLimit,
      }),
      globalUsed: localQuota.globalDay,
      globalLimit,
      userUsed,
      userLimit,
    };
  }
  if (minuteLimit > 0 && localQuota.globalMin >= minuteLimit) {
    return {
      allowed: false,
      statusCode: 429,
      reason: 'rpm',
      message: friendlyQuotaMessage({
        reason: 'rpm',
        globalUsed: localQuota.globalDay,
        globalLimit,
        userUsed,
        userLimit,
      }),
      globalUsed: localQuota.globalDay,
      globalLimit,
      userUsed,
      userLimit,
    };
  }

  localQuota.globalDay += 1;
  localQuota.globalMin += 1;
  const nextUserUsed = userUsed + 1;
  localQuota.usersDay.set(userKey, nextUserUsed);

  return {
    allowed: true,
    globalUsed: localQuota.globalDay,
    globalLimit,
    userUsed: nextUserUsed,
    userLimit,
  };
}

async function getGeminiQuotaStatus({ email }) {
  const { globalLimit, userLimit } = getQuotaLimits();
  const userKey = String(email || 'anonymous').trim().toLowerCase() || 'anonymous';
  const dateKey = ptDateKey();
  const webhookUrl = (process.env.LOG_WEBHOOK_URL || '').trim();

  if (webhookUrl) {
    try {
      const res = await postWebhook(
        {
          action: 'quota_status',
          email: userKey,
          dateKey,
          globalLimit,
          userLimit,
        },
        5000
      );
      if (res && typeof res.globalUsed === 'number') {
        return {
          globalUsed: res.globalUsed,
          globalLimit,
          userUsed: typeof res.userUsed === 'number' ? res.userUsed : 0,
          userLimit,
        };
      }
      return null;
    } catch {
      return null;
    }
  }

  ensureLocalWindow(dateKey, ptMinuteKey());
  return {
    globalUsed: localQuota.globalDay,
    globalLimit,
    userUsed: localQuota.usersDay.get(userKey) || 0,
    userLimit,
  };
}

module.exports = {
  parseNonNegInt,
  getQuotaLimits,
  ptDateKey,
  ptMinuteKey,
  sendSheetLog,
  checkAndConsumeGeminiQuota,
  getGeminiQuotaStatus,
  markLocalQuotaExhausted,
  _resetLocalQuota,
};
