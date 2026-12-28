# Changelog

All notable changes to Maildock are documented in this file.

## [2.2.0] - 2026-12-28

Maildock `v2.2.0` 里程碑正式发布——围绕「柔光液态玻璃岛屿」视觉体系、TipTap 富文本/Markdown 双模写信与可配置撤回发信、零 PII SSE 实时事件流与多渠道加密通知中心、结构化搜索/虚拟滚动/拖拽归类与 6 个海外邮局预设四大核心方向全面升级，并保持对 `v2.1.0` SQLite 数据库的无损幂等迁移（#24–#29）。

### Highlights & New Capabilities

- **Appearance & Liquid Glass：柔光液态玻璃岛屿、三挡玻璃材质与 6 套 Apple 精选主题（#26, #29）**
  - 落地 Plan 1 柔光液态玻璃岛屿布局（`.md-ambient-shell`、纯 CSS GPU 合成漫反射底布 `AmbientBackdrop`、悬浮圆角顶栏/侧栏/轻磨砂列表岛与高清晰护眼阅读卡）及三挡玻璃材质切换（`liquid` 柔光液态玻璃 / `mica` 深邃磨砂 / `solid` 极简纯色），并经由 `THEME_EARLY_INIT_SCRIPT` 同步初始化实现零闪烁首屏。
  - 精选重构为 **6 套 Apple 风格主题（4 浅主打 + 2 经典深色）**：`paper-light`（晴空浅白）、`rose-pine-dawn`（暖纸柔光）、`arc-frost`（冰川晨雾）、`apple-mint`（青提薄荷）、`graphite-dark`（石墨深空）、`tokyo-night`（午夜靛蓝）；全线在实色、Liquid Glass 与 Mica 合成极值下均通过 WCAG ≥ 4.5:1 自动化对比度测试。
  - 提供零破坏旧主题白名单迁移（`light`/`dark`/`catppuccin-latte`/`catppuccin-mocha`/`everforest-dark` 自动无损映射），完整适配 `prefers-reduced-transparency`、`prefers-contrast` 与 `prefers-reduced-motion` 系统辅助功能偏好。

- **Rich Compose & Configurable Undo Send：TipTap 富文本/Markdown 双模写信与可配置撤回发信（#28, #29）**
  - 写信与回复弹窗升级为 TipTap 富文本 / Markdown 双模式编辑器，后端通过严格 HTML 白名单清洗器（`compose-sanitizer.ts`）过滤不安全标签、事件属性与危险协议，确保出站 HTML 安全纯净。
  - 支持基于文件头魔数校验的内联 `cid:` 图片嵌入与每账号富文本 HTML 签名档。
  - 上线可配置撤回发信缓冲期（`0 / 30 / 60 / 120s`，默认 `30s`，持久化于 `/api/settings/preferences`）：缓冲倒计时条同时提供「撤回编辑 / Undo & Edit」（支持恢复总计最高 4MB 附件与内联图片回到编辑器）与原子化「立即发出 / Send Now」。

- **Realtime Refresh & Multi-Channel Notification Hub：零 PII SSE 实时刷新、轻量 IMAP IDLE 与多渠道加密通知中心（#27, #29）**
  - 新增 `GET /api/events` SSE 增量事件流（仅传输 `type` / `accountId` / `messageId` / `delta` / `ts`，严格零邮件主题、摘要、正文与地址等 PII 泄露，并内置并发连接上限保护），实时驱动收件箱与未读角标刷新。
  - 新增可选轻量 IMAP IDLE 唤醒协调器（按账号指数退避，Demo 与测试模式下严格禁用）及浏览器隐私桌面通知（不泄露敏感正文）。
  - 上线多渠道加密通知中心（支持 **Bark、Telegram、ntfy、飞书 Feishu、企业微信 WeCom、通用 Webhook**），渠道凭据采用 `AES-256-GCM` + AAD 加密落库、对外仅返回脱敏摘要；出站投递强制走独立 HTTPS-only DNS-pinned SSRF 防护守卫（绝不复用 `MAILDOCK_ALLOWED_PRIVATE_MAIL_HOSTS`），支持按账号/文件夹/关键词/免打扰时段精细过滤。

- **Power Inbox & Overseas Providers：零 ReDoS 结构化搜索、虚拟滚动、拖拽归类、IMAP 一致性与 6 个海外预设（#24, #25, #29）**
  - 引入零回溯 O(n) 词法解析器（免疫 ReDoS）支持结构化搜索语法（`from:`、`to:`、`has:attachment`、`is:unread`、`is:starred`、`after:`、`before:`、`in:`）与顶部交互式筛选筹码（Search Chips）。
  - 邮件列表升级为 `@tanstack/react-virtual` 虚拟滚动渲染，并支持单封/多选 HTML5 拖拽归类至收件箱、星标、归档、垃圾邮件、回收站与自定义文件夹。
  - 强化 IMAP 一致性与远端同步：实现安全的 IMAP Expunge 远端删信对账、远端自定义文件夹自动发现，以及「先 APPEND 后清理旧稿」的安全 IMAP Drafts 同步策略。
  - 新增 **6 个海外常用邮箱预设**：**Fastmail、Proton Mail Bridge**（配合 `MAILDOCK_ALLOWED_PRIVATE_MAIL_HOSTS=127.0.0.1` 与可选 `MAILDOCK_EXTRA_CA_CERT`）、**Yahoo Mail、Zoho Mail、Migadu、GMX**。

