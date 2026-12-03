# Desk Relay

使用设备代码和临时密码连接的跨平台远程桌面 MVP。信令服务使用 Node.js、TypeScript 和 `ws`。客户端使用 Electron、electron-vite、React 18、Tailwind CSS 和 Lucide。应用采用浅色蓝灰界面和独立的远程会话窗口。

## 下载与安装 · v0.1.1

**v0.1.1** 修复了 Windows 单屏虚拟显示器的采集匹配，并在被控端显示具体的屏幕采集错误。

- [下载 Windows x64 安装包](https://github.com/hongxinnong66-byte/desk-relay/releases/download/v0.1.1/Desk-Relay-Setup-0.1.1-x64.exe)
- [查看发布说明、信令服务 ZIP 和校验文件](https://github.com/hongxinnong66-byte/desk-relay/releases/tag/v0.1.1)
- [安装与配置指南](docs/INSTALL.md)

两台电脑分别安装客户端，选一台电脑或服务器运行信令。

## 架构与协议

| 层 | 入口 | 职责 |
| --- | --- | --- |
| 信令服务 | `server/src/index.ts` | 在线注册、密码校验和限流、心跳、会话内信令转发 |
| Electron 主进程 | `client/src/main/index.ts` | 设备配置、窗口、WS 客户端、采集权限、系统键鼠 |
| Preload | `client/src/preload/index.ts` | 暴露类型化的最小 IPC 接口，主进程校验来源、会话和参数 |
| WebRTC | `client/src/renderer/src/rtc/session.ts` | 用 SDP 和 ICE 建立视频和 DataChannel，切换画质，读取统计 |
| React | `client/src/renderer/src/main.tsx` | 控制台、远程会话窗口、被控提示条 |

| 传输 | 消息 | 行为 |
| --- | --- | --- |
| WebSocket | `register` / `registered` | 登记设备代码、临时密码和默认画质，以请求 ID 确认 |
| WebSocket | `connect` / `session` | 校验目标密码后为双方分配同一个会话 ID 和各自角色 |
| WebSocket | `signal` | 控制端发送 Offer，被控端返回 Answer，双方交换 ICE Candidate |
| WebSocket | `end` / `ended` | 关闭会话、停止采集并释放已按下的键鼠。信令离线也触发清理 |
| WebSocket | Ping / Pong | 服务端每 15 秒检查连接，客户端断线自动重连和注册 |
| DataChannel | `mode`、`move`、`button`、`wheel`、`key`、`shortcut`、`release` | 有序传输输入和释放指令，鼠标移动按 16 ms 节流 |
| DataChannel | `quality` / `quality` 确认 | 被控端调用 `applyConstraints` 和 `setParameters` 调整现有视频轨道 |

信令服务在内存中保存按设备加盐的 scrypt 校验值与会话记录。设备代码、信令地址、显示器、默认画质和最近成功连接保存到本地。启动时生成新的六位密码，刷新和自定义密码立即更新本次运行的登记信息。

## 安装与启动

需要 Node.js 22.12 或更高版本、npm 和图形桌面。以下命令均在本 README 所在目录执行。

```sh
npm ci
```

在两个终端各执行一条命令。

```sh
npm run dev:server
npm run dev:client
```

默认信令监听 `0.0.0.0:8080`，客户端默认连 `ws://127.0.0.1:8080`。打开本地信令地址的 HTTP 路径 `/healthz` 可检查服务，正常响应为 `ok`。可用环境变量 `HOST` 和 `PORT` 覆盖监听地址。

生产构建可以用以下命令检查和预览。

```sh
npm run check
npm run build
npm run start:server
# 在另一个终端启动客户端
npm run start:client
```

## 单机双开

1. 保持信令服务和第一个客户端在运行。
2. 在第三个终端运行 `npm run dev:second`。它通过 `--user-data-dir` 使用项目下的 `.dev-second-profile` 并默认开启仅观看模式。
3. 在第一个客户端点击眼睛，查看临时密码。在第二个客户端输入第一个客户端的设备代码和密码，点击「连接」。
4. 在会话窗口验证出画、RTT、FPS、画质切换和缩放。两实例共享同一个桌面，画面中可能看到会话窗口的递归影像。
5. 在第一个客户端的常驻提示条点击「立即断开」，第二个客户端的会话窗口应关闭。

## 局域网两台电脑

1. 在任意一台电脑运行信令服务，查看它的局域网地址，例如 `192.168.1.10`。两台电脑需要能访问该机器的 TCP 8080 端口。
2. 在两台电脑启动客户端，在「高级设置」中保存相同的 `ws://192.168.1.10:8080` 地址，并等待状态变绿。首次启动也可通过 `SIGNAL_URL` 设置默认地址。
3. 在被控机选择要共享的显示器和默认画质，向控制端提供本机设备代码与当前密码。
4. 在控制端连接成功后切换为「控制模式」，将指针放到画面内操作。用被控机测试应用核对点击、拖拽和组合键。控制窗口失焦、切换为仅观看或连接结束时会释放远程输入。
5. 被控机可在所选显示器右下角的提示条随时断开。工具栏自动收起后，把鼠标移到会话窗口顶端中央即可展开。

## 画质、缩放与平台

| 画质 | 视频尺寸上限 | 帧率上限 | 码率上限 |
| --- | --- | --- | --- |
| 流畅 | 1280 × 720 | 30 FPS | 1.5 Mbps |
| 高清（默认） | 1920 × 1080 | 30 FPS | 4 Mbps |
| 超清原画 | 采集源尺寸 | 60 FPS | 8 Mbps |

画质档位保持采集源宽高比，竖屏对调宽高上限。工具栏显示的是实际接收到的分辨率和帧率，静止内容、采集能力和网络状况都会影响读数。自适应模式在视频内容矩形内计算坐标，黑边不响应点击。1:1 模式按当前窗口的像素比显示源像素，在空间不足时可拖动滚动条。

- **Windows** 通过 Koffi 的预构建包调用 Win32。混合 DPI 环境按所选显示器转换物理坐标，再用 `SetPhysicalCursorPos` 定位。系统快捷键的行为以被控端的 Windows 为准，系统权限隔离仍适用。 [Electron Screen API](https://www.electronjs.org/docs/latest/api/screen/) · [Win32 SetPhysicalCursorPos](https://learn.microsoft.com/en-us/windows/win32/api/winuser/nf-winuser-setphysicalcursorpos) · [Win32 SendInput](https://learn.microsoft.com/en-us/windows/win32/api/winuser/nf-winuser-sendinput)
- **macOS** 在系统「隐私与安全性」中为运行的 Electron 应用授予屏幕录制和辅助功能权限。辅助功能权限决定能否使用 nut.js 键鼠驱动。 [Electron desktopCapturer](https://www.electronjs.org/docs/latest/api/desktop-capturer) · [nut.js 平台配置](https://nutjs.dev/docs/installation)
- **Linux** 完整键鼠控制使用 X11 和系统的 `libXtst`，例如 Debian / Ubuntu 的 `libxtst6`。Wayland 使用系统采集选择器（如可用）进入仅观看模式。 [Electron desktopCapturer](https://www.electronjs.org/docs/latest/api/desktop-capturer) · [nut.js 平台配置](https://nutjs.dev/docs/installation)

## ICE 和 TURN

默认收集局域网 host candidate 和由 `stun:stun.l.google.com:19302` 得到的候选地址。跨网需要中继时，在启动两端客户端的终端中设置以下变量。

| 环境变量 | 值 |
| --- | --- |
| `STUN_URLS` | 可选，逗号分隔的 STUN 地址。空值表示只使用 host candidate 及已配置的 TURN |
| `TURN_URLS` | 逗号分隔的 TURN 地址，例如 `turn:turn.example.com:3478?transport=udp` |
| `TURN_USERNAME` | TURN 用户名 |
| `TURN_CREDENTIAL` | TURN 密码 |

公网信令使用 TLS 反向代理转发 WebSocket Upgrade，并在客户端填入 `wss://` 地址。`ws://` 适用于本机或受信任的测试局域网。信令服务负责鉴权和协商，桌面视频及键鼠通过 WebRTC 在两端之间传输。
