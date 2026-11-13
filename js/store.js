/* WebCast V1.0 — 本地数据层
   对应技术设计文档 3.7 / 1.4：进度、历史、收藏、偏好、配置缓存全部留在设备本地。 */
(function (global) {
  'use strict';
  const D = global.WebCastDefaults;
  const KEY = 'webcast.v1.local';

  function fingerprint(value) {
    const s = String(value || '').split('?')[0];
    let h = 0x811c9dc5;
    for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); }
    return (h >>> 0).toString(16).padStart(8, '0');
  }

  function clone(v) { return JSON.parse(JSON.stringify(v)); }

  function seed() {
    const page = D.DEMO_PAGES.ep1024;
    const fp = fingerprint(page.candidates[0].url);
    const k = page.url + '|' + fp;
    return {
      sites: clone(D.DEFAULT_SITES),
      favorites: [],
      history: [],
      progress: {
        [k]: { urlKey: page.url, mediaFingerprint: fp, demoId: page.id, title: page.title,
          positionMs: page.defaultPositionMs, durationMs: page.durationMs, rate: page.defaultRate,
          updatedAt: Date.now() - 1000 * 60 * 42 }
      },
      prefs: {},
      settings: { followSystem: true, ua: 'mobile', platform: 'ios', rotationLocked: false,
        offlineMode: false, telemetry: false, favSort: 'time' },
      configCache: null,
      complianceAccepted: false,
      telemetry: [],
      schemaVersion: 1
    };
  }

  let state;
  try {
    const raw = localStorage.getItem(KEY);
    state = raw ? JSON.parse(raw) : seed();
    if (!state || !state.settings || !state.progress) state = seed();
    if (!state.settings.platform) state.settings.platform = 'ios';
  } catch (e) { state = seed(); }

  function save() {
    try { localStorage.setItem(KEY, JSON.stringify(state)); }
    catch (e) { /* 存储不可用时保持内存态，不影响播放 */ }
    global.dispatchEvent(new CustomEvent('webcast:change', { detail: { state: state } }));
  }

  function mediaFingerprint(page) {
    const c = page.candidates && page.candidates[0];
    return fingerprint(c ? c.url : page.id);
  }
  function progressKey(page) { return page.url + '|' + mediaFingerprint(page); }

  function dayBucket(ts) {
    const d = new Date(ts);
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  }

  const Store = {
    get raw() { return state; },
    fingerprint: fingerprint,
    mediaFingerprint: mediaFingerprint,

    /* ---- 预置站点九宫格 ---- */
    getSites: function () { return clone(state.sites); },
    setSites: function (sites) { state.sites = clone(sites); save(); },
    resetSites: function () { state.sites = clone(D.DEFAULT_SITES); save(); },

    /* ---- 收藏 ---- */
    getFavorites: function () { return clone(state.favorites); },
    isFavorite: function (urlKey) { return state.favorites.some(function (f) { return f.urlKey === urlKey; }); },
    toggleFavorite: function (page) {
      const i = state.favorites.findIndex(function (f) { return f.urlKey === page.url; });
      if (i >= 0) { state.favorites.splice(i, 1); save(); return false; }
      state.favorites.unshift({ id: 'f' + Date.now(), urlKey: page.url, demoId: page.id, title: page.title,
        host: page.host, groupId: '默认分组', sortOrder: 0, createdAt: Date.now() });
      save(); return true;
    },
    removeFavorite: function (id) {
      state.favorites = state.favorites.filter(function (f) { return f.id !== id; }); save();
    },

    /* ---- 历史（按天聚合，保留最近 200 条） ---- */
    getHistory: function () { return clone(state.history); },
    recordVisit: function (page) {
      state.history = state.history.filter(function (h) { return h.urlKey !== page.url; });
      state.history.unshift({ id: 'h' + Date.now(), urlKey: page.url, demoId: page.id,
        title: page.title, host: page.host, visitedAt: Date.now(), dayBucket: dayBucket(Date.now()) });
      if (state.history.length > 200) state.history.length = 200;
      save();
    },
    removeHistory: function (id) { state.history = state.history.filter(function (h) { return h.id !== id; }); save(); },
    clearHistory: function () { state.history = []; save(); },

    /* ---- 播放进度（二级键：规范化 URL + 媒体源指纹） ---- */
    getProgress: function (page) { return state.progress[progressKey(page)] || null; },
    getAllProgress: function () { return clone(state.progress); },
    saveProgress: function (page, positionMs, durationMs, rate) {
      state.progress[progressKey(page)] = {
        urlKey: page.url, mediaFingerprint: mediaFingerprint(page), demoId: page.id,
        title: page.title, positionMs: Math.max(0, Math.round(positionMs)),
        durationMs: Math.round(durationMs), rate: rate, updatedAt: Date.now()
      };
      save();
    },
    clearProgress: function (page) { delete state.progress[progressKey(page)]; save(); },
    getContinueItem: function () {
      const items = Object.values(state.progress).filter(function (p) {
        return p.positionMs > 0 && p.positionMs < p.durationMs - 30000;
      }).sort(function (a, b) { return b.updatedAt - a.updatedAt; });
      return items.length ? clone(items[0]) : null;
    },

    /* ---- 站点偏好：倍速与音量按站点独立记忆 ---- */
    getPref: function (siteKey) {
      return Object.assign({ rate: 1.0, volume: 0.6, muted: false, rotationLocked: false }, state.prefs[siteKey] || {});
    },
    setPref: function (siteKey, patch) {
      state.prefs[siteKey] = Object.assign(state.prefs[siteKey] || {}, patch); save();
    },

    /* ---- 设置 ---- */
    getSettings: function () { return clone(state.settings); },
    setSetting: function (k, v) { state.settings[k] = v; save(); },
    isComplianceAccepted: function () { return !!state.complianceAccepted; },
    acceptCompliance: function () { state.complianceAccepted = true; save(); },

    /* ---- 配置缓存（后端不可达时使用内置默认） ---- */
    getConfigCache: function () { return state.configCache ? clone(state.configCache) : null; },
    setConfigCache: function (v) { state.configCache = clone(v); save(); },
    clearConfigCache: function () { state.configCache = null; save(); },

    /* ---- 匿名聚合事件：端侧白名单，默认关闭 ---- */
    recordEvent: function (eventType, durationBucket) {
      if (!state.settings.telemetry) return;
      const day = dayBucket(Date.now());
      const found = state.telemetry.find(function (e) {
        return e.eventType === eventType && e.durationBucket === durationBucket && e.day === day;
      });
      if (found) found.count += 1;
      else state.telemetry.push({ eventType: eventType, count: 1, durationBucket: durationBucket,
        platform: state.settings.platform, appVersion: '1.0.0', day: day });
      if (state.telemetry.length > 120) state.telemetry.shift();
      save();
    },
    drainTelemetry: function () { const items = clone(state.telemetry); state.telemetry = []; save(); return items; },

    /* ---- 一键清除：保留内置默认规则 ---- */
    clearAll: function () {
      state.favorites = []; state.history = []; state.progress = {}; state.prefs = {};
      state.configCache = null; state.telemetry = [];
      state.sites = clone(D.DEFAULT_SITES);
      save();
    }
  };

  global.WebCastStore = Store;
})(window);