## [2.1.0] - 2026-12-28

Maildock `v2.1.0` 里程碑正式发布——全面完成 Apple HIG 与克制 Liquid Glass 视觉体验跃升、Apple Mail 单行极简信息密度重构与可折叠侧栏、邮件列表真分页与 `Junk` 垃圾邮件同步、IMAP 批量单连接复用与 SMTP 发件去重、GHCR 多架构 Docker 自动发布流水线、一键 `.env.online` 初始化、内置 `MAILDOCK_DEMO=1` 只读沙箱试玩模式，以及全套双语开源社区文档与真机 2x 截图展示。

### Highlights & New Capabilities

- **Apple HIG + Liquid Glass 双层材质对齐与 8 套主题 WCAG AA 校准（#15）**
  - 确立 `DESIGN.md` 视觉与交互规范，落地桌面端顶部液态毛玻璃栏、移动端 iOS 26 悬浮胶囊毛玻璃底栏与高对比度纯实体 Popover 浮层（杜绝 glass-on-glass）。
  - 对全部 8 套浅/深色主题（`paper-light`、`rose-pine-dawn`、`catppuccin-latte`、`arc-frost`、`graphite-dark`、`catppuccin-mocha`、`tokyo-night`、`everforest-dark`）的全部语义表面完成 WCAG ≥ 4.5:1 对比度校准，并固化为自动化单测持续回归。

- **Apple Mail 单行极简顶栏 / 列表头 / 阅读工具条与 Body-Portaled 浮层（#20, #21）**
  - 重构顶栏为极简三控簇（同步 + 写信 + 账号/工作台菜单），收拢列表筛选/视图切换与阅读区次级操作至挂载到 `document.body` 的高对比度实体 `AnchoredPopover`，消除容器裁剪与多行换行拥挤。
  - 全面移除搜索框、菜单项、按钮及快捷回复栏表面的 `<kbd>` 快捷键标徽与显式快捷键文案，保持界面纯净清爽；同时 100% 保留全部全局键盘快捷键与 `ShortcutsModal`（`?`）帮助清单。

- **Apple HIG 可折叠侧栏、轻量 20G 存储进度条与移动抽屉全能力拉齐（#22）**
  - 左侧边栏按 Apple HIG 分组为默认折叠「更多邮箱」（归档 / 垃圾邮件 / 回收站）与可折叠「文件夹」「账号」披露分组（状态持久化），并提供账号/文件夹行 `···` 按钮与右键上下文菜单。
  - 引入 Apple iCloud 风格轻量单行 20GB 存储进度条（低噪音、高可读），并将 `MobileDrawer` 移动抽屉与桌面侧栏能力完整拉齐。

- **邮件列表真分页、`Junk`/`Trash` 同步与向导页直出 OAuth2（#18, #19）**
  - 邮件列表引入基于 `IntersectionObserver` 的增量真分页滚动加载与按 ID 去重，彻底破除 50 封硬截断限制。
  - 新增并打通 `Junk`（垃圾邮件）与 `Trash`（回收站）远端文件夹识别映射、增量同步与侧栏视图入口。
  - 在「添加邮箱向导」页直接露出 Gmail / Outlook OAuth2（`XOAUTH2`）一键授权卡片，缩短上手路径。

- **IMAP 批量单连接复用、SMTP 发件去重与私有邮局显式白名单（#19）**
  - 批量操作（标已读/未读、星标、归档、移入回收站、彻底删除）升级为按账号复用单条 IMAP 连接，大幅降低往返延迟与服务商限流风险。
  - 优化 SMTP 发件落库与远端同步协同：按归一化 `Message-ID` 去重并对不会自动归档已发送的自定义服务器补充 IMAP `APPEND`，消除重复已发送记录。
  - 新增可选环境变量 `MAILDOCK_ALLOWED_PRIVATE_MAIL_HOSTS`（仅允许精确主机名或 IPv4/IPv6 字面量、严格拒绝通配符/CIDR/混淆 IP/云元数据地址且仅作用于 IMAP/SMTP），支持安全对接企业内网或局域网自建邮局。

- **GHCR 多架构镜像流水线、一键 `.env.online` 初始化与 `MAILDOCK_DEMO=1` 沙箱（#17, #18）**
  - 上线 GitHub Actions GHCR 自动发布流水线（`release-docker.yml`），自动构建并推送 `linux/amd64` + `linux/arm64` 多架构预构建镜像至 `ghcr.io/popo-ai-devil/maildock:latest`（含 SBOM 与 Build Provenance 证明），`docker-compose.yml` 与 `docker-compose.online.yml` 默认即拉即用免现场编译。
  - 新增 `npm run init:online` 交互/参数化一键初始化脚本，自动识别域名或裸 IP、生成高熵密码与 `scrypt` 哈希并输出 `0600` 权限 `.env.online`。
  - 内置 `MAILDOCK_DEMO=1` 本地只读演示沙箱模式：自动灌入中英双语模拟邮箱与账单/会话示例数据，并在 API 层严格拦截发信、同步、测连、建号与外部 OAuth2 请求（返回 `403`）。

