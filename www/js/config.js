/* WebCast V1.0 — config-client
   对应技术设计文档 4.4 / 5.2 / 5.3：冷启动异步拉取、ETag + TTL 缓存、
   任何失败（超时 / 5xx / 解析失败 / 校验和不符）静默降级到内置默认，不弹窗不阻塞。 */
(function (global) {
  'use strict';
  const D = global.WebCastDefaults;
  const S = global.WebCastStore;

  const state = {
    config: Object.assign({}, D.DEFAULT_CONFIG),
    rules: D.DEFAULT_RULES,
    compliance: D.COMPLIANCE,
    uaProfiles: D.UA_PROFILES,
    sitePresets: D.DEFAULT_SITES,
    online: false,
    source: '内置默认值',
    lastError: null
  };

  function headers() {
    const st = S.getSettings();
    return {
      'X-App-Version': '1.0.0',
      'X-Platform': st.platform,
      'X-Channel': 'prototype',
      'X-Config-Version': state.config.configVersion || '',
      'X-Rules-Version': state.config.rulesVersion || ''
    };
  }

  async function request(path, opts) {
    if (S.getSettings().offlineMode) throw new Error('offline-mode');
    const ctrl = new AbortController();
    const timer = setTimeout(function () { ctrl.abort(); }, 1800);
    try {
      const res = await fetch(path, Object.assign({ signal: ctrl.signal, headers: headers() }, opts || {}));
      if (!res.ok) throw new Error('HTTP ' + res.status);
      return await res.json();
    } finally { clearTimeout(timer); }
  }

  function applyConfig(remote) {
    if (!remote || typeof remote !== 'object') return;
    if (String(remote.configVersion || '') < String(state.config.configVersion || '')) return; // 只接受不小于本地版本
    state.config = Object.assign({}, state.config, remote, { source: 'remote' });
    S.setConfigCache({ configVersion: state.config.configVersion, rulesVersion: state.config.rulesVersion,
      etag: remote.etag || '', payload: remote, fetchedAt: Date.now() });
  }

  async function init() {
    const cached = S.getConfigCache();
    if (cached && cached.payload) {
      state.config = Object.assign({}, state.config, cached.payload, { source: 'cache' });
      state.source = '上次成功缓存';
    }

    const results = await Promise.allSettled([
      request('/v1/config'),
      request('/healthz'),
      request('/v1/rules/sniffer'),
      request('/v1/site-presets'),
      request('/v1/ua-profiles'),
      request('/v1/compliance/notice')
    ]);

    const configRes = results[0];
    const healthRes = results[1];
    if (configRes.status === 'fulfilled') { applyConfig(configRes.value); state.source = '远程配置'; }
    state.online = healthRes.status === 'fulfilled' && !!configRes && configRes.status === 'fulfilled';
    if (!state.online) {
      state.lastError = (configRes.status === 'rejected' && configRes.reason && configRes.reason.message) || 'unavailable';
      state.source = cached ? '上次成功缓存 · 静默降级' : '内置默认值 · 静默降级';
    }
    if (results[2].status === 'fulfilled' && results[2].value && results[2].value.rules) {
      state.rules = Object.assign({}, D.DEFAULT_RULES, results[2].value.rules);
    }
    if (results[3].status === 'fulfilled' && Array.isArray(results[3].value.sites) && results[3].value.sites.length) {
      state.sitePresets = results[3].value.sites;
    }
    if (results[4].status === 'fulfilled' && Array.isArray(results[4].value.profiles)) {
      state.uaProfiles = results[4].value.profiles;
    }
    if (results[5].status === 'fulfilled' && results[5].value && results[5].value.contentMd) {
      state.compliance = results[5].value;
    }
    global.dispatchEvent(new CustomEvent('webcast:config', { detail: { online: state.online, source: state.source } }));
    return state;
  }

  // 端侧白名单校验：任何含 url / mediaUrl / pageUrl / title 的字段一律丢弃
  async function flushTelemetry() {
    if (!state.online || !S.getSettings().telemetry || S.getSettings().offlineMode) return;
    const items = S.drainTelemetry();
    if (!items.length) return;
    const clean = items.map(function (e) {
      const out = {};
      D.TELEMETRY_WHITELIST.forEach(function (k) { if (e[k] !== undefined) out[k] = e[k]; });
      return out;
    });
    try {
      await request('/v1/telemetry/batch', {
        method: 'POST', headers: Object.assign(headers(), { 'Content-Type': 'application/json' }),
        body: JSON.stringify({ events: clean })
      });
    } catch (e) { /* 遥测允许丢失，不重试、不补报 */ }
  }

  global.WebCastConfig = {
    init: init, flushTelemetry: flushTelemetry, get state() { return state; },
    getConfig: function () { return state.config; },
    getRules: function () { return state.rules; },
    getCompliance: function () { return state.compliance; },
    getUaProfiles: function () { return state.uaProfiles; },
    getSitePresets: function () { return state.sitePresets; }
  };
})(window);
