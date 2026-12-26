window.__ModuleLoader__.load({
  id: 'dsh-usage-cost',
  factory(require) {
    const React = require('react');
    const h = React.createElement;
    const { useState, useEffect, useRef } = React;
    let ReactDOM = null;
    try { ReactDOM = require('react-dom'); } catch {}

    // DeepSeek official CNY prices per 1M tokens: [off-peak, peak].
    const PRICES = {
      flash: { hit: [0.02, 0.04], miss: [1, 2], out: [4, 8] },
      pro: { hit: [0.15, 0.3], miss: [4.5, 9], out: [13.5, 27] },
    };
    // 2026 China public holidays (whole day off-peak).
    const HOLIDAYS = new Set([
      '2026-01-01', '2026-01-02', '2026-01-03',
      '2026-02-15', '2026-02-16', '2026-02-17', '2026-02-18', '2026-02-19',
      '2026-02-20', '2026-02-21', '2026-02-22', '2026-02-23',
      '2026-04-04', '2026-04-05', '2026-04-06',
      '2026-05-01', '2026-05-02', '2026-05-03', '2026-05-04', '2026-05-05',
      '2026-06-19', '2026-06-20', '2026-06-21',
      '2026-09-25', '2026-09-26', '2026-09-27',
      '2026-10-01', '2026-10-02', '2026-10-03', '2026-10-04', '2026-10-05',
      '2026-10-06', '2026-10-07',
    ]);
    const DAY = 8 * 3600 * 1000;
    const C_OUTER = 2 * Math.PI * 9.3;
    const C_INNER = 2 * Math.PI * 6.6;

    function isPeak(timeMs) {
      const bj = new Date(timeMs + DAY);
      const dow = bj.getUTCDay();
      if (dow === 0 || dow === 6) return false;
      if (HOLIDAYS.has(bj.toISOString().slice(0, 10))) return false;
      const hour = bj.getUTCHours();
      return (hour >= 9 && hour < 12) || (hour >= 14 && hour < 18);
    }

    function num(v) {
      const n = Number(v);
      return Number.isFinite(n) && n > 0 ? n : 0;
    }

    function clamp01(v) {
      return Math.max(0, Math.min(1, v));
    }

    function modelInfo(usage, modelOverride) {
      if (modelOverride) return { model: modelOverride, exact: true, mixed: false };
      const routes = Array.isArray(usage && usage.routes) ? usage.routes : [];
      const models = [...new Set(routes.map((r) => r && r.model).filter(Boolean))];
      if (models.length === 1) return { model: models[0], exact: true, mixed: false };
      if (models.length > 1) return { model: models[0], exact: false, mixed: true };
      return { model: 'deepseek-flash', exact: false, mixed: false };
    }

    /** Detail for one usage object (per-message or the session projection). */
    function detailOf(usage, timeMs, modelOverride) {
      const info = modelInfo(usage, modelOverride);
      const p = /pro/i.test(String(info.model)) ? PRICES.pro : PRICES.flash;
      const peak = isPeak(timeMs || Date.now());
      const k = peak ? 1 : 0;
      const hit = num(usage.cacheReadTokens);
      const uncached = usage.uncachedInputTokens !== undefined ? num(usage.uncachedInputTokens) : num(usage.inputTokens);
      const miss = uncached + num(usage.cacheWriteTokens);
      const out = num(usage.outputTokens);
      const cost = (hit * p.hit[k] + miss * p.miss[k] + out * p.out[k]) / 1e6;
      return { info, prices: p, peak, hit, miss, out, cost, time: timeMs || Date.now() };
    }

    function fmtTokens(n) {
      try { return new Intl.NumberFormat('en-US').format(n); } catch { return String(n); }
    }

    function fxNum(rate) { const n = Number(rate); return Number.isFinite(n) && n > 0 ? n : 7.2; }
    function toDisplayMoney(cny, currency, rate, sourceCurrency) {
      const n = Number(cny);
      if (!Number.isFinite(n)) return NaN;
      const from = String(sourceCurrency || 'CNY').toUpperCase() === 'USD' ? 'USD' : 'CNY';
      const to = String(currency || 'CNY').toUpperCase() === 'USD' ? 'USD' : 'CNY';
      if (from === to) return n;
      const r = fxNum(rate);
      return from === 'CNY' ? n / r : n * r;
    }
    function moneyDigits(n) {
      const a = Math.abs(n);
      if (!Number.isFinite(a)) return 2;
      if (a === 0) return 2;
      if (a >= 10) return 1;
      if (a >= 0.01) return 2;
      if (a < 0.000001) return 10;
      if (a < 0.0001) return 8;
      return 6;
    }
    function amountNumberText(n) {
      let digits = moneyDigits(n);
      let s = n.toFixed(digits);
      if (digits > 1 && Math.abs(Number(s)) >= 10) s = n.toFixed(1);
      if (digits > 2) return s.replace(/0+$/, '').replace(/\.$/, '') || '0';
      return s;
    }
    function fmtCost(v, currency, rate, sourceCurrency) {
      const n = toDisplayMoney(v, currency, rate, sourceCurrency);
      const sym = String(currency || 'CNY').toUpperCase() === 'USD' ? '$' : '¥';
      if (!Number.isFinite(n)) return sym + '—';
      return sym + amountNumberText(n);
    }
    function fmtMoney(v, currency, rate, sourceCurrency) {
      return fmtCost(v, currency, rate, sourceCurrency);
    }
    function fmtBalance(v, currency, rate, sourceCurrency) {
      return fmtMoney(v, currency, rate, sourceCurrency);
    }
    function fmtUnitPrice(cny, currency, rate) {
      const n = toDisplayMoney(cny, currency, rate, 'CNY');
      const sym = String(currency || 'CNY').toUpperCase() === 'USD' ? '$' : '¥';
      if (!Number.isFinite(n)) return sym + '—';
      return sym + (n >= 1 ? n.toFixed(2) : n.toFixed(4));
    }

    function fmtPct(v) {
      const n = Number(v);
      return (Number.isFinite(n) ? (Math.round(n * 10) / 10).toFixed(1) : '0.0') + '%';
    }

    // ---------- shared overview store (balance + budget settings) ----------
    const overviewState = { data: null, at: 0, promise: null, listeners: new Set(), timer: null };

    function notifyOverview() {
      for (const fn of [...overviewState.listeners]) {
        try { fn(); } catch {}
      }
    }

    function fetchOverview(force) {
      if (!force && overviewState.data && Date.now() - overviewState.at < 30_000) {
        return Promise.resolve(overviewState.data);
      }
      if (overviewState.promise) return overviewState.promise;
      const controller = typeof AbortController === 'function' ? new AbortController() : null;
      const timer = controller ? setTimeout(() => controller.abort(), 10_000) : null;
      const promise = fetch('/dsh-usage-cost/overview', controller ? { cache: 'no-store', signal: controller.signal } : { cache: 'no-store' })
        .then((r) => r.json().catch(() => ({ ok: false, error: 'HTTP ' + r.status })))
        .catch((err) => ({ ok: false, error: String((err && err.message) || err) }))
        .then((data) => {
          if (timer) clearTimeout(timer);
          overviewState.data = data;
          overviewState.at = Date.now();
          overviewState.promise = null;
          notifyOverview();
          return data;
        });
      overviewState.promise = promise;
      return promise;
    }

    function useOverview() {
      const [data, setData] = useState(overviewState.data);
      useEffect(() => {
        let alive = true;
        const onChange = () => { if (alive) setData(overviewState.data); };
        overviewState.listeners.add(onChange);
        if (!overviewState.timer) {
          overviewState.timer = setInterval(() => {
            if (overviewState.listeners.size > 0) fetchOverview(true);
          }, 60_000);
        }
        fetchOverview(!overviewState.data).then(onChange, onChange);
        return () => {
          alive = false;
          overviewState.listeners.delete(onChange);
          if (overviewState.listeners.size === 0 && overviewState.timer) {
            clearInterval(overviewState.timer);
            overviewState.timer = null;
          }
        };
      }, []);
      return data;
    }

    // ---------- per-session display preferences ----------
    const DEFAULT_PREFS = { messageInnerMin: 0.25, messageInnerCap: 5, messageOuterMin: 1, messageOuterCap: 100, messageLabelMode: 'range', messageAmountMode: 'usage', totalInnerMin: 0.25, totalInnerCap: 100, totalOuterMin: 1, totalOuterCap: 100, totalLabelMode: 'range', totalAmountMode: 'usage', gaugeInnerMin: 1, gaugeInnerCap: null, gaugeOuterMin: 1, gaugeOuterCap: null, messageInnerOrange: 10, messageInnerRed: 15, messageOuterOrange: 5, messageOuterRed: 2, messageInnerFixed: null, messageOuterFixed: null, messageOverLabelMode: 'keepValue', totalInnerFixed: null, totalOuterFixed: null, totalOverLabelMode: 'keepValue', gaugeInnerFixed: null, gaugeOuterFixed: null, gaugeOverLabelMode: 'keepValue', totalInnerOrange: 10, totalInnerRed: 15, totalOuterOrange: 5, totalOuterRed: 2, gaugeInnerOrange: 10, gaugeInnerRed: 15, gaugeOuterOrange: 5, gaugeOuterRed: 2, period: 'all', currency: 'CNY' };
    const prefsStore = { data: new Map(), listeners: new Map(), inflight: new Map() };

    function notifyPrefs(sessionId) {
      const set = prefsStore.listeners.get(sessionId || '');
      if (set) for (const fn of [...set]) { try { fn(); } catch (err) {} }
    }

    function fetchPrefs(sessionId, force) {
      const key = sessionId || '';
      if (!force && prefsStore.data.has(key)) return Promise.resolve(prefsStore.data.get(key));
      if (prefsStore.inflight.has(key)) return prefsStore.inflight.get(key);
      const promise = fetch('/dsh-usage-cost/prefs?session=' + encodeURIComponent(key), { cache: 'no-store' })
        .then((r) => r.json().catch(() => ({ ok: false })))
        .catch(() => ({ ok: false }))
        .then((data) => {
          prefsStore.data.set(key, data);
          prefsStore.inflight.delete(key);
          notifyPrefs(key);
          return data;
        });
      prefsStore.inflight.set(key, promise);
      return promise;
    }

    function usePrefs(sessionId) {
      const key = sessionId || '';
      const [data, setData] = useState(prefsStore.data.get(key) || null);
      useEffect(() => {
        let alive = true;
        let set = prefsStore.listeners.get(key);
        if (!set) { set = new Set(); prefsStore.listeners.set(key, set); }
        const onChange = () => { if (alive) setData(prefsStore.data.get(key) || null); };
        set.add(onChange);
        setData(prefsStore.data.get(key) || null);
        fetchPrefs(key, false).then(onChange, onChange);
        return () => {
          alive = false;
          set.delete(onChange);
          prefsStore.listeners.set(key, set);
        };
      }, [key]);
      return data;
    }

    async function savePrefs(sessionId, settings, scope, kind) {
      const key = sessionId || '';
      const r = await fetch('/dsh-usage-cost/prefs', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sessionId: sessionId || undefined, settings, scope: scope || 'session', kind: kind || undefined }),
      });
      const d = await r.json().catch(() => null);
      if (!r.ok || !d || d.ok === false) throw new Error((d && d.error) || ('HTTP ' + r.status));
      prefsStore.data.set(key, d);
      notifyPrefs(key);
      // 币种是全局的：其它会话缓存的 prefs 也同步 effective.currency，避免用量页/图标显示旧币种。
      const globalCurrency = d && d.effective && d.effective.currency;
      if (globalCurrency) {
        for (const [k, v] of [...prefsStore.data]) {
          if (k === key || !v || !v.effective || v.effective.currency === globalCurrency) continue;
          prefsStore.data.set(k, { ...v, effective: { ...v.effective, currency: globalCurrency } });
          notifyPrefs(k);
        }
      }
      return d;
    }

    const fxStore = { data: null, at: 0, promise: null, listeners: new Set() };
    function notifyFx() { for (const fn of [...fxStore.listeners]) { try { fn(); } catch (err) {} } }
    function fetchFx(force) {
      if (!force && fxStore.data && Date.now() - fxStore.at < 3600_000) return Promise.resolve(fxStore.data);
      if (fxStore.promise) return fxStore.promise;
      const fxController = typeof AbortController === 'function' ? new AbortController() : null;
      const fxTimer = fxController ? setTimeout(() => fxController.abort(), 15_000) : null;
      fxStore.promise = fetch('/dsh-usage-cost/fx', fxController ? { cache: 'no-store', signal: fxController.signal } : { cache: 'no-store' })
        .then((r) => r.json().catch(() => ({})))
        .then((d) => {
          if (fxTimer) clearTimeout(fxTimer);
          const data = d && Number.isFinite(Number(d.usdCny)) && Number(d.usdCny) > 0
            ? { usdCny: Number(d.usdCny), source: String(d.source || ''), updatedAt: d.updatedAt || Date.now(), stale: d.stale === true }
            : { usdCny: 7.2, source: 'fallback', updatedAt: Date.now(), stale: true };
          fxStore.data = data; fxStore.at = Date.now(); fxStore.promise = null; notifyFx();
          return data;
        })
        .catch(() => {
          if (fxTimer) clearTimeout(fxTimer);
          const data = { usdCny: 7.2, source: 'fallback', updatedAt: Date.now(), stale: true };
          fxStore.data = data; fxStore.at = Date.now(); fxStore.promise = null; notifyFx();
          return data;
        });
      return fxStore.promise;
    }
    function useFx() {
      const [data, setData] = useState(fxStore.data || null);
      useEffect(() => {
        let alive = true;
        const onChange = () => { if (alive) setData(fxStore.data); };
        fxStore.listeners.add(onChange);
        fetchFx(false).then(onChange, onChange);
        return () => { alive = false; fxStore.listeners.delete(onChange); };
      }, []);
      return data || { usdCny: 7.2, source: 'fallback', updatedAt: 0, stale: true };
    }

    // 内圈量程：0.25、0.5，之后为 1、2、3…（每次 +1）；外圈量程：1、5、10、15…（5 一档）；
    // 最大量程没有上限，由用户设置，且不小于最小值。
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
    function rangeFor(value, cap, min, ring, forceOuter, fixed) {
      const f = Number(fixed);
      if (fixed !== null && fixed !== undefined && fixed !== '' && Number.isFinite(f) && f >= Number(min)) return f;
      return autoRange(value, cap, min, ring, forceOuter);
    }
    function autoRange(value, cap, min, ring, forceOuter) {
      const isOuter = ring === 'outer' || forceOuter === true;
      const floor = isOuter ? 1 : 0.25;
      const defCap = isOuter ? 100 : 5;
      const v = Math.max(0, Number(value) || 0);
      const unlimited = cap === null || cap === undefined || cap === '' || cap === 'inf' || cap === Infinity;
      let max = unlimited ? Infinity : Number(cap);
      if (!unlimited && (!Number.isFinite(max) || max < floor)) max = defCap;
      let low = isOuter ? outerMinimum(min) : innerMinimum(min);
      if (low === undefined) low = floor;
      if (low > max) low = max;
      if (v <= 0.8 * low + 1e-9) return low;
      const need = v / 0.8;
      let r;
      if (isOuter) {
        if (low < 5 - 1e-9) r = need <= 5 + 1e-9 ? 5 : Math.ceil(need / 5 - 1e-9) * 5;
        else r = Math.ceil(need / 5 - 1e-9) * 5;
        if (r < low) r = low;
      }
      else if (low < 0.5 - 1e-9) {
        if (need <= 0.5 + 1e-9) r = 0.5;
        else if (need <= 1 + 1e-9) r = 1;
        else r = Math.ceil(need - 1e-9);
      } else if (low < 1 - 1e-9) {
        if (need <= 1 + 1e-9) r = 1;
        else r = Math.ceil(need - 1e-9);
      } else {
        r = Math.max(low, Math.ceil(need - 1e-9));
      }
      if (!Number.isFinite(r)) return low;
      if (!unlimited && r > max + 1e-9) return max;
      return r;
    }

    function parseRingRange(minText, capText, label, ring) {
      const minValue = ring === 'outer' ? outerMinimum(minText) : innerMinimum(minText);
      if (minValue === undefined) {
        return { error: label + (ring === 'outer' ? '最小值需要是 1、5、10、15…（5 元一档）' : '最小值需要是 0.25、0.5 或 ≥1 的整数') };
      }
      const capTrim = capText === null || capText === undefined ? '' : String(capText).trim();
      if (capTrim === '') return { min: minValue, cap: null };
      const capValue = Number(capTrim);
      if (!Number.isFinite(capValue) || capValue < minValue) {
        return { error: label + '最大值留空表示无上限，或输入不小于最小值的数字' };
      }
      return { min: minValue, cap: capValue };
    }
    function capText(v) { return v === null || v === undefined ? '' : String(v); }
    function parseFixedRange(text, min, label) {
      const raw = text === null || text === undefined ? '' : String(text).trim();
      if (raw === '') return { fixed: null };
      const n = Number(raw);
      if (!Number.isFinite(n) || n <= 0) return { error: label + '固定量程需要是正数，或留空自动' };
      if (n < min) return { error: label + '固定量程不能小于最小值' };
      return { fixed: n };
    }
    function parseToneThresholds(innerOrangeText, innerRedText, outerOrangeText, outerRedText) {
      if ([innerOrangeText, innerRedText, outerOrangeText, outerRedText].some((v) => v === null || v === undefined || String(v).trim() === '')) {
        return { error: '颜色阈值不能为空' };
      }
      const innerOrange = Number(innerOrangeText);
      const innerRed = Number(innerRedText);
      const outerOrange = Number(outerOrangeText);
      const outerRed = Number(outerRedText);
      if (![innerOrange, innerRed, outerOrange, outerRed].every((v) => Number.isFinite(v) && v >= 0)) {
        return { error: '颜色阈值需要是非负数字' };
      }
      if (!(innerRed > innerOrange)) return { error: '内圈红色阈值必须大于橙色阈值' };
      if (!(outerOrange > outerRed)) return { error: '外圈余额橙色阈值必须大于红色阈值' };
      return { innerOrange, innerRed, outerOrange, outerRed };
    }

    // 用量页的大表盘：圆环与中心币种图标按小图标等比例放大，文字保持正常字号；折线方向照小图标。
    function DualGauge({ innerFrac, outerFrac, innerToneName, outerToneName, innerLabel, outerLabel, periodTag, currency }) {
      const dark = useDarkTheme();
      const palette = dark ? TONES : LIGHT_TONES;
      const tone = palette[outerToneName] || palette.normal;
      const labelStroke = dark ? '#000' : '#fff';
      const labelStyle = { fontFamily: '-apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif' };
      const innerTone = innerToneName || (innerFrac > 0.75 ? 'red' : 'normal');
      const innerPalette = innerToneColors(dark, innerTone);
      const innerColor = innerPalette.main;
      const innerTrack = innerPalette.track;
      const innerGlow = innerPalette.glow;
      const C_OUT = 2 * Math.PI * 58;
      const C_IN = 2 * Math.PI * 41.2;
      const outerDash = (outerToneName === 'over' ? 0 : clamp01(outerFrac) * C_OUT);
      const innerDash = clamp01(innerFrac) * C_IN;

      return h('div', { style: { position: 'relative', width: 'min(240px, 100%)', aspectRatio: '1 / 1', flex: 'none' } },
        h('svg', { viewBox: '0 0 200 200', width: 240, height: 240, 'aria-hidden': true, style: { display: 'block', width: '100%', height: '100%', overflow: 'visible' } },
          h('circle', { cx: 100, cy: 100, r: 58, fill: 'none', stroke: tone.track, strokeWidth: 8.1 }),
          h('circle', { className: 'uc-rp', cx: 100, cy: 100, r: 58, fill: 'none', stroke: tone.main, strokeWidth: 8.1, strokeLinecap: 'round', strokeDasharray: outerDash + ' ' + Math.max(0, C_OUT - outerDash), transform: 'rotate(-90 100 100)', style: { filter: 'drop-shadow(0 0 4px ' + tone.glow + ')', opacity: outerToneName !== 'over' && outerDash > 0.0001 ? 1 : 0 } }),
          h('circle', { cx: 100, cy: 100, r: 41.2, fill: 'none', stroke: innerTrack, strokeWidth: 6.9 }),
          h('circle', { className: 'uc-rp', cx: 100, cy: 100, r: 41.2, fill: 'none', stroke: innerColor, strokeWidth: 8.1, strokeLinecap: 'round', strokeDasharray: innerDash + ' ' + Math.max(0, C_IN - innerDash), transform: 'rotate(-90 100 100)', style: { filter: 'drop-shadow(0 0 4px ' + innerGlow + ')', opacity: innerDash > 0.0001 ? 1 : 0 } }),
          h('polyline', { points: '44,40 44,50 68,68', fill: 'none', stroke: innerColor, strokeWidth: 1.5, strokeLinecap: 'round', strokeLinejoin: 'round' }),
          h('polyline', { points: '160,160 160,150 149,139', fill: 'none', stroke: tone.main, strokeWidth: 1.5, strokeLinecap: 'round', strokeLinejoin: 'round' }),
          h('g', { transform: 'translate(100 100) scale(4.365) translate(-10 -10)' },
            String(currency || 'CNY').toUpperCase() === 'USD'
              ? h('text', { x: 10, y: 14.6, fontSize: 12, fontWeight: 700, textAnchor: 'middle', fill: tone.main, stroke: 'none', style: Object.assign({}, labelStyle, { filter: 'drop-shadow(0 0 2px ' + tone.glow + ')' }) }, '$')
              : h('path', { d: 'M7.4 6.1 L10 10.5 M12.6 6.1 L10 10.5 M10 10.5 V15 M7.4 10.5 H12.6 M7.4 12.8 H12.6', fill: 'none', stroke: tone.main, strokeWidth: 1.3, strokeLinecap: 'round', strokeLinejoin: 'round', style: { filter: 'drop-shadow(0 0 2px ' + tone.glow + ')' } })),
          innerLabel ? h('text', { x: 86, y: 36, fontSize: 12, fontWeight: 600, textAnchor: 'end', fill: innerColor, stroke: labelStroke, strokeWidth: 1.4, strokeLinejoin: 'round', paintOrder: 'stroke', style: labelStyle }, innerLabel) : null,
          outerLabel ? h('text', { x: 114, y: 174, fontSize: 12, fontWeight: 600, textAnchor: 'start', fill: tone.main, stroke: labelStroke, strokeWidth: 1.4, strokeLinejoin: 'round', paintOrder: 'stroke', style: labelStyle }, outerLabel) : null,
          periodTag ? h('text', { className: 'uc-period-tag', x: 18, y: 174, fontSize: 11, fontWeight: 500, textAnchor: 'start', fill: dark ? '#9aa0a6' : '#4b5563', stroke: labelStroke, strokeWidth: 1.2, strokeLinejoin: 'round', paintOrder: 'stroke', style: labelStyle }, periodTag) : null
        ));
    }







    function inPeriod(timeMs, period) {
      const now = Date.now();
      const t = Number(timeMs) || 0;
      if (!t || t > now + 60_000) return false;
      if (period === 'all') return true;
      const days = period === 'month' ? 30 : period === 'week' ? 7 : 1;
      return now - t <= days * 24 * 3600 * 1000;
    }
    function periodLabel(period) {
      return period === 'all' ? '全部' : period === 'month' ? '一月' : period === 'week' ? '一周' : '一日';
    }
    function periodTagChar(period) {
      return period === 'all' ? '全' : period === 'week' ? '周' : period === 'month' ? '月' : '日';
    }
    const DASHBOARD_PERIOD_KEY = 'dsh-usage-cost:dashboard-period';
    function validPeriodValue(v) { return v === 'all' || v === 'day' || v === 'week' || v === 'month'; }
    function readDashboardPeriod() {
      try {
        if (typeof localStorage === 'undefined') return null;
        const p = localStorage.getItem(DASHBOARD_PERIOD_KEY);
        return validPeriodValue(p) ? p : null;
      } catch (err) { return null; }
    }
    function writeDashboardPeriod(v) {
      try { if (typeof localStorage !== 'undefined' && validPeriodValue(v)) localStorage.setItem(DASHBOARD_PERIOD_KEY, v); } catch (err) {}
    }
    const DASHBOARD_LABEL_KEY = 'dsh-usage-cost:dashboard-label-mode';
    const DASHBOARD_AMOUNT_KEY = 'dsh-usage-cost:dashboard-amount-mode';
    const LAST_SESSION_KEY = 'dsh-usage-cost:last-session-id';
    const DASHBOARD_LABEL_VALUES = new Set(['range', 'value', 'combo']);
    const DASHBOARD_AMOUNT_VALUES = new Set(['usage', 'totalUsage', 'totalBalance', 'balance', 'usage/totalUsage', 'usage/balance', 'totalUsage/balance']);
    function readStoredChoice(key, valid) {
      try {
        if (typeof localStorage === 'undefined') return null;
        const v = localStorage.getItem(key);
        return v && valid.has(v) ? v : null;
      } catch (err) { return null; }
    }
    function writeStoredChoice(key, value, valid) {
      try { if (typeof localStorage !== 'undefined' && valid.has(value)) localStorage.setItem(key, value); } catch (err) {}
    }
    function readDashboardLabelMode() { return readStoredChoice(DASHBOARD_LABEL_KEY, DASHBOARD_LABEL_VALUES); }
    function readDashboardAmountMode() { return readStoredChoice(DASHBOARD_AMOUNT_KEY, DASHBOARD_AMOUNT_VALUES); }
    function readLastSessionId() {
      try { if (typeof localStorage === 'undefined') return null; return localStorage.getItem(LAST_SESSION_KEY) || null; } catch (err) { return null; }
    }
    function writeLastSessionId(v) {
      try { if (typeof localStorage !== 'undefined' && v) localStorage.setItem(LAST_SESSION_KEY, String(v)); } catch (err) {}
    }

    const sessionSpendCache = new WeakMap();
    function sessionSpendInPeriod(snapshot, period, model) {
      let cache = sessionSpendCache.get(snapshot);
      if (!cache) { cache = {}; sessionSpendCache.set(snapshot, cache); }
      const key = String(period || 'day') + '|' + String(model || '');
      if (cache[key] !== undefined) return cache[key];
      let total = 0;
      try {
        for (const node of snapshot.nodes.values()) {
          if (!node || node.kind !== 'assistant-step' || !node.data) continue;
          const usage = node.data.usage || (node.data.finalNode && node.data.finalNode.usage);
          if (!usage) continue;
          const time = node.data.time || (node.data.finalNode && node.data.finalNode.time) || Date.now();
          if (!inPeriod(time, period)) continue;
          total += detailOf(usage, time, model).cost;
        }
      } catch (err) {}
      cache[key] = total;
      return total;
    }

    const sessionRowsCache = new WeakMap();
    function sessionRows(snapshot, model) {
      let cache = sessionRowsCache.get(snapshot);
      if (!cache) { cache = {}; sessionRowsCache.set(snapshot, cache); }
      const key = String(model || '');
      if (cache[key]) return cache[key];
      const rows = [];
      try {
        for (const node of snapshot.nodes.values()) {
          if (!node || node.kind !== 'assistant-step' || !node.data) continue;
          const usage = node.data.usage || (node.data.finalNode && node.data.finalNode.usage) || {};
          const fin = node.data.finalNode;
          const time = node.data.time || (fin && fin.time) || 0;
          const detail = detailOf(usage, time, model);
          rows.push({
            messageId: fin && fin.messageId, nodeKey: node.key || node.id || null, time, cost: detail.cost,
            tokens: detail.hit + detail.miss + detail.out, peak: detail.peak,
          });
        }
      } catch (err) {}
      rows.sort((a, b) => a.time - b.time);
      cache[key] = rows;
      return rows;
    }

    function rowsEqual(a, b) {
      if (a === b) return true;
      if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
      for (let i = 0; i < a.length; i++) {
        const x = a[i], y = b[i];
        if (x === y) continue;
        if (!x || !y) return false;
        if (x.messageId !== y.messageId || x.time !== y.time || x.cost !== y.cost || x.tokens !== y.tokens || x.peak !== y.peak || x.nodeKey !== y.nodeKey) return false;
      }
      return true;
    }
    function messageDataEqual(a, b) {
      if (a === b) return true;
      if (!a || !b) return false;
      return a.time === b.time && a.turn === b.turn && a.finalNode === b.finalNode && a.usage === b.usage;
    }

    function costBuckets(rows) {
      let peak = 0, off = 0;
      for (const row of rows || []) { if (row.peak) peak += row.cost; else off += row.cost; }
      return { peak, off, total: peak + off };
    }

    function moneySymbol(currency) { return String(currency || 'CNY').toUpperCase() === 'USD' ? '$' : '¥'; }
    function rangeLabelText(mode, value, range, currency, rate) {
      const sym = moneySymbol(currency);
      if (mode === 'range') return sym + fmtRange(range, currency, rate);
      if (mode === 'combo') return fmtCost(value, currency, rate) + ' / ' + sym + fmtRange(range, currency, rate);
      return fmtCost(value, currency, rate);
    }

    function overRangeText(mode, value, range, overMode, currency, rate) {
      const v = Number(value) || 0;
      const r = Number(range) || 0;
      if (!(v > r + 1e-9)) return rangeLabelText(mode, v, r, currency, rate);
      if (overMode === 'keepRange') return rangeLabelText('range', v, r, currency, rate);
      if (overMode === 'rangePlusExcess') return moneySymbol(currency) + fmtRange(r, currency, rate) + ' + 超 ' + fmtCost(Math.max(0, v - r), currency, rate);
      return fmtCost(v, currency, rate);
    }
    function rightAmountText(mode, vals, currency, rate) {
      const one = (kind) => {
        if (kind === 'usage') return fmtCost(vals.usage, currency, rate);
        if (kind === 'totalUsage') return fmtCost(vals.totalUsage, currency, rate);
        if (kind === 'totalBalance') return fmtCost(vals.totalBalance, currency, rate);
        if (kind === 'balance') return fmtCost(vals.balance, currency, rate);
        return '';
      };
      const parts = String(mode || 'usage').split('/').map((x) => x.replace(/^totalBalance$/, 'totalBalance').replace(/^totalUsage$/, 'totalUsage'));
      return parts.map(one).filter(Boolean).join(' / ');
    }
    function innerToneNameFor(value, orange, red) {
      const v = Number(value) || 0;
      const o = Number(orange);
      const r = Number(red);
      if (Number.isFinite(r) && v > r) return 'red';
      if (Number.isFinite(o) && v > o) return 'orange';
      return 'normal';
    }
    function outerToneNameFor(balance, orange, red, over) {
      if (balance !== null && balance !== undefined && Number.isFinite(Number(balance))) {
        const b = Number(balance);
        const o = Number(orange);
        const r = Number(red);
        if (Number.isFinite(r) && b <= r) return 'red';
        if (Number.isFinite(o) && b <= o) return 'orange';
      }
      return over ? 'over' : 'normal';
    }

    // ---------- visual state ----------
    const TONES = {
      normal: { main: '#e9eaec', track: 'rgba(233,234,236,.16)', text: 'inherit', ring: 'neutral', glow: 'rgba(255,255,255,.26)' },
      orange: { main: '#f5a524', track: 'rgba(245,165,36,.18)', text: 'inherit', ring: 'orange', glow: 'rgba(245,165,36,.42)' },
      red: { main: '#f2545b', track: 'rgba(242,84,91,.18)', text: 'inherit', ring: 'red', glow: 'rgba(242,84,91,.42)' },
      over: { main: '#8f9297', track: 'rgba(143,146,151,.22)', text: '#8f9297', ring: 'over', glow: 'rgba(180,185,195,.18)' },
    };
    // Light theme: swap only the neutral white ring to black and use a dark
    // track; orange/red/blue accents keep the exact dark-theme colors.
    const LIGHT_TONES = {
      normal: { main: '#111111', track: 'rgba(0,0,0,.28)', text: 'inherit', ring: 'neutral', glow: 'rgba(0,0,0,.22)' },
      orange: { main: '#d97706', track: 'rgba(217,119,6,.18)', text: 'inherit', ring: 'orange', glow: 'rgba(217,119,6,.30)' },
      red: { main: '#dc2626', track: 'rgba(220,38,38,.18)', text: 'inherit', ring: 'red', glow: 'rgba(220,38,38,.30)' },
      over: { main: '#4b5563', track: 'rgba(75,85,99,.22)', text: '#4b5563', ring: 'over', glow: 'rgba(75,85,99,.16)' },
    };
    function innerToneColors(dark, toneName) {
      const maps = dark ? {
        normal: { main: '#8fc7ff', track: 'rgba(143,199,255,.18)', glow: 'rgba(120,190,255,.42)' },
        orange: { main: '#f5a524', track: 'rgba(245,165,36,.18)', glow: 'rgba(245,165,36,.42)' },
        red: { main: '#f2545b', track: 'rgba(242,84,91,.20)', glow: 'rgba(242,84,91,.42)' },
      } : {
        normal: { main: '#2563eb', track: 'rgba(37,99,235,.22)', glow: 'rgba(37,99,235,.32)' },
        orange: { main: '#d97706', track: 'rgba(217,119,6,.20)', glow: 'rgba(217,119,6,.30)' },
        red: { main: '#dc2626', track: 'rgba(220,38,38,.20)', glow: 'rgba(220,38,38,.30)' },
      };
      return maps[toneName] || maps.normal;
    }

    function isDarkTheme() {
      try {
        return !!(typeof document !== 'undefined' && document.body && document.body.hasAttribute('data-ds-dark-theme'));
      } catch (err) { return false; }
    }

    const themeListeners = new Set();
    let themeDark = isDarkTheme();
    let themeObserver = null;
    function notifyTheme() {
      const next = isDarkTheme();
      if (next === themeDark) return;
      themeDark = next;
      for (const fn of [...themeListeners]) { try { fn(); } catch (err) {} }
    }
    function watchTheme() {
      if (themeObserver || typeof document === 'undefined' || !document.body || typeof MutationObserver === 'undefined') return;
      themeObserver = new MutationObserver(notifyTheme);
      themeObserver.observe(document.body, { attributes: true, attributeFilter: ['data-ds-dark-theme'] });
    }
    function useDarkTheme() {
      const [dark, setDark] = useState(isDarkTheme);
      useEffect(() => {
        watchTheme();
        const sync = () => { const next = isDarkTheme(); themeDark = next; setDark(next); };
        const onChange = () => setDark(themeDark);
        themeListeners.add(onChange);
        sync();
        return () => { themeListeners.delete(onChange); };
      }, []);
      return dark;
    }

    function stateFrom(overview) {
      const ready = !!overview;
      const balObj = ready && overview && overview.balance ? overview.balance : null;
      const balanceKnown = !!(balObj && balObj.ok === true && Number.isFinite(Number(balObj.total)));
      const balance = balanceKnown ? Number(balObj.total) : null;
      return { ready, balance, balanceKnown, balObj };
    }

    /** Short range label: 0.25 keeps two decimals, everything else one or none. */
    function fmtRange(value, currency, rate) {
      let n = Number(value);
      if (!Number.isFinite(n)) return '0';
      const usd = String(currency || 'CNY').toUpperCase() === 'USD';
      if (usd) n = n / fxNum(rate);
      if (Math.abs(n - 0.25) < 1e-9) return '0.25';
      if (usd) return String(Math.round(n * 100) / 100);
      return String(Math.round(n * 10) / 10);
    }

    // ---------- icon ----------
    function labelUnits(label) {
      let w = 0;
      for (const ch of String(label || '')) {
        if (ch === '%') w += 7.2;
        else if (ch === '¥') w += 6.4;
        else if (ch === '.' || ch === ',') w += 2.6;
        else w += 4.8;
      }
      return w;
    }

    function CoinIcon({ outerFrac, innerFrac, outerToneName, innerToneName, innerLabel, outerLabel, currency, dark = true, periodTag }) {
      const maxW = Math.max(labelUnits(innerLabel), labelUnits(outerLabel));
      const periodW = periodTag ? 7.6 : 0;
      const xMin = Math.min(3.5 - maxW - 0.6, 3.5 - periodW - 0.6);
      const xMax = 19.5 + maxW + 0.6;
      const vbW = xMax - xMin;
      const pxW = (vbW * 20 / 24).toFixed(2);
      const palette = dark ? TONES : LIGHT_TONES;
      const tone = palette[outerToneName] || palette.normal;
      const innerTone = innerToneName || (innerFrac > 0.75 ? 'red' : 'normal');
      const innerPalette = innerToneColors(dark, innerTone);
      const innerColor = innerPalette.main;
      const innerTrack = innerPalette.track;
      const innerGlow = innerPalette.glow;
      const labelStroke = dark ? '#000' : '#fff';
      const oDash = clamp01(outerFrac) * C_OUTER;
      const iDash = clamp01(innerFrac) * C_INNER;
      const labelStyle = { fontFamily: '-apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif' };
      return h('span', { style: { position: 'relative', display: 'inline-flex', width: pxW + 'px', height: 20, flex: 'none', overflow: 'visible' } },
        h('svg', { viewBox: xMin.toFixed(1) + ' 0 ' + vbW.toFixed(1) + ' 24', width: pxW, height: 20, 'aria-hidden': true, style: { display: 'block', overflow: 'visible' } },
          h('circle', { cx: 12, cy: 12, r: 9.3, fill: 'none', stroke: tone.track, strokeWidth: 1.3 }),
          h('circle', { className: 'uc-rp', cx: 12, cy: 12, r: 9.3, fill: 'none', stroke: tone.main, strokeWidth: 1.3, strokeLinecap: 'round', strokeDasharray: (outerToneName === 'over' ? 0 : oDash) + ' ' + Math.max(0, C_OUTER - (outerToneName === 'over' ? 0 : oDash)), transform: 'rotate(-90 12 12)', style: { filter: 'drop-shadow(0 0 2.4px ' + tone.glow + ')', opacity: outerToneName !== 'over' && oDash > 0.0001 ? 1 : 0 } }),
          h('circle', { cx: 12, cy: 12, r: 6.6, fill: 'none', stroke: innerTrack, strokeWidth: 1.1 }),
          h('circle', { className: 'uc-rp', cx: 12, cy: 12, r: 6.6, fill: 'none', stroke: innerColor, strokeWidth: 1.3, strokeLinecap: 'round', strokeDasharray: iDash + ' ' + Math.max(0, C_INNER - iDash), transform: 'rotate(-90 12 12)', style: { filter: 'drop-shadow(0 0 2.4px ' + innerGlow + ')', opacity: iDash > 0.0001 ? 1 : 0 } }),
          h('g', { transform: 'translate(12 12) scale(0.7) translate(-10 -10)' },
            String(currency || 'CNY').toUpperCase() === 'USD'
              ? h('text', { x: 10, y: 14.6, fontSize: 12, fontWeight: 700, textAnchor: 'middle', fill: tone.main, stroke: 'none', style: Object.assign({}, labelStyle, { filter: 'drop-shadow(0 0 2px ' + tone.glow + ')' }) }, '$')
              : h('path', { d: 'M7.4 6.1 L10 10.5 M12.6 6.1 L10 10.5 M10 10.5 V15 M7.4 10.5 H12.6 M7.4 12.8 H12.6', fill: 'none', stroke: tone.main, strokeWidth: 1.3, strokeLinecap: 'round', strokeLinejoin: 'round', style: { filter: 'drop-shadow(0 0 2px ' + tone.glow + ')' } })),
          h('polyline', { points: '3.25,5.7 4.8,5.7 6.87,6.87', fill: 'none', stroke: innerColor, strokeWidth: 0.7, strokeLinecap: 'round', strokeLinejoin: 'round' }),
          h('polyline', { points: '23.6,16.0 23.6,13.4 21.95,12.0', fill: 'none', stroke: tone.main, strokeWidth: 0.8, strokeLinecap: 'round', strokeLinejoin: 'round' }),
          h('text', { x: 19.5, y: 21.8, fontSize: 8, fontWeight: 400, textAnchor: 'start', fill: tone.main, stroke: labelStroke, strokeWidth: 1.6, strokeLinejoin: 'round', paintOrder: 'stroke', style: labelStyle }, outerLabel),
          h('text', { x: 3.5, y: 7.5, fontSize: 8, fontWeight: 400, textAnchor: 'end', fill: innerColor, stroke: labelStroke, strokeWidth: 1.6, strokeLinejoin: 'round', paintOrder: 'stroke', style: labelStyle }, innerLabel),
          periodTag ? h('text', { className: 'uc-period-tag', x: 3.3, y: 21.9, fontSize: 7, fontWeight: 400, textAnchor: 'end', fill: dark ? '#9aa0a6' : '#4b5563', stroke: labelStroke, strokeWidth: 1.2, strokeLinejoin: 'round', paintOrder: 'stroke', style: labelStyle }, periodTag) : null,
        ));
    }

    const RING_TONES = {
      neutral: { a: '#70757d', b: '#f3f4f6', track: 'rgba(255,255,255,.10)', glow: 'rgba(255,255,255,.18)' },
      usage: { a: '#4f9eff', b: '#b7dfff', track: 'rgba(143,199,255,.15)', glow: 'rgba(120,190,255,.28)' },
      orange: { a: '#d97706', b: '#ffd27a', track: 'rgba(245,165,36,.15)', glow: 'rgba(245,165,36,.25)' },
      red: { a: '#d33c49', b: '#ff8a93', track: 'rgba(242,84,91,.15)', glow: 'rgba(242,84,91,.25)' },
    };
    let ringSeq = 0;
    function Ring({ frac, text, label, tone, size }) {
      const C = 2 * Math.PI * 46;
      const dash = clamp01(frac) * C;
      const g = RING_TONES[tone] || RING_TONES.neutral;
      const gid = 'ucr' + (++ringSeq) + Math.random().toString(36).slice(2, 6);
      return h('div', { className: 'uc-ring uc-ring-' + size },
        h('svg', { viewBox: '0 0 120 120', 'aria-hidden': true },
          h('defs', null,
            h('linearGradient', { id: gid, x1: '0', y1: '0', x2: '1', y2: '1' },
              h('stop', { offset: '0%', stopColor: g.a }), h('stop', { offset: '100%', stopColor: g.b }))),
          h('circle', { cx: 60, cy: 60, r: 54, fill: 'none', stroke: 'rgba(255,255,255,.07)', strokeWidth: 1, strokeDasharray: '1 5' }),
          h('circle', { cx: 60, cy: 60, r: 46, fill: 'none', stroke: g.track, strokeWidth: 4 }),
          h('circle', { className: 'uc-rp', cx: 60, cy: 60, r: 46, fill: 'none', stroke: 'url(#' + gid + ')', strokeWidth: 4, strokeLinecap: 'round', strokeDasharray: dash + ' ' + Math.max(0, C - dash), transform: 'rotate(-90 60 60)', style: { filter: 'drop-shadow(0 0 5px ' + g.glow + ')' } })),
        h('div', { className: 'uc-ring-center' }, h('div', { className: 'uc-ring-pct' }, text), label ? h('div', { className: 'uc-ring-label' }, label) : null));
    }

    const CSS = `
      .uc-overlay{position:fixed;inset:0;z-index:4000;background:rgba(0,0,0,.58);display:flex;align-items:center;justify-content:center;padding:16px;overflow:auto}
      .uc-overlay-topright{align-items:flex-start;justify-content:flex-end;padding:calc(env(safe-area-inset-top,0px) + 12px) calc(env(safe-area-inset-right,0px) + 12px) 12px 12px}
      .uc-sheet{width:min(430px,94vw);max-height:92vh;overflow:auto;box-sizing:border-box;background:#1a1b1e;border:1px solid #2c2d32;border-radius:18px;padding:16px 16px 18px;color:#e7e8ea;font-size:13px;line-height:1.55;box-shadow:0 24px 70px rgba(0,0,0,.55);font-family:-apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Hiragino Sans GB","Microsoft YaHei",sans-serif}
      .uc-head{display:flex;justify-content:space-between;align-items:flex-start;gap:12px}
      .uc-title{font-size:15px;font-weight:650}
      .uc-sub{font-size:11.5px;color:#8d8f95;margin-top:2px}
      .uc-close{border:0;background:transparent;color:#8d8f95;font-size:21px;line-height:1;padding:0 2px;cursor:pointer}
      .uc-top{display:flex;justify-content:center;padding:4px 0 0}
      .uc-pair{display:flex;justify-content:center;align-items:flex-end;gap:14px;padding:0 0 8px}
      .uc-ring{position:relative;flex:none;display:inline-flex;align-items:center;justify-content:center}
      .uc-ring svg{display:block;width:100%;height:100%}
      .uc-ring-top{width:138px;height:138px}
      .uc-ring-big{width:98px;height:98px}
      .uc-ring-small{width:76px;height:76px}
      .uc-ring-center{position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:2px;text-align:center}
      .uc-ring-pct{font-weight:700;line-height:1.15;font-variant-numeric:tabular-nums;letter-spacing:-.3px}
      .uc-ring-top .uc-ring-pct{font-size:26px}
      .uc-ring-big .uc-ring-pct{font-size:19px}
      .uc-ring-small .uc-ring-pct{font-size:14px}
      .uc-ring-label{font-size:11px;color:#8d8f95}
      .uc-ring-small .uc-ring-label{font-size:10px}
      .uc-rp{transition:stroke-dasharray 1s cubic-bezier(.2,.8,.2,1), stroke .35s ease}
      .uc-dual-num{font-size:27px;font-weight:700;line-height:1.1;font-variant-numeric:tabular-nums}
      .uc-dual-label{font-size:11.5px;opacity:.62}
      .uc-section{font-size:11.5px;color:#8d8f95;margin:12px 0 7px}
      .uc-card{border:1px solid #2a2b30;border-radius:12px;background:#151619;padding:10px 12px}
      .uc-card + .uc-card{margin-top:8px}
      .uc-row{display:flex;justify-content:space-between;align-items:center;gap:14px}
      .uc-label{font-size:12.5px;color:#d9dbde}
      .uc-label .uc-mini{color:#8d8f95;font-size:11px;margin-left:4px}
      .uc-value{font-size:17px;font-weight:650;text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap}
      .uc-settings{display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-top:9px;padding-top:9px;border-top:1px solid #25262a}
      .uc-lbl{font-size:11.5px;color:#8d8f95}
      .uc-seg{display:inline-flex;padding:2px;gap:2px;border-radius:9px;background:#202125;border:1px solid #2a2b30}
      .uc-seg button{border:0;background:transparent;color:#8d8f95;font:inherit;font-size:11.5px;padding:4px 9px;border-radius:7px;cursor:pointer}
      .uc-seg button.active{background:#303237;color:#f2f3f4}
      .uc-input{width:78px;height:30px;padding:0 8px;border-radius:8px;border:1px solid #2a2b30;background:#202125;color:#e7e8ea;font:inherit;font-size:12.5px;outline:none}
      .uc-input:disabled{opacity:.45}
      .uc-check{display:inline-flex;align-items:center;gap:5px;font-size:12px;color:#d9dbde;cursor:pointer}
      .uc-input-sm{width:58px}
      .uc-settings-actions{display:flex;justify-content:flex-end;width:100%;margin-top:8px}
      .uc-save{border:1px solid #4b4d53;background:#32343a;color:#eef0f2;font:inherit;font-size:12px;padding:6px 12px;border-radius:9px;cursor:pointer}
      .uc-save:disabled{opacity:.5;cursor:default}
      .uc-hint{font-size:11px;color:#6f7278;margin-top:7px}
      .uc-details{display:flex;flex-direction:column;gap:5px}
      .uc-drow{display:flex;justify-content:space-between;gap:16px;font-size:12px}
      .uc-drow span:first-child{color:#8d8f95;flex:none}
      .uc-drow span:last-child{color:#d5d7da;text-align:right;font-variant-numeric:tabular-nums}
      .uc-mix{margin-top:10px}
      .uc-mix-head{display:flex;justify-content:space-between;font-size:11px;margin-bottom:4px}
      .uc-mix-peak-l{color:#f5a524}
      .uc-mix-off-l{color:#7cc4ff}
      .uc-mix-bar{display:flex;height:8px;border-radius:999px;overflow:hidden;background:#26272b}
      .uc-mix-peak{background:linear-gradient(90deg,#e0900f,#ffd27a)}
      .uc-mix-off{background:linear-gradient(90deg,#4f9eff,#a8d8ff)}
      .uc-trend{margin-top:2px}
      .uc-trend-head{display:flex;justify-content:space-between;align-items:flex-start;gap:12px}
      .uc-trend-title{font-size:12.5px;font-weight:600;color:inherit;opacity:.88;line-height:1.35}
      .uc-trend-title span{font-weight:400;color:inherit;opacity:.55}
      .uc-trend-sub{font-size:10.5px;line-height:1.5;color:inherit;opacity:.5;margin-top:3px}
      .uc-trend-count{font-size:10.5px;color:inherit;opacity:.45;white-space:nowrap;font-variant-numeric:tabular-nums}
      .uc-trend-scroll{overflow-x:auto;overflow-y:hidden;margin-top:8px;padding-bottom:2px;touch-action:pan-x;-webkit-overflow-scrolling:touch;scrollbar-width:thin;scrollbar-color:rgba(128,128,128,.35) transparent}
      .uc-trend-scroll::-webkit-scrollbar{height:5px}
      .uc-trend-scroll::-webkit-scrollbar-thumb{background:rgba(128,128,128,.35);border-radius:99px}
      .uc-trend-canvas{position:relative}
      .uc-trend-canvas svg{display:block;overflow:visible}
      .uc-trend-grid{stroke:rgba(128,128,128,.22);stroke-width:1}
      .uc-trend-line{fill:none;stroke:#4f9eff;stroke-width:1;stroke-linejoin:round;stroke-linecap:round}
      .uc-trend-point{cursor:pointer;transform-box:fill-box;transform-origin:center}
      .uc-trend-point .dot{stroke:#0b111a;stroke-width:1.2}
      .uc-trend-in{animation:ucTrendIn .28s cubic-bezier(.2,.8,.2,1) both}
      .uc-trend-out{animation:ucTrendOut .3s cubic-bezier(.4,0,1,1) both}
      @keyframes ucTrendIn{from{opacity:0;transform:scale(.25)}to{opacity:1;transform:scale(1)}}
      @keyframes ucTrendOut{to{opacity:0;transform:scale(.12)}}
      .uc-trend-tip{position:absolute;z-index:3;width:158px;box-sizing:border-box;padding:7px 9px;border-radius:8px;border:1px solid #34363c;background:#0e1116;color:#e7e8ea;font-size:10.5px;line-height:1.45;box-shadow:0 8px 24px rgba(0,0,0,.45);pointer-events:none;transform:translateX(-50%)}
      .uc-trend-tip-label{font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
      .uc-trend-tip-index{opacity:.55;font-size:10px;margin-top:2px;font-variant-numeric:tabular-nums}
      .uc-usertext{font-size:12px;line-height:1.65;white-space:pre-wrap;word-break:break-word;color:inherit;opacity:.88;background:rgba(128,128,128,.08);border-radius:8px;padding:8px 10px;margin-top:6px}
      .uc-mobile-detail-btn{position:fixed;left:50%;bottom:22px;transform:translateX(-50%);z-index:10020;border:0;border-radius:999px;padding:10px 18px;background:#3f7ff0;color:#fff;font:inherit;font-size:13px;box-shadow:0 8px 24px rgba(0,0,0,.35);cursor:pointer}
      .uc-calls{display:flex;flex-direction:column;gap:3px;margin-top:6px}
      .uc-callrow{display:grid;grid-template-columns:64px 1fr 72px;gap:6px;align-items:center;font-size:11px;opacity:.75;padding:3px 0;border-bottom:1px solid rgba(128,128,128,.14)}
      .uc-callrow b{font-weight:600;opacity:.95;text-align:right;font-variant-numeric:tabular-nums}
      .uc-trend-tip-cost{font-size:12px;font-weight:650;color:#8fc7ff;margin:2px 0;font-variant-numeric:tabular-nums}
      .uc-trend-tip-detail{opacity:.62;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
      .uc-trend-empty{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;color:inherit;opacity:.45;font-size:11.5px;pointer-events:none}
      .uc-trend-plot{position:relative;margin-top:7px;cursor:crosshair;user-select:none;-webkit-user-select:none;touch-action:none;overflow:visible}
      .uc-trend-cursor{stroke:rgba(143,199,255,.55);stroke-width:1;stroke-dasharray:3 3;pointer-events:none;vector-effect:non-scaling-stroke}
      .uc-trend-plot svg{display:block;overflow:visible}
      .uc-trend-controls{display:flex;align-items:center;justify-content:space-between;gap:10px;margin-top:6px}
      .uc-trend-btn{border:1px solid rgba(128,128,128,.32);background:transparent;color:inherit;border-radius:7px;padding:4px 9px;font:inherit;font-size:11px;line-height:1.3;cursor:pointer;opacity:.82}
      .uc-trend-btn:hover:not(:disabled){opacity:1;background:rgba(128,128,128,.12)}
      .uc-trend-btn:disabled{opacity:.28;cursor:default}
      .uc-trend-span{font-size:10.5px;color:inherit;opacity:.48;text-align:center;flex:1;font-variant-numeric:tabular-nums}
    `;

    function UsagePage() {
      const overview = useOverview();
      const fx = useFx();
      const prefsResp = usePrefs('');
      const prefs = (prefsResp && prefsResp.effective) || DEFAULT_PREFS;
      const currency = prefs.currency === 'USD' ? 'USD' : 'CNY';
      const fxRate = fx.usdCny;
      const [data, setData] = useState(null);
      const [error, setError] = useState('');
      const [loading, setLoading] = useState(true);
      const [openId, setOpenId] = useState(null);
      const [details, setDetails] = useState({});
      const [detailError, setDetailError] = useState('');
      const [detailLoading, setDetailLoading] = useState('');
      const [period, setPeriod] = useState(() => {
        const stored = readDashboardPeriod();
        if (stored) return stored;
        return prefs && validPeriodValue(prefs.period) ? prefs.period : 'all';
      });
      const periodTouched = useRef(false);
      const [currencyBusy, setCurrencyBusy] = useState(false);
      const [gaugeOpen, setGaugeOpen] = useState(false);
      const [allPeriodTotals, setAllPeriodTotals] = useState(null);
      const [pointDetail, setPointDetail] = useState(null);
      const [selectedPoint, setSelectedPoint] = useState(null);
      const [selectionClear, setSelectionClear] = useState(0);
      const isTouch = isMobileBrowser();
      const [trendData, setTrendData] = useState(null);
      const [trendWindow, setTrendWindow] = useState([]);
      const [trendTotal, setTrendTotal] = useState(0);
      const [trendWindowStart, setTrendWindowStart] = useState(0);
      const [trendLoading, setTrendLoading] = useState(true);
      const [trendLoadingOlder, setTrendLoadingOlder] = useState(false);
      const [trendLoadingNewer, setTrendLoadingNewer] = useState(false);
      useEffect(() => {
        let alive = true;
        setLoading(true);
        fetch('/dsh-usage-cost/usage', { cache: 'no-store' })
          .then((r) => r.json().catch(() => ({ ok: false, error: 'HTTP ' + r.status })))
          .then((d) => { if (!alive) return; setData(d); setError(d && d.ok === false ? (d.error || '加载失败') : ''); })
          .catch((err) => { if (alive) setError(String((err && err.message) || err)); })
          .finally(() => { if (alive) setLoading(false); });
        return () => { alive = false; };
      }, []);
      useEffect(() => { fetchPrefs('', true).catch(() => {}); }, []);
      useEffect(() => {
        if (!selectedPoint || !isTouch) return undefined;
        const onDown = (e) => {
          const t = e.target;
          if (t && t.closest && (t.closest('.uc-trend') || t.closest('[data-uc-view-detail]'))) return;
          setSelectedPoint(null);
          setSelectionClear((v) => v + 1);
        };
        document.addEventListener('pointerdown', onDown, true);
        return () => document.removeEventListener('pointerdown', onDown, true);
      }, [selectedPoint, isTouch]);
      useEffect(() => {
        let alive = true;
        setTrendLoading(true);
        fetch('/dsh-usage-cost/trend?limit=20', { cache: 'no-store' })
          .then((r) => r.json().catch(() => ({ ok: false })))
          .then((d) => {
            if (!alive) return;
            const all = d && d.ok && Array.isArray(d.messages) ? d.messages : [];
            const total = Number(d && d.ok ? d.totalCount : 0) || all.length;
            setTrendData(all);
            setTrendWindow(all);
            setTrendTotal(total);
            setTrendWindowStart(Math.max(0, total - all.length));
          })
          .catch(() => { if (alive) { setTrendData([]); setTrendWindow([]); setTrendTotal(0); setTrendWindowStart(0); } })
          .finally(() => { if (alive) setTrendLoading(false); });
        return () => { alive = false; };
      }, []);
      useEffect(() => {
        if (!prefsResp || periodTouched.current) return;
        const stored = readDashboardPeriod();
        if (stored) { setPeriod(stored); return; }
        setPeriod(prefs && validPeriodValue(prefs.period) ? prefs.period : 'all');
      }, [prefsResp]);
      useEffect(() => {
        if (period === 'all' || allPeriodTotals) return undefined;
        let alive = true;
        fetch('/dsh-usage-cost/usage?period=' + encodeURIComponent(period), { cache: 'no-store' })
          .then((r) => r.json().catch(() => ({ ok: false })))
          .then((d) => {
            if (!alive) return;
            if (d && d.ok && d.periodTotals) setAllPeriodTotals(d.periodTotals);
            else setError('全部会话周期统计加载失败');
          })
          .catch(() => { if (alive) setError('全部会话周期统计加载失败'); });
        return () => { alive = false; };
      }, [period, allPeriodTotals]);
      async function changeCurrency(next) {
        if (currencyBusy || next === currency) return;
        setCurrencyBusy(true);
        try {
          await savePrefs('', { ...prefs, currency: next }, 'global', '');
        } catch (err) {
          setError('切换币种失败：' + String((err && err.message) || err));
        } finally { setCurrencyBusy(false); }
      }
      async function toggleSession(id) {
        if (openId === id) { setOpenId(null); return; }
        setOpenId(id); setDetailError('');
        if (details[id]) return;
        setDetailLoading(id);
        try {
          const r = await fetch('/dsh-usage-cost/usage?session=' + encodeURIComponent(id) + '&limit=20', { cache: 'no-store' });
          const d = await r.json().catch(() => ({ ok: false, error: 'HTTP ' + r.status }));
          if (!d || d.ok === false) throw new Error((d && d.error) || '加载失败');
          const msgs = (d.session && d.session.messages) || [];
          const total = Number(d.session && d.session.totalCount) || msgs.length;
          setDetails((prev) => ({ ...prev, [id]: { ...d.session, windowStart: Math.max(0, total - msgs.length), windowLoading: false } }));
        } catch (err) { setDetailError(String((err && err.message) || err)); }
        finally { setDetailLoading(''); }
      }
      async function loadDetailWindow(id, direction) {
        const cur = details[id];
        if (!cur || cur.windowLoading || !cur.messages) return;
        const total = Number(cur.totalCount) || cur.messages.length;
        const start = Number(cur.windowStart) || 0;
        const len = cur.messages.length;
        const end = start + len;
        let before, limit;
        if (direction === 'older') {
          if (start <= 0) return;
          before = start; limit = Math.min(20, start);
        } else {
          if (end >= total) return;
          limit = Math.min(20, total - end); before = end + limit;
        }
        setDetails((prev) => ({ ...prev, [id]: { ...prev[id], windowLoading: true } }));
        try {
          const r = await fetch('/dsh-usage-cost/session-window?session=' + encodeURIComponent(id) + '&before=' + before + '&limit=' + limit, { cache: 'no-store' });
          const d = await r.json().catch(() => ({ ok: false }));
          if (!d || !d.ok || !(d.messages || []).length) {
            setDetails((prev) => ({ ...prev, [id]: { ...prev[id], windowLoading: false } }));
            return;
          }
          const part = d.messages;
          let combined, newStart;
          if (direction === 'older') {
            combined = part.concat(cur.messages);
            if (combined.length > 100) combined = combined.slice(0, 100);
            newStart = Math.max(0, Number(d.start) || (start - part.length));
          } else {
            combined = cur.messages.concat(part);
            const drop = Math.max(0, combined.length - 100);
            combined = combined.slice(drop);
            newStart = start + drop;
          }
          setDetails((prev) => ({ ...prev, [id]: { ...prev[id], messages: combined, windowStart: newStart, windowLoading: false } }));
        } catch (err) {
          setDetails((prev) => ({ ...prev, [id]: { ...prev[id], windowLoading: false } }));
        }
      }
      const cardStyle = { border: '1px solid rgba(128,128,128,.25)', borderRadius: 12, padding: '12px 14px', marginBottom: 10 };
      const timeOf = (ms) => timeLabel(ms);
      const sessions = (data && data.sessions) || [];
      const balanceNum = overview && overview.balance && overview.balance.ok && Number.isFinite(Number(overview.balance.total)) ? Number(overview.balance.total) : null;
      const allTimeTotal = data && Number.isFinite(Number(data.allTotal)) ? Number(data.allTotal) : null;
      const periodTotal = period === 'all' ? allTimeTotal : (allPeriodTotals && Number.isFinite(Number(allPeriodTotals[period])) ? Number(allPeriodTotals[period]) : null);
      const gaugeInnerMin = Number.isFinite(Number(prefs.gaugeInnerMin)) ? Number(prefs.gaugeInnerMin) : DEFAULT_PREFS.gaugeInnerMin;
      const gaugeInnerCap = prefs.gaugeInnerCap === null || prefs.gaugeInnerCap === undefined ? null : (Number.isFinite(Number(prefs.gaugeInnerCap)) ? Number(prefs.gaugeInnerCap) : null);
      const gaugeOuterMin = Number.isFinite(Number(prefs.gaugeOuterMin)) ? Number(prefs.gaugeOuterMin) : DEFAULT_PREFS.gaugeOuterMin;
      const gaugeOuterCap = prefs.gaugeOuterCap === null || prefs.gaugeOuterCap === undefined ? null : (Number.isFinite(Number(prefs.gaugeOuterCap)) ? Number(prefs.gaugeOuterCap) : null);
      const gaugeInnerFixed = prefs.gaugeInnerFixed;
      const gaugeOuterFixed = prefs.gaugeOuterFixed;
      const gaugeOverLabelMode = prefs.gaugeOverLabelMode || 'keepValue';
      const gaugeInnerValue = periodTotal || 0;
      const ringRange = rangeFor(gaugeInnerValue, gaugeInnerCap, gaugeInnerMin, 'inner', true, gaugeInnerFixed);
      const ringFrac = gaugeInnerValue ? Math.max(0, gaugeInnerValue / ringRange) : 0;
      const balanceRange = rangeFor(balanceNum || 0, gaugeOuterCap, gaugeOuterMin, 'outer', true, gaugeOuterFixed);
      const balanceFrac = balanceNum ? Math.max(0, balanceNum / balanceRange) : 0;
      const balanceOver = balanceNum !== null && balanceNum > balanceRange + 1e-9;
      const gaugeInnerOrange = Number.isFinite(Number(prefs.gaugeInnerOrange)) ? Number(prefs.gaugeInnerOrange) : DEFAULT_PREFS.gaugeInnerOrange;
      const gaugeInnerRedThreshold = Number.isFinite(Number(prefs.gaugeInnerRed)) ? Number(prefs.gaugeInnerRed) : DEFAULT_PREFS.gaugeInnerRed;
      const gaugeOuterOrange = Number.isFinite(Number(prefs.gaugeOuterOrange)) ? Number(prefs.gaugeOuterOrange) : DEFAULT_PREFS.gaugeOuterOrange;
      const gaugeOuterRedThreshold = Number.isFinite(Number(prefs.gaugeOuterRed)) ? Number(prefs.gaugeOuterRed) : DEFAULT_PREFS.gaugeOuterRed;
      const gaugeInnerTone = innerToneNameFor(gaugeInnerValue, gaugeInnerOrange, gaugeInnerRedThreshold);
      const gaugeOuterTone = outerToneNameFor(balanceNum, gaugeOuterOrange, gaugeOuterRedThreshold, balanceOver);
      const innerLabelText = periodTotal === null ? '计算中…' : overRangeText('combo', gaugeInnerValue, ringRange, gaugeOverLabelMode, currency, fxRate);
      const outerLabelText = balanceNum === null ? '余额加载中…' : overRangeText('combo', balanceNum, balanceRange, gaugeOverLabelMode, currency, fxRate);
      const periodTabs = h('div', { style: { display: 'inline-flex', gap: 2, border: '1px solid rgba(128,128,128,.3)', borderRadius: 10, padding: 3, background: 'rgba(128,128,128,.10)' } },
        [['all', '全部'], ['day', '一日'], ['week', '一周'], ['month', '一月']].map(([id, label]) => h('button', { key: id, type: 'button', onClick: () => { periodTouched.current = true; setPeriod(id); }, style: { border: 0, borderRadius: 8, padding: '5px 12px', font: 'inherit', fontSize: 12, cursor: 'pointer', color: 'inherit', background: period === id ? 'rgba(128,128,128,.28)' : 'transparent' } }, label)));
      const currencyTabs = h('div', { style: { display: 'inline-flex', gap: 2, border: '1px solid rgba(128,128,128,.3)', borderRadius: 10, padding: 3, background: 'rgba(128,128,128,.10)' } },
        [['CNY', '¥ 人民币'], ['USD', '$ 美元']].map(([id, label]) => h('button', { key: id, type: 'button', disabled: currencyBusy, onClick: () => changeCurrency(id), style: { border: 0, borderRadius: 8, padding: '5px 12px', font: 'inherit', fontSize: 12, cursor: currencyBusy ? 'default' : 'pointer', opacity: currencyBusy ? 0.6 : 1, color: 'inherit', background: currency === id ? 'rgba(128,128,128,.28)' : 'transparent' } }, label)));
      const toolbar = h('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginBottom: 10 } }, periodTabs, currencyTabs);

      const top = h('div', { style: { fontSize: 11.5, opacity: 0.65, lineHeight: 1.75 } }, '只读统计：大表盘内圈 = 所有会话在所选周期的合计用量，外圈 = 账号余额；折线旁是「当前值 / 量程」。量程用表盘右上角「设置」单独调整；下方按会话列出各自用量。');
      const ringCard = h('div', { style: { ...cardStyle, position: 'relative', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '16px 16px 10px', marginBottom: 4, alignSelf: 'center', width: 'min(100%, 340px)' } },
        h('button', { type: 'button', onClick: () => setGaugeOpen(true), style: { position: 'absolute', top: 8, right: 8, border: '1px solid rgba(128,128,128,.35)', background: 'transparent', color: 'inherit', borderRadius: 8, padding: '4px 9px', font: 'inherit', fontSize: 11.5, cursor: 'pointer', opacity: 0.85 } }, '设置'),
        h(DualGauge, { innerFrac: ringFrac, outerFrac: balanceFrac, innerToneName: gaugeInnerTone, outerToneName: gaugeOuterTone, innerLabel: innerLabelText, outerLabel: outerLabelText, periodTag: periodTagChar(period), currency }));

      async function loadNewerTrend() {
        if (trendLoadingNewer || !trendWindow.length) return;
        const end = trendWindowStart + trendWindow.length;
        if (end >= trendTotal) return;
        const limit = Math.min(20, trendTotal - end);
        setTrendLoadingNewer(true);
        try {
          const r = await fetch('/dsh-usage-cost/trend-window?before=' + (end + limit) + '&limit=' + limit, { cache: 'no-store' });
          const d = await r.json().catch(() => ({ ok: false }));
          if (!d || !d.ok) return;
          const newer = d.messages || [];
          if (!newer.length) return;
          const combined = trendWindow.concat(newer);
          const drop = Math.max(0, combined.length - 100);
          setTrendWindow(combined.slice(drop));
          setTrendWindowStart(trendWindowStart + drop);
        } catch (err) {}
        finally { setTrendLoadingNewer(false); }
      }
      async function loadOlderTrend() {
        if (trendLoadingOlder || trendWindowStart <= 0) return;
        setTrendLoadingOlder(true);
        try {
          const r = await fetch('/dsh-usage-cost/trend-window?before=' + trendWindowStart + '&limit=20', { cache: 'no-store' });
          const d = await r.json().catch(() => ({ ok: false }));
          if (!d || !d.ok) return;
          const older = d.messages || [];
          if (!older.length) return;
          setTrendWindow((prev) => {
            const combined = older.concat(prev);
            return combined.length > 100 ? combined.slice(0, 100) : combined;
          });
          setTrendWindowStart(Math.max(0, Number(d.start) || (trendWindowStart - older.length)));
        } catch (err) {}
        finally { setTrendLoadingOlder(false); }
      }
      const trendRows = trendWindow.filter((m) => inPeriod(m.time, period));
      const trendBuckets = costBuckets(trendRows);
      const trendPeakShare = trendBuckets.total > 0 ? trendBuckets.peak / trendBuckets.total * 100 : 0;
      const trendPoints = trendRows.map((m) => ({
        cost: m.cost, time: m.time, peak: m.peak,
        label: m.sessionTitle || '未命名会话',
        detail: '消息 ' + shortIdOf(m.messageId) + ' · ' + timeLabel(m.time) + (m.peak ? ' · 峰时' : ' · 闲时') + ' · ' + fmtTokens(m.tokens) + ' tok',
        sessionId: m.sessionId, messageId: m.messageId, userText: m.userText || '', nodeKey: m.nodeKey || null,
      }));
      const trendPeakCard = h('div', { style: { ...cardStyle, marginBottom: 8 } },
        h('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10 } },
          h('div', { style: { fontSize: 12.5, fontWeight: 550 } }, '峰时 / 闲时用量'),
          h('div', { style: { fontSize: 12, opacity: 0.85, fontVariantNumeric: 'tabular-nums' } }, trendLoading ? '加载中…' : fmtCost(trendBuckets.peak, currency, fxRate) + ' / ' + fmtCost(trendBuckets.off, currency, fxRate))),
        h('div', { className: 'uc-mix' },
          h('div', { className: 'uc-mix-head' },
            h('span', { className: 'uc-mix-peak-l' }, '峰时 ' + fmtCost(trendBuckets.peak, currency, fxRate) + ' · ' + fmtPct(trendPeakShare)),
            h('span', { className: 'uc-mix-off-l' }, '闲时 ' + fmtCost(trendBuckets.off, currency, fxRate) + ' · ' + fmtPct(100 - trendPeakShare))),
          h('div', { className: 'uc-mix-bar' },
            h('div', { className: 'uc-mix-peak', style: { width: trendPeakShare + '%' } }),
            h('div', { className: 'uc-mix-off', style: { width: (trendBuckets.total > 0 ? 100 - trendPeakShare : 0) + '%' } }))));
      const trendCard = h('div', { style: { ...cardStyle, marginBottom: 10 } },
        h(UsageTrendChart, {
          points: trendPoints, currency, fxRate, title: '每条消息用量', subtitle: '全部会话 · 最近',
          loading: trendLoading, emptyText: '本周期还没有消息。', height: 150,
          totalCount: trendTotal || trendPoints.length, windowStart: trendWindowStart,
          windowEnd: trendWindowStart + trendWindow.length,
          onLoadOlder: loadOlderTrend, loadingOlder: trendLoadingOlder,
          onLoadNewer: loadNewerTrend, loadingNewer: trendLoadingNewer,
          onPointDetail: (p) => { if (p && p.sessionId && p.messageId) setPointDetail({ sessionId: p.sessionId, messageId: p.messageId, messageTime: p.time }); },
          onSelect: (p) => setSelectedPoint(p && p.sessionId && p.messageId ? { sessionId: p.sessionId, messageId: p.messageId, time: p.time } : null),
          clearKey: selectionClear,
        }));
      const rows = sessions.map((session) => {
        const open = openId === session.id;
        const detail = details[session.id];
        const totalText = (session.estimated ? '≈ ' : '') + fmtCost(session.totalCost || 0, currency, fxRate);
        const meta = (session.messageCount ? session.messageCount + ' 条消息' : '用量为估算') + ' · ' + timeOf(session.updatedAt || session.createdAt);
        const sessionPoints = detail ? (detail.messages || []).map((m, i) => ({
          cost: m.cost, time: m.time, peak: m.peak,
          label: shortUserText(m.userText, 26) || ('消息 ' + (i + 1)),
          detail: timeOf(m.time) + ' · ' + fmtTokens(m.tokens) + ' tok · ' + fmtCost(m.cost, currency, fxRate),
          sessionId: session.id, messageId: m.id, userText: m.userText || '', nodeKey: m.nodeKey || null,
        })) : [];
        const messages = detail ? (detail.messages || []).map((m, i) => h('div', { key: (m.id || 'msg') + '-' + i, onContextMenu: (e) => { e.preventDefault(); if (m.id) setPointDetail({ sessionId: session.id, messageId: m.id, messageTime: m.time }); }, title: m.userText || '', style: { display: 'grid', gridTemplateColumns: '112px 54px 1fr 76px', gap: 6, alignItems: 'center', fontSize: 11.5, padding: '4px 0', borderBottom: '1px solid rgba(128,128,128,.12)' } },
          h('span', { style: { opacity: 0.6 } }, timeOf(m.time)),
          h('span', { style: { color: m.peak ? '#f5a524' : '#7cc4ff' } }, m.peak ? '峰时' : '闲时'),
          h('span', { style: { opacity: 0.65, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, shortUserText(m.userText, 30) || (fmtTokens(m.tokens) + ' tok · ' + (m.model || ''))),
          h('span', { style: { textAlign: 'right', fontVariantNumeric: 'tabular-nums' } }, fmtCost(m.cost, currency, fxRate)))) : null;
        const body = open ? h('div', { style: { borderTop: '1px solid rgba(128,128,128,.2)', padding: '8px 14px 12px' } },
          detailLoading === session.id ? h('div', { style: { fontSize: 11.5, opacity: 0.6 } }, '正在读取消息用量…') : null,
          detailError && openId === session.id ? h('div', { style: { fontSize: 11.5, color: '#f2545b' } }, '读取失败：' + detailError) : null,
          detail && sessionPoints.length ? h('div', { style: { marginBottom: 8 } },
            h(UsageTrendChart, {
              points: sessionPoints, currency, fxRate, title: '本条会话消息用量', subtitle: session.title || '未命名会话',
              totalCount: Number(detail.totalCount) || sessionPoints.length,
              windowStart: Number(detail.windowStart) || 0,
              windowEnd: (Number(detail.windowStart) || 0) + sessionPoints.length,
              loadingOlder: !!detail.windowLoading, loadingNewer: !!detail.windowLoading,
              onLoadOlder: () => loadDetailWindow(session.id, 'older'),
              onLoadNewer: () => loadDetailWindow(session.id, 'newer'),
              onPointDetail: (p) => { if (p && p.messageId) setPointDetail({ sessionId: session.id, messageId: p.messageId, messageTime: p.time }); },
              onSelect: (p) => setSelectedPoint(p && p.messageId ? { sessionId: session.id, messageId: p.messageId, time: p.time } : null),
              clearKey: selectionClear,
              height: 118, emptyText: '没有消息。',
            })) : null,
          messages ? h('div', { style: { display: 'flex', flexDirection: 'column', gap: 4 } },
            h('div', { style: { fontSize: 10.5, opacity: 0.55, marginBottom: 2 } }, '共 ' + (detail.messages || []).length + ' 条消息'),
            messages) : null
        ) : null;
        return h('div', { key: session.id, style: { ...cardStyle, padding: 0, overflow: 'hidden', marginBottom: 8 } },
          h('button', { type: 'button', onClick: () => toggleSession(session.id), style: { width: '100%', textAlign: 'left', border: 0, background: 'transparent', color: 'inherit', cursor: 'pointer', padding: '10px 14px', font: 'inherit' } },
            h('div', { style: { display: 'flex', alignItems: 'center', gap: 8 } },
              h('div', { style: { flex: '1 1 auto', minWidth: 0, fontSize: 12.5, fontWeight: 550, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, session.title || '未命名会话'),
              h('span', { style: { fontSize: 11, opacity: 0.55, flex: 'none' } }, totalText),
              h('span', { style: { fontSize: 12, opacity: 0.5, flex: 'none' } }, open ? '▾' : '▸')),
            h('div', { style: { fontSize: 10.5, opacity: 0.5, marginTop: 3 } }, meta)),
          body);
      });

      return h('div', { style: { display: 'flex', flexDirection: 'column', gap: 4, maxWidth: 820 } },
        h('style', null, CSS),
        top, toolbar, ringCard, trendPeakCard, trendCard,
        loading ? h('div', { style: { fontSize: 12, opacity: 0.6 } }, '正在加载会话用量…') : null,
        error ? h('div', { style: { fontSize: 12, color: '#f2545b' } }, '加载失败：' + error) : null,
        rows,
        isTouch && selectedPoint && !pointDetail ? h('button', { type: 'button', className: 'uc-mobile-detail-btn', 'data-uc-view-detail': '1', onClick: () => setPointDetail({ sessionId: selectedPoint.sessionId, messageId: selectedPoint.messageId, messageTime: selectedPoint.time }) }, '查看该消息详情') : null,
        pointDetail ? h(MessageDetailOverlay, { sessionId: pointDetail.sessionId, messageId: pointDetail.messageId, messageTime: pointDetail.messageTime, currency, fxRate, onClose: () => setPointDetail(null) }) : null,
        gaugeOpen ? (ReactDOM && typeof ReactDOM.createPortal === 'function' ? ReactDOM.createPortal(h(GaugeSettings, { prefs, onClose: () => setGaugeOpen(false) }), document.body) : h(GaugeSettings, { prefs, onClose: () => setGaugeOpen(false) })) : null);
    }

    function hypotheticalCosts(detail) {
      if (!detail || !detail.prices) return { peak: 0, off: 0 };
      const p = detail.prices;
      const calc = (k) => (detail.hit * p.hit[k] + detail.miss * p.miss[k] + detail.out * p.out[k]) / 1e6;
      return { peak: calc(1), off: calc(0) };
    }
    function shortIdOf(id) {
      const s = String(id || '');
      return s ? s.slice(0, 8) : '';
    }
    function timeLabel(ms) {
      const n = Number(ms);
      if (!Number.isFinite(n) || n <= 0) return '未知';
      const tz = 8 * 3600 * 1000;
      const d = new Date(n + tz);
      const today = new Date(Date.now() + tz);
      const iso = d.toISOString();
      if (iso.slice(0, 10) === today.toISOString().slice(0, 10)) return iso.slice(11, 16);
      return iso.slice(0, 10) + ' ' + iso.slice(11, 16);
    }
    function isMobileBrowser() {
      try { return /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent || ''); } catch (err) { return false; }
    }
    function shortUserText(text, max) {
      const s = String(text || '').replace(/\s+/g, ' ').trim();
      return s ? s.slice(0, max || 24) : '';
    }
    async function jumpToChatNode(nodeKey) {
      if (!nodeKey) return false;
      const esc = String(nodeKey).replace(/\\/g, '\\\\').replace(/"/g, '\\"');
      const find = () => {
        try { return document.querySelector('[data-chat-node-key="' + esc + '"]') || document.querySelector('[data-chat-anchor-key="' + esc + '"]'); }
        catch (err) { return null; }
      };
      let el = find();
      for (let i = 0; !el && i < 40; i++) {
        const btn = [...document.querySelectorAll('button')].find((b) => !b.disabled && /加载更早|Load earlier|以前を読み込む/i.test((b.textContent || '').trim())) || document.querySelector('[class*="_older"] button:not(:disabled)');
        if (!btn) break;
        btn.click();
        await new Promise((resolve) => setTimeout(resolve, 450));
        el = find();
      }
      if (!el) return false;
      try {
        const turn = el.getAttribute('data-chat-turn');
        if (turn) {
          const turnBtn = document.querySelector('button[data-turn-process="' + turn + '"][aria-expanded="false"]');
          if (turnBtn) { turnBtn.click(); await new Promise((resolve) => setTimeout(resolve, 350)); el = find() || el; }
        }
        const group = el.closest('[data-step-process]');
        if (group) {
          const groupBtn = group.querySelector('button[aria-expanded="false"]');
          if (groupBtn) { groupBtn.click(); await new Promise((resolve) => setTimeout(resolve, 300)); el = find() || el; }
        }
        if (el.scrollIntoView) el.scrollIntoView({ behavior: 'smooth', block: 'center' });
        const prevOutline = el.style.outline;
        const prevOffset = el.style.outlineOffset;
        const prevRadius = el.style.borderRadius;
        el.style.outline = '2px solid rgba(124,196,255,.75)';
        el.style.outlineOffset = '4px';
        el.style.borderRadius = '12px';
        setTimeout(() => { el.style.outline = prevOutline; el.style.outlineOffset = prevOffset; el.style.borderRadius = prevRadius; }, 1800);
      } catch (err) {}
      return true;
    }
    function chartNiceMax(v) {
      const raw = Number(v) > 0 ? Number(v) * 1.15 : 0.01;
      const exp = Math.pow(10, Math.floor(Math.log10(raw)));
      const f = raw / exp;
      const n = f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10;
      return n * exp;
    }
    function UsageTrendChart({ points, currency, fxRate, title, subtitle, loading = false, emptyText = '暂无消息', height = 128, pageSize = 20, stepSize = 12, totalCount = 0, windowStart = 0, windowEnd = 0, onLoadOlder = null, loadingOlder = false, onLoadNewer = null, loadingNewer = false, onPointDetail = null, onSelect = null, clearKey = 0 }) {
      const list = Array.isArray(points) ? points.slice(-100) : [];
      const n = list.length;
      const dataKey = n + ':' + (n ? String(list[0] && list[0].time || '') + ':' + String(list[n - 1] && list[n - 1].time || '') : '');
      const maxStart = Math.max(0, n - pageSize);
      const plotRef = useRef(null);
      const pressRef = useRef(null);
      const pressTimerRef = useRef(null);
      const prevWindowStartRef = useRef(windowStart);
      const [width, setWidth] = useState(0);
      const [start, setStart] = useState(maxStart);
      const [tip, setTip] = useState(null);
      const fc = (v) => fmtCost(v, currency, fxRate);
      const maxValue = list.reduce((m, p) => Math.max(m, Number(p.cost) || 0), 0);
      const max = n ? chartNiceMax(maxValue) : 1;
      const currentWindowEnd = windowEnd > 0 ? windowEnd : windowStart + n;
      const visible = list.slice(start, start + pageSize);
      const visibleCount = visible.length;
      const pointGap = visibleCount > 1 ? width / (visibleCount - 1) : 0;
      const plotTop = 10;
      const plotBottom = 12;
      const plotH = Math.max(24, height - plotTop - plotBottom);
      function pointIndexAt(clientX) {
        const el = plotRef.current;
        if (!el || !n || !visibleCount) return -1;
        const rect = el.getBoundingClientRect();
        const local = visibleCount <= 1 ? 0 : Math.round((clientX - rect.left) / pointGap);
        return start + Math.max(0, Math.min(visibleCount - 1, local));
      }
      function setTipAt(clientX) {
        const index = pointIndexAt(clientX);
        const el = plotRef.current;
        if (!el || index < 0 || index >= n) return;
        setTip({ index });
        if (onSelect) onSelect(list[index]);
      }
      function clearPressTimer() {
        if (pressTimerRef.current) { clearTimeout(pressTimerRef.current); pressTimerRef.current = null; }
      }
      function startPress(e) {
        if (e.pointerType === 'mouse' && e.button !== 0) return;
        clearPressTimer();
        pressRef.current = { x: e.clientX, y: e.clientY };
        setTipAt(e.clientX);
        if (e.pointerType !== 'mouse' && onPointDetail) {
          const index = pointIndexAt(e.clientX);
          pressTimerRef.current = setTimeout(() => {
            if (index >= 0 && index < n) onPointDetail(list[index]);
            pressTimerRef.current = null;
          }, 620);
        }
        try { e.currentTarget.setPointerCapture(e.pointerId); } catch (err) {}
      }
      function movePress(e) {
        if (pressRef.current) {
          if (Math.abs(e.clientX - pressRef.current.x) > 6 || Math.abs(e.clientY - pressRef.current.y) > 6) clearPressTimer();
          setTipAt(e.clientX);
          return;
        }
        if (e.pointerType === 'mouse') setTipAt(e.clientX);
      }
      function endPress() {
        clearPressTimer();
        pressRef.current = null;
      }
      function openPointDetailAt(clientX) {
        const index = pointIndexAt(clientX);
        if (index < 0 || index >= n) return;
        setTip({ index });
        if (onSelect) onSelect(list[index]);
        if (onPointDetail) onPointDetail(list[index]);
      }
      useEffect(() => {
        const el = plotRef.current;
        if (!el) return undefined;
        const measure = () => setWidth(el.clientWidth);
        measure();
        let ro = null;
        if (typeof ResizeObserver !== 'undefined') { ro = new ResizeObserver(measure); ro.observe(el); }
        window.addEventListener('resize', measure);
        return () => { if (ro) ro.disconnect(); window.removeEventListener('resize', measure); };
      }, []);
      useEffect(() => {
        const movedOlder = windowStart < prevWindowStartRef.current;
        setStart(movedOlder ? 0 : maxStart);
        setTip(null);
        clearPressTimer();
        pressRef.current = null;
        prevWindowStartRef.current = windowStart;
        if (onSelect) onSelect(null);
      }, [dataKey, maxStart, windowStart]);
      useEffect(() => {
        setTip(null);
        if (onSelect) onSelect(null);
      }, [clearKey]);
      useEffect(() => () => { clearPressTimer(); }, []);
      const xAt = (j) => visibleCount <= 1 ? width : j * pointGap;
      const rendered = visible.map((p, j) => {
        const x = xAt(j);
        const y = plotTop + (1 - Math.min(1, Math.max(0, (Number(p.cost) || 0) / max))) * plotH;
        return { p, x, y, index: start + j };
      });
      const linePath = rendered.length > 1 ? rendered.map((r, idx) => (idx ? 'L' : 'M') + r.x.toFixed(1) + ' ' + r.y.toFixed(1)).join(' ') : '';
      const tipPoint = tip && tip.index >= start && tip.index < start + pageSize ? list[tip.index] : null;
      const tipX = tipPoint ? xAt(tip.index - start) : 0;
      const tipY = tipPoint ? plotTop + (1 - Math.min(1, Math.max(0, (Number(tipPoint.cost) || 0) / max))) * plotH : 0;
      const tipAbs = tipPoint ? windowStart + tip.index + 1 : 0;
      const displayAbs = n ? (tipPoint ? (windowStart + tip.index + 1) : (windowStart + start + Math.min(pageSize, n - start))) : 0;
      const tooltip = tipPoint ? h('div', { className: 'uc-trend-tip', style: { left: Math.max(76, Math.min(tipX, Math.max(76, width - 76))), top: Math.max(0, tipY - 64) } },
        h('div', { className: 'uc-trend-tip-label' }, tipPoint.label || ''),
        h('div', { className: 'uc-trend-tip-index' }, '第 ' + tipAbs + ' 条 / 共 ' + totalCount + ' 条'),
        h('div', { className: 'uc-trend-tip-cost' }, fc(tipPoint.cost)),
        tipPoint.detail ? h('div', { className: 'uc-trend-tip-detail' }, tipPoint.detail) : null) : null;
      function older() {
        setTip(null);
        if (start > 0) setStart((s) => Math.max(0, s - stepSize));
        else if (windowStart > 0 && onLoadOlder && !loadingOlder) onLoadOlder();
      }
      function newer() {
        setTip(null);
        if (start < maxStart) setStart((s) => Math.min(maxStart, s + stepSize));
        else if (currentWindowEnd < totalCount && onLoadNewer && !loadingNewer) onLoadNewer();
      }
      return h('div', { className: 'uc-trend' },
        h('div', { className: 'uc-trend-head' },
          h('div', null,
            h('div', { className: 'uc-trend-title' }, title, subtitle ? h('span', null, ' · ' + subtitle) : null),
            h('div', { className: 'uc-trend-sub' }, loading ? '正在加载…' : (n ? '自动量程 ' + fc(0) + ' – ' + fc(max) + ' · 每屏 ' + pageSize + ' 条 · 直接滑动查看折点' : emptyText))),
          h('div', { className: 'uc-trend-count' }, totalCount ? '共 ' + totalCount + ' 条' : '')),
        h('div', { className: 'uc-trend-plot', ref: plotRef, style: { height }, onPointerDown: startPress, onPointerMove: movePress, onPointerUp: endPress, onPointerCancel: endPress, onPointerLeave: endPress, onContextMenu: (e) => { e.preventDefault(); openPointDetailAt(e.clientX); } },
          h('svg', { width: width || 1, height, role: 'img', 'aria-label': title || '用量折线图' },
            [0, 0.25, 0.5, 0.75, 1].map((f) => h('line', { key: f, className: 'uc-trend-grid', x1: 0, x2: width || 1, y1: plotTop + plotH * f, y2: plotTop + plotH * f })),
            linePath ? h('path', { className: 'uc-trend-line', d: linePath }) : null,
            tipPoint ? h('line', { className: 'uc-trend-cursor', x1: tipX, x2: tipX, y1: 0, y2: height }) : null,
            tipPoint ? h('circle', { className: 'uc-trend-selected', cx: tipX, cy: tipY, r: 2.7, fill: '#8fc7ff', stroke: '#0b111a', strokeWidth: 1 }) : null),
          tooltip,
          (!n || loading) ? h('div', { className: 'uc-trend-empty' }, loading ? '正在加载消息折线…' : emptyText) : null),
        h('div', { className: 'uc-trend-controls' },
          h('button', { type: 'button', className: 'uc-trend-btn', disabled: loadingOlder || (start <= 0 && (windowStart <= 0 || !onLoadOlder)), onClick: older, 'aria-label': '查看更早的消息' }, loadingOlder ? '加载中…' : '‹ 更早'),
          h('span', { className: 'uc-trend-span' }, n ? ('第 ' + displayAbs + ' 条 / 共 ' + totalCount + ' 条') : (totalCount ? '第 — 条 / 共 ' + totalCount + ' 条' : '0 条')),
          h('button', { type: 'button', className: 'uc-trend-btn', disabled: loadingNewer || (start >= maxStart && (currentWindowEnd >= totalCount || !onLoadNewer)), onClick: newer, 'aria-label': '查看更新的消息' }, loadingNewer ? '加载中…' : '更新 ›')));
    }
    function MessageDetailOverlay({ sessionId, messageId, messageTime, currency, fxRate, onClose, onJump }) {
      const [data, setData] = useState(null);
      const [error, setError] = useState('');
      useEffect(() => {
        let alive = true;
        setData(null); setError('');
        fetch('/dsh-usage-cost/message-detail?session=' + encodeURIComponent(sessionId || '') + '&message=' + encodeURIComponent(messageId || '') + '&time=' + encodeURIComponent(String(messageTime || '')), { cache: 'no-store' })
          .then((r) => r.json().catch(() => ({ ok: false, error: 'HTTP ' + r.status })))
          .then((d) => { if (alive) { if (d && d.ok) setData(d); else setError((d && d.error) || '读取失败'); } })
          .catch((err) => { if (alive) setError(String((err && err.message) || err)); });
        return () => { alive = false; };
      }, [sessionId, messageId, messageTime]);
      const selected = data && data.selected;
      const calls = (data && data.calls) || [];
      const points = calls.map((m, idx) => ({
        cost: m.cost, time: m.time, peak: m.peak,
        label: '第 ' + (idx + 1) + ' 次调用',
        detail: '第 ' + (Number(m.step) || idx + 1) + ' 步 · ' + timeLabel(m.time) + ' · ' + fmtTokens(m.tokens) + ' tok',
      }));
      const userText = selected && selected.userText ? String(selected.userText) : '（这条消息没有记录到用户原话）';
      async function doJump() {
        if (!selected || !selected.nodeKey) return;
        if (onJump) await onJump(selected.nodeKey); else await jumpToChatNode(selected.nodeKey);
        if (onClose) onClose();
      }
      return h('div', { className: 'uc-overlay', onClick: onClose },
        h('style', null, CSS),
        h('div', { className: 'uc-sheet', role: 'dialog', 'aria-modal': 'true', 'aria-label': '消息详情', onClick: (e) => e.stopPropagation() },
          h('div', { className: 'uc-head', style: { display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12 } },
            h('div', null,
              h('div', { className: 'uc-title' }, '消息详情'),
              h('div', { className: 'uc-sub' }, data ? ('第 ' + (data.selectedIndex || 1) + ' 条 / 共 ' + (data.totalCount || 0) + ' 条') : '读取中…')),
            h('button', { type: 'button', className: 'uc-close', onClick: onClose, 'aria-label': '关闭' }, '×')),
          error ? h('div', { className: 'uc-hint', style: { color: '#f2545b' } }, '读取失败：' + error) : null,
          !data && !error ? h('div', { className: 'uc-hint' }, '正在读取这条消息…') : null,
          selected ? h('div', null,
            h('div', { className: 'uc-section' }, '玩家当时说的话'),
            h('div', { className: 'uc-usertext' }, userText),
            h('div', { className: 'uc-card', style: { marginTop: 8 } },
              h('div', { className: 'uc-drow' }, h('span', null, '这条消息合计'), h('span', null, fmtCost(selected.cost, currency, fxRate))),
              h('div', { className: 'uc-drow' }, h('span', null, 'Tokens'), h('span', null, fmtTokens(selected.tokens))),
              h('div', { className: 'uc-drow' }, h('span', null, '模型'), h('span', null, selected.model || '—')),
              h('div', { className: 'uc-drow' }, h('span', null, '调用次数'), h('span', null, String(calls.length)))),
            h('div', { className: 'uc-section' }, '这条消息的逐次调用费用'),
            h('div', { className: 'uc-card' },
              h(UsageTrendChart, {
                points, currency, fxRate, title: '每次调用费用', subtitle: '第 ' + (data.selectedIndex || 1) + ' 条消息',
                totalCount: calls.length, windowStart: 0, height: 120, emptyText: '没有调用明细。',
              })),
            h('div', { className: 'uc-calls' },
              calls.map((m, idx) => h('div', { key: (m.id || 'call') + '-' + idx, className: 'uc-callrow' },
                h('span', null, '第 ' + (Number(m.step) || idx + 1) + ' 步'),
                h('span', { style: { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, timeLabel(m.time) + ' · ' + fmtTokens(m.tokens) + ' tok'),
                h('b', null, fmtCost(m.cost, currency, fxRate))))),
            h('div', { style: { display: 'flex', justifyContent: 'flex-end', marginTop: 12, gap: 8 } },
              h('button', { type: 'button', className: 'uc-trend-btn', disabled: !selected.nodeKey, onClick: doJump }, selected.nodeKey ? '跳转到聊天' : '聊天中未加载，无法跳转'))) : null));
    }
    function DetailDialog({ kind, detail, prefs, sessionId, messageId, messageTime, cost, totalUsage, sessionTotal, balance, balanceKnown, period, periodRows, allRows, currency, fxRate, onClose, onSettings }) {
      const [tab, setTab] = useState('detail');
      const [viewPeriod, setViewPeriod] = useState(period);
      const fc = (v) => fmtCost(v, currency, fxRate);
      const fm = (v) => fmtMoney(v, currency, fxRate);
      const [fullRows, setFullRows] = useState(null);
      const [fullLoading, setFullLoading] = useState(false);
      const [fullSessionTotal, setFullSessionTotal] = useState(0);
      const [fullSessionTotalCost, setFullSessionTotalCost] = useState(0);
      const [fullPeriodTotals, setFullPeriodTotals] = useState(null);
      const [sessionWindowStart, setSessionWindowStart] = useState(0);
      const [loadingOlder, setLoadingOlder] = useState(false);
      const [loadingNewer, setLoadingNewer] = useState(false);
      const [historyShown, setHistoryShown] = useState(20);
      const [pointDetail, setPointDetail] = useState(null);
      const [selectedPoint, setSelectedPoint] = useState(null);
      const [selectionClear, setSelectionClear] = useState(0);
      const isTouch = isMobileBrowser();
      const isTotal = kind === 'total';
      useEffect(() => { setHistoryShown(20); }, [tab, fullRows]);
      useEffect(() => {
        if (!selectedPoint || !isTouch) return undefined;
        const onDown = (e) => {
          const t = e.target;
          if (t && t.closest && (t.closest('.uc-trend') || t.closest('[data-uc-view-detail]'))) return;
          setSelectedPoint(null);
          setSelectionClear((v) => v + 1);
        };
        document.addEventListener('pointerdown', onDown, true);
        return () => document.removeEventListener('pointerdown', onDown, true);
      }, [selectedPoint, isTouch]);
      useEffect(() => {
        if (!sessionId) return undefined;
        let alive = true;
        setFullLoading(true);
        fetch('/dsh-usage-cost/usage?session=' + encodeURIComponent(sessionId) + '&limit=20', { cache: 'no-store' })
          .then((r) => r.json().catch(() => ({ ok: false })))
          .then((d) => {
            if (!alive || !d || d.ok === false || !d.session) return;
            const msgs = d.session.messages || [];
            setFullRows(msgs.map((m) => ({ messageId: m.id, nodeKey: m.nodeKey || null, time: m.time, cost: m.cost, tokens: m.tokens, model: m.model, peak: m.peak, turn: m.turn, step: m.step, userText: m.userText || '' })));
            const total = Number(d.session.totalCount) || msgs.length;
            setFullSessionTotal(total);
            setFullSessionTotalCost(Number(d.session.totalCost) || 0);
            setFullPeriodTotals(d.session.periodTotals || null);
            setSessionWindowStart(Math.max(0, total - msgs.length));
          })
          .catch(() => {})
          .finally(() => { if (alive) setFullLoading(false); });
        return () => { alive = false; };
      }, [sessionId]);
      const nodeKeyById = new Map((allRows || []).map((row) => [row.messageId, row.nodeKey]));
      const historyRows = fullRows ? fullRows.map((row) => ({ ...row, nodeKey: row.nodeKey || nodeKeyById.get(row.messageId) || null })) : allRows;
      const allViewRows = fullRows || allRows;
      async function loadNewerSession() {
        if (!sessionId || loadingNewer || !fullRows) return;
        const end = sessionWindowStart + fullRows.length;
        if (end >= fullSessionTotal) return;
        const limit = Math.min(20, fullSessionTotal - end);
        setLoadingNewer(true);
        try {
          const r = await fetch('/dsh-usage-cost/session-window?session=' + encodeURIComponent(sessionId) + '&before=' + (end + limit) + '&limit=' + limit, { cache: 'no-store' });
          const d = await r.json().catch(() => ({ ok: false }));
          if (!d || !d.ok) return;
          const newer = (d.messages || []).map((m) => ({ messageId: m.id, nodeKey: m.nodeKey || null, time: m.time, cost: m.cost, tokens: m.tokens, model: m.model, peak: m.peak, turn: m.turn, step: m.step, userText: m.userText || '' }));
          if (!newer.length) return;
          const combined = fullRows.concat(newer);
          const drop = Math.max(0, combined.length - 100);
          setFullRows(combined.slice(drop));
          setSessionWindowStart(sessionWindowStart + drop);
          setHistoryShown(20);
        } catch (err) {}
        finally { setLoadingNewer(false); }
      }
      async function loadOlderSession() {
        if (!sessionId || loadingOlder || sessionWindowStart <= 0 || !fullRows) return;
        setLoadingOlder(true);
        try {
          const r = await fetch('/dsh-usage-cost/session-window?session=' + encodeURIComponent(sessionId) + '&before=' + sessionWindowStart + '&limit=20', { cache: 'no-store' });
          const d = await r.json().catch(() => ({ ok: false }));
          if (!d || !d.ok) return;
          const older = (d.messages || []).map((m) => ({ messageId: m.id, nodeKey: m.nodeKey || null, time: m.time, cost: m.cost, tokens: m.tokens, model: m.model, peak: m.peak, turn: m.turn, step: m.step, userText: m.userText || '' }));
          if (!older.length) return;
          const combined = older.concat(fullRows);
          setFullRows(combined.length > 100 ? combined.slice(0, 100) : combined);
          setSessionWindowStart(Math.max(0, Number(d.start) || (sessionWindowStart - older.length)));
          setHistoryShown(20);
        } catch (err) {}
        finally { setLoadingOlder(false); }
      }
      async function jumpToMessage(nodeKey) {
        if (!nodeKey) return;
        const esc = String(nodeKey).replace(/\\/g, '\\\\').replace(/"/g, '\\"');
        const find = () => {
          try { return document.querySelector('[data-chat-node-key="' + esc + '"]') || document.querySelector('[data-chat-anchor-key="' + esc + '"]'); }
          catch (err) { return null; }
        };
        let el = find();
        for (let i = 0; !el && i < 40; i++) {
          const btn = [...document.querySelectorAll('button')].find((b) => !b.disabled && /加载更早|Load earlier|以前を読み込む/i.test((b.textContent || '').trim())) || document.querySelector('[class*="_older"] button:not(:disabled)');
          if (!btn) break;
          btn.click();
          await new Promise((resolve) => setTimeout(resolve, 450));
          el = find();
        }
        if (!el) return;
        try {
          const turn = el.getAttribute('data-chat-turn');
          if (turn) {
            const turnBtn = document.querySelector('button[data-turn-process="' + turn + '"][aria-expanded="false"]');
            if (turnBtn) { turnBtn.click(); await new Promise((resolve) => setTimeout(resolve, 350)); el = find() || el; }
          }
          const group = el.closest('[data-step-process]');
          if (group) {
            const groupBtn = group.querySelector('button[aria-expanded="false"]');
            if (groupBtn) { groupBtn.click(); await new Promise((resolve) => setTimeout(resolve, 300)); el = find() || el; }
          }
          if (el.scrollIntoView) el.scrollIntoView({ behavior: 'smooth', block: 'center' });
          const prevOutline = el.style.outline;
          const prevOffset = el.style.outlineOffset;
          const prevRadius = el.style.borderRadius;
          el.style.outline = '2px solid rgba(124,196,255,.75)';
          el.style.outlineOffset = '4px';
          el.style.borderRadius = '12px';
          setTimeout(() => { el.style.outline = prevOutline; el.style.outlineOffset = prevOffset; el.style.borderRadius = prevRadius; }, 1800);
        } catch (err) {}
      }
      const fullLoaded = !!fullRows;
      const effectivePeriodRows = isTotal ? allViewRows.filter((row) => inPeriod(row.time, viewPeriod)) : periodRows;
      const effectiveSessionTotal = fullSessionTotalCost > 0
        ? fullSessionTotalCost
        : (Number.isFinite(Number(sessionTotal)) ? Number(sessionTotal) : (fullLoaded ? allViewRows.reduce((sum, row) => sum + row.cost, 0) : 0));
      const viewCost = isTotal
        ? (fullPeriodTotals && Number.isFinite(Number(fullPeriodTotals[viewPeriod]))
          ? Number(fullPeriodTotals[viewPeriod])
          : (fullLoaded ? effectivePeriodRows.reduce((sum, row) => sum + row.cost, 0) : (viewPeriod === period && Number.isFinite(Number(totalUsage)) ? Number(totalUsage) : 0)))
        : cost;
      const innerCap = isTotal ? prefs.totalInnerCap : prefs.messageInnerCap;
      const innerMin = isTotal ? prefs.totalInnerMin : prefs.messageInnerMin;
      const outerCap = isTotal ? prefs.totalOuterCap : prefs.messageOuterCap;
      const outerMin = isTotal ? prefs.totalOuterMin : prefs.messageOuterMin;
      const innerFixed = isTotal ? prefs.totalInnerFixed : prefs.messageInnerFixed;
      const outerFixed = isTotal ? prefs.totalOuterFixed : prefs.messageOuterFixed;
      const innerRange = rangeFor(viewCost, innerCap, innerMin, 'inner', false, innerFixed);
      const sessionRange = rangeFor(effectiveSessionTotal, innerCap, innerMin, 'inner', false, innerFixed);
      const balanceRange = rangeFor(balance, outerCap, outerMin, 'outer', false, outerFixed);
      const kindTone = isTotal ? 'total' : 'message';
      const thresholdNum = (key, def) => Number.isFinite(Number(prefs[key])) ? Number(prefs[key]) : def;
      const innerTone = innerToneNameFor(viewCost,
        thresholdNum(kindTone + 'InnerOrange', DEFAULT_PREFS[kindTone + 'InnerOrange']),
        thresholdNum(kindTone + 'InnerRed', DEFAULT_PREFS[kindTone + 'InnerRed']));
      const sessionTone = innerToneNameFor(effectiveSessionTotal,
        thresholdNum('totalInnerOrange', DEFAULT_PREFS.totalInnerOrange),
        thresholdNum('totalInnerRed', DEFAULT_PREFS.totalInnerRed));
      const outerTone = outerToneNameFor(balanceKnown ? balance : null,
        thresholdNum(kindTone + 'OuterOrange', DEFAULT_PREFS[kindTone + 'OuterOrange']),
        thresholdNum(kindTone + 'OuterRed', DEFAULT_PREFS[kindTone + 'OuterRed']), false);
      const ringTone = (tone) => tone === 'red' ? 'red' : tone === 'orange' ? 'orange' : 'neutral';
      const innerRingTone = innerTone === 'red' ? 'red' : innerTone === 'orange' ? 'orange' : 'usage';
      const sessionRingTone = sessionTone === 'red' ? 'red' : sessionTone === 'orange' ? 'orange' : 'usage';
      const buckets = costBuckets(effectivePeriodRows);
      let selectedMessageRow = null;
      if (!isTotal && fullRows) {
        selectedMessageRow = messageId ? fullRows.find((row) => row.messageId === messageId) || null : null;
        if (!selectedMessageRow && messageTime) {
          let best = null, bestDiff = Infinity;
          for (const row of fullRows) {
            const diff = Math.abs((Number(row.time) || 0) - Number(messageTime));
            if (diff < bestDiff) { best = row; bestDiff = diff; }
          }
          if (best && bestDiff <= 120000) selectedMessageRow = best;
        }
      }
      const messageCallRows = selectedMessageRow
        ? fullRows.filter((row) => String(row.turn) === String(selectedMessageRow.turn)).sort((a, b) => (Number(a.time) - Number(b.time)) || (Number(a.step) - Number(b.step)))
        : [];
      const trendRows = isTotal ? effectivePeriodRows : messageCallRows;
      const trendTitle = isTotal ? '每条消息用量' : '每次调用费用';
      const trendSubtitle = isTotal ? periodLabel(viewPeriod) : (messageId ? '消息 ' + shortIdOf(messageId) : '');
      const trendPoints = trendRows.map((row, idx) => {
        const shortId = row.messageId ? shortIdOf(row.messageId) : '#' + (idx + 1);
        const userShort = shortUserText(row.userText, 26);
        if (isTotal) {
          return {
            cost: row.cost, time: row.time, peak: row.peak,
            label: userShort || ('消息 ' + shortId),
            detail: timeLabel(row.time) + (row.peak ? ' · 峰时' : ' · 闲时') + ' · ' + fmtTokens(row.tokens) + ' tok',
            messageId: row.messageId, userText: row.userText || '', nodeKey: row.nodeKey || null,
          };
        }
        return {
          cost: row.cost, time: row.time, peak: row.peak,
          label: '第 ' + (idx + 1) + ' 次调用',
          detail: userShort || ('消息 ' + shortId) + ' · 第 ' + (Number(row.step) || idx + 1) + ' 步 · ' + timeLabel(row.time) + ' · ' + fmtTokens(row.tokens) + ' tok',
          messageId: row.messageId, userText: row.userText || '', nodeKey: row.nodeKey || null,
        };
      });
      const trendLoading = !isTotal && !fullRows;
      const actualPeak = detail && detail.peak ? viewCost : 0;
      const actualOff = detail && !detail.peak ? viewCost : 0;
      const tokenRows = isTotal ? effectivePeriodRows.reduce((a, r) => a + r.tokens, 0) : (detail ? detail.hit + detail.miss + detail.out : 0);
      const peakShare = buckets.total > 0 ? buckets.peak / buckets.total * 100 : 0;
      const offShare = buckets.total > 0 ? 100 - peakShare : 0;
      const tabBtn = (id, text) => h('button', {
        type: 'button', onClick: () => setTab(id),
        style: { border: 0, background: tab === id ? '#3b3e45' : 'transparent', color: tab === id ? '#f2f3f4' : '#8d8f95', borderRadius: 8, padding: '4px 9px', font: 'inherit', fontSize: 11.5, cursor: 'pointer' },
      }, text);
      const detailPane = h(React.Fragment, null,
        h('div', { className: 'uc-top' },
          h(Ring, { frac: balanceKnown ? balance / balanceRange : 0, text: balanceKnown ? fm(balance) : '—', label: '总余额', tone: ringTone(outerTone), size: 'top' })),
        h('div', { className: 'uc-pair' },
          h(Ring, { frac: viewCost / innerRange, text: fc(viewCost), label: isTotal ? '本期限用量' : '本条消息', tone: innerRingTone, size: 'small' }),
          h(Ring, { frac: effectiveSessionTotal / sessionRange, text: fc(effectiveSessionTotal), label: '本会话累计', tone: sessionRingTone, size: 'big' })),
        h('div', { className: 'uc-card' },
          h('div', { className: 'uc-row' },
            h('div', { className: 'uc-label' }, isTotal ? '本期限用量' : '本条消息', isTotal ? h('span', { className: 'uc-mini' }, periodLabel(viewPeriod)) : null),
            h('div', { className: 'uc-value' }, fc(viewCost))),
          h('div', { className: 'uc-drow', style: { marginTop: 6 } }, h('span', null, '本会话累计'), h('span', null, fc(effectiveSessionTotal))),
          h('div', { className: 'uc-drow' }, h('span', null, '总余额'), h('span', null, balanceKnown ? fm(balance) : '未知')),
          h('div', { className: 'uc-drow' }, h('span', null, isTotal ? 'Tokens（本期限）' : 'Tokens（最后一次调用）'), h('span', null, fmtTokens(tokenRows)))),
        isTotal
          ? h('div', { className: 'uc-card' },
              h('div', { className: 'uc-row' },
                h('div', { className: 'uc-label' }, '峰时 / 闲时费用'),
                h('div', { className: 'uc-value', style: { fontSize: 12 } }, fc(buckets.peak) + ' / ' + fc(buckets.off))),
              h('div', { className: 'uc-mix' },
                h('div', { className: 'uc-mix-head' },
                  h('span', { className: 'uc-mix-peak-l' }, '峰时 ' + fc(buckets.peak) + ' · ' + fmtPct(peakShare)),
                  h('span', { className: 'uc-mix-off-l' }, '闲时 ' + fc(buckets.off) + ' · ' + fmtPct(offShare))),
                h('div', { className: 'uc-mix-bar' },
                  h('div', { className: 'uc-mix-peak', style: { width: peakShare + '%' } }),
                  h('div', { className: 'uc-mix-off', style: { width: offShare + '%' } }))),
              h('div', { className: 'uc-drow', style: { marginTop: 8 } }, h('span', null, '峰时费用'), h('span', null, fc(buckets.peak))),
              h('div', { className: 'uc-drow' }, h('span', null, '闲时费用'), h('span', null, fc(buckets.off))))
          : h('div', { className: 'uc-card' },
              h('div', { className: 'uc-row' }, h('div', { className: 'uc-label' }, '时段'), h('div', { className: 'uc-value', style: { fontSize: 12 } }, detail && detail.peak ? '峰时' : '闲时')),
              h('div', { className: 'uc-drow', style: { marginTop: 6 } }, h('span', null, '峰时费用'), h('span', null, fc(actualPeak))),
              h('div', { className: 'uc-drow' }, h('span', null, '闲时费用'), h('span', null, fc(actualOff))),
              h('div', { className: 'uc-drow' }, h('span', null, isTotal ? '当前实际费用' : '本条消息合计'), h('span', null, fc(viewCost)))),
        h('div', { className: 'uc-card', style: { marginTop: 8 } },
          h(UsageTrendChart, {
            points: trendPoints, currency, fxRate, title: trendTitle, subtitle: trendSubtitle,
            loading: trendLoading, emptyText: isTotal ? '本周期还没有消息。' : '这条消息还没有调用明细。',
            totalCount: isTotal ? (fullSessionTotal || trendRows.length) : trendRows.length,
            windowStart: isTotal ? sessionWindowStart : 0,
            windowEnd: isTotal ? (sessionWindowStart + (fullRows ? fullRows.length : 0)) : trendRows.length,
            onLoadOlder: isTotal ? loadOlderSession : null,
            loadingOlder: isTotal ? loadingOlder : false,
            onLoadNewer: isTotal ? loadNewerSession : null,
            loadingNewer: isTotal ? loadingNewer : false,
            onPointDetail: (p) => { if (p && p.messageId) setPointDetail({ messageId: p.messageId, messageTime: p.time }); },
            onSelect: (p) => setSelectedPoint(p && p.messageId ? { messageId: p.messageId, time: p.time } : null),
            clearKey: selectionClear,
          })),
        isTotal ? h('div', { style: { marginTop: 6, marginBottom: 4 } },
          h('button', { type: 'button', className: 'uc-trend-btn', onClick: () => setTab('history') }, '全量消息')) : null,
        detail ? h('div', { className: 'uc-section' }, '本条消息 · 最后一次调用明细') : null,
        detail ? h('div', { className: 'uc-card' },
          h('div', { className: 'uc-details' },
            h('div', { className: 'uc-drow' }, h('span', null, '缓存命中'), h('span', null, fmtTokens(detail.hit) + ' tok × ' + fmtUnitPrice(detail.prices.hit[detail.peak ? 1 : 0], currency, fxRate) + '/M')),
            h('div', { className: 'uc-drow' }, h('span', null, '未缓存命中'), h('span', null, fmtTokens(detail.miss) + ' tok × ' + fmtUnitPrice(detail.prices.miss[detail.peak ? 1 : 0], currency, fxRate) + '/M')),
            h('div', { className: 'uc-drow' }, h('span', null, '输出'), h('span', null, fmtTokens(detail.out) + ' tok × ' + fmtUnitPrice(detail.prices.out[detail.peak ? 1 : 0], currency, fxRate) + '/M')),
            h('div', { className: 'uc-drow' }, h('span', null, '模型'), h('span', null, detail.info && detail.info.model ? detail.info.model : '—')))) : null,
      );
      const historySource = historyRows;
      const historyView = historySource.slice(0, historyShown);
      function loadMoreHistory(e) {
        const el = e.currentTarget;
        if (el.scrollHeight - el.scrollTop - el.clientHeight <= 32) setHistoryShown((v) => Math.min(historySource.length, v + 20));
      }
      const historyChart = h('div', { className: 'uc-card', style: { marginTop: 0, marginBottom: 8 } },
        h(UsageTrendChart, {
          points: trendPoints, currency, fxRate, title: trendTitle, subtitle: trendSubtitle,
          loading: trendLoading, emptyText: isTotal ? '本周期还没有消息。' : '这条消息还没有调用明细。',
          totalCount: isTotal ? (fullSessionTotal || trendRows.length) : trendRows.length,
          windowStart: isTotal ? sessionWindowStart : 0,
          windowEnd: isTotal ? (sessionWindowStart + (fullRows ? fullRows.length : 0)) : trendRows.length,
          onLoadOlder: isTotal ? loadOlderSession : null,
          loadingOlder: isTotal ? loadingOlder : false,
          onLoadNewer: isTotal ? loadNewerSession : null,
          loadingNewer: isTotal ? loadingNewer : false,
          onPointDetail: (p) => { if (p && p.messageId) setPointDetail({ messageId: p.messageId, messageTime: p.time }); },
          onSelect: (p) => setSelectedPoint(p && p.messageId ? { messageId: p.messageId, time: p.time } : null),
          clearKey: selectionClear,
        }));
      const historyPane = h('div', null,
        historyChart,
        h('div', { className: 'uc-hint', style: { marginTop: 0, marginBottom: 8 } }, fullLoading ? '正在读取完整会话的全部消息…' : '第 ' + (sessionWindowStart + historySource.length) + ' 条 / 共 ' + (fullSessionTotal || historySource.length) + ' 条 · 滚到底部继续加载；居左按钮可看更早的 20 条。'),
        h('div', { style: { display: 'flex', alignItems: 'center', marginBottom: 8 } },
          historySource.length > 0 && sessionWindowStart > 0 ? h('button', { type: 'button', className: 'uc-trend-btn', disabled: loadingOlder, onClick: loadOlderSession }, loadingOlder ? '加载中…' : '‹ 更早20条') : null),
        historySource.length === 0 ? h('div', { className: 'uc-hint' }, '还没有可统计的消息。') : h('div', { onScroll: loadMoreHistory, style: { display: 'flex', flexDirection: 'column', gap: 5, maxHeight: 360, overflowY: 'auto' } },
          historyView.map((row, idx) => h('div', { key: (row.messageId || 'm') + '-' + idx, title: row.nodeKey ? '点击跳转到这条消息；右击查看详情' : '右击查看详情', onClick: row.nodeKey ? () => { const key = row.nodeKey; onClose(); setTimeout(() => jumpToMessage(key), 80); } : undefined, onContextMenu: (e) => { e.preventDefault(); if (row.messageId) setPointDetail({ messageId: row.messageId, messageTime: row.time }); }, style: { display: 'grid', gridTemplateColumns: '110px 54px 1fr 62px', gap: 6, alignItems: 'center', fontSize: 11.5, padding: '5px 0', borderBottom: '1px solid #25262a', cursor: row.nodeKey ? 'pointer' : 'default' } },
            h('span', { style: { color: '#8d8f95' } }, timeLabel(row.time)),
            h('span', { style: { color: row.peak ? '#f5a524' : '#7cc4ff' } }, row.peak ? '峰时' : '闲时'),
            h('span', { title: row.userText || row.messageId || '', style: { color: '#8d8f95', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, shortUserText(row.userText, 30) || row.messageId || '消息'),
            h('span', { style: { textAlign: 'right', color: '#d5d7da', fontVariantNumeric: 'tabular-nums' } }, fc(row.cost)))),
          historyView.length < historySource.length ? h('div', { className: 'uc-hint', style: { textAlign: 'center', padding: '8px 0' } }, '继续向下滚动加载更多') : null),
        h('div', { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginTop: 8 } },
          sessionWindowStart + historySource.length < fullSessionTotal ? h('button', { type: 'button', className: 'uc-trend-btn', disabled: loadingNewer, onClick: loadNewerSession }, loadingNewer ? '加载中…' : '更新20条 ›') : null));
      return h('div', { className: 'uc-overlay uc-overlay-topright', onClick: onClose },
        h('style', null, CSS),
        h('div', { className: 'uc-sheet', role: 'dialog', 'aria-modal': 'true', 'aria-label': isTotal ? '总用量明细' : '消息用量明细', onClick: (e) => e.stopPropagation() },
          h('div', { className: 'uc-head', style: { display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12 } },
            h('div', null,
              h('div', { className: 'uc-title' }, isTotal ? '总用量明细' : '消息用量明细'),
              h('div', { className: 'uc-sub' }, isTotal ? '本会话累计、峰谷费用和逐条历史' : '本条消息用量与峰谷费用')),
            h('div', { style: { display: 'flex', alignItems: 'center', gap: 4, marginLeft: 'auto' } },
              h('button', { type: 'button', onClick: onSettings, style: { border: '1px solid #3a3c42', background: 'transparent', color: '#c9ccd1', borderRadius: 8, padding: '4px 9px', font: 'inherit', fontSize: 11.5, cursor: 'pointer' } }, '设置'),
              h('button', { type: 'button', className: 'uc-close', onClick: onClose, 'aria-label': '关闭' }, '×'))),
          isTotal ? h('div', { style: { display: 'flex', alignItems: 'center', gap: 6, margin: '8px 0 2px', flexWrap: 'wrap' } },
            h('span', { style: { fontSize: 10.5, color: '#6f7278' } }, '周期'),
            h('div', { style: { display: 'inline-flex', gap: 2, background: '#202125', border: '1px solid #303237', borderRadius: 9, padding: 3 } },
              [['all', '全部'], ['day', '一日'], ['week', '一周'], ['month', '一月']].map(([id, label]) => h('button', { key: id, type: 'button', onClick: () => setViewPeriod(id), style: { border: 0, background: viewPeriod === id ? '#3b3e45' : 'transparent', color: viewPeriod === id ? '#f2f3f4' : '#8d8f95', borderRadius: 7, padding: '4px 8px', font: 'inherit', fontSize: 11.5, cursor: 'pointer' } }, label))),
            h('span', { style: { fontSize: 10.5, color: '#6f7278', marginLeft: 4 } }, '查看'),
            h('div', { style: { display: 'inline-flex', gap: 2, background: '#202125', border: '1px solid #303237', borderRadius: 9, padding: 3 } },
              tabBtn('detail', '明细'), tabBtn('history', '消息历史'))) : null,
          tab === 'history' && isTotal ? historyPane : detailPane,
          isTouch && selectedPoint && !pointDetail ? h('button', { type: 'button', className: 'uc-mobile-detail-btn', 'data-uc-view-detail': '1', onClick: () => setPointDetail({ messageId: selectedPoint.messageId, messageTime: selectedPoint.time }) }, '查看该消息详情') : null,
          pointDetail ? h(MessageDetailOverlay, { sessionId, messageId: pointDetail.messageId, messageTime: pointDetail.messageTime, currency, fxRate, onClose: () => setPointDetail(null) }) : null));
    }

    function GaugeSettings({ prefs, onClose }) {
      const base = prefs || DEFAULT_PREFS;
      const baseInnerFixed = base.gaugeInnerFixed;
      const baseOuterFixed = base.gaugeOuterFixed;
      const baseInnerOrange = Number.isFinite(Number(base.gaugeInnerOrange)) ? Number(base.gaugeInnerOrange) : DEFAULT_PREFS.gaugeInnerOrange;
      const baseInnerRed = Number.isFinite(Number(base.gaugeInnerRed)) ? Number(base.gaugeInnerRed) : DEFAULT_PREFS.gaugeInnerRed;
      const baseOuterOrange = Number.isFinite(Number(base.gaugeOuterOrange)) ? Number(base.gaugeOuterOrange) : DEFAULT_PREFS.gaugeOuterOrange;
      const baseOuterRed = Number.isFinite(Number(base.gaugeOuterRed)) ? Number(base.gaugeOuterRed) : DEFAULT_PREFS.gaugeOuterRed;
      const [innerMinVal, setInnerMinVal] = useState(String(base.gaugeInnerMin ?? DEFAULT_PREFS.gaugeInnerMin));
      const [innerCapVal, setInnerCapVal] = useState(capText(base.gaugeInnerCap ?? DEFAULT_PREFS.gaugeInnerCap));
      const [outerMinVal, setOuterMinVal] = useState(String(base.gaugeOuterMin ?? DEFAULT_PREFS.gaugeOuterMin));
      const [outerCapVal, setOuterCapVal] = useState(capText(base.gaugeOuterCap ?? DEFAULT_PREFS.gaugeOuterCap));
      const [innerFixedVal, setInnerFixedVal] = useState(capText(baseInnerFixed));
      const [outerFixedVal, setOuterFixedVal] = useState(capText(baseOuterFixed));
      const [overLabelMode, setOverLabelMode] = useState(base.gaugeOverLabelMode || 'keepValue');
      const [innerOrangeVal, setInnerOrangeVal] = useState(String(baseInnerOrange));
      const [innerRedVal, setInnerRedVal] = useState(String(baseInnerRed));
      const [outerOrangeVal, setOuterOrangeVal] = useState(String(baseOuterOrange));
      const [outerRedVal, setOuterRedVal] = useState(String(baseOuterRed));
      const [busy, setBusy] = useState(false);
      const [note, setNote] = useState('');
      useEffect(() => {
        setInnerMinVal(String(base.gaugeInnerMin ?? DEFAULT_PREFS.gaugeInnerMin));
        setInnerCapVal(capText(base.gaugeInnerCap ?? DEFAULT_PREFS.gaugeInnerCap));
        setOuterMinVal(String(base.gaugeOuterMin ?? DEFAULT_PREFS.gaugeOuterMin));
        setOuterCapVal(capText(base.gaugeOuterCap ?? DEFAULT_PREFS.gaugeOuterCap));
        setInnerFixedVal(capText(baseInnerFixed));
        setOuterFixedVal(capText(baseOuterFixed));
        setOverLabelMode(base.gaugeOverLabelMode || 'keepValue');
        setInnerOrangeVal(String(baseInnerOrange));
        setInnerRedVal(String(baseInnerRed));
        setOuterOrangeVal(String(baseOuterOrange));
        setOuterRedVal(String(baseOuterRed));
      }, [base.gaugeInnerMin, base.gaugeInnerCap, base.gaugeOuterMin, base.gaugeOuterCap, baseInnerFixed, baseOuterFixed, base.gaugeOverLabelMode, baseInnerOrange, baseInnerRed, baseOuterOrange, baseOuterRed]);
      async function save() {
        const inner = parseRingRange(innerMinVal, innerCapVal, '内圈', 'outer');
        if (inner.error) { setNote(inner.error); return; }
        const outer = parseRingRange(outerMinVal, outerCapVal, '外圈', 'outer');
        if (outer.error) { setNote(outer.error); return; }
        const innerFixed = parseFixedRange(innerFixedVal, inner.min, '内圈');
        if (innerFixed.error) { setNote(innerFixed.error); return; }
        const outerFixed = parseFixedRange(outerFixedVal, outer.min, '外圈');
        if (outerFixed.error) { setNote(outerFixed.error); return; }
        const tones = parseToneThresholds(innerOrangeVal, innerRedVal, outerOrangeVal, outerRedVal);
        if (tones.error) { setNote(tones.error); return; }
        setBusy(true); setNote('');
        try {
          await savePrefs('', { ...base, gaugeInnerMin: inner.min, gaugeInnerCap: inner.cap, gaugeOuterMin: outer.min, gaugeOuterCap: outer.cap, gaugeInnerFixed: innerFixed.fixed, gaugeOuterFixed: outerFixed.fixed, gaugeOverLabelMode: overLabelMode, gaugeInnerOrange: tones.innerOrange, gaugeInnerRed: tones.innerRed, gaugeOuterOrange: tones.outerOrange, gaugeOuterRed: tones.outerRed }, 'global', 'gauge');
          onClose();
        } catch (err) { setNote('保存失败：' + String((err && err.message) || err)); }
        finally { setBusy(false); }
      }
      return h('div', { className: 'uc-overlay uc-overlay-topright', onClick: onClose },
        h('style', null, CSS),
        h('div', { className: 'uc-sheet', role: 'dialog', 'aria-modal': 'true', 'aria-label': '总量表设置', onClick: (e) => e.stopPropagation() },
          h('div', { className: 'uc-head', style: { display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12 } },
            h('div', null,
              h('div', { className: 'uc-title' }, '总量表设置'),
              h('div', { className: 'uc-sub' }, '用量页大表盘（总用量图标放大版）的量程')),
            h('button', { type: 'button', className: 'uc-close', onClick: onClose, 'aria-label': '关闭', style: { marginLeft: 'auto' } }, '×')),
          h('div', { className: 'uc-hint', style: { marginTop: 0 } }, '大表盘 = 所有会话在所选周期的合计用量（内圈）+ 账号总余额（外圈）；标签固定为「当前值 / 量程」，内外圈都按 1、5、10、15… 取量程，最大值留空 = 无上限。'),
          h('div', { className: 'uc-settings' },
            h('span', { className: 'uc-lbl' }, '内圈'),
            h('span', { className: 'uc-lbl' }, '最小值'),
            h('input', { className: 'uc-input uc-input-sm', type: 'number', min: 1, step: 5, value: innerMinVal, onChange: (e) => setInnerMinVal(e.target.value) }),
            h('span', { className: 'uc-lbl' }, '最大值'),
            h('input', { className: 'uc-input uc-input-sm', type: 'number', min: 0.25, step: 'any', value: innerCapVal, placeholder: '留空 = 无上限', onChange: (e) => setInnerCapVal(e.target.value) }),
            h('span', { className: 'uc-lbl' }, '元')),
          h('div', { className: 'uc-settings' },
            h('span', { className: 'uc-lbl' }, '外圈'),
            h('span', { className: 'uc-lbl' }, '最小值'),
            h('input', { className: 'uc-input uc-input-sm', type: 'number', min: 1, step: 5, value: outerMinVal, onChange: (e) => setOuterMinVal(e.target.value) }),
            h('span', { className: 'uc-lbl' }, '最大值'),
            h('input', { className: 'uc-input uc-input-sm', type: 'number', min: 1, step: 'any', value: outerCapVal, placeholder: '留空 = 无上限', onChange: (e) => setOuterCapVal(e.target.value) }),
            h('span', { className: 'uc-lbl' }, '元')),
          h('div', { className: 'uc-settings' },
            h('span', { className: 'uc-lbl' }, '固定量程'),
            h('span', { className: 'uc-lbl' }, '内圈'),
            h('input', { className: 'uc-input uc-input-sm', type: 'number', min: 0, step: 'any', value: innerFixedVal, placeholder: '自动', onChange: (e) => setInnerFixedVal(e.target.value) }),
            h('span', { className: 'uc-lbl' }, '元，外圈'),
            h('input', { className: 'uc-input uc-input-sm', type: 'number', min: 0, step: 'any', value: outerFixedVal, placeholder: '自动', onChange: (e) => setOuterFixedVal(e.target.value) }),
            h('span', { className: 'uc-lbl' }, '元（留空=自动）')),
          h('div', { className: 'uc-settings' },
            h('span', { className: 'uc-lbl' }, '超量程时'),
            h('select', { style: { height: 30, borderRadius: 8, border: '1px solid #2a2b30', background: '#202125', color: '#e7e8ea', font: 'inherit', fontSize: 12.5, padding: '0 8px' }, value: overLabelMode, onChange: (e) => setOverLabelMode(e.target.value) },
              h('option', { value: 'keepRange' }, '保留量程'),
              h('option', { value: 'keepValue' }, '显示金额'),
              h('option', { value: 'rangePlusExcess' }, '量程 + 超出金额'))),
          h('div', { className: 'uc-settings' },
            h('span', { className: 'uc-lbl' }, '内圈变色'),
            h('span', { className: 'uc-lbl' }, '超'),
            h('input', { className: 'uc-input uc-input-sm', type: 'number', min: 0, step: 'any', value: innerOrangeVal, onChange: (e) => setInnerOrangeVal(e.target.value) }),
            h('span', { className: 'uc-lbl' }, '元变橙，超'),
            h('input', { className: 'uc-input uc-input-sm', type: 'number', min: 0, step: 'any', value: innerRedVal, onChange: (e) => setInnerRedVal(e.target.value) }),
            h('span', { className: 'uc-lbl' }, '元变红')),
          h('div', { className: 'uc-settings' },
            h('span', { className: 'uc-lbl' }, '外圈变色'),
            h('span', { className: 'uc-lbl' }, '余额≤'),
            h('input', { className: 'uc-input uc-input-sm', type: 'number', min: 0, step: 'any', value: outerOrangeVal, onChange: (e) => setOuterOrangeVal(e.target.value) }),
            h('span', { className: 'uc-lbl' }, '元变橙，≤'),
            h('input', { className: 'uc-input uc-input-sm', type: 'number', min: 0, step: 'any', value: outerRedVal, onChange: (e) => setOuterRedVal(e.target.value) }),
            h('span', { className: 'uc-lbl' }, '元变红')),
          h('div', { className: 'uc-hint' }, note || '内外圈最小值都取 1、5、10、15…；最大值留空无上限。颜色阈值按人民币：内圈超过橙/红阈值变橙/红；外圈余额≤橙/红阈值变橙/红。固定量程留空=自动；超量程时可保留量程/显示金额/量程+超出。'),
          h('div', { className: 'uc-settings-actions' },
            h('button', { type: 'button', className: 'uc-save', onClick: onClose }, '取消'),
            h('button', { type: 'button', className: 'uc-save', disabled: busy, onClick: save }, busy ? '保存中…' : '保存'))));
    }

    function IconSettings({ kind, prefs, sessionId, values, currency, fxRate, onClose }) {
      const isTotal = kind === 'total';
      const base = prefs || DEFAULT_PREFS;
      const [currencyState, setCurrencyState] = useState(currency === 'USD' ? 'USD' : 'CNY');
      const baseInnerMin = isTotal ? base.totalInnerMin : base.messageInnerMin;
      const baseInnerCap = isTotal ? base.totalInnerCap : base.messageInnerCap;
      const baseOuterMin = isTotal ? base.totalOuterMin : base.messageOuterMin;
      const baseOuterCap = isTotal ? base.totalOuterCap : base.messageOuterCap;
      const rawLabel = isTotal ? base.totalLabelMode : base.messageLabelMode;
      const baseLabel = isTotal && rawLabel === 'snapshot' ? 'value' : rawLabel;
      const baseAmount = isTotal ? base.totalAmountMode : base.messageAmountMode;
      const tonePrefix = isTotal ? 'total' : 'message';
      const toneNum = (key, def) => Number.isFinite(Number(base[key])) ? Number(base[key]) : def;
      const baseInnerOrange = toneNum(tonePrefix + 'InnerOrange', DEFAULT_PREFS[tonePrefix + 'InnerOrange']);
      const baseInnerRed = toneNum(tonePrefix + 'InnerRed', DEFAULT_PREFS[tonePrefix + 'InnerRed']);
      const baseOuterOrange = toneNum(tonePrefix + 'OuterOrange', DEFAULT_PREFS[tonePrefix + 'OuterOrange']);
      const baseOuterRed = toneNum(tonePrefix + 'OuterRed', DEFAULT_PREFS[tonePrefix + 'OuterRed']);
      const baseInnerFixed = base[tonePrefix + 'InnerFixed'];
      const baseOuterFixed = base[tonePrefix + 'OuterFixed'];
      const baseOverLabelMode = base[tonePrefix + 'OverLabelMode'] || 'keepValue';
      const [innerMinVal, setInnerMinVal] = useState(String(baseInnerMin));
      const [innerCapVal, setInnerCapVal] = useState(capText(baseInnerCap));
      const [outerMinVal, setOuterMinVal] = useState(String(baseOuterMin));
      const [outerCapVal, setOuterCapVal] = useState(capText(baseOuterCap));
      const [innerFixedVal, setInnerFixedVal] = useState(capText(baseInnerFixed));
      const [outerFixedVal, setOuterFixedVal] = useState(capText(baseOuterFixed));
      const [overLabelMode, setOverLabelMode] = useState(baseOverLabelMode);
      const [innerOrangeVal, setInnerOrangeVal] = useState(String(baseInnerOrange));
      const [innerRedVal, setInnerRedVal] = useState(String(baseInnerRed));
      const [outerOrangeVal, setOuterOrangeVal] = useState(String(baseOuterOrange));
      const [outerRedVal, setOuterRedVal] = useState(String(baseOuterRed));
      const [labelMode, setLabelMode] = useState(baseLabel);
      const [amountMode, setAmountMode] = useState(baseAmount);
      const [period, setPeriod] = useState(base.period);
      const [busy, setBusy] = useState(false);
      const [note, setNote] = useState('');
      useEffect(() => {
        setInnerMinVal(String(baseInnerMin));
        setInnerCapVal(capText(baseInnerCap));
        setOuterMinVal(String(baseOuterMin));
        setOuterCapVal(capText(baseOuterCap));
        setInnerFixedVal(capText(baseInnerFixed));
        setOuterFixedVal(capText(baseOuterFixed));
        setOverLabelMode(baseOverLabelMode);
        setInnerOrangeVal(String(baseInnerOrange));
        setInnerRedVal(String(baseInnerRed));
        setOuterOrangeVal(String(baseOuterOrange));
        setOuterRedVal(String(baseOuterRed));
        setLabelMode(baseLabel);
        setAmountMode(baseAmount);
        setPeriod(base.period);
      }, [isTotal, baseInnerMin, baseInnerCap, baseOuterMin, baseOuterCap, baseInnerFixed, baseOuterFixed, baseOverLabelMode, baseLabel, baseAmount, base.period, baseInnerOrange, baseInnerRed, baseOuterOrange, baseOuterRed]);
      function buildSettings(currencyValue) {
        const inner = parseRingRange(innerMinVal, innerCapVal, '内圈', 'inner');
        if (inner.error) return inner;
        const outer = parseRingRange(outerMinVal, outerCapVal, '外圈', 'outer');
        if (outer.error) return outer;
        const innerFixed = parseFixedRange(innerFixedVal, inner.min, '内圈');
        if (innerFixed.error) return innerFixed;
        const outerFixed = parseFixedRange(outerFixedVal, outer.min, '外圈');
        if (outerFixed.error) return outerFixed;
        const tones = parseToneThresholds(innerOrangeVal, innerRedVal, outerOrangeVal, outerRedVal);
        if (tones.error) return tones;
        const settings = { ...base, currency: currencyValue };
        if (isTotal) {
          settings.totalInnerMin = inner.min; settings.totalInnerCap = inner.cap;
          settings.totalOuterMin = outer.min; settings.totalOuterCap = outer.cap;
          settings.totalLabelMode = labelMode; settings.totalAmountMode = amountMode;
          settings.totalInnerOrange = tones.innerOrange; settings.totalInnerRed = tones.innerRed;
          settings.totalOuterOrange = tones.outerOrange; settings.totalOuterRed = tones.outerRed;
          settings.totalInnerFixed = innerFixed.fixed; settings.totalOuterFixed = outerFixed.fixed;
          settings.totalOverLabelMode = overLabelMode;
          settings.period = period;
        } else {
          settings.messageInnerMin = inner.min; settings.messageInnerCap = inner.cap;
          settings.messageOuterMin = outer.min; settings.messageOuterCap = outer.cap;
          settings.messageLabelMode = labelMode; settings.messageAmountMode = amountMode;
          settings.messageInnerOrange = tones.innerOrange; settings.messageInnerRed = tones.innerRed;
          settings.messageOuterOrange = tones.outerOrange; settings.messageOuterRed = tones.outerRed;
          settings.messageInnerFixed = innerFixed.fixed; settings.messageOuterFixed = outerFixed.fixed;
          settings.messageOverLabelMode = overLabelMode;
        }
        return { settings };
      }
      async function save(scope) {
        const parsed = buildSettings(currencyState);
        if (parsed.error) { setNote(parsed.error); return; }
        setBusy(true); setNote('');
        try {
          const effectiveScope = (!sessionId) ? 'global' : scope;
          await savePrefs(sessionId, parsed.settings, effectiveScope, kind);
          setNote('已保存'); onClose();
        } catch (err) { setNote('保存失败：' + String((err && err.message) || err)); }
        finally { setBusy(false); }
      }
      async function applyCurrency(next) {
        if (currencyState === next) return;
        const parsed = buildSettings(next);
        if (parsed.error) { setNote(parsed.error); return; }
        setBusy(true); setNote('');
        try {
          await savePrefs(sessionId, parsed.settings, sessionId ? 'session' : 'global', kind);
          setCurrencyState(next); setNote('币种已切换');
        } catch (err) { setNote('切换失败：' + String((err && err.message) || err)); }
        finally { setBusy(false); }
      }
      const selStyle = { height: 30, borderRadius: 8, border: '1px solid #2a2b30', background: '#202125', color: '#e7e8ea', font: 'inherit', fontSize: 12.5, padding: '0 8px' };
      return h('div', { className: 'uc-overlay uc-overlay-topright', onClick: onClose },
        h('style', null, CSS),
        h('div', { className: 'uc-sheet', role: 'dialog', 'aria-modal': 'true', 'aria-label': isTotal ? '总用量图标设置' : '消息图标设置', onClick: (e) => e.stopPropagation() },
          h('div', { className: 'uc-head', style: { display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12 } },
            h('div', null,
              h('div', { className: 'uc-title' }, isTotal ? '总用量图标设置' : '消息图标设置'),
              h('div', { className: 'uc-sub' }, isTotal ? '本会话专属设置；内圈固定为本会话累计用量' : '本会话专属设置；内圈固定为本条消息用量')),
            h('button', { type: 'button', className: 'uc-close', onClick: onClose, 'aria-label': '关闭', style: { marginLeft: 'auto' } }, '×')),
          h('div', { className: 'uc-hint' }, isTotal
            ? '内圈：本会话累计 ' + fmtCost(values.totalUsage, currencyState, fxRate) + '（固定不可设）；外圈：总余额 ' + fmtCost(values.outerValue, currencyState, fxRate)
            : '内圈：本条消息 ' + fmtCost(values.messageCost, currencyState, fxRate) + '（固定不可设）；外圈：总余额 ' + fmtCost(values.outerValue, currencyState, fxRate)),
          h('div', { className: 'uc-settings' },
            h('span', { className: 'uc-lbl' }, '内圈'),
            h('span', { className: 'uc-lbl' }, '最小值'),
            h('input', { className: 'uc-input uc-input-sm', type: 'number', min: 0.25, step: 0.25, value: innerMinVal, onChange: (e) => setInnerMinVal(e.target.value) }),
            h('span', { className: 'uc-lbl' }, '最大值'),
            h('input', { className: 'uc-input uc-input-sm', type: 'number', min: 0.25, step: 'any', value: innerCapVal, placeholder: '留空 = 无上限', onChange: (e) => setInnerCapVal(e.target.value) }),
            h('span', { className: 'uc-lbl' }, '元')),
          h('div', { className: 'uc-settings' },
            h('span', { className: 'uc-lbl' }, '外圈'),
            h('span', { className: 'uc-lbl' }, '最小值'),
            h('input', { className: 'uc-input uc-input-sm', type: 'number', min: 1, step: 5, value: outerMinVal, onChange: (e) => setOuterMinVal(e.target.value) }),
            h('span', { className: 'uc-lbl' }, '最大值'),
            h('input', { className: 'uc-input uc-input-sm', type: 'number', min: 1, step: 'any', value: outerCapVal, placeholder: '留空 = 无上限', onChange: (e) => setOuterCapVal(e.target.value) }),
            h('span', { className: 'uc-lbl' }, '元')),
          h('div', { className: 'uc-settings' },
            h('span', { className: 'uc-lbl' }, '固定量程'),
            h('span', { className: 'uc-lbl' }, '内圈'),
            h('input', { className: 'uc-input uc-input-sm', type: 'number', min: 0, step: 'any', value: innerFixedVal, placeholder: '自动', onChange: (e) => setInnerFixedVal(e.target.value) }),
            h('span', { className: 'uc-lbl' }, '元，外圈'),
            h('input', { className: 'uc-input uc-input-sm', type: 'number', min: 0, step: 'any', value: outerFixedVal, placeholder: '自动', onChange: (e) => setOuterFixedVal(e.target.value) }),
            h('span', { className: 'uc-lbl' }, '元（留空=自动）')),
          h('div', { className: 'uc-settings' },
            h('span', { className: 'uc-lbl' }, '超量程时'),
            h('select', { style: { height: 30, borderRadius: 8, border: '1px solid #2a2b30', background: '#202125', color: '#e7e8ea', font: 'inherit', fontSize: 12.5, padding: '0 8px' }, value: overLabelMode, onChange: (e) => setOverLabelMode(e.target.value) },
              h('option', { value: 'keepRange' }, '保留量程'),
              h('option', { value: 'keepValue' }, '显示金额'),
              h('option', { value: 'rangePlusExcess' }, '量程 + 超出金额'))),
          h('div', { className: 'uc-settings' },
            h('span', { className: 'uc-lbl' }, '内圈变色'),
            h('span', { className: 'uc-lbl' }, '超'),
            h('input', { className: 'uc-input uc-input-sm', type: 'number', min: 0, step: 'any', value: innerOrangeVal, onChange: (e) => setInnerOrangeVal(e.target.value) }),
            h('span', { className: 'uc-lbl' }, '元变橙，超'),
            h('input', { className: 'uc-input uc-input-sm', type: 'number', min: 0, step: 'any', value: innerRedVal, onChange: (e) => setInnerRedVal(e.target.value) }),
            h('span', { className: 'uc-lbl' }, '元变红')),
          h('div', { className: 'uc-settings' },
            h('span', { className: 'uc-lbl' }, '外圈变色'),
            h('span', { className: 'uc-lbl' }, '余额≤'),
            h('input', { className: 'uc-input uc-input-sm', type: 'number', min: 0, step: 'any', value: outerOrangeVal, onChange: (e) => setOuterOrangeVal(e.target.value) }),
            h('span', { className: 'uc-lbl' }, '元变橙，≤'),
            h('input', { className: 'uc-input uc-input-sm', type: 'number', min: 0, step: 'any', value: outerRedVal, onChange: (e) => setOuterRedVal(e.target.value) }),
            h('span', { className: 'uc-lbl' }, '元变红')),
          isTotal ? h('div', { className: 'uc-settings' },
            h('span', { className: 'uc-lbl' }, '周期'),
            h('div', { className: 'uc-seg' },
              h('button', { type: 'button', className: period === 'all' ? 'active' : '', onClick: () => setPeriod('all') }, '全部'),
              h('button', { type: 'button', className: period === 'day' ? 'active' : '', onClick: () => setPeriod('day') }, '一日'),
              h('button', { type: 'button', className: period === 'week' ? 'active' : '', onClick: () => setPeriod('week') }, '一周'),
              h('button', { type: 'button', className: period === 'month' ? 'active' : '', onClick: () => setPeriod('month') }, '一月'))) : null,
          h('div', { className: 'uc-settings' },
            h('span', { className: 'uc-lbl' }, '量程标签'),
            h('select', { style: selStyle, value: labelMode, onChange: (e) => setLabelMode(e.target.value) },
              h('option', { value: 'range' }, '量程'), h('option', { value: 'value' }, '当前值'),
              isTotal ? null : h('option', { value: 'snapshot' }, '当时值（快照）'),
              h('option', { value: 'combo' }, '数字 / 量程'))),
          h('div', { className: 'uc-settings' },
            h('span', { className: 'uc-lbl' }, '右侧金额'),
            h('select', { style: selStyle, value: amountMode, onChange: (e) => setAmountMode(e.target.value) },
              h('option', { value: 'usage' }, '用量'), h('option', { value: 'totalUsage' }, '总用量'),
              h('option', { value: 'totalBalance' }, '总余额'), h('option', { value: 'balance' }, '余额'),
              h('option', { value: 'usage/totalUsage' }, '用量 / 总用量'), h('option', { value: 'usage/balance' }, '用量 / 余额'),
              h('option', { value: 'totalUsage/balance' }, '总用量 / 余额'))),
          h('div', { className: 'uc-settings' },
            h('span', { className: 'uc-lbl' }, '计费币种（全局）'),
            h('div', { className: 'uc-seg' },
              h('button', { type: 'button', disabled: busy, className: currencyState === 'CNY' ? 'active' : '', onClick: () => applyCurrency('CNY') }, '人民币 ¥'),
              h('button', { type: 'button', disabled: busy, className: currencyState === 'USD' ? 'active' : '', onClick: () => applyCurrency('USD') }, '美元 $')),
            h('span', { className: 'uc-lbl' }, currencyState === 'USD' ? '金额按 1 USD = ¥' + fxNum(fxRate).toFixed(4) + ' 换算' : '')),
          h('div', { className: 'uc-card', style: { marginTop: 10 } },
            h('div', { className: 'uc-label', style: { fontSize: 12, marginBottom: 4 } }, '美元单价（每百万 tokens，1 USD = ¥' + fxNum(fxRate).toFixed(4) + '）'),
            h('div', { className: 'uc-drow' }, h('span', null, 'Flash'), h('span', null, '闲时 ' + fmtUnitPrice(PRICES.flash.hit[0], 'USD', fxRate) + ' / ' + fmtUnitPrice(PRICES.flash.miss[0], 'USD', fxRate) + ' / ' + fmtUnitPrice(PRICES.flash.out[0], 'USD', fxRate))),
            h('div', { className: 'uc-drow' }, h('span', null, ''), h('span', null, '峰时 ' + fmtUnitPrice(PRICES.flash.hit[1], 'USD', fxRate) + ' / ' + fmtUnitPrice(PRICES.flash.miss[1], 'USD', fxRate) + ' / ' + fmtUnitPrice(PRICES.flash.out[1], 'USD', fxRate))),
            h('div', { className: 'uc-drow' }, h('span', null, 'Pro'), h('span', null, '闲时 ' + fmtUnitPrice(PRICES.pro.hit[0], 'USD', fxRate) + ' / ' + fmtUnitPrice(PRICES.pro.miss[0], 'USD', fxRate) + ' / ' + fmtUnitPrice(PRICES.pro.out[0], 'USD', fxRate))),
            h('div', { className: 'uc-drow' }, h('span', null, ''), h('span', null, '峰时 ' + fmtUnitPrice(PRICES.pro.hit[1], 'USD', fxRate) + ' / ' + fmtUnitPrice(PRICES.pro.miss[1], 'USD', fxRate) + ' / ' + fmtUnitPrice(PRICES.pro.out[1], 'USD', fxRate)))),
          h('div', { className: 'uc-hint' }, note || '内圈最小值：0.25、0.5、1、2、3…；外圈最小值：1、5、10、15…（5 元一档）；最大值留空无上限。颜色阈值按人民币：内圈超过橙/红阈值变橙/红；外圈余额≤橙/红阈值变橙/红。固定量程留空=自动；超量程时可保留量程/显示金额/量程+超出。周期和显示模式保存后生效。'),
          h('div', { className: 'uc-settings-actions' },
            h('button', { type: 'button', className: 'uc-save', onClick: onClose }, '取消'),
            h('button', { type: 'button', className: 'uc-save', disabled: busy, onClick: () => save('session') }, busy ? '保存中…' : '保存到本会话'),
            h('button', { type: 'button', className: 'uc-save', disabled: busy, onClick: () => save('all') }, '保存到所有会话'))));
    }

    const SNAPSHOT_EPOCH_KEY = 'dsh-usage-cost:snap-epoch';
    const SNAPSHOT_PREFIX = 'dsh-usage-cost:snap:';
    function snapshotEpoch() {
      try {
        if (typeof localStorage === 'undefined') return 0;
        let n = Number(localStorage.getItem(SNAPSHOT_EPOCH_KEY));
        if (!Number.isFinite(n) || n <= 0) { n = Date.now(); localStorage.setItem(SNAPSHOT_EPOCH_KEY, String(n)); }
        return n;
      } catch (err) { return 0; }
    }
    function snapshotKey(sessionId, messageId) {
      return SNAPSHOT_PREFIX + encodeURIComponent(sessionId || '') + ':' + encodeURIComponent(messageId || '');
    }
    function readSnapshot(key) {
      try {
        if (typeof localStorage === 'undefined') return null;
        const raw = localStorage.getItem(key);
        if (!raw) return null;
        const obj = JSON.parse(raw);
        return obj && Number.isFinite(Number(obj.usage)) ? obj : null;
      } catch (err) { return null; }
    }
    function writeSnapshot(key, value) {
      try { if (typeof localStorage !== 'undefined') localStorage.setItem(key, JSON.stringify(value)); } catch (err) {}
    }
    const SNAPSHOT_EPOCH = snapshotEpoch();

    function MoneyButton({ kind, detail, useChat, sessionId, currentModel, messageId, messageTime, summary }) {
      const [open, setOpen] = useState(false);
      const [settingsOpen, setSettingsOpen] = useState(false);
      const dark = useDarkTheme();
      const overview = useOverview();
      const prefsResp = usePrefs(sessionId);
      const prefs = (prefsResp && prefsResp.effective) || DEFAULT_PREFS;
      const fx = useFx();
      const currency = prefs.currency === 'USD' ? 'USD' : 'CNY';
      const fxRate = fx.usdCny;
      const st = stateFrom(overview);
      const totalMode = kind === 'total';
      const labelMode = totalMode ? prefs.totalLabelMode : prefs.messageLabelMode;
      const amountMode = totalMode ? prefs.totalAmountMode : prefs.messageAmountMode;
      const innerMin = totalMode ? prefs.totalInnerMin : prefs.messageInnerMin;
      const innerCap = totalMode ? prefs.totalInnerCap : prefs.messageInnerCap;
      const outerMin = totalMode ? prefs.totalOuterMin : prefs.messageOuterMin;
      const outerCap = totalMode ? prefs.totalOuterCap : prefs.messageOuterCap;
      const innerFixed = totalMode ? prefs.totalInnerFixed : prefs.messageInnerFixed;
      const outerFixed = totalMode ? prefs.totalOuterFixed : prefs.messageOuterFixed;
      const overLabelMode = totalMode ? prefs.totalOverLabelMode : prefs.messageOverLabelMode;
      const chatHook = typeof useChat === 'function' ? useChat : function () { return 0; };
      const usageRows = chatHook((snapshot) => sessionRows(snapshot, currentModel), rowsEqual);
      // 每条可见消息的金额 = 该消息所在 turn 的全部模型调用之和（DSH 官方 usage 记录），不是单个 step。
      const turnUsage = chatHook((snapshot) => {
        try {
          if (totalMode || !messageId) return 0;
          let turn;
          for (const node of snapshot.nodes.values()) {
            if (node && node.kind === 'assistant-step' && node.data && node.data.finalNode && node.data.finalNode.messageId === messageId) {
              turn = node.data.turn;
              break;
            }
          }
          if (turn === undefined || turn === null) return 0;
          const keys = snapshot.locations && typeof snapshot.locations.getTurn === 'function' ? snapshot.locations.getTurn(turn) : null;
          let total = 0;
          for (const key of keys || []) {
            const node = snapshot.nodes.get(key);
            if (!node || node.kind !== 'assistant-step' || !node.data) continue;
            const usage = node.data.usage || (node.data.finalNode && node.data.finalNode.usage);
            if (!usage) continue;
            const time = node.data.time || (node.data.finalNode && node.data.finalNode.time) || 0;
            total += detailOf(usage, time, currentModel).cost;
          }
          return total;
        } catch (err) { return 0; }
      });
      const stepCost = detail ? detail.cost : 0;
      const messageCost = totalMode ? 0 : (turnUsage > 0 ? turnUsage : stepCost);
      const sessionTotalFromRows = usageRows.reduce((sum, row) => sum + row.cost, 0);
      const summaryPeriods = summary && summary.periodTotals && typeof summary.periodTotals === 'object' ? summary.periodTotals : null;
      const sessionTotal = summaryPeriods && Number.isFinite(Number(summaryPeriods.all)) ? Number(summaryPeriods.all) : sessionTotalFromRows;
      // 「下面总用量」优先用服务端完整官方会话记录（界面 useChat 只包含已加载的一部分消息）。
      const snapshotPeriodUsage = chatHook((snapshot) => sessionSpendInPeriod(snapshot, prefs.period, currentModel));
      const serverPeriodUsage = summaryPeriods && Number.isFinite(Number(summaryPeriods[prefs.period])) ? Number(summaryPeriods[prefs.period]) : null;
      const totalUsage = serverPeriodUsage !== null ? serverPeriodUsage : snapshotPeriodUsage;
      const [messageSnapshot, setMessageSnapshot] = useState(null);

      useEffect(() => {
        if (totalMode || !messageId) { setMessageSnapshot(null); return; }
        const key = snapshotKey(sessionId, messageId);
        const existing = readSnapshot(key);
        if (existing) { setMessageSnapshot(existing); return; }
        const time = Number(messageTime) || 0;
        if (time >= SNAPSHOT_EPOCH && messageCost > 0 && totalUsage > 0 && st.balanceKnown) {
          const snap = {
            usage: messageCost, totalUsage,
            balance: st.balanceKnown ? st.balance : null,
            period: prefs.period, at: Date.now(),
          };
          writeSnapshot(key, snap);
          setMessageSnapshot(snap);
        } else {
          setMessageSnapshot(null);
        }
      }, [totalMode, sessionId, messageId, messageTime, messageCost, totalUsage, st.balanceKnown, st.balance, prefs.period]);

      useEffect(() => {
        if (!totalMode) return;
        writeDashboardPeriod(prefs.period);
        writeStoredChoice(DASHBOARD_LABEL_KEY, prefs.totalLabelMode, DASHBOARD_LABEL_VALUES);
        writeStoredChoice(DASHBOARD_AMOUNT_KEY, prefs.totalAmountMode, DASHBOARD_AMOUNT_VALUES);
        writeLastSessionId(sessionId);
      }, [totalMode, prefs.period, prefs.totalLabelMode, prefs.totalAmountMode, sessionId]);
      useEffect(() => {
        if (!open && !settingsOpen) return;
        fetchOverview(true);
        const onKey = (e) => { if (e.key === 'Escape') { setOpen(false); setSettingsOpen(false); } };
        if (typeof document !== 'undefined') document.addEventListener('keydown', onKey);
        return () => { if (typeof document !== 'undefined') document.removeEventListener('keydown', onKey); };
      }, [open, settingsOpen]);

      const periodRows = usageRows.filter((row) => inPeriod(row.time, prefs.period));
      const useSnapshot = labelMode === 'snapshot' && !totalMode && messageSnapshot;
      const showUsage = useSnapshot ? Number(messageSnapshot.usage) : (totalMode ? totalUsage : messageCost);
      const showTotalUsage = useSnapshot ? Number(messageSnapshot.totalUsage) : totalUsage;
      const showBalance = useSnapshot
        ? (Number.isFinite(Number(messageSnapshot.balance)) ? Number(messageSnapshot.balance) : null)
        : (st.balanceKnown ? st.balance : null);
      const innerRange = rangeFor(showUsage, innerCap, innerMin, 'inner', false, innerFixed);
      const outerValue = showBalance === null ? 0 : Math.max(0, showBalance);
      const outerRange = rangeFor(outerValue, outerCap, outerMin, 'outer', false, outerFixed);
      const innerFrac = clamp01(showUsage / innerRange);
      const outerFrac = clamp01(outerValue / outerRange);
      const innerOrange = Number(totalMode ? prefs.totalInnerOrange : prefs.messageInnerOrange);
      const innerRedThreshold = Number(totalMode ? prefs.totalInnerRed : prefs.messageInnerRed);
      const outerOrange = Number(totalMode ? prefs.totalOuterOrange : prefs.messageOuterOrange);
      const outerRedThreshold = Number(totalMode ? prefs.totalOuterRed : prefs.messageOuterRed);
      const innerToneName = innerToneNameFor(showUsage,
        Number.isFinite(innerOrange) ? innerOrange : (totalMode ? DEFAULT_PREFS.totalInnerOrange : DEFAULT_PREFS.messageInnerOrange),
        Number.isFinite(innerRedThreshold) ? innerRedThreshold : (totalMode ? DEFAULT_PREFS.totalInnerRed : DEFAULT_PREFS.messageInnerRed));
      const outerToneName = outerToneNameFor(showBalance,
        Number.isFinite(outerOrange) ? outerOrange : (totalMode ? DEFAULT_PREFS.totalOuterOrange : DEFAULT_PREFS.messageOuterOrange),
        Number.isFinite(outerRedThreshold) ? outerRedThreshold : (totalMode ? DEFAULT_PREFS.totalOuterRed : DEFAULT_PREFS.messageOuterRed),
        outerValue > outerRange + 1e-9);
      const innerLabel = overRangeText(labelMode, showUsage, innerRange, overLabelMode, currency, fxRate);
      const outerLabel = overRangeText(labelMode, outerValue, outerRange, overLabelMode, currency, fxRate);
      const rightText = (labelMode === 'value' || labelMode === 'combo') ? '' : rightAmountText(amountMode, {
        usage: totalMode ? showTotalUsage : showUsage,
        totalUsage: showTotalUsage,
        totalBalance: showBalance === null ? 0 : showBalance,
        balance: outerValue,
      }, currency, fxRate);

      if (totalMode) {
        if (!st.ready) return null;
      } else if (!detail) {
        return null;
      }

      const cost = totalMode ? showTotalUsage : showUsage;
      const tone = (dark ? TONES : LIGHT_TONES)[outerToneName] || TONES.normal;
      const over = outerToneName === 'over';
      const title = '外圈 ' + (over ? '余额不足' : '量程 ' + outerLabel) + ' · 内圈 ' + innerLabel + ' · ' + fmtCost(cost, currency, fxRate) + '，点击设置';

      const button = h('button', {
        type: 'button', 'data-dsh-usage-cost': kind,
        title, 'aria-label': title, 'aria-haspopup': 'dialog', 'aria-expanded': open,
        onClick: () => { setSettingsOpen(false); setOpen((v) => !v); },
        style: {
          display: 'inline-flex', alignItems: 'center', gap: 4, padding: 0, margin: 0, border: 0,
          background: 'transparent', color: over ? tone.text : 'inherit', cursor: 'pointer',
          font: 'inherit', fontSize: 9, fontWeight: 400, lineHeight: 1.2, opacity: 0.88, whiteSpace: 'nowrap',
          fontVariantNumeric: 'tabular-nums', flex: 'none', order: kind === 'message' ? 999 : undefined,
        },
      }, h(CoinIcon, {
        outerFrac, innerFrac, outerToneName, innerToneName, innerLabel, outerLabel, currency, dark,
        periodTag: totalMode ? periodTagChar(prefs.period) : null,
      }),
      rightText ? h('span', { style: { fontWeight: 400, lineHeight: 1 } }, rightText) : null);

      const detailDialog = open ? h(DetailDialog, {
        kind, detail: detail || null, prefs, sessionId, messageId, messageTime, cost, currency, fxRate,
        totalUsage, sessionTotal, balance: st.balanceKnown ? st.balance : null, balanceKnown: st.balanceKnown,
        period: prefs.period, periodRows, allRows: usageRows,
        onClose: () => setOpen(false),
        onSettings: () => { setOpen(false); setSettingsOpen(true); },
      }) : null;
      const settingsDialog = settingsOpen ? h(IconSettings, {
        kind, prefs, sessionId, currency, fxRate, onClose: () => setSettingsOpen(false),
        values: { messageCost: messageCost, totalUsage, outerValue },
      }) : null;
      const dialog = detailDialog || settingsDialog;
      const canPortal = ReactDOM && typeof ReactDOM.createPortal === 'function' && typeof document !== 'undefined';
      return h(React.Fragment, null, button, dialog && (canPortal ? ReactDOM.createPortal(dialog, document.body) : dialog));
    }

    const sessionSummaryCache = new Map();
    function fetchSessionSummary(sessionId) {
      const key = sessionId || '';
      if (!key) return Promise.resolve(null);
      const prev = sessionSummaryCache.get(key);
      if (prev && prev.data && Date.now() - prev.at < 5000) return Promise.resolve(prev.data);
      if (prev && prev.promise) return prev.promise;
      const promise = fetch('/dsh-usage-cost/session-summary?session=' + encodeURIComponent(key), { cache: 'no-store' })
        .then((r) => r.json().catch(() => ({ ok: false })))
        .then((d) => {
          if (d && d.ok) sessionSummaryCache.set(key, { data: d, at: Date.now(), promise: null });
          else { const cur = sessionSummaryCache.get(key); if (cur) cur.promise = null; }
          return d;
        })
        .catch(() => { const cur = sessionSummaryCache.get(key); if (cur) cur.promise = null; return null; });
      sessionSummaryCache.set(key, { ...(prev || {}), promise });
      return promise;
    }

    function UsageCostPill({ useProjection, useChat, sessionId }) {
      const usage = useProjection('tokenUsage');
      const sel = useProjection('modelSelection');
      const currentModel = sel && ((sel.next && sel.next.model) || (sel.lastUsed && sel.lastUsed.model)) || undefined;
      const detail = usage ? detailOf(usage, Date.now(), currentModel) : null;
      const usageKey = usage ? [usage.uncachedInputTokens, usage.cacheReadTokens, usage.cacheWriteTokens, usage.outputTokens, usage.inputTokens, usage.reasoningTokens].map((v) => Number(v) || 0).join(':') : '';
      const [summary, setSummary] = useState(null);
      useEffect(() => {
        if (!sessionId) { setSummary(null); return undefined; }
        let alive = true;
        let timer = null;
        const cached = sessionSummaryCache.get(sessionId);
        setSummary(cached && cached.data ? cached.data : null);
        const refresh = () => fetchSessionSummary(sessionId).then((d) => { if (alive && d && d.ok) setSummary(d); });
        if (cached && cached.at && Date.now() - cached.at < 5000) {
          timer = setTimeout(refresh, Math.max(250, 5000 - (Date.now() - cached.at)));
        } else {
          refresh();
        }
        return () => { alive = false; if (timer) clearTimeout(timer); };
      }, [sessionId, usageKey]);
      return h(MoneyButton, { kind: 'total', detail, useChat, sessionId, currentModel, summary });
    }

    function AssistantMessageCost({ messageId, useChat, useProjection, sessionId }) {
      const modelSel = useProjection('modelSelection');
      const currentModel = modelSel && ((modelSel.next && modelSel.next.model) || (modelSel.lastUsed && modelSel.lastUsed.model)) || undefined;
      const data = useChat((snapshot) => {
        try {
          for (const node of snapshot.nodes.values()) {
            if (node && node.kind === 'assistant-step' && node.data) {
              const fin = node.data.finalNode;
              if (fin && fin.messageId === messageId) return node.data;
            }
          }
        } catch (err) {}
        return undefined;
      }, messageDataEqual);
      const model = useChat((snapshot) => {
        try {
          if (!data || data.turn === undefined) return undefined;
          const keys = snapshot.locations.getTurn(data.turn);
          for (let i = keys.length - 1; i >= 0; i--) {
            const node = snapshot.nodes.get(keys[i]);
            if (node && node.kind === 'turn-tail' && node.data && node.data.tokenUsage
              && Array.isArray(node.data.tokenUsage.routes) && node.data.tokenUsage.routes.length === 1) {
              const route = node.data.tokenUsage.routes[0];
              if (route && route.model) return route.model;
            }
          }
        } catch (err) {}
        return undefined;
      });
      if (!data) return null;
      const usage = data.usage || (data.finalNode && data.finalNode.usage) || {};
      const detail = detailOf(usage, data.time || (data.finalNode && data.finalNode.time) || Date.now(), model || currentModel);
      return h(MoneyButton, { kind: 'message', detail, useChat, sessionId, currentModel, messageId, messageTime: data.time || (data.finalNode && data.finalNode.time) || 0 });
    }

    return {
      inject: ['slots'],
      apply(ctx) {
        // 清理 1.22.0 注入过的 dock 换行样式，恢复 DSH 输入区原始排版。
        if (typeof document !== 'undefined') {
          const staleDockStyle = document.getElementById('dsh-usage-cost-dock-style');
          if (staleDockStyle) staleDockStyle.remove();
        }
        ctx.slots.inject('conversation.composer.dock', () => ctx.slots.register({
          name: 'conversation.composer.dock', id: 'usage-cost', order: 2,
        }, UsageCostPill));
        ctx.slots.inject('conversation.chat.assistant-actions', () => ctx.slots.register({
          name: 'conversation.chat.assistant-actions', id: 'usage-cost', order: 5,
        }, AssistantMessageCost));
        ctx.slots.inject('settings.section', () => ctx.slots.register({
          name: 'settings.section', id: 'usage-cost', order: 30, label: '用量',
        }, UsagePage));
      },
    };
  },
});