- **开源社区化文档、客观竞品对比与双端 2x 真机截图（#16, v2.1.0）**
  - 升级中英双语 `README.md` / `README.zh-CN.md`，补齐真机 2x 浅色/深色桌面端与移动端截图、客观方案对比表、GHCR / `init:online` / Demo / 私有邮局白名单说明及完整 GitHub Issue / PR 社区模板。

## [2.0.0] - 2026-12-25

Maildock `v2.0.0` 里程碑正式发布——全面升级移动端体验、企业级个人安全中心（2FA / 会话审计 / OAuth2 XOAUTH2）、会话串与 20GB 存储管控、智能化账单/规则/定时发信效率工具链，并保持对 `v1.0.0` SQLite 数据库的无损幂等迁移。

### Highlights & New Capabilities

- **移动端响应式工作台、安全 PWA 壳与 finance-tracker 账单联动**
  - 新增桌面三栏 / 平板抽屉 / 手机单栏自适应响应式布局，配备底部移动导航栏（`MobileBottomBar`）、滑出式抽屉（`MobileDrawer`）、`100dvh` 与 iOS Safe Area 适配，触控目标 `≥ 40px`。
  - 提供安全 PWA Manifest（`/manifest.webmanifest`）与严格离线外壳 Service Worker（`/sw.js`）：**仅缓存静态 UI 外壳，绝不缓存 `/api/*`、邮件正文或附件**，登出时主动清理缓存。
  - 新增本地发票/账单/订阅智能解析（`bill-parser.ts`，含 ReDoS 防护）、JSON/CSV 一键导出及可选宿主机 `MAILDOCK_FINANCE_TRACKER_URL` 推送（严格 SSRF 白名单校验）。

- **在线安全中心、TOTP 两步验证、设备审计与 Gmail/Outlook OAuth2 XOAUTH2**
  - 「系统设置 → 安全中心」上线在线安全态势面板：支持 Web 登录密码在线修改（`scrypt` 盐值哈希写入隔离密钥目录 `auth-override.enc` 并强制下线其他设备）、RFC 6238 TOTP 两步验证（纯离线本地 SVG 二维码与 8 组一次性恢复码）、活跃设备会话查看/强制吊销以及最近 50 条安全审计日志（`auth_audit_logs`）。
  - 可选集成 Google Gmail 与 Microsoft Outlook OAuth2（PKCE + CSRF `state` 会话绑定 + `AES-256-GCM` 令牌加密），并完整打通 `ImapFlow`、`nodemailer`、连接测试路由与工作台回调 Toast 的 `XOAUTH2` 自动续期闭环。

- **会话串聚合、后台自动同步、内联 `cid:` / `.ics` 兼容与 20GB LRU 存储管控**
  - 支持基于 `Message-ID` / `In-Reply-To` / `References` 与主题归一化的会话串视图（`thread` / `message` 切换）、折叠历史展开以及首次同步天数窗口（`30/90/365/全部`）和按需「加载更早邮件」回溯。
  - 新增后台定时自动同步调度器（`sync_interval_minutes`: `0/1/3/5/10` 分钟，含单飞锁与指数退避），并协同 1 分钟轻量定时发送队列扫描。
  - 增强邮件解析与展示兼容：支持邮件内联 `cid:` 图片安全还原（`data:`/`inline` 路由受限光栅图）、`.ics` 日程邀请解析卡片与防注入 `.ics` 导出。
  - 新增左侧边栏与设置中心 20GB 存储配额监控（可通过 `MAILDOCK_STORAGE_QUOTA_GB` 调节），支持按账号统计、超过 90% 自动 LRU 淘汰可重拉 IMAP 附件缓存（严格保留本地已发送与草稿附件，拒绝符号链接越界）及手动清理缓存。

- **联系人智能补全、签名档、附件预览、过滤规则、退订、Snooze 与非敏感备份**
  - 写信与回复升级：自动聚合收发信联系人（`contacts`）实现模糊搜索与 Chip 输入补全（`RecipientChipInput`）、每账号签名档切换替换、复制/粘贴截图魔数安全校验上传、转发携带原安全附件与「定时发送」队列（`scheduled_sends`）。
  - 阅读与分拣升级：支持图片/PDF 安全沙箱内联预览（严格独立 CSP）、RFC 5322 `.eml` 导出、安全校验 `List-Unsubscribe` 退订栏（拦截内网/混淆 SSRF 地址与 CRLF 注入）、稍后提醒（`snoozed`）、自定义文件夹与本地邮件过滤规则（`mail_rules`，内置 ReDoS 静态量词防线，新同步入库邮件自动命中执行）。
  - 支持一键导出不含任何密码、授权码、OAuth 令牌与密钥的非敏感 JSON 备份（`/api/backup/export`）。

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
