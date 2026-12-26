/**
 * Host half of dsh-usage-cost:
 *   - /dsh-usage-cost/overview  account balance (new icon UI ignores legacy limits)
 *   - /dsh-usage-cost/prefs     global + per-session display preferences
 *   - /dsh-usage-cost/fx        USD→CNY reference rate
 * Rendering stays in client.js. All routes require DSH's signed browser cookie.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const inject = ['webServer', 'connection'];

const DSH_HOME = process.env.DSH_HOME || path.join(os.homedir(), '.dsh');

function sendJson(res, status, value) {
  try {
    const body = Buffer.from(JSON.stringify(value), 'utf8');
    // DSH 0.2.0-rc.2 的 gzip 中间件：带 Content-Length 且小于 1024 字节的响应在客户端接受 gzip 时会挂起；
    // 不主动写 Content-Length，让响应走压缩/分块路径（实测小响应可正常返回）。
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(body);
  } catch {}
}

function readJson(req, limit = 16 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > limit) { reject(new Error('request body too large')); req.destroy(); return; }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (chunks.length === 0) { resolve({}); return; }
      try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))); } catch { reject(new Error('invalid JSON')); }
    });
    req.on('error', reject);
  });
}

const PREFS_PATH = path.join(DSH_HOME, 'dsh-usage-cost-prefs.json');
const MEMORY_DIR = path.join(DSH_HOME, 'dsh-usage-cost-memory');
const fullSessionCache = new Map();
const memoryCache = new Map();
const memoryIndexCache = new Map();
const DEFAULT_PREFS = {
  messageInnerMin: 0.25, messageInnerCap: 5,
  messageOuterMin: 1, messageOuterCap: 100,
  messageLabelMode: 'range', messageAmountMode: 'usage',
  totalInnerMin: 0.25, totalInnerCap: 100,
  totalOuterMin: 1, totalOuterCap: 100,
  totalLabelMode: 'range', totalAmountMode: 'usage',
  gaugeInnerMin: 1, gaugeInnerCap: null,
  gaugeOuterMin: 1, gaugeOuterCap: null,
  messageInnerOrange: 10, messageInnerRed: 15, messageOuterOrange: 5, messageOuterRed: 2,
  messageInnerFixed: null, messageOuterFixed: null, messageOverLabelMode: 'keepValue',
  totalInnerFixed: null, totalOuterFixed: null, totalOverLabelMode: 'keepValue',
  gaugeInnerFixed: null, gaugeOuterFixed: null, gaugeOverLabelMode: 'keepValue',
  totalInnerOrange: 10, totalInnerRed: 15, totalOuterOrange: 5, totalOuterRed: 2,
  gaugeInnerOrange: 10, gaugeInnerRed: 15, gaugeOuterOrange: 5, gaugeOuterRed: 2,
  period: 'all', currency: 'CNY',
};
const KIND_FIELDS = {
  message: ['messageInnerMin', 'messageInnerCap', 'messageOuterMin', 'messageOuterCap', 'messageInnerFixed', 'messageOuterFixed', 'messageLabelMode', 'messageAmountMode', 'messageOverLabelMode', 'messageInnerOrange', 'messageInnerRed', 'messageOuterOrange', 'messageOuterRed'],
  total: ['totalInnerMin', 'totalInnerCap', 'totalOuterMin', 'totalOuterCap', 'totalInnerFixed', 'totalOuterFixed', 'totalLabelMode', 'totalAmountMode', 'period', 'totalOverLabelMode', 'totalInnerOrange', 'totalInnerRed', 'totalOuterOrange', 'totalOuterRed'],
  gauge: ['gaugeInnerMin', 'gaugeInnerCap', 'gaugeOuterMin', 'gaugeOuterCap', 'gaugeInnerFixed', 'gaugeOuterFixed', 'gaugeOverLabelMode', 'gaugeInnerOrange', 'gaugeInnerRed', 'gaugeOuterOrange', 'gaugeOuterRed'],
};
const OVER_LABEL_MODES = new Set(['keepRange', 'keepValue', 'rangePlusExcess']);
const LABEL_MODES = new Set(['range', 'value', 'snapshot', 'combo']);
const AMOUNT_MODES = new Set([
  'usage', 'totalUsage', 'totalBalance', 'balance',
  'usage/totalUsage', 'usage/balance', 'totalUsage/balance',
]);

// 内圈最小量程只接受 0.25、0.5 或 ≥1 的整数；外圈最小量程只接受 1、5、10、15…（1 或 5 的倍数）。
// 最大量程没有上限（用户可自由设置），但必须不小于最小值。
function innerMinimum(v) {
  const n = Number(v);
  if (!Number.isFinite(n)) return undefined;
  if (Math.abs(n - 0.25) < 1e-9) return 0.25;
  if (Math.abs(n - 0.5) < 1e-9) return 0.5;
  if (n >= 1 && Math.abs(n - Math.round(n)) < 1e-9) return Math.round(n);
  return undefined;
}

function outerMinimum(v) {
  const n = Number(v);
  if (!Number.isFinite(n)) return undefined;
  if (Math.abs(n - 1) < 1e-9) return 1;
  if (n >= 5 && Math.abs(n / 5 - Math.round(n / 5)) < 1e-9) return Math.round(n);
  return undefined;
}

function normalizePrefs(raw, base) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const b = base && typeof base === 'object' ? base : DEFAULT_PREFS;
  // 四个图标圈 + 用量页大表盘的最小/最大量程各自独立。旧版 messageMin/messageCap/totalMin/totalCap 不再使用；
  // 新字段缺失时用基线或默认值补全；null/空表示最大值无上限。消息内圈默认 0.25/5、总用量内圈 0.25/100、外圈 0.25/100，大表盘内圈/外圈默认无上限。
  const range = (minKey, capKey, ring, defMin, defCap) => {
    const readMin = ring === 'outer' ? outerMinimum : innerMinimum;
    const min = readMin(src[minKey]) ?? readMin(b[minKey]) ?? defMin;
    const capOf = (value) => {
      if (value === null || value === '' || value === 'inf' || value === Infinity) return null;
      if (value === undefined) return undefined;
      const n = Number(value);
      return Number.isFinite(n) && n >= min ? n : undefined;
    };
    const baseCap = capOf(b[capKey]);
    let cap;
    if (Object.prototype.hasOwnProperty.call(src, capKey)) {
      const srcCap = capOf(src[capKey]);
      cap = srcCap !== undefined ? srcCap : (baseCap !== undefined ? baseCap : defCap);
    } else {
      cap = baseCap !== undefined ? baseCap : defCap;
    }
    if (cap !== null && cap !== undefined && cap < min) cap = defCap !== null ? Math.max(defCap, min) : null;
    return { min, cap: cap === undefined ? null : cap };
  };
  const messageInner = range('messageInnerMin', 'messageInnerCap', 'inner', 0.25, 5);
  const messageOuter = range('messageOuterMin', 'messageOuterCap', 'outer', 1, 100);
  const totalInner = range('totalInnerMin', 'totalInnerCap', 'inner', 0.25, 100);
  const totalOuter = range('totalOuterMin', 'totalOuterCap', 'outer', 1, 100);
  const gaugeInner = range('gaugeInnerMin', 'gaugeInnerCap', 'outer', 1, null);
  const gaugeOuter = range('gaugeOuterMin', 'gaugeOuterCap', 'outer', 1, null);
  const threshold = (key, def) => {
    const input = src[key] !== undefined ? src[key] : b[key];
    if (input === null || input === '' || input === undefined) return def;
    const n = Number(input);
    return Number.isFinite(n) && n >= 0 ? n : def;
  };
  const toneThresholds = (prefix) => {
    let innerOrange = threshold(prefix + 'InnerOrange', 10);
    let innerRed = threshold(prefix + 'InnerRed', 15);
    if (!(innerRed > innerOrange)) { innerOrange = 10; innerRed = 15; }
    let outerOrange = threshold(prefix + 'OuterOrange', 5);
    let outerRed = threshold(prefix + 'OuterRed', 2);
    if (!(outerOrange > outerRed)) { outerOrange = 5; outerRed = 2; }
    return { innerOrange, innerRed, outerOrange, outerRed };
  };
  const messageTone = toneThresholds('message');
  const totalTone = toneThresholds('total');
  const gaugeTone = toneThresholds('gauge');
  const fixedOf = (input, min) => {
    if (input === null || input === '') return null;
    if (input === undefined) return undefined;
    const n = Number(input);
    return Number.isFinite(n) && n >= min ? n : undefined;
  };
  const readFixed = (key, min) => {
    if (Object.prototype.hasOwnProperty.call(src, key)) {
      const value = fixedOf(src[key], min);
      if (value !== undefined) return value;
    }
    const baseValue = fixedOf(b[key], min);
    return baseValue !== undefined ? baseValue : null;
  };
  const messageInnerFixed = readFixed('messageInnerFixed', messageInner.min);
  const messageOuterFixed = readFixed('messageOuterFixed', messageOuter.min);
  const totalInnerFixed = readFixed('totalInnerFixed', totalInner.min);
  const totalOuterFixed = readFixed('totalOuterFixed', totalOuter.min);
  const gaugeInnerFixed = readFixed('gaugeInnerFixed', gaugeInner.min);
  const gaugeOuterFixed = readFixed('gaugeOuterFixed', gaugeOuter.min);
  const overMode = (key) => OVER_LABEL_MODES.has(src[key]) ? src[key] : (OVER_LABEL_MODES.has(b[key]) ? b[key] : 'keepValue');
  const legacyLabel = LABEL_MODES.has(src.labelMode) ? src.labelMode : undefined;
  const legacyAmount = AMOUNT_MODES.has(src.amountMode) ? src.amountMode : undefined;
  const label = (key) => LABEL_MODES.has(src[key]) ? src[key] : (legacyLabel || b[key]);
  const amount = (key) => AMOUNT_MODES.has(src[key]) ? src[key] : (legacyAmount || b[key]);
  return {
    messageInnerMin: messageInner.min, messageInnerCap: messageInner.cap,
    messageOuterMin: messageOuter.min, messageOuterCap: messageOuter.cap,
    messageLabelMode: label('messageLabelMode'), messageAmountMode: amount('messageAmountMode'),
    totalInnerMin: totalInner.min, totalInnerCap: totalInner.cap,
    totalOuterMin: totalOuter.min, totalOuterCap: totalOuter.cap,
    totalLabelMode: label('totalLabelMode') === 'snapshot' ? 'value' : label('totalLabelMode'), totalAmountMode: amount('totalAmountMode'),
    gaugeInnerMin: gaugeInner.min, gaugeInnerCap: gaugeInner.cap,
    gaugeOuterMin: gaugeOuter.min, gaugeOuterCap: gaugeOuter.cap,
    messageInnerFixed: messageInnerFixed, messageOuterFixed: messageOuterFixed, messageOverLabelMode: overMode('messageOverLabelMode'),
    totalInnerFixed: totalInnerFixed, totalOuterFixed: totalOuterFixed, totalOverLabelMode: overMode('totalOverLabelMode'),
    gaugeInnerFixed: gaugeInnerFixed, gaugeOuterFixed: gaugeOuterFixed, gaugeOverLabelMode: overMode('gaugeOverLabelMode'),
    messageInnerOrange: messageTone.innerOrange, messageInnerRed: messageTone.innerRed,
    messageOuterOrange: messageTone.outerOrange, messageOuterRed: messageTone.outerRed,
    totalInnerOrange: totalTone.innerOrange, totalInnerRed: totalTone.innerRed,
    totalOuterOrange: totalTone.outerOrange, totalOuterRed: totalTone.outerRed,
    gaugeInnerOrange: gaugeTone.innerOrange, gaugeInnerRed: gaugeTone.innerRed,
    gaugeOuterOrange: gaugeTone.outerOrange, gaugeOuterRed: gaugeTone.outerRed,
    period: src.period === 'all' ? 'all' : src.period === 'month' ? 'month' : src.period === 'week' ? 'week' : src.period === 'day' ? 'day' : b.period,
    currency: src.currency === 'USD' ? 'USD' : src.currency === 'CNY' ? 'CNY' : (b.currency || 'CNY'),
  };
}

function emptyPrefsFile() {
  return { version: 2, global: { ...DEFAULT_PREFS }, sessions: {}, knownSessions: [] };
}

function loadPrefsFile() {
  try {
    const raw = JSON.parse(fs.readFileSync(PREFS_PATH, 'utf8'));
    const out = emptyPrefsFile();
    out.global = normalizePrefs(raw && raw.global, DEFAULT_PREFS);
    if (raw && raw.sessions && typeof raw.sessions === 'object') {
      for (const [id, value] of Object.entries(raw.sessions)) {
        if (typeof id === 'string' && id) out.sessions[id] = normalizePrefs(value, out.global);
      }
    }
    if (Array.isArray(raw && raw.knownSessions)) {
      out.knownSessions = [...new Set(raw.knownSessions.filter((x) => typeof x === 'string' && x))];
    }
    // 1.7.0 迁移：旧版用量页大表盘默认最大值 100、内圈最小值 0.25 改为无上限/1；
    // 文件版本号保证只做一次，之后用户主动设置的有限最大量程仍会保留。
    if (!raw || raw.version !== 2) {
      const migrateScope = (scope) => {
        if (!scope) return;
        if (scope.gaugeInnerCap === 100) scope.gaugeInnerCap = null;
        if (scope.gaugeOuterCap === 100) scope.gaugeOuterCap = null;
        if (scope.gaugeInnerMin === 0.25) scope.gaugeInnerMin = 1;
      };
      migrateScope(out.global);
      for (const scope of Object.values(out.sessions)) migrateScope(scope);
      out.version = 2;
      savePrefsFile(out);
    }
    return out;
  } catch {
    return emptyPrefsFile();
  }
}

function savePrefsFile(file) {
  try {
    fs.mkdirSync(DSH_HOME, { recursive: true });
    fs.writeFileSync(PREFS_PATH, JSON.stringify(file, null, 2), { mode: 0o600 });
    return true;
  } catch (err) {
    console.warn('[dsh-usage-cost] cannot save prefs:', err && err.message);
    return false;
  }
}

function prefsFor(file, sessionId) {
  let session = file.sessions[sessionId] ? { ...file.sessions[sessionId] } : null;
  const effective = normalizePrefs(session || file.global, file.global);
  effective.currency = file.global.currency === 'USD' ? 'USD' : 'CNY';
  return { session, effective };
}

function prefsResponse(file, sessionId) {
  const p = prefsFor(file, sessionId);
  return {
    ok: true, sessionId: sessionId || null,
    global: file.global, session: p.session, effective: p.effective,
    knownSessions: file.knownSessions.length,
  };
}

function parseSessionId(value) {
  return typeof value === 'string' && value && value.length <= 256 ? value : '';
}

const FX_TTL = 12 * 3600 * 1000;
let fxCache = { value: null, at: 0, promise: null };

function fxParse(json, kind) {
  try {
    if (kind === 'frankfurter') return Number(json && json.rates && json.rates.CNY);
    if (kind === 'erapi') return Number(json && json.rates && json.rates.CNY);
    if (kind === 'fawaz') return Number(json && json.usd && json.usd.cny);
  } catch {}
  return NaN;
}

function fetchJson(url) {
  return fetch(url, { headers: { 'User-Agent': 'dsh-usage-cost/1.0' }, signal: AbortSignal.timeout(8000) }).then((r) => {
    if (!r.ok) throw new Error('HTTP ' + r.status);
    return r.json();
  });
}

/** USD→CNY reference rate. Free public APIs are daily, not tick-by-tick. */
async function usdCnyRate() {
  if (fxCache.value && Date.now() - fxCache.at < FX_TTL) return fxCache.value;
  if (fxCache.promise) return fxCache.promise;
  const sources = [
    ['frankfurter', 'https://api.frankfurter.dev/v1/latest?base=USD&symbols=CNY', 'frankfurter'],
    ['open.er-api', 'https://open.er-api.com/v6/latest/USD', 'erapi'],
    ['fawazahmed', 'https://cdn.jsdelivr.net/npm/@fawazahmed0/currency-api@latest/v1/currencies/usd.json', 'fawaz'],
  ];
  fxCache.promise = (async () => {
    const errors = [];
    for (const [name, url, kind] of sources) {
      try {
        const rate = fxParse(await fetchJson(url), kind);
        if (Number.isFinite(rate) && rate > 0) return { usdCny: rate, source: name, updatedAt: Date.now() };
        errors.push(name + '：汇率字段无效');
      } catch (err) {
        errors.push(name + '：' + String((err && err.message) || err));
      }
    }
    if (fxCache.value) return { ...fxCache.value, stale: true, error: errors.join('；') };
    return { usdCny: 7.2, source: 'fallback', updatedAt: Date.now(), stale: true, error: errors.join('；') };
  })();
  try {
    const result = await fxCache.promise;
    fxCache.value = result;
    fxCache.at = Date.now();
    return result;
  } finally {
    fxCache.promise = null;
  }
}

