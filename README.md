# WebCast 网站版

WebCast 是响应式网页应用/PWA，提供本地演示视频播放器、收藏、历史、进度记忆和搜索入口。输入关键词会打开 DuckDuckGo 搜索；输入网址会在新标签打开原网站。内置演示页面可在站内体验自有播放器。

## 本地启动

需要 Node.js 18 或更新版本：

```sh
npm start
```

默认访问 `http://localhost:4173`。手机可与电脑处于同一 Wi‑Fi 后访问启动日志给出的局域网地址。

## 网站部署

项目是无构建步骤的静态前端，`server.mjs` 也可直接作为 Node 静态服务器运行。部署时将 `index.html`、`css/`、`js/`、`assets/`、`manifest.webmanifest`、`sw.js` 和 `demo-data.json` 放到站点根目录；如需 `/v1/*` 配置接口，同时部署 `server.mjs`。

可部署到支持静态文件的任意 HTTPS 主机。HTTPS（或 localhost）用于启用 Service Worker 与 PWA 安装。

## 外部网站与视频控制

普通网站不能跨域读取或控制另一个网站里的播放器。WebCast 网站会打开原网站，让视频由原网站播放；要在原网页上显示 WebCast 的播放/暂停、快进/后退和倍速控制，需要安装 `web-extension/` 中的浏览器扩展。扩展仅能操作页面暴露的 HTML `<video>`，不支持 DRM 保护内容。
