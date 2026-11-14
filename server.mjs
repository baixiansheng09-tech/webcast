/* WebCast V1.0 — config-service（极轻后端）
   对应技术设计文档 4.4 / 4.6 / 5.3：仅下发配置、规则、预置站点、UA、
   合规文本与匿名聚合遥测；不接收、不存储、不转发任何 URL / 标题 / 媒体地址 / 播放进度。
   同时作为静态资源服务器（支持 mp4 Range 请求）。
   启动：node server.mjs  （默认 http://127.0.0.1:4173） */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 4173);
// 默认监听所有网卡，手机连同一 Wi-Fi 即可访问；只想本机访问时用 HOST=127.0.0.1 npm start
const HOST = process.env.HOST || '0.0.0.0';
const APP_VERSION = '1.0.0';

const CONFIG = {
  configVersion: '2026.11.13.1',
  rulesVersion: 'rules-1.4.0',
  sitePresetVersion: 'sites-1.1.0',
  ttlSeconds: 86400,
  features: { pipEnabled: true, telemetryOptInDefault: false, webmIosFallback: true, gestureEngine: true },
  endpoints: { rulesCdn: '/v1/rules/sniffer/pack' }
};

const RULES = {
  version: 'rules-1.4.0', minAppVersion: '1.0.0',
  patterns: ['\\.m3u8(\\?|$)', '\\.mp4(\\?|$)', '\\.webm(\\?|$)', '\\.mpd(\\?|$)'],
  contentTypes: ['application/vnd.apple.mpegurl', 'video/mp4', 'video/webm', 'application/dash+xml'],
  rescanDelaysMs: [1000, 3000],
  drmSignals: ['requestMediaKeySystemAccess', 'MediaKeys', 'encrypted', 'EME'],
  sourcePriority: { 'video.currentSrc': 100, 'video.source': 88, resourceTiming: 76, 'mse.blob': 52 }
};

const SITES = [
  { id: 's1', name: '哔哩哔哩', url: 'm.example.com/ep/1024', demo: 'ep1024', color: '#1B3040', groupId: '视频' },
  { id: 's2', name: '腾讯视频', url: 'm.example.com/protected/1', demo: 'protected1', color: '#2E1D1D', groupId: '视频' },
  { id: 's3', name: '爱奇艺', url: 'm.example.com/clip/7', demo: 'clip7', color: '#1A3026', groupId: '视频' },
  { id: 's4', name: '优酷', url: 'm.example.com/ep/1024', demo: 'ep1024', color: '#20283E', groupId: '视频' },
  { id: 's5', name: 'YouTube', url: 'm.example.com/class/88', demo: 'class88', color: '#2C1C1C', groupId: '学习' },
  { id: 's6', name: '添加', url: '', demo: '', color: '', groupId: '视频', isAdd: true }
];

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

const TELEMETRY_WHITELIST = ['eventType', 'count', 'durationBucket', 'platform', 'appVersion', 'day'];
const aggregate = new Map();

function checksum(value) { return crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex').slice(0, 32); }
function etag(value) { return '"' + crypto.createHash('md5').update(JSON.stringify(value)).digest('hex') + '"'; }

function json(res, status, body, extraHeaders) {
  const payload = JSON.stringify(body);
  const tag = etag(body);
  const headers = Object.assign({
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(payload),
    'Cache-Control': 'public, max-age=0, must-revalidate',
    'ETag': tag,
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'Content-Type,X-App-Version,X-Platform,X-Channel,X-Config-Version,X-Rules-Version,If-None-Match',
    'Access-Control-Allow-Methods': 'GET,POST,OPTIONS'
  }, extraHeaders || {});
  res.writeHead(status, headers);
  res.end(status === 304 ? undefined : payload);
}
function sendJson(res, status, body, req) {
  const tag = etag(body);
  if (req && req.headers['if-none-match'] === tag) return json(res, 304, body);
  json(res, status, body);
}

const MIME = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8', '.mjs': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.webmanifest': 'application/manifest+json', '.mp4': 'video/mp4', '.png': 'image/png',
  '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.webm': 'video/webm' };

// 静态资源白名单：只暴露前端文件，server.mjs / package.json / .git / node_modules / www 一律不对外
const PUBLIC_FILES = ['/index.html', '/manifest.webmanifest', '/sw.js', '/demo-data.json'];
const PUBLIC_DIRS = ['/css/', '/js/', '/assets/'];

function isPublicPath(rel) {
  return PUBLIC_FILES.indexOf(rel) >= 0 || PUBLIC_DIRS.some(function (d) { return rel.indexOf(d) === 0; });
}

function serveStatic(req, res, pathname) {
  let rel = decodeURIComponent(pathname);
  if (rel === '/' || rel === '') rel = '/index.html';
  if (!isPublicPath(rel)) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); res.end('Not Found'); return; }
  const file = path.resolve(ROOT, '.' + rel);
  if (!file.startsWith(ROOT)) { res.writeHead(403); res.end('Forbidden'); return; }
  fs.stat(file, function (err, stat) {
    if (err || !stat.isFile()) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); res.end('Not Found'); return; }
    const type = MIME[path.extname(file).toLowerCase()] || 'application/octet-stream';
    const range = req.headers.range;
    if (range && /^bytes=/.test(range)) {
      const m = /^bytes=(\d*)-(\d*)$/.exec(range);
      if (m) {
        const start = m[1] ? Number(m[1]) : 0;
        const end = m[2] ? Number(m[2]) : stat.size - 1;
        if (start < stat.size && end >= start) {
          const size = end - start + 1;
          res.writeHead(206, { 'Content-Type': type, 'Content-Range': 'bytes ' + start + '-' + end + '/' + stat.size,
            'Accept-Ranges': 'bytes', 'Content-Length': size, 'Access-Control-Allow-Origin': '*' });
          fs.createReadStream(file, { start: start, end: end }).pipe(res);
          return;
        }
      }
    }
    res.writeHead(200, { 'Content-Type': type, 'Content-Length': stat.size,
      'Accept-Ranges': 'bytes', 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-cache' });
    fs.createReadStream(file).pipe(res);
  });
}