export function apply(ctx) {
  const webServer = ctx.webServer;
  const connection = ctx.connection;
  let sessionQuery = null;
  let projectionCache = null;
  try { sessionQuery = ctx.get ? ctx.get('sessionQuery') : null; projectionCache = ctx.get ? ctx.get('sessionProjectionCache') : null; } catch { sessionQuery = null; projectionCache = null; }
  let credentials;
  try { credentials = ctx.get ? ctx.get('credentials') : undefined; } catch { credentials = undefined; }

  const balanceCache = { value: null, at: 0, key: '' };

  async function resolveApiKey() {
    try {
      if (credentials && typeof credentials.resolve === 'function') {
        const hit = await credentials.resolve('DEEPSEEK_API_KEY');
        if (hit && hit.value) return String(hit.value);
        if (typeof hit === 'string' && hit) return hit;
      }
    } catch {}
    try {
      if (process.env.DEEPSEEK_API_KEY) return process.env.DEEPSEEK_API_KEY;
    } catch {}
    return '';
  }

  /** DSH account-login balance (deepseekAccount service), used when there is no API key. */
  async function accountBalance() {
    let account = null;
    try { account = typeof ctx.get === 'function' ? ctx.get('deepseekAccount') : null; } catch { account = null; }
    if (!account || typeof account.getBalance !== 'function') return { value: null, diag: '当前 DSH 没有账号余额服务' };
    let timer;
    try {
      const timeout = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('账号余额接口超时')), 6000); });
      const result = await Promise.race([account.getBalance({
        version: String(process.env.DSH_CLIENT_VERSION || process.env.DSH_VERSION || '') || 'unknown',
        locale: String(process.env.DSH_LOCALE || '') || 'zh_CN',
        timezoneOffsetSeconds: -new Date().getTimezoneOffset() * 60,
      }), timeout]);
      if (!result) return { value: null, diag: '未登录 DeepSeek 账号（没有账号凭据）' };
      if (result.status !== 'ready') return { value: null, diag: '账号余额接口未就绪（' + String(result.status || 'unknown') + '）' };
      const norm = Array.isArray(result.value) ? result.value : [];
      const bonus = Array.isArray(result.bonusWallets) ? result.bonusWallets : [];
      const usable = (w) => w && Number.isFinite(Number(w.balance));
      const all = [...norm, ...bonus].filter(usable);
      if (all.length === 0) return { value: null, diag: '账号没有余额钱包' };
      const curOf = (w) => String((w && w.currency) || 'CNY').toUpperCase();
      const nonzero = all.filter((w) => Number(w.balance) > 0);
      const pick = nonzero.find((w) => curOf(w) === 'CNY') || nonzero[0]
        || all.find((w) => curOf(w) === 'CNY') || all[0];
      const currency = curOf(pick);
      const sumOf = (list) => list.filter((w) => usable(w) && curOf(w) === currency)
        .reduce((sum, w) => sum + Number(w.balance), 0);
      const toppedUp = sumOf(norm);
      const granted = sumOf(bonus);
      return {
        value: {
          ok: true, source: 'deepseek-account', currency,
          total: Number((toppedUp + granted).toFixed(6)),
          toppedUp: Number(toppedUp.toFixed(6)), granted: Number(granted.toFixed(6)),
          available: true, observedAt: Date.now(),
          note: '来自 DSH 账号登录态的余额接口',
        },
        diag: '',
      };
    } catch (err) {
      return { value: null, diag: '账号余额接口失败：' + String((err && err.message) || err).slice(0, 160) };
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  async function deepseekBalance() {
    const key = await resolveApiKey();
    if (!key) return null;
    const resp = await fetch('https://api.deepseek.com/user/balance', {
      headers: { Authorization: `Bearer ${key}` },
      signal: AbortSignal.timeout(10_000),
    });
    const text = await resp.text();
    if (!resp.ok) throw new Error(`余额接口失败（HTTP ${resp.status}）：${text.slice(0, 200)}`);
    let data;
    try { data = JSON.parse(text); } catch { throw new Error('余额接口响应不是 JSON'); }
    const infos = Array.isArray(data.balance_infos) ? data.balance_infos : [];
    const pick = infos.find((x) => x && x.currency === 'CNY') || infos[0];
    if (!pick) throw new Error('余额响应里没有 balance_infos');
    return {
      ok: true, source: 'deepseek-api', currency: pick.currency || 'CNY',
      total: Number(pick.total_balance), granted: Number(pick.granted_balance) || 0,
      toppedUp: Number(pick.topped_up_balance) || 0, available: data.is_available !== false,
      observedAt: Date.now(),
    };
  }

  async function balance() {
    const key = await resolveApiKey();
    const cacheKey = key ? key.slice(-8) : 'no-key';
    if (balanceCache.value && balanceCache.key === cacheKey && Date.now() - balanceCache.at < 25_000) return balanceCache.value;
    let value = null;
    const errors = [];
    try {
      value = await deepseekBalance();
    } catch (err) {
      errors.push('API key 余额接口：' + String((err && err.message) || err).slice(0, 160));
    }
    if (!value) {
      const account = await accountBalance();
      if (account.value) value = account.value;
      else if (account.diag) errors.push('账号余额接口：' + account.diag);
    }
    if (!value) {
      value = {
        ok: false,
        error: errors.length ? errors.join('；') : '未配置 DEEPSEEK_API_KEY，且 DSH 账号未登录或余额接口不可用',
      };
    }
    balanceCache.value = value; balanceCache.at = Date.now(); balanceCache.key = cacheKey;
    return value;
  }

  async function overview() {
    const bal = await balance();
    return { ok: true, balance: bal };
  }

  const isLocalHost = (req) => {
    try {
      let host = '';
      try { host = new URL('http://' + String(req.headers.host || '')).hostname; }
      catch { host = String(req.headers.host || '').split(':')[0]; }
      host = host.replace(/^\[|\]$/g, '');
      if (host === '127.0.0.1' || host === 'localhost' || host === '::1' || host === '0.0.0.0') return true;
      const local = new Set();
      for (const list of Object.values(os.networkInterfaces())) {
        for (const row of list || []) {
          if (row && row.address && (row.family === 'IPv4' || row.family === 4)) local.add(row.address);
        }
      }
      return local.has(host);
    } catch { return false; }
  };

  const guard = (req, res) => {
    if (!isLocalHost(req) || req.headers['sec-fetch-site'] === 'cross-site') { sendJson(res, 403, { ok: false, error: 'forbidden' }); return false; }
    let rejected = true;
    try {
      const verdict = typeof connection.requestRejection === 'function'
        ? connection.requestRejection(req)
        : ('rejection' in connection.admit(req) ? connection.admit(req).rejection : undefined);
      rejected = verdict !== undefined && verdict !== null && verdict !== false;
    } catch { rejected = true; }
    if (rejected) { sendJson(res, 401, { ok: false, error: 'unauthorized' }); return false; }
    return true;
  };

  ctx.effect(() => webServer.register({
    kind: 'exact', path: '/dsh-usage-cost/overview',
    handler: async (req, res) => {
      try {
        if (!guard(req, res)) return;
        if (req.method !== 'GET') { sendJson(res, 405, { ok: false, error: 'method not allowed' }); return; }
        sendJson(res, 200, await overview());
      } catch (err) {
        sendJson(res, 500, { ok: false, error: String((err && err.message) || err) });
      }
    },
  }));

  ctx.effect(() => webServer.register({
    kind: 'exact', path: '/dsh-usage-cost/balance',
    handler: async (req, res) => {
      try {
        if (!guard(req, res)) return;
        if (req.method !== 'GET') { sendJson(res, 405, { ok: false, error: 'method not allowed' }); return; }
        sendJson(res, 200, await balance());
      } catch (err) {
        sendJson(res, 500, { ok: false, error: String((err && err.message) || err) });
      }
    },
  }));

  ctx.effect(() => webServer.register({
    kind: 'exact', path: '/dsh-usage-cost/fx',
    handler: async (req, res) => {
      try {
        if (!guard(req, res)) return;
        if (req.method !== 'GET') { sendJson(res, 405, { ok: false, error: 'method not allowed' }); return; }
        sendJson(res, 200, { ok: true, ...(await usdCnyRate()) });
      } catch (err) {
        sendJson(res, 500, { ok: false, error: String((err && err.message) || err) });
      }
    },
  }));


  ctx.effect(() => webServer.register({
    kind: 'exact', path: '/dsh-usage-cost/prefs',
    handler: async (req, res) => {
      try {
        if (!guard(req, res)) return;
        if (req.method === 'GET') {
          const sessionId = parseSessionId(new URL(req.url || '/', 'http://localhost').searchParams.get('session'));
          const file = loadPrefsFile();
          if (sessionId && !file.knownSessions.includes(sessionId)) {
            file.knownSessions.push(sessionId);
            savePrefsFile(file);
          }
          sendJson(res, 200, prefsResponse(file, sessionId));
          return;
        }
        if (req.method !== 'POST') { sendJson(res, 405, { ok: false, error: 'method not allowed' }); return; }
        const body = await readJson(req);
        const sessionId = parseSessionId(body.sessionId);
        const scope = body.scope === 'all' ? 'all' : body.scope === 'global' ? 'global' : 'session';
        const file = loadPrefsFile();
        if (sessionId && !file.knownSessions.includes(sessionId)) file.knownSessions.push(sessionId);
        const kind = body.kind === 'message' || body.kind === 'total' || body.kind === 'gauge' ? body.kind : '';
        if (body.settings && (body.settings.currency === 'USD' || body.settings.currency === 'CNY')) {
          file.global.currency = body.settings.currency;
        }
        const applyKind = (base, merged) => {
          if (!kind) return merged;
          const next = { ...base };
          for (const field of KIND_FIELDS[kind]) next[field] = merged[field];
          return normalizePrefs(next, file.global);
        };
        if (scope === 'global') {
          const base = file.global;
          const merged = normalizePrefs(body.settings, base);
          file.global = kind ? applyKind(base, merged) : merged;
        } else if (scope === 'all') {
          const base = sessionId && file.sessions[sessionId] ? file.sessions[sessionId] : file.global;
          const merged = normalizePrefs(body.settings, base);
          const ids = new Set(file.knownSessions);
          if (sessionId) ids.add(sessionId);
          for (const id of ids) {
            const current = file.sessions[id] || file.global;
            file.sessions[id] = kind ? applyKind(current, merged) : { ...merged };
          }
        } else {
          if (!sessionId) { sendJson(res, 400, { ok: false, error: '缺少 sessionId' }); return; }
          const base = file.sessions[sessionId] || file.global;
          const merged = normalizePrefs(body.settings, base);
          file.sessions[sessionId] = kind ? applyKind(base, merged) : merged;
        }
        if (!savePrefsFile(file)) { sendJson(res, 500, { ok: false, error: '无法保存用量显示设置' }); return; }
        sendJson(res, 200, prefsResponse(file, sessionId));
      } catch (err) {
        sendJson(res, 400, { ok: false, error: String((err && err.message) || err) });
      }
    },
  }));





  const USAGE_PRICES = {
    flash: { hit: [0.02, 0.04], miss: [1, 2], out: [4, 8] },
    pro: { hit: [0.15, 0.3], miss: [4.5, 9], out: [13.5, 27] },
  };
  const USAGE_HOLIDAYS = new Set([
    '2026-01-01', '2026-01-02', '2026-01-03', '2026-02-15', '2026-02-16', '2026-02-17', '2026-02-18', '2026-02-19',
    '2026-02-20', '2026-02-21', '2026-02-22', '2026-02-23', '2026-04-04', '2026-04-05', '2026-04-06',
    '2026-05-01', '2026-05-02', '2026-05-03', '2026-05-04', '2026-05-05', '2026-06-19', '2026-06-20', '2026-06-21',
    '2026-09-25', '2026-09-26', '2026-09-27', '2026-10-01', '2026-10-02', '2026-10-03', '2026-10-04', '2026-10-05',
    '2026-10-06', '2026-10-07',
  ]);
  const BJ_OFFSET = 8 * 3600 * 1000;
  function usageNum(v) { const n = Number(v); return Number.isFinite(n) && n > 0 ? n : 0; }
  function usageDateKey(ms) { return new Date(ms + BJ_OFFSET).toISOString().slice(0, 10); }
  function usagePeak(ms) {
    const bj = new Date(ms + BJ_OFFSET);
    const dow = bj.getUTCDay();
    if (dow === 0 || dow === 6 || USAGE_HOLIDAYS.has(bj.toISOString().slice(0, 10))) return false;
    const h = bj.getUTCHours();
    return (h >= 9 && h < 12) || (h >= 14 && h < 18);
  }
  function usageDetail(usage, time, model) {
    const name = String(model || 'deepseek-flash');
    const p = /pro/i.test(name) ? USAGE_PRICES.pro : USAGE_PRICES.flash;
    const peak = usagePeak(time);
    const k = peak ? 1 : 0;
    const hit = usageNum(usage && usage.cacheReadTokens);
    const uncached = usage && usage.uncachedInputTokens !== undefined ? usageNum(usage.uncachedInputTokens) : usageNum(usage && usage.inputTokens);
    const miss = uncached + usageNum(usage && usage.cacheWriteTokens);
    const out = usageNum(usage && usage.outputTokens);
    const cost = (hit * p.hit[k] + miss * p.miss[k] + out * p.out[k]) / 1e6;
    return { cost, tokens: hit + miss + out, peak, model: name };
  }
  function usageMessages(events) {
    let model = 'deepseek-flash';
    let title = '';
    const messages = [];
    let currentTurn = null;
    const turnUserText = new Map();
    for (const ev of events || []) {
      if (ev.type === 'turn/start') {
        currentTurn = ev.data && ev.data.turn;
      } else if (ev.type === 'user/message') {
        const d = ev.data || {};
        if (d.source && d.source.kind === 'user' && d.role === 'user' && currentTurn != null) {
          const text = (d.content || []).filter((x) => x && x.type === 'text').map((x) => x.text || '').join('\n').trim();
          if (text) turnUserText.set(currentTurn, text);
        }
      }
      if (ev.type === 'request/header') {
        const m = ev.data && ev.data.header && ev.data.header.config && ev.data.header.config.model;
        if (m) model = String(m);
      } else if (ev.type === 'session/title') {
        if (ev.data && ev.data.title) title = String(ev.data.title);
      } else if (ev.type === 'assistant/message') {
        const time = Number(ev.time) || 0;
        const d = usageDetail(ev.data && ev.data.usage || {}, time, model);
        const turn = ev.data && ev.data.turn;
        const step = ev.data && ev.data.step;
        const nodeKey = Number.isFinite(turn) && Number.isFinite(step) ? ('14:assistant-step' + turn + ':' + step) : null;
        messages.push({
          id: ev.data && ev.data.message && ev.data.message.id || null,
          nodeKey, turn, step, time, cost: d.cost, tokens: d.tokens, model: d.model, peak: d.peak,
          userText: (turn != null && turnUserText.get(turn)) || '',
        });
      }
    }
    return { title, messages };
  }
  function memoryPath(id) { return path.join(MEMORY_DIR, encodeURIComponent(String(id)) + '.json'); }
  function readMemory(id) {
    try {
      const file = memoryPath(id);
      const st = fs.statSync(file);
      const cached = memoryCache.get(id);
      if (cached && cached.mtimeMs === st.mtimeMs) return cached.data;
      const data = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (data && data.version === 2 && Array.isArray(data.messages)) {
        memoryCache.set(id, { mtimeMs: st.mtimeMs, data });
        return data;
      }
    } catch (err) {}
    return null;
  }
  function indexPath(id) { return path.join(MEMORY_DIR, encodeURIComponent(String(id)) + '.index.json'); }
  function indexFromMemory(mem) {
    return {
      version: 1, at: mem.at || Date.now(), id: mem.id, title: mem.title || '未命名会话',
      createdAt: mem.createdAt || 0, cwd: mem.cwd || '',
      totalCost: Number(mem.totalCost) || 0, messageCount: Number(mem.messageCount) || 0,
      tokens: Number(mem.tokens) || 0, dailyTotals: mem.dailyTotals || {},
      messages: (mem.messages || []).slice(-100),
    };
  }
  function writeIndex(id, data) {
    try {
      fs.mkdirSync(MEMORY_DIR, { recursive: true });
      const file = indexPath(id);
      fs.writeFileSync(file, JSON.stringify(data), { mode: 0o600 });
      let mtimeMs = 0;
      try { mtimeMs = fs.statSync(file).mtimeMs; } catch (err) {}
      memoryIndexCache.set(id, { mtimeMs, data });
    } catch (err) {}
  }
  function readIndex(id) {
    try {
      const file = indexPath(id);
      const st = fs.statSync(file);
      const cached = memoryIndexCache.get(id);
      if (cached && cached.mtimeMs === st.mtimeMs) return cached.data;
      const data = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (data && data.version === 1 && Array.isArray(data.messages)) {
        memoryIndexCache.set(id, { mtimeMs: st.mtimeMs, data });
        return data;
      }
    } catch (err) {}
    return null;
  }
  async function readSessionIndex(record) {
    const id = record.header && record.header.id;
    if (!id) return null;
    if (!record.live) {
      const idx = readIndex(id);
      if (idx) return idx;
      const mem = readMemory(id);
      if (mem) {
        const idx2 = indexFromMemory(mem);
        writeIndex(id, idx2);
        return idx2;
      }
    }
    const usage = await readSessionUsage(record);
    if (!usage) return null;
    const idx = indexFromMemory(usage);
    writeIndex(id, idx);
    return idx;
  }
  function storeMemory(id, data) {
    try {
      fs.mkdirSync(MEMORY_DIR, { recursive: true });
      const file = memoryPath(id);
      fs.writeFileSync(file, JSON.stringify(data), { mode: 0o600 });
      let mtimeMs = 0;
      try { mtimeMs = fs.statSync(file).mtimeMs; } catch (err) {}
      memoryCache.set(id, { mtimeMs, data });
      writeIndex(id, indexFromMemory(data));
    } catch (err) {}
    return data;
  }
  function memoryFromUsage(usage) {
    const messages = usage.messages || [];
    const dailyTotals = {};
    let totalCost = 0;
    let tokens = 0;
    for (const m of messages) {
      const cost = Number(m.cost) || 0;
      totalCost += cost;
      tokens += Number(m.tokens) || 0;
      const key = usageDateKey(Number(m.time) || 0);
      dailyTotals[key] = (dailyTotals[key] || 0) + cost;
    }
    const allMessages = messages.slice().sort((a, b) => (Number(a.time) || 0) - (Number(b.time) || 0));
    return {
      version: 2, at: Date.now(), id: usage.id, title: usage.title || '未命名会话',
      createdAt: usage.createdAt || 0, cwd: usage.cwd || '',
      totalCost, messageCount: messages.length, tokens, dailyTotals, messages: allMessages,
    };
  }
  function sessionUsageFromMemory(mem) {
    return {
      id: mem.id, title: mem.title || '未命名会话', createdAt: mem.createdAt || 0, cwd: mem.cwd || '',
      messages: mem.messages || [], totalCost: Number(mem.totalCost) || 0,
      messageCount: Number(mem.messageCount) || 0, tokens: Number(mem.tokens) || 0,
      dailyTotals: mem.dailyTotals || null, fromMemory: true,
    };
  }
  function writeMemory(usage) {
    try {
      storeMemory(usage.id, memoryFromUsage(usage));
    } catch (err) {}
  }
  async function readSessionUsageExact(record) {
    const id = record.header && record.header.id;
    if (!id) return null;
    try {
      const read = await sessionQuery.readSession(id);
      const parsed = usageMessages(read.events);
      if (!parsed.messages.length) return null;
      return {
        id, title: parsed.title || '未命名会话',
        createdAt: read.session && read.session.createdAt || 0,
        cwd: read.session && read.session.cwd || '',
        messages: parsed.messages,
      };
    } catch (err) {
      return null;
    }
  }
  async function loadFullSession(record) {
    const id = record.header && record.header.id;
    if (!id) return null;
    if (!record.live) {
      const cached = fullSessionCache.get(id);
      if (cached && Date.now() - cached.at < 120000) return cached.data;
      const mem = readMemory(id);
      if (mem) {
        const data = sessionUsageFromMemory(mem);
        data.totalCount = data.messages.length;
        data.messageCount = data.messages.length;
        fullSessionCache.set(id, { at: Date.now(), data });
        return data;
      }
    }
    const exact = await readSessionUsageExact(record);
    if (!exact) return null;
    const data = { ...exact, totalCount: exact.messages.length, messageCount: exact.messages.length };
    if (!record.live) {
      fullSessionCache.set(id, { at: Date.now(), data });
      if (fullSessionCache.size > 12) fullSessionCache.delete(fullSessionCache.keys().next().value);
    }
    return data;
  }
  async function readSessionUsage(record) {
    const id = record.header && record.header.id;
    if (!id) return null;
    if (!record.live) {
      const mem = readMemory(id);
      if (mem) return sessionUsageFromMemory(mem);
    }
    const exact = await readSessionUsageExact(record);
    if (!exact) return null;
    const memory = memoryFromUsage(exact);
    storeMemory(exact.id, memory);
    return {
      ...exact, totalCost: memory.totalCost, messageCount: memory.messageCount,
      tokens: memory.tokens, dailyTotals: memory.dailyTotals,
    };
  }

  function estimateUsageCost(tokens, model) {
    if (!tokens) return 0;
    const p = /pro/i.test(String(model || 'deepseek-flash')) ? USAGE_PRICES.pro : USAGE_PRICES.flash;
    const hit = usageNum(tokens.cacheReadTokens);
    const miss = usageNum(tokens.uncachedInputTokens);
    const out = usageNum(tokens.outputTokens);
    // Historical cached projections have no peak flag; average the peak/off-peak prices.
    const avg = (arr) => (arr[0] + arr[1]) / 2;
    return (hit * avg(p.hit) + miss * avg(p.miss) + out * avg(p.out)) / 1e6;
  }
  let usageCache = { at: 0, promise: null, data: null };
  async function loadAllSessionUsage(force) {
    if (!sessionQuery) throw new Error('sessionQuery unavailable');
    if (!force && usageCache.data && Date.now() - usageCache.at < 120_000) return usageCache.data;
    if (usageCache.promise) return usageCache.promise;
    usageCache.promise = (async () => {
      const records = await sessionQuery.listSessions();
      const roots = records.filter((r) => r.header);
      const sessions = [];
      let allTotal = 0;
      const dayTotals = new Map();
      const todayKey = usageDateKey(Date.now());
      for (const record of roots) {
        const header = record.header;
        let title = '未命名会话';
        let totalCost = 0;
        let todayCost = 0;
        let messageCount = 0;
        let estimated = true;
        let tokens = 0;
        const usage = record.live ? await readSessionUsage(record) : await readSessionIndex(record);
        if (usage) {
          title = usage.title || title;
          const vals = usage.messages || [];
          totalCost = Number.isFinite(Number(usage.totalCost)) ? Number(usage.totalCost) : vals.reduce((a, m) => a + m.cost, 0);
          messageCount = Number.isFinite(Number(usage.messageCount)) ? Number(usage.messageCount) : vals.length;
          tokens = Number.isFinite(Number(usage.tokens)) ? Number(usage.tokens) : vals.reduce((a, m) => a + m.tokens, 0);
          estimated = false;
          if (usage.dailyTotals && typeof usage.dailyTotals === 'object') {
            for (const [dayKey, cost] of Object.entries(usage.dailyTotals)) dayTotals.set(dayKey, (dayTotals.get(dayKey) || 0) + (Number(cost) || 0));
            todayCost = dayTotals.get(todayKey) || 0;
          } else {
            todayCost = vals.filter((m) => usageDateKey(m.time) === todayKey).reduce((a, m) => a + m.cost, 0);
            for (const m of vals) {
              const dayKey = usageDateKey(m.time);
              dayTotals.set(dayKey, (dayTotals.get(dayKey) || 0) + m.cost);
            }
          }
        }
        if (estimated) {
          let cached = null;
          try { cached = projectionCache && projectionCache.cachedSnapshot(header, ['tokenUsage', 'title']); } catch (err) {}
          const values = cached && cached.values || {};
          if (typeof values.title === 'string' && values.title) title = values.title;
          const tu = values.tokenUsage;
          if (tu) {
            totalCost = estimateUsageCost(tu, 'deepseek-flash');
            tokens = usageNum(tu.uncachedInputTokens) + usageNum(tu.cacheReadTokens) + usageNum(tu.cacheWriteTokens) + usageNum(tu.outputTokens);
          }
        }
        if (!(totalCost > 0) && !(messageCount > 0) && !(tokens > 0)) continue;
        allTotal += totalCost;
        sessions.push({
          id: header.id, title, createdAt: header.createdAt || 0, updatedAt: header.createdAt || 0,
          cwd: header.cwd || '', totalCost, todayCost, messageCount, tokens, estimated,
        });
      }
      const dayKeyAt = (offset) => usageDateKey(Date.now() - offset * 24 * 3600 * 1000);
      const sumDays = (n) => {
        let total = 0;
        for (let i = 0; i < n; i++) total += dayTotals.get(dayKeyAt(i)) || 0;
        return total;
      };
      const periodTotals = { all: allTotal, day: sumDays(1), week: sumDays(7), month: sumDays(30) };
      return { todayTotal: periodTotals.day, allTotal, today: todayKey, periodTotals, sessions };
    })();
    try {
      const data = await usageCache.promise;
      usageCache = { at: Date.now(), promise: null, data };
      return data;
    } catch (err) {
      usageCache.promise = null;
      throw err;
    }
  }

  // 仅在用户切换到一日/一周/一月时，才精确读取全部会话；默认“全部”走快速列表接口。
  const PERIOD_CACHE_PATH = path.join(DSH_HOME, 'dsh-usage-cost-periods.json');
  let allPeriodCache = { at: 0, promise: null, data: null };
  let allMessageCache = { at: 0, data: null, totalCount: 0 };
  let allFullMessageCache = { at: 0, data: null };
  try {
    const raw = JSON.parse(fs.readFileSync(PERIOD_CACHE_PATH, 'utf8'));
    const data = raw && raw.data;
    if (data && ['day', 'week', 'month'].every((k) => Number.isFinite(Number(data[k])))) {
      allPeriodCache = {
        at: Number(raw.at) || 0,
        promise: null,
        data: { day: Number(data.day), week: Number(data.week), month: Number(data.month) },
      };
    }
  } catch (err) {}
  async function loadAllPeriodTotals(needMessages = false) {
    if (!sessionQuery) throw new Error('sessionQuery unavailable');
    const totalsFresh = allPeriodCache.data && Date.now() - allPeriodCache.at < 300_000;
    const messagesFresh = allMessageCache.data && Date.now() - allMessageCache.at < 300_000;
    if (totalsFresh && (!needMessages || messagesFresh)) return allPeriodCache.data;
    if (allPeriodCache.promise) return allPeriodCache.promise;
    allPeriodCache.promise = (async () => {
      const records = (await sessionQuery.listSessions()).filter((r) => r.header);
      const totals = { day: 0, week: 0, month: 0 };
      const messages = [];
      let messageTotal = 0;
      const now = Date.now();
      let index = 0;
      const concurrency = 10;
      async function worker() {
        while (true) {
          const i = index++;
          if (i >= records.length) return;
          try {
            const usage = records[i].live ? await readSessionUsage(records[i]) : await readSessionIndex(records[i]);
            if (!usage) continue;
            messageTotal += Number.isFinite(Number(usage.messageCount)) ? Number(usage.messageCount) : usage.messages.length;
            const dayKeyAt = (offset) => usageDateKey(Date.now() - offset * 24 * 3600 * 1000);
            if (usage.dailyTotals && typeof usage.dailyTotals === 'object') {
              for (const [dayKey, cost] of Object.entries(usage.dailyTotals)) {
                const c = Number(cost) || 0;
                if (dayKey === dayKeyAt(0)) totals.day += c;
                if ([0,1,2,3,4,5,6].some((o) => dayKey === dayKeyAt(o))) totals.week += c;
                if (Array.from({ length: 30 }, (_, o) => dayKeyAt(o)).includes(dayKey)) totals.month += c;
              }
            } else {
              for (const m of usage.messages) {
                const t = Number(m.time) || 0;
                if (!t || t > now + 60_000) continue;
                const age = now - t;
                if (age <= 30 * 24 * 3600 * 1000) totals.month += m.cost;
                if (age <= 7 * 24 * 3600 * 1000) totals.week += m.cost;
                if (age <= 24 * 3600 * 1000) totals.day += m.cost;
              }
            }
            for (const m of usage.messages) {
              const t = Number(m.time) || 0;
              if (!t || t > now + 60_000) continue;
              messages.push({
                sessionId: usage.id, sessionTitle: usage.title || '未命名会话',
                messageId: m.id || null, turn: m.turn, step: m.step, time: t,
                cost: m.cost, tokens: m.tokens, model: m.model, peak: m.peak, nodeKey: m.nodeKey || null, userText: m.userText || '',
              });
            }
          } catch (err) {}
        }
      }
      await Promise.all(Array.from({ length: Math.min(concurrency, records.length) }, () => worker()));
      messages.sort((a, b) => (a.time - b.time) || String(a.sessionId).localeCompare(String(b.sessionId)) || (Number(a.turn) - Number(b.turn)) || (Number(a.step) - Number(b.step)));
      allMessageCache = { at: Date.now(), data: messages, totalCount: messageTotal };
      return totals;
    })();
    try {
      const data = await allPeriodCache.promise;
      allPeriodCache.promise = null;
      allPeriodCache.at = Date.now();
      allPeriodCache.data = data;
      try {
        fs.mkdirSync(DSH_HOME, { recursive: true });
        fs.writeFileSync(PERIOD_CACHE_PATH, JSON.stringify({ at: allPeriodCache.at, data }), { mode: 0o600 });
      } catch (err) {}
      return data;
    } catch (err) {
      allPeriodCache.promise = null;
      throw err;
    }
  }
  async function loadAllTrend() {
    if (!sessionQuery) throw new Error('sessionQuery unavailable');
    if (allMessageCache.data && Date.now() - allMessageCache.at < 300_000) return allMessageCache.data;
    await loadAllPeriodTotals(true);
    return allMessageCache.data || [];
  }

  ctx.effect(() => webServer.register({
    kind: 'exact', path: '/dsh-usage-cost/trend',
    handler: async (req, res) => {
      try {
        if (!guard(req, res)) return;
        if (req.method !== 'GET') { sendJson(res, 405, { ok: false, error: 'method not allowed' }); return; }
        if (!sessionQuery) { sendJson(res, 503, { ok: false, error: '会话查询服务不可用' }); return; }
        const url = new URL(req.url || '/', 'http://localhost');
        const all = await loadAllTrend();
        const rawLimit = Number(url.searchParams.get('limit'));
        const limit = Number.isFinite(rawLimit) && rawLimit > 0 ? Math.max(1, Math.min(100, Math.floor(rawLimit))) : 0;
        const messages = limit ? all.slice(-limit) : all;
        sendJson(res, 200, { ok: true, messages, totalCount: allMessageCache.totalCount || all.length });
      } catch (err) {
        sendJson(res, 500, { ok: false, error: String((err && err.message) || err) });
      }
    },
  }));

  ctx.effect(() => webServer.register({
    kind: 'exact', path: '/dsh-usage-cost/usage',
    handler: async (req, res) => {
      try {
        if (!guard(req, res)) return;
        if (req.method !== 'GET') { sendJson(res, 405, { ok: false, error: 'method not allowed' }); return; }
        if (!sessionQuery) { sendJson(res, 503, { ok: false, error: '会话查询服务不可用' }); return; }
        const url = new URL(req.url || '/', 'http://localhost');
        const id = url.searchParams.get('session');
        if (id) {
          const record = (await sessionQuery.listSessions()).find((r) => r.header && r.header.id === id);
          const rawLimit = Number(url.searchParams.get('limit'));
          const limit = Number.isFinite(rawLimit) && rawLimit > 0 ? Math.max(1, Math.min(100, Math.floor(rawLimit))) : 0;
          const session = record ? ((!record.live && limit > 0) ? await readSessionIndex(record) : await readSessionUsage(record)) : null;
          if (!session) { sendJson(res, 404, { ok: false, error: '会话不存在或没有用量' }); return; }
          const messages = limit ? session.messages.slice(-limit) : session.messages;
          const allCost = Number.isFinite(Number(session.totalCost)) ? Number(session.totalCost) : session.messages.reduce((a, m) => a + (Number(m.cost) || 0), 0);
          const daily = session.dailyTotals || {};
          const dayKeyAt = (offset) => usageDateKey(Date.now() - offset * 24 * 3600 * 1000);
          const periodTotals = {
            all: allCost,
            day: Number(daily[dayKeyAt(0)]) || 0,
            week: [0,1,2,3,4,5,6].reduce((sum, o) => sum + (Number(daily[dayKeyAt(o)]) || 0), 0),
            month: Array.from({ length: 30 }, (_, o) => Number(daily[dayKeyAt(o)]) || 0).reduce((a, b) => a + b, 0),
          };
          sendJson(res, 200, { ok: true, session: { id: session.id, title: session.title, messages, totalCount: session.messageCount || session.messages.length, totalCost: allCost, periodTotals } });
          return;
        }
        const period = url.searchParams.get('period');
        if (period === 'day' || period === 'week' || period === 'month') {
          // 有缓存就先返回旧值（毫秒级），过期后后台刷新，避免切周期时卡住。
          if (allPeriodCache.data) {
            if (Date.now() - allPeriodCache.at >= 300_000) loadAllPeriodTotals().catch(() => {});
            const totals = allPeriodCache.data;
            sendJson(res, 200, { ok: true, period, total: totals[period], periodTotals: totals });
            return;
          }
          const totals = await loadAllPeriodTotals();
          sendJson(res, 200, { ok: true, period, total: totals[period], periodTotals: totals });
          return;
        }
        const usageData = await loadAllSessionUsage(false);
        // 打开用量页（默认全部）时，后台预热全部会话的日/周/月合计；这样之后切周期命中缓存。
        if (!allPeriodCache.data || Date.now() - allPeriodCache.at >= 300_000 || !allMessageCache.data || Date.now() - allMessageCache.at >= 300_000) loadAllPeriodTotals(true).catch(() => {});
        sendJson(res, 200, { ok: true, ...usageData });
      } catch (err) {
        sendJson(res, 500, { ok: false, error: String((err && err.message) || err) });
      }
    },
  }));

  ctx.effect(() => webServer.register({
    kind: 'exact', path: '/dsh-usage-cost/message-detail',
    handler: async (req, res) => {
      try {
        if (!guard(req, res)) return;
        if (req.method !== 'GET') { sendJson(res, 405, { ok: false, error: 'method not allowed' }); return; }
        if (!sessionQuery) { sendJson(res, 503, { ok: false, error: '会话查询服务不可用' }); return; }
        const url = new URL(req.url || '/', 'http://localhost');
        const id = url.searchParams.get('session');
        const messageId = url.searchParams.get('message');
        if (!id) { sendJson(res, 400, { ok: false, error: 'session required' }); return; }
        const record = (await sessionQuery.listSessions()).find((r) => r.header && r.header.id === id);
        if (!record) { sendJson(res, 404, { ok: false, error: '会话不存在' }); return; }
        const full = await loadFullSession(record);
        if (!full) { sendJson(res, 404, { ok: false, error: '会话没有用量' }); return; }
        let selected = messageId ? full.messages.find((m) => m.id === messageId) : null;
        if (!selected) {
          const wanted = Number(url.searchParams.get('time')) || 0;
          if (wanted) {
            let best = null, bestDiff = Infinity;
            for (const m of full.messages) {
              const diff = Math.abs((Number(m.time) || 0) - wanted);
              if (diff < bestDiff) { best = m; bestDiff = diff; }
            }
            if (best && bestDiff <= 600000) selected = best;
          }
        }
        if (!selected) { sendJson(res, 404, { ok: false, error: '消息不存在' }); return; }
        const calls = full.messages
          .filter((m) => selected.turn != null && String(m.turn) === String(selected.turn))
          .sort((a, b) => (Number(a.time) || 0) - (Number(b.time) || 0) || (Number(a.step) || 0) - (Number(b.step) || 0));
        const selectedIndex = full.messages.findIndex((m) => m.id === selected.id) + 1;
        sendJson(res, 200, {
          ok: true, sessionId: id, totalCount: full.messages.length, selectedIndex,
          selected, calls: calls.length ? calls : [selected],
        });
      } catch (err) {
        sendJson(res, 500, { ok: false, error: String((err && err.message) || err) });
      }
    },
  }));

  ctx.effect(() => webServer.register({
    kind: 'exact', path: '/dsh-usage-cost/session-window',
    handler: async (req, res) => {
      try {
        if (!guard(req, res)) return;
        if (req.method !== 'GET') { sendJson(res, 405, { ok: false, error: 'method not allowed' }); return; }
        if (!sessionQuery) { sendJson(res, 503, { ok: false, error: '会话查询服务不可用' }); return; }
        const url = new URL(req.url || '/', 'http://localhost');
        const id = url.searchParams.get('session');
        if (!id) { sendJson(res, 400, { ok: false, error: 'session required' }); return; }
        const record = (await sessionQuery.listSessions()).find((r) => r.header && r.header.id === id);
        if (!record) { sendJson(res, 404, { ok: false, error: '会话不存在' }); return; }
        const full = await loadFullSession(record);
        if (!full) { sendJson(res, 404, { ok: false, error: '会话没有用量' }); return; }
        const totalCount = full.messages.length;
        const limit = Math.max(1, Math.min(100, Number(url.searchParams.get('limit')) || 20));
        const rawBefore = Number(url.searchParams.get('before'));
        const before = Number.isFinite(rawBefore) ? Math.max(0, Math.min(totalCount, Math.floor(rawBefore))) : totalCount;
        const start = Math.max(0, before - limit);
        const messages = full.messages.slice(start, before);
        sendJson(res, 200, { ok: true, messages, start, end: before, totalCount });
      } catch (err) {
        sendJson(res, 500, { ok: false, error: String((err && err.message) || err) });
      }
    },
  }));

  async function loadAllFullMessages() {
    if (!sessionQuery) throw new Error('sessionQuery unavailable');
    if (allFullMessageCache.data && Date.now() - allFullMessageCache.at < 300_000) return allFullMessageCache.data;
    const records = (await sessionQuery.listSessions()).filter((r) => r.header);
    const messages = [];
    let index = 0;
    const concurrency = 6;
    async function worker() {
      while (true) {
        const i = index++;
        if (i >= records.length) return;
        try {
          const usage = await loadFullSession(records[i]);
          if (!usage) continue;
          for (const m of usage.messages) {
            const t = Number(m.time) || 0;
            if (!t) continue;
            messages.push({
              sessionId: usage.id, sessionTitle: usage.title || '未命名会话',
              messageId: m.id || null, turn: m.turn, step: m.step, time: t,
              cost: m.cost, tokens: m.tokens, model: m.model, peak: m.peak, nodeKey: m.nodeKey || null, userText: m.userText || '',
            });
          }
        } catch (err) {}
      }
    }
    await Promise.all(Array.from({ length: Math.min(concurrency, records.length) }, () => worker()));
    messages.sort((a, b) => (a.time - b.time) || String(a.sessionId).localeCompare(String(b.sessionId)) || (Number(a.turn) - Number(b.turn)) || (Number(a.step) - Number(b.step)));
    allFullMessageCache = { at: Date.now(), data: messages };
    return messages;
  }

  ctx.effect(() => webServer.register({
    kind: 'exact', path: '/dsh-usage-cost/trend-window',
    handler: async (req, res) => {
      try {
        if (!guard(req, res)) return;
        if (req.method !== 'GET') { sendJson(res, 405, { ok: false, error: 'method not allowed' }); return; }
        if (!sessionQuery) { sendJson(res, 503, { ok: false, error: '会话查询服务不可用' }); return; }
        const url = new URL(req.url || '/', 'http://localhost');
        const messages = await loadAllFullMessages();
        const totalCount = messages.length;
        const limit = Math.max(1, Math.min(100, Number(url.searchParams.get('limit')) || 20));
        const rawBefore = Number(url.searchParams.get('before'));
        const before = Number.isFinite(rawBefore) ? Math.max(0, Math.min(totalCount, Math.floor(rawBefore))) : totalCount;
        const start = Math.max(0, before - limit);
        sendJson(res, 200, { ok: true, messages: messages.slice(start, before), start, end: before, totalCount });
      } catch (err) {
        sendJson(res, 500, { ok: false, error: String((err && err.message) || err) });
      }
    },
  }));

  // 插件加载后延迟预热一次全量周期合计；之后打开用量页/切周期可直接命中缓存。
  const periodWarmTimer = setTimeout(() => {
    if (sessionQuery) loadAllPeriodTotals().catch(() => {});
  }, 8000);
  ctx.effect(() => () => clearTimeout(periodWarmTimer));

  ctx.effect(() => webServer.register({
    kind: 'exact', path: '/dsh-usage-cost/session-summary',
    handler: async (req, res) => {
      try {
        if (!guard(req, res)) return;
        if (req.method !== 'GET') { sendJson(res, 405, { ok: false, error: 'method not allowed' }); return; }
        if (!sessionQuery) { sendJson(res, 503, { ok: false, error: '会话查询服务不可用' }); return; }
        const url = new URL(req.url || '/', 'http://localhost');
        const id = url.searchParams.get('session');
        if (!id) { sendJson(res, 400, { ok: false, error: 'session required' }); return; }
        const record = (await sessionQuery.listSessions()).find((r) => r.header && r.header.id === id);
        const session = record ? await readSessionUsage(record) : null;
        if (!session) { sendJson(res, 404, { ok: false, error: '会话不存在或没有用量' }); return; }
        let allCost = 0;
        let tokens = 0;
        const dayTotals = new Map();
        for (const m of session.messages) {
          allCost += m.cost;
          tokens += m.tokens;
          const dayKey = usageDateKey(m.time);
          dayTotals.set(dayKey, (dayTotals.get(dayKey) || 0) + m.cost);
        }
        const dayKeyAt = (offset) => usageDateKey(Date.now() - offset * 24 * 3600 * 1000);
        const sumDays = (n) => {
          let total = 0;
          for (let i = 0; i < n; i++) total += dayTotals.get(dayKeyAt(i)) || 0;
          return total;
        };
        const periodTotals = { all: allCost, day: sumDays(1), week: sumDays(7), month: sumDays(30) };
        sendJson(res, 200, { ok: true, sessionId: id, title: session.title, messageCount: session.messages.length, tokens, periodTotals });
      } catch (err) {
        sendJson(res, 500, { ok: false, error: String((err && err.message) || err) });
      }
    },
  }));

}
