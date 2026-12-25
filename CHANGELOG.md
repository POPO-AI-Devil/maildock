# Changelog

All notable changes to Maildock are documented in this file.

## [v1.0.0] - 2026-12-25

Maildock `v1.0.0` 正式版发布——面向单用户场景的轻量、安全、可自托管多邮箱桌面级 Web 客户端。

### Highlights & Core Capabilities

- **多邮箱深度适配与防撞色账号管理**
  - 原生适配 **网易 163 / 126**（自动发送 RFC 2971 `IMAP ID`、Modified UTF-7 中文文件夹映射、`GBK / GB18030` 邮件头与正文修复）、**Gmail**（应用专用密码、`[Gmail]/*` 精确映射、默认跳过 `All Mail` 重复索引与归档语义）及 **QQ 邮箱**（16 位授权码三步指引与标准文件夹映射）。
  - 内置 iCloud、Outlook、腾讯企业邮、阿里企业邮与自定义 IMAP/SMTP 预设，支持 7 色防撞色账号徽章与保存前连接测试。

- **桌面三栏工作台、全文检索与可靠同步**
  - 聚合视图与账号树侧栏、批量操作列表栏与安全阅读器三栏布局，覆盖全局效率快捷键（`j/k`、`/`、`0`、`1-9`、`c`、`r`、`e`、`s`、`u`、`#`、`⌘/Ctrl+Enter`、`,`、`?`）。
  - 基于 SQLite WAL + Drizzle ORM + FTS5（`messages_fts`）实现 **CJK 二元组 + 单字混合中文全文检索** 与 `bm25` 字段加权排序。
  - 基于 `imapflow` 与 `nodemailer` 实现 `UIDVALIDITY` 校验与增量同步、防发错锁账号回复、1.5s 防抖本地草稿及安全附件上传。

- **8 套精选浅/深色主题与 Apple 视觉排版**
  - 内置 4 套浅色主题（`paper-light`、`rose-pine-dawn`、`catppuccin-latte`、`arc-frost`）与 4 套深色主题（`graphite-dark`、`catppuccin-mocha`、`tokyo-night`、`everforest-dark`），支持无闪烁初始化、旧版主题迁移与独立阅读沙箱主题同步。
  - 采用 `SF Pro + PingFang SC` 苹果风格字体排版、`tabular-nums` 等宽数字、克制 Liquid Glass 通透浮层、轻量 SF Symbols 风格线性 SVG 图标集，以及不随主题变色的固定蓝底渐变 Apple Squircle 品牌徽标与 SVG Favicon。

- **系统设置中心与中英双语**
  - 支持在「系统设置」（快捷键 `,`）中实时切换主题色卡、列表密度与字号（紧凑 / 舒适 / 大字护眼）、简体中文 / English 双语界面、默认邮件视图偏好及快捷键开关。

- **安全沙箱、凭据加密与纵深防御**
  - 服务端 `sanitize-html` 清洗 + 独立路由 `<iframe sandbox>` + 严格 CSP 渲染邮件 HTML；默认拦截远程图片防追踪，支持单封按需放行公网图片。
  - `AES-256-GCM` + AAD 凭据加密，密钥文件（`0600`）与数据目录物理隔离；全变更接口校验同源与双提交 HMAC CSRF；IMAP/SMTP 连接前解析并固定 IP 防御 SSRF 与 DNS 重绑定；附件校验扩展名白名单、双扩展名拦截与文件头魔数。

- **本地与在线双模式 Docker Compose 部署**
  - **本地单机模式（`MAILDOCK_MODE=local`）**：仅绑定 `127.0.0.1:3000`，强制本地 `Host` 守卫与非 root 只读容器加固。
  - **在线公网模式（`MAILDOCK_MODE=online`）**：内置 Fail-Closed 启动与代理门禁、`scrypt` 单用户登录、IP+账号双桶 `429` 限流、HMAC-SHA256 落库会话与可吊销 `HttpOnly/Secure` Cookie；提供 Caddy 2 自动 HTTPS（Let's Encrypt 域名与公网裸 IP `tls internal` 自签名）双套 Docker Compose 配置。
