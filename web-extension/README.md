# WebCast 浏览器扩展

适用于 Chrome、Edge 和 Safari Web Extension 的 Manifest V3 扩展源码。扩展弹窗可搜索网页或输入网址，并控制当前网页中公开的 HTML `<video>` 元素：选择视频、播放/暂停、前进/后退、拖动进度与倍速。扩展代码通过 `browser` / `chrome` API 兼容层调用浏览器接口。

## 安装调试

1. 打开 `chrome://extensions` 或 `edge://extensions`。
2. 开启“开发者模式”。
3. 选择“加载已解压的扩展程序”，选中 `web-extension/`。
4. 打开带 HTML 视频的网页，点击工具栏 WebCast 图标。

扩展使用 `activeTab`，只在用户点击扩展后操作当前网页。DRM/EME 保护流、不可访问的跨域 frame 或不使用 `<video>` 的画布播放器不在支持范围内。

## iPhone Safari

Safari 支持 Web Extension，但 iOS 必须把扩展封装在 iOS App Extension 容器中，不能像桌面 Chrome 一样直接加载目录。可在 App Store Connect 使用 Safari Web Extension Packager 上传本目录 ZIP 生成 iOS 测试包；或在 Mac 上用 Xcode 的 Safari Web Extension Packager 生成并构建 iOS 容器。安装后需在 iPhone「设置 → App → Safari → 扩展」启用 WebCast，并允许访问要控制的网站。Apple 说明：[Safari Web Extensions](https://developer.apple.com/documentation/safariservices/safari-web-extensions)、[Safari Web Extension Packager](https://developer.apple.com/documentation/safariservices/packaging-a-web-extension-for-safari)。
