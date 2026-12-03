# Desk Relay 安装与配置

Desk Relay 由桌面客户端和信令服务组成。控制端和被控端都安装客户端，两个客户端共用一个信令服务。信令负责设备登记、密码验证以及 WebRTC 协商。画面与键鼠通过 WebRTC 直连，必要时使用 TURN 中继。

## 1. 下载并安装 Windows 客户端

在 [最新发布](https://github.com/hongxinnong66-byte/desk-relay/releases/latest) 下载以下文件。

| 文件 | 用途 |
| --- | --- |
| `Desk-Relay-Setup-0.1.1-x64.exe` | Windows x64 客户端安装程序，已包含 Electron 运行时 |
| `Desk-Relay-Signaling-0.1.1.zip` | 信令服务，使用 Node.js 运行 |
| `SHA256SUMS.txt` | 安装包和信令服务的 SHA-256 校验值 |

1. 在下载目录打开 PowerShell，计算安装包校验值，与 Release 中 `SHA256SUMS.txt` 对应一行比对。

   ```powershell
   Get-FileHash -Algorithm SHA256 .\Desk-Relay-Setup-0.1.1-x64.exe
   ```

2. 运行安装程序，选择安装目录，完成后从开始菜单打开 **Desk Relay**。当前安装包为未签名版本。使用已安装客户端时，只有运行信令服务的电脑需要 Node.js。
3. 被控端在「此设备」处复制 9 位设备代码，点击眼睛查看 6 位临时密码。设备代码保存在本机。重新启动客户端会生成新的临时密码。

## 2. 启动信令服务

在运行信令服务的电脑安装 [Node.js](https://nodejs.org/en/download) 22.12 或更新版本。解压 ZIP，在解压目录打开终端并运行：

```powershell
node .\signaling.cjs
```

默认监听 `0.0.0.0:8080`。在另一个 PowerShell 验证服务：

```powershell
curl.exe http://127.0.0.1:8080/healthz
```

返回 `ok` 后保持信令进程运行。公网反向代理部署可将监听地址限制在本机：

```powershell
$env:HOST = '127.0.0.1'
$env:PORT = '8080'
node .\signaling.cjs
```

在 Linux 或 macOS 上，从同一个 ZIP 解压后运行 `HOST=127.0.0.1 PORT=8080 node signaling.cjs`。局域网访问时可使用默认绑定地址。

## 3. 本机和局域网连接

### 本机验证

打开客户端，在「高级设置」中保存 `ws://127.0.0.1:8080`。底部状态显示 **已就绪，允许远程连接** 即表示客户端已完成信令注册。从源码执行单机双开时，可用 `npm run dev:second` 启动独立实例，详见 [README](https://github.com/hongxinnong66-byte/desk-relay#单机双开)。

### 局域网双机

1. 让两台电脑连接同一个局域网。选择一台运行信令。在这台 Windows 电脑执行 `ipconfig`，找到正在使用的网卡 IPv4 地址，例如 `192.168.1.10`。
2. 在两个客户端的「高级设置」保存 `ws://192.168.1.10:8080`。将示例 IP 换成信令电脑的实际地址。信令电脑需要允许来自该私有网络的 TCP `8080` 访问。
3. 两端就绪后，在控制端填写被控端的设备代码和当前临时密码，点击「连接」。会话打开后可在顶部悬浮栏切换控制模式，被控端可从提示条一键断开。

## 4. 跨网使用

### 临时公网测试

1. 让信令服务在本机 `127.0.0.1:8080` 运行，并按 [Cloudflare 官方下载说明](https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/downloads/) 准备 `cloudflared`。
2. 在信令电脑的另一个终端启动临时隧道：

   ```powershell
   cloudflared tunnel --no-autoupdate --url http://127.0.0.1:8080
   ```

3. 从隧道输出复制分配的 HTTPS 地址，把开头的 `https://` 改为 `wss://`，填入位于外网的客户端「高级设置」。信令电脑上的客户端可继续使用 `ws://127.0.0.1:8080`，两个地址通往同一个信令服务。
4. 等两端状态变绿后连接。隧道停止时，临时地址失效。重新启动隧道后使用新地址。 [Cloudflare Quick Tunnels](https://developers.cloudflare.com/tunnel/get-started/quick-tunnels/)

### 固定域名部署

在可从公网访问的主机上运行信令服务，绑定 `127.0.0.1:8080`。把域名解析到该主机，给域名配置有效的 TLS 证书。以下 Nginx 站点配置将 WebSocket 和健康检查转给信令服务。将域名和证书路径换成部署环境中的值。

```nginx
server {
    listen 443 ssl;
    server_name signal.example.com;

    ssl_certificate /path/to/fullchain.pem;
    ssl_certificate_key /path/to/privkey.pem;

    location / {
        proxy_pass http://127.0.0.1:8080;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_set_header Host $host;
        proxy_read_timeout 75s;
    }
}
```

验证 `https://signal.example.com/healthz` 返回 `ok`。两端的信令地址填 `wss://signal.example.com`。 [Nginx WebSocket 代理文档](https://nginx.org/en/docs/http/websocket.html)

### 配置 TURN 中继

两端均已就绪却无法出画时，可配置一个双方都能访问的 TURN 服务。TURN 地址和账号由中继提供方发放。关闭两端客户端，在各自的 PowerShell 中设置变量，再从同一个终端启动客户端。以下安装路径和变量为示例：

```powershell
$deskRelayInstall = 'C:\Apps\Desk Relay'
$env:TURN_URLS = 'turn:turn.example.com:3478?transport=udp'
$env:TURN_USERNAME = 'your-turn-user'
$env:TURN_CREDENTIAL = 'your-turn-password'
& (Join-Path $deskRelayInstall 'Desk Relay.exe')
```

将 `$deskRelayInstall` 改成安装时选择的目录。多个 TURN 地址用逗号隔开。通过源码运行客户端时，在设置相同变量的终端执行 `npm run dev:client`。使用 TURN 时，信令服务器地址仍填原来的 `ws://` 或 `wss://` 地址。 [WebRTC TURN 文档](https://webrtc.org/getting-started/turn-server)

## 5. 使用和排查

| 情况 | 操作 |
| --- | --- |
| 状态栏红色 | 检查设置中的协议、地址和端口，确认对应的 `/healthz` 返回 `ok` |
| 显示目标离线或密码错误 | 看被控端是否已就绪，重新查看它当前的临时密码 |
| 能认证，画面连接超时 | 检查两端的网络和屏幕录制权限。跨网直连失败时配置 TURN |
| 被控端报屏幕采集失败 | 在被控端查看主窗口的具体错误。Windows 远程桌面或虚拟机需要一个可采集的交互桌面和显示器，可在虚拟机控制台或单显示器远程会话中复测 |
| 画面正常，键鼠无效 | 在顶部悬浮栏开启控制模式，确认被控端具有该系统所需的控制权限 |

移动鼠标至会话窗口顶部中央可展开悬浮栏。默认「高清」，也可切换「流畅」或「超清原画」。需要选择共享的显示器时，在被控端的「高级设置」保存，下次接入该机时生效。

Windows 键鼠控制通过 Win32 API。macOS 和 Linux 客户端可按 [源码启动说明](https://github.com/hongxinnong66-byte/desk-relay#安装与启动) 运行。macOS 需要屏幕录制及辅助功能权限。Linux 的完整键鼠控制使用 X11，Wayland 提供仅观看模式。

## 6. 从源码重建安装包

在 Windows x64 上安装 Node.js 22.12 或更新版本，在仓库根目录执行：

```powershell
npm ci
npm run check
npm run package:win
```

生成的 NSIS 客户端安装包、信令服务 ZIP 和 SHA-256 文件位于 `release/`。
