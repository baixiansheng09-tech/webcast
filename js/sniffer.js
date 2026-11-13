/* WebCast V1.0 — sniffer（注入脚本 / 候选队列 / DRM 判定）
   对应技术设计文档 3.4 / 3.8 / 3.10：DOM + 资源时序 + blob/MSE 多通道采集、
   去重打分、DRM 前置判定、统一 {type, version, sessionId, payload} 桥接消息。
   注意：本原型在「模拟 WebView」内扫描内置演示页面的媒体候选；真实 App 中
   sniffer.js 由 WKWebView / android.webkit.WebView 在 document start 注入。 */
(function (global) {
  'use strict';
  const D = global.WebCastDefaults;
  const S = global.WebCastStore;

  let sessionId = 'sess-' + Math.random().toString(36).slice(2, 10);
  const bridgeLog = [];

  function message(type, payload) {
    const msg = { type: type, version: 1, sessionId: sessionId, payload: payload, ts: Date.now() };
    bridgeLog.push(msg);
    if (bridgeLog.length > 60) bridgeLog.shift();
    return msg;
  }

  function newSession() { sessionId = 'sess-' + Math.random().toString(36).slice(2, 10); return sessionId; }

  function scoreCandidate(c, rules) {
    const base = (rules.sourcePriority && rules.sourcePriority[c.source]) || 40;
    let bonus = 0;
    const ct = (rules.contentTypes || []).indexOf(c.mimeType) >= 0 ? 14 : 0;
    const ext = (rules.patterns || []).some(function (re) { return re.test(c.url); }) ? 10 : 0;
    const direct = /^https?:\/\//.test(c.url) ? 6 : -12; // blob 无法直连
    bonus = ct + ext + direct;
    return Math.min(100, Math.max(0, Math.round(base * 0.72 + bonus + (c.score || 0) * 0.08)));
  }

  function dedupe(list) {
    const seen = Object.create(null), out = [];
    list.forEach(function (c) {
      const k = c.url.split('?')[0] + '|' + c.mimeType;
      if (!seen[k]) { seen[k] = 1; out.push(Object.assign({}, c)); }
    });
    return out;
  }

  function scan(page, options) {
    const opts = options || {};
    const rules = global.WebCastConfig ? global.WebCastConfig.getRules() : D.DEFAULT_RULES;
    const settings = S.getSettings();

    // 1) EME / 加密事件前置：命中即不可接管，降级网页播放
    if (page.drm || (page.candidates || []).some(function (c) { return /eme|drm/i.test(c.source); })) {
      return { status: 'DrBlocked', candidates: [], defaultCandidate: null,
        reason: '该内容受版权保护', stage: 'eme.detected', report: message('drmDetected', { reason: 'EME/加密清单' }) };
    }
    message('scanProgress', { stage: 'dom.video' });

    // 2) 多通道候选采集：video 标签 / source 子节点 / 资源时序 / blob+MSE / iframe
    const collected = [];
    (page.candidates || []).forEach(function (c) {
      collected.push(Object.assign({ via: 'dom-scan' }, c));
    });
    if (page.hasVideo && page.media) {
      collected.push({ url: page.media, mimeType: 'video/mp4', source: 'video.currentSrc', score: 99, via: 'dom-video' });
    }
    message('scanProgress', { stage: 'resourceTiming' });

    const candidates = dedupe(collected).map(function (c) { return Object.assign(c, { points: scoreCandidate(c, rules) }); })
      .sort(function (a, b) { return b.points - a.points; });

    // 3) 页面无视频：安静降级，不出现任何入口
    if (!page.hasVideo || candidates.length === 0) {
      return { status: 'NotDetected', candidates: [], defaultCandidate: null,
        stage: 'notDetected', report: message('scanProgress', { stage: 'NotDetected' }) };
    }

    // 4) 格式兼容矩阵：iOS + WebM 降级为网页内播放
    const webmOnly = candidates.every(function (c) { return /webm/i.test(c.mimeType) || /\.webm/i.test(c.url); });
    if (webmOnly && settings.platform === 'ios' && !opts.ignoreWebmFallback) {
      return { status: 'WebmFallback', candidates: candidates, defaultCandidate: candidates[0],
        reason: 'iOS 的 AVPlayer 不原生支持 WebM，已降级为网页内播放', stage: 'formatFallback',
        report: message('mediaDetected', { candidates: candidates.length, fallback: 'webm-ios' }) };
    }

    return { status: 'Detected', candidates: candidates, defaultCandidate: candidates[0],
      stage: 'detected', report: message('mediaDetected', {
        candidates: candidates.map(function (c) { return { source: c.source, mimeType: c.mimeType, points: c.points }; }),
        pageMeta: { title: page.title, host: page.host }, ts: Date.now()
      }) };
  }

  // Native → JS：接管前暂停网页内全部 video，避免双声道 / 双进度
  function pauseAllVideos() {
    global.dispatchEvent(new CustomEvent('webcast:bridge', { detail: { call: 'pauseAllVideos()' } }));
    return message('nativeCall', { fn: 'pauseAllVideos' });
  }
  function restorePlayback() {
    global.dispatchEvent(new CustomEvent('webcast:bridge', { detail: { call: 'restorePlayback()' } }));
    return message('nativeCall', { fn: 'restorePlayback' });
  }
  function rescan() { return message('nativeCall', { fn: 'rescan' }); }

  global.WebCastSniffer = {
    scan: scan, newSession: newSession, pauseAllVideos: pauseAllVideos,
    restorePlayback: restorePlayback, rescan: rescan,
    get sessionId() { return sessionId; }, get log() { return bridgeLog.slice(); }
  };
})(window);