function readBody(req) {
  return new Promise(function (resolve, reject) {
    let data = '';
    req.on('data', function (chunk) { data += chunk; if (data.length > 64 * 1024) reject(new Error('too large')); });
    req.on('end', function () { try { resolve(data ? JSON.parse(data) : {}); } catch (e) { reject(e); } });
    req.on('error', reject);
  });
}

const server = http.createServer(async function (req, res) {
  const started = Date.now();
  const u = new URL(req.url, 'http://' + (req.headers.host || 'localhost'));
  const p = u.pathname;
  if (req.method === 'OPTIONS') { res.writeHead(204, { 'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'Content-Type,X-App-Version,X-Platform,X-Channel,X-Config-Version,X-Rules-Version,If-None-Match',
    'Access-Control-Allow-Methods': 'GET,POST,OPTIONS' }); res.end(); return; }

  // 访问日志只保留接口名、状态码与耗时，不记录 query string
  res.on('finish', function () { console.log('[webcast] ' + req.method + ' ' + p + ' ' + res.statusCode + ' ' + (Date.now() - started) + 'ms'); });

  if (p === '/healthz') return json(res, 200, { status: 'ok', version: APP_VERSION, uptimeSeconds: Math.round(process.uptime()) });

  if (p.startsWith('/v1/')) {
    const version = req.headers['x-app-version'];
    const platform = req.headers['x-platform'];
    if (!version || !platform || !['ios', 'android'].includes(String(platform))) {
      return json(res, 400, { code: 400, message: '缺少或非法的 X-App-Version / X-Platform 请求头' });
    }
    if (req.method === 'GET') {
      if (p === '/v1/config') return sendJson(res, 200, CONFIG, req);
      if (p === '/v1/rules/sniffer') return sendJson(res, 200, {
        version: RULES.version, url: '/v1/rules/sniffer/pack', checksum: checksum(RULES), minAppVersion: RULES.minAppVersion }, req);
      if (p === '/v1/rules/sniffer/pack') return sendJson(res, 200, { rules: RULES }, req);
      if (p === '/v1/site-presets') return sendJson(res, 200, {
        version: CONFIG.sitePresetVersion, url: '/v1/site-presets/pack', checksum: checksum(SITES), sites: SITES }, req);
      if (p === '/v1/site-presets/pack') return sendJson(res, 200, { sites: SITES }, req);
      if (p === '/v1/ua-profiles') return sendJson(res, 200, { profiles: UA_PROFILES }, req);
      if (p === '/v1/compliance/notice') return sendJson(res, 200, COMPLIANCE, req);
      return json(res, 404, { code: 404, message: '请求的版本或资源不存在' });
    }
    if (req.method === 'POST' && p === '/v1/telemetry/batch') {
      let body;
      try { body = await readBody(req); } catch (e) { return json(res, 400, { code: 400, message: 'invalid json' }); }
      const events = Array.isArray(body.events) ? body.events : [];
      let accepted = 0, dropped = 0;
      events.forEach(function (raw) {
        // 服务端二次校验：只保留白名单字段，丢弃任何 URL / 标题 / 媒体地址类数据
        const clean = {};
        let suspicious = false;
        Object.keys(raw || {}).forEach(function (k) {
          if (!TELEMETRY_WHITELIST.includes(k) || /url|title|media|page|content|address/i.test(k)) suspicious = true;
        });
        TELEMETRY_WHITELIST.forEach(function (k) { if (raw[k] !== undefined) clean[k] = raw[k]; });
        Object.values(clean).forEach(function (v) { if (typeof v === 'string' && /https?:\/\/|\.mp4|\.m3u8/i.test(v)) suspicious = true; });
        if (suspicious || !clean.eventType || !Number.isFinite(Number(clean.count))) { dropped++; return; }
        const key = [clean.day, clean.eventType, clean.durationBucket, clean.platform, clean.appVersion].join('|');
        aggregate.set(key, (aggregate.get(key) || 0) + Number(clean.count));
        accepted++;
      });
      return json(res, 202, { accepted: accepted, dropped: dropped, aggregates: aggregate.size });
    }
    return json(res, 404, { code: 404, message: 'not found' });
  }
  serveStatic(req, res, p);
});

function lanAddresses() {
  const out = [];
  Object.entries(os.networkInterfaces()).forEach(function (entry) {
    (entry[1] || []).forEach(function (i) {
      // 169.254.* 是无效 link-local；标注网卡名便于区分 Wi-Fi 与 VPN 虚拟网卡
      if (i.family === 'IPv4' && !i.internal && !/^169\.254\./.test(i.address)) {
        out.push({ name: entry[0], address: i.address });
      }
    });
  });
  return out;
}

server.listen(PORT, HOST, function () {
  console.log('WebCast config-service 已启动: http://localhost:' + PORT);
  lanAddresses().forEach(function (n) {
    console.log('  手机（同一网络）访问 [' + n.name + ']: http://' + n.address + ':' + PORT);
  });
  console.log('接口: /healthz  /v1/config  /v1/rules/sniffer  /v1/site-presets  /v1/ua-profiles  /v1/compliance/notice  /v1/telemetry/batch');
});
