/* WebCast V1.0 — 端侧内置默认值
   对应技术设计文档 4.3 / 4.4 / 5.1：后端不可达时全量使用内置默认，静默降级。 */
(function (global) {
  'use strict';

  const TRACKING_PARAMS = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content',
    'spm_id_from', 'from_spmid', 'share_source', 'share_medium', 'vd_source', 'gclid', 'fbclid'];

  // 契约 5.1：urlNormalizeV1，前后端与双端使用同一算法版本
  function normalizeUrl(raw) {
    let value = String(raw || '').trim();
    if (!value) return { ok: false, reason: '请输入网址' };
    if (/^javascript:|^data:|^file:/i.test(value)) return { ok: false, reason: '仅支持 http / https 网页地址' };
    if (!/^https?:\/\//i.test(value)) value = 'https://' + value.replace(/^\/+/, '');
    let url;
    try { url = new URL(value); } catch (e) { return { ok: false, reason: '地址格式不正确，请检查后重试' }; }
    if (!/^https?:$/.test(url.protocol)) return { ok: false, reason: '仅支持 http / https 网页地址' };
    url.hostname = url.hostname.toLowerCase();
    TRACKING_PARAMS.forEach(function (k) { url.searchParams.delete(k); });
    let path = url.pathname.replace(/\/+$/, '');
    let display = url.hostname + (path === '' ? '' : path) + (url.search ? url.search : '');
    let key = 'https://' + display;
    return { ok: true, url: key, display: display, host: url.hostname, algorithm: 'urlNormalizeV1' };
  }

  // 演示媒体：本地 mp4 作为画面源，虚拟时长用于还原长视频交互（45:30 / 32:15 …）
  const DEMO_MEDIA = { ocean: 'assets/flower.mp4', lecture: 'assets/sintel.mp4' };

  const DEMO_PAGES = {
    ep1024: {
      id: 'ep1024', url: 'm.example.com/ep/1024', host: 'm.example.com',
      title: '《深海》第 12 集', subtitle: '第 12 集 完整版',
      desc: '第 12 集 完整版 · 点击播放器入口，即可快进、后退与倍速播放，进度会自动记住。',
      durationMs: 2730000, defaultPositionMs: 760000, defaultRate: 1.5,
      media: DEMO_MEDIA.ocean, mimeType: 'video/mp4', format: 'mp4',
      theme: 'ocean', drm: false, hasVideo: true,
      candidates: [
        { title: '正片 · 1080P', url: 'https://m.example.com/media/ep1024/1080p.mp4', mimeType: 'video/mp4', source: 'video.currentSrc', score: 96,
          kind: 'page', quality: '1080P', playbackMedia: DEMO_MEDIA.ocean, durationMs: 2730000 },
        { title: '正片 · 720P 备份', url: 'https://cdn.example.com/hls/ep1024/720p.mp4', mimeType: 'video/mp4', source: 'video.source', score: 84,
          kind: 'direct', quality: '720P', playbackMedia: DEMO_MEDIA.ocean, durationMs: 2730000 },
        { title: '内嵌播放器 · 预告片', url: 'https://player.example.com/embed/ep1024/preview.m3u8', mimeType: 'application/vnd.apple.mpegurl', source: 'iframe.embed', score: 76,
          kind: 'embed', quality: '720P', playbackMedia: DEMO_MEDIA.ocean, durationMs: 96000 },
        { title: 'MSE 解析备份流', url: 'blob:https://m.example.com/9a31-4f0c', mimeType: 'video/mp4', source: 'mse.blob', score: 61,
          kind: 'mse', quality: '自动', playbackMedia: DEMO_MEDIA.ocean, durationMs: 2730000 }
      ],
      chips: ['网页内播放', '1080P', '已嗅探到视频']
    },
    class88: {
      id: 'class88', url: 'm.example.com/class/88', host: 'm.example.com',
      title: '现代物理学导论 · 第 3 讲', subtitle: '公开课 · 第 3 讲',
      desc: '公开课完整录像 · 接管后支持 0.5–2.0 倍速与精确回到某一句话再听一遍，倍速按站点独立记忆。',
      durationMs: 1935000, defaultPositionMs: 0, defaultRate: 1.0,
      media: DEMO_MEDIA.lecture, mimeType: 'application/vnd.apple.mpegurl', format: 'm3u8',
      theme: 'lecture', drm: false, hasVideo: true,
      candidates: [
        { title: '现代物理学导论 · 第 3 讲', url: 'https://vod.example.com/lecture88/index.m3u8', mimeType: 'application/vnd.apple.mpegurl', source: 'resourceTiming', score: 94,
          kind: 'page', quality: '1080P', playbackMedia: DEMO_MEDIA.lecture, durationMs: 1935000 },
        { title: '第 3 讲 · 720P 备份', url: 'https://vod.example.com/lecture88/720p.mp4', mimeType: 'video/mp4', source: 'video.source', score: 78,
          kind: 'direct', quality: '720P', playbackMedia: DEMO_MEDIA.lecture, durationMs: 1935000 },
        { title: '课件内嵌视频', url: 'https://embed.example.com/lecture88/frame.m3u8', mimeType: 'application/vnd.apple.mpegurl', source: 'iframe.embed', score: 72,
          kind: 'embed', quality: '720P', playbackMedia: DEMO_MEDIA.lecture, durationMs: 612000 }
      ],
      chips: ['HLS 流', '公开课', '已嗅探到视频']
    },
    clip7: {
      id: 'clip7', url: 'm.example.com/clip/7', host: 'm.example.com',
      title: '城市漫游 · 4K 短片', subtitle: '短片 · WebM 源',
      desc: '该页面仅提供 WebM / VP9 源。按设计文档 3.9，iOS 的 AVPlayer 不原生支持 WebM，V1.0 降级为网页内播放。',
      durationMs: 520000, defaultPositionMs: 0, defaultRate: 1.0,
      media: DEMO_MEDIA.ocean, mimeType: 'video/webm', format: 'webm',
      theme: 'city', drm: false, hasVideo: true,
      candidates: [
        { title: '城市漫游 · 4K 短片', url: 'https://cdn.example.com/clip7/4k.webm', mimeType: 'video/webm', source: 'video.currentSrc', score: 90,
          kind: 'page', quality: '4K', playbackMedia: DEMO_MEDIA.ocean, durationMs: 520000 },
        { title: '内嵌片段 · WebM', url: 'https://embed.example.com/clip7/clip.webm', mimeType: 'video/webm', source: 'iframe.embed', score: 68,
          kind: 'embed', quality: '1080P', playbackMedia: DEMO_MEDIA.ocean, durationMs: 520000 }
      ],
      chips: ['WebM / VP9', 'iOS 降级网页播放']
    },
    protected1: {
      id: 'protected1', url: 'm.example.com/protected/1', host: 'm.example.com',
      title: '院线电影 · 会员专享', subtitle: '受版权保护内容',
      desc: '检测到 EME requestMediaKeySystemAccess 与清单加密标记，正片按 PRD 判定为不可接管且置灰；同页的官方预告片不受影响，仍可单独选择播放。',
      durationMs: 5400000, defaultPositionMs: 0, defaultRate: 1.0,
      media: DEMO_MEDIA.lecture, mimeType: 'application/dash+xml', format: 'drm',
      theme: 'protected', drm: true, hasVideo: true,
      candidates: [
        { title: '院线电影 · 会员专享', url: 'https://drm.example.com/manifest.mpd', mimeType: 'application/dash+xml', source: 'eme.detected', score: 0,
          kind: 'page', quality: '4K', playbackMedia: DEMO_MEDIA.lecture, durationMs: 5400000,
          locked: true, lockReason: 'EME / DRM 加密，仅支持网页内播放' },
        { title: '官方预告片', url: 'https://cdn.example.com/protected/1/trailer.mp4', mimeType: 'video/mp4', source: 'video.source', score: 66,
          kind: 'direct', quality: '1080P', playbackMedia: DEMO_MEDIA.ocean, durationMs: 88000 }
      ],
      chips: ['EME / DRM', '预告片可接管']
    },
    article42: {
      id: 'article42', url: 'm.example.com/article/42', host: 'm.example.com',
      title: '深海纪录片的拍摄手记', subtitle: '图文 · 内嵌视频',
      desc: '页面正文是图文，但正文中内嵌了一段播放器视频。新逻辑会把内嵌视频也作为一路候选列进清单，可以单独选择播放。',
      durationMs: 0, defaultPositionMs: 0, defaultRate: 1.0,
      media: null, mimeType: null, format: 'none',
      theme: 'article', drm: false, hasVideo: false,
      candidates: [
        { title: '拍摄花絮（内嵌播放器）', url: 'https://player.example.com/embed/article42/bts.m3u8', mimeType: 'application/vnd.apple.mpegurl', source: 'iframe.embed', score: 72,
          kind: 'embed', quality: '720P', playbackMedia: DEMO_MEDIA.ocean, durationMs: 154000 }
      ], chips: ['图文页', '内嵌视频']
    }
  };

  const DEFAULT_SITES = [
    { id: 's1', name: '哔哩哔哩', url: 'm.example.com/ep/1024', demo: 'ep1024', color: '#1B3040', groupId: '视频' },
    { id: 's2', name: '腾讯视频', url: 'm.example.com/protected/1', demo: 'protected1', color: '#2E1D1D', groupId: '视频' },
    { id: 's3', name: '爱奇艺', url: 'm.example.com/clip/7', demo: 'clip7', color: '#1A3026', groupId: '视频' },
    { id: 's4', name: '优酷', url: 'm.example.com/ep/1024', demo: 'ep1024', color: '#20283E', groupId: '视频' },
    { id: 's5', name: 'YouTube', url: 'm.example.com/class/88', demo: 'class88', color: '#2C1C1C', groupId: '学习' },
    { id: 's6', name: '添加', url: '', demo: '', color: '', groupId: '视频', isAdd: true }
  ];

  const DEFAULT_RULES = {
    version: 'rules-1.4.0', minAppVersion: '1.0.0',
    patterns: [/\.m3u8(\?|$)/i, /\.mp4(\?|$)/i, /\.webm(\?|$)/i, /\.mpd(\?|$)/i],
    contentTypes: ['application/vnd.apple.mpegurl', 'video/mp4', 'video/webm', 'application/dash+xml'],
    rescanDelaysMs: [1000, 3000],
    drmSignals: ['requestMediaKeySystemAccess', 'MediaKeys', 'encrypted', 'EME'],
    sourcePriority: { 'video.currentSrc': 100, 'video.source': 88, resourceTiming: 76, 'mse.blob': 52 }
  };

  const DEFAULT_CONFIG = {
    configVersion: '2026.11.13.1',
    rulesVersion: 'rules-1.4.0',
    sitePresetVersion: 'sites-1.1.0',
    ttlSeconds: 86400,
    features: { pipEnabled: true, telemetryOptInDefault: false, webmIosFallback: true, gestureEngine: true },
    endpoints: { rulesCdn: '/v1/rules/sniffer' },
    source: 'builtin'
  };

  const UA_PROFILES = [
    { id: 'mobile', name: '移动 UA', uaString: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148', platform: 'ios' },
    { id: 'desktop', name: '桌面 UA', uaString: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/120 Safari/537.36', platform: 'ios' },
    { id: 'android', name: 'Android UA', uaString: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/120 Mobile Safari/537.36', platform: 'android' }
  ];

  const COMPLIANCE = {
    version: 'compliance-1.0.0', locale: 'zh-CN',
    contentMd: '<p><strong>关于第三方内容</strong></p>' +
      '<p>WebCast 仅提供网页渲染与播放控制能力，不提供、不存储、不分发任何视频内容。您访问的所有网页与媒体均属于其原权利人，权属与授权由第三方自行负责。</p>' +
      '<p><strong>使用边界</strong></p>' +
      '<p>本应用不下载、不转码、不绕过任何加密或数字版权保护（DRM）。检测到受版权保护的内容时，将自动降级为网页内播放，且不接管该媒体流。</p>' +
      '<p><strong>隐私</strong></p>' +
      '<p>浏览地址、播放进度、收藏与历史仅保存在您的设备本地，不会上传。匿名聚合统计默认关闭，开启后也仅包含事件类型、计数、耗时分桶与平台版本，绝不含 URL、标题或媒体地址。您可随时在「设置」中一键清除全部本地数据。</p>' +
      '<p>继续使用即表示您理解并同意：仅在有权访问该内容的前提下使用本应用，并自行承担访问第三方内容的责任。</p>'
  };

  const RATE_STEPS = [0.5, 0.75, 1.0, 1.25, 1.5, 1.75, 2.0];
  const SEEK_STEPS = [
    { maxMs: 600000, stepMs: 5000, label: '5 秒' },
    { maxMs: 3600000, stepMs: 10000, label: '10 秒' },
    { maxMs: Infinity, stepMs: 15000, label: '15 秒' }
  ];

  function seekStepFor(durationMs) {
    for (let i = 0; i < SEEK_STEPS.length; i++) if (durationMs < SEEK_STEPS[i].maxMs) return SEEK_STEPS[i];
    return SEEK_STEPS[1];
  }

  global.WebCastDefaults = {
    normalizeUrl: normalizeUrl, DEMO_PAGES: DEMO_PAGES, DEMO_MEDIA: DEMO_MEDIA,
    DEFAULT_SITES: DEFAULT_SITES, DEFAULT_RULES: DEFAULT_RULES, DEFAULT_CONFIG: DEFAULT_CONFIG,
    UA_PROFILES: UA_PROFILES, COMPLIANCE: COMPLIANCE, RATE_STEPS: RATE_STEPS,
    seekStepFor: seekStepFor, TELEMETRY_WHITELIST: ['eventType', 'count', 'durationBucket', 'platform', 'appVersion', 'day']
  };
})(window);
