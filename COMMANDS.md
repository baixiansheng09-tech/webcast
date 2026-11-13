# WebCast 命令备忘

项目目录：`/Users/mac/Documents/Trae-CN/default/webcast`
运行时：Node 24（只用内置模块，**无需 `npm install`** 即可跑原型）

## 启动 / 停止

```bash
# 前台启动（Ctrl+C 停止）
cd /Users/mac/Documents/Trae-CN/default/webcast
node server.mjs

# 后台启动并丢弃日志
node server.mjs > /tmp/webcast.log 2>&1 &

# 停止占用 4173 的进程
lsof -ti tcp:4173 | xargs kill
```

等价 npm 脚本：`npm start`（= `node server.mjs`）。

## 端口与访问地址

| 用途 | 命令 / 地址 |
| --- | --- |
| 默认（所有网卡，手机同 Wi-Fi 可访问） | `node server.mjs` → http://localhost:4173 |
| 仅本机 | `HOST=127.0.0.1 node server.mjs` |
| 换端口 | `PORT=4174 node server.mjs` |
| 局域网地址 | 启动日志里会打印各网卡 IP，形如 `http://192.168.x.x:4173` |

## 演示直达链接（免手动输入网址）

```text
http://localhost:4173/?demo=ep1024                    常规接管 · mp4
http://localhost:4173/?demo=ep1024&screen=player      一步进播放页
http://localhost:4173/?demo=ep1024&screen=rate        一步打开倍速面板
http://localhost:4173/?demo=class88                   HLS 候选 · m3u8
http://localhost:4173/?demo=clip7                     WebM 降级
http://localhost:4173/?demo=protected1                DRM 降级
http://localhost:4173/?demo=article42                 纯图文页 · 未命中
http://localhost:4173/?preview                        跳过合规弹窗
```

## 快速自检

```bash
curl -s http://localhost:4173/healthz
curl -s -H "X-App-Version: 1.0.0" -H "X-Platform: ios" http://localhost:4173/v1/config
curl -s -o /dev/null -w "%{http_code}\n" -H "Range: bytes=0-1023" http://localhost:4173/assets/flower.mp4  # 期望 206
```

## 后端接口

```text
GET  /healthz
GET  /v1/config
GET  /v1/rules/sniffer  |  /v1/rules/sniffer/pack
GET  /v1/site-presets   |  /v1/site-presets/pack
GET  /v1/ua-profiles
GET  /v1/compliance/notice
POST /v1/telemetry/batch
```

`/v1/*` 均需带 `X-App-Version` 与 `X-Platform: ios|android`，否则返回 400。

## 原生壳（Capacitor）

```bash
npm install                 # 仅在需要原生壳时执行
npm run prepare:native      # prepare-native.mjs + cap sync
npm run add:ios             # 首次添加 iOS 工程
npm run add:android         # 首次添加 Android 工程
npm run ios                 # 打开 Xcode
npm run android             # 直接跑 Android
```

## 注意

- 改 `index.html` / `css` / `js` 后刷新浏览器即可；改 `server.mjs` 必须重启进程。
- Service Worker 只在 `localhost` / `https` 生效，局域网 http 访问时自动跳过（不影响功能，仅无离线缓存）。
- 本地数据存在 `localStorage['webcast.v1.local']`，可在「设置 → 一键清除本地数据」重置。
- 端口被占用报 `EADDRINUSE` 时，先执行上面的停止命令，或换 `PORT`。
