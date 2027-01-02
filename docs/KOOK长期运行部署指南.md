# KOOK 小铁机器人长期运行部署指南

## 运行方式

联盟网站使用 KOOK WebSocket Gateway 连接。代码在 `src/lib/alliance/kook-worker.ts` 中，只有以下条件同时满足时才会启动：

- `KOOK_BOT_ENABLED=true`
- `KOOK_BOT_TOKEN` 已配置在生产环境变量中
- 部署进程会长期运行并允许出站 HTTPS/WSS 连接

worker 会从 KOOK Gateway 获取 WebSocket 地址，等待 hello，按服务器给出的心跳间隔发送 ping，检测 pong 超时后自动重连，并处理 KOOK 的 reconnect 信号。机器人事件目前只做接收和状态记录，不会自动回复或执行危险操作。

## KOOK 开发者中心设置

1. 打开目标机器人应用，确认连接模式使用 **WebSocket**。KOOK 的 Webhook 和 WebSocket 连接模式不能同时使用。
2. 复制 Bot Token。Token 只能进入部署平台的服务端密钥变量，不能提交 GitHub、截图或聊天。
3. 将机器人邀请到联盟频道，至少确认它能进入目标服务器并保持在线。
4. 记录服务器 ID，填入 `KOOK_BOT_GUILD_ID`。这个 ID 不是 Token，可以作为普通环境变量保存。

## Code Lite 环境变量

在 Code Lite 项目设置的「环境变量 / Secrets」中新增或核对：

```text
KOOK_BOT_ENABLED=true
KOOK_BOT_TOKEN=<仅在 Secrets 输入，不要发到聊天>
KOOK_BOT_GUILD_ID=<目标 KOOK 服务器 ID>
KOOK_API_BASE_URL=https://www.kookapp.cn/api/v3
```

保存后必须重新部署，旧实例不会自动读取新环境变量。部署完成后访问：

```text
https://<生产域名>/api/kook/bot-status
```

成功时应看到 `enabled: true`、`tokenConfigured: true`，随后 `connected: true`。`lastConnectedAt` 会记录最近一次成功连接。如果 `connected` 仍为 `false`，只看 `lastError`，不要把 Token 打印到日志或发给他人。

## 长期运行边界

如果 Code Lite 实例会休眠、滚动重启或限制长连接，网站进程内 worker 不能保证 7×24 在线。此时把同一仓库的 worker 作为独立常驻进程部署到支持长连接的服务，网站只读取它的安全状态或通过队列通信。不要在前端放 Bot Token，也不要用浏览器脚本维持机器人在线。

## 安全要求

- Bot Token、`COZE_SENSITIVE_SECRET`、`COZE_FIELD_ENC_KEY`、Supabase service role key 只放服务端 Secrets。
- 不要把 Token 放入 `NEXT_PUBLIC_*` 变量、GitHub、前端 bundle、错误日志或截图。
- KOOK OAuth 仍由产品决策保持关闭，机器人在线与 OAuth 绑定是两条独立链路。
