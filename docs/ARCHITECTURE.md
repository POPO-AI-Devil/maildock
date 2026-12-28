# Maildock 系统架构文档（v2.2.0）

本文档基于 Maildock `v2.2.0` 仓库当前真实代码实现撰写，系统阐述前端柔光液态玻璃三栏工作台、完整 API 路由矩阵（53 个路由文件）、SQLite 与 FTS5 中文全文检索 + 零 ReDoS 结构化搜索、IMAP/SMTP 可靠同步与实时事件/多渠道通知引擎、TipTap 写信清洗与 CAS 原子撤回发信状态机、纵深安全边界（三态门禁与双轨 SSRF 隔离），以及预构建多架构 GHCR Docker 部署与 CI/CD 流水线。

---

## 1. 项目定位与分层架构

**Maildock** 是一个面向单用户场景的多邮箱安全 Web 客户端，支持在一套桌面与移动端响应式工作台中统一管理 **13 套内置邮局预设**（**网易 163/126、Gmail、QQ 邮箱、iCloud、Outlook、腾讯企业邮、阿里企业邮、Fastmail、Proton Mail Bridge、Yahoo Mail、Zoho Mail、Migadu、GMX**）以及任意自定义标准 IMAP/SMTP 邮箱账号。

项目提供三套严格隔离的安全运行态：
- **本地单机模式（`MAILDOCK_MODE=local`，默认）**：仅允许 `127.0.0.1` / `localhost` / `[::1]` 回环直连，免登录直达工作台，主动拒绝外部反代头；
- **在线公网模式（`MAILDOCK_MODE=online`）**：强制 `https://` `MAILDOCK_PUBLIC_ORIGIN`、单用户 `scrypt` 登录、可选离线 TOTP 2FA、双桶防爆破限流与全站会话门禁，由 Caddy 2（域名 Let's Encrypt 或裸公网 IP `tls internal`）终结 HTTPS；
- **只读演示沙盒模式（`MAILDOCK_DEMO=1`）**：启动时自动灌入 3 个防撞色合成账号与 16 封中英示例邮件，在 API 层统一拦截所有外联与写操作（发信、同步、测连、建号、OAuth2、通知渠道写入，返回 `403`）。

![Maildock 系统架构示意图](./architecture.svg)

### 1.1 系统全景分层图（Mermaid）

```mermaid
flowchart TB
    subgraph L1["1. 客户端与边缘接入层"]
        WEB["桌面 / 移动浏览器工作台 (Liquid Glass / 6 套 Apple 主题)"]
        PWA["安全静态壳 PWA (public/sw.js · 绝不缓存邮件/API)"]
        SSE_C["EventSource('/api/events') 零 PII 实时客户端"]
        EDGE_LOCAL["本地回环直连 (127.0.0.1:3000 · MODE=local / DEMO=1)"]
        EDGE_CADDY["Caddy 2 HTTPS 反代 (Let's Encrypt / 裸 IP tls internal)"]
    end

    subgraph L2["2. 应用路由与 Fail-Closed 安全门禁层 (Next.js 16 standalone)"]
        PROXY["src/proxy.ts + instrumentation.ts (三态 Fail-Closed 门禁)"]
        GUARD["http-guard.ts (Host / 同源 / 双提交 HMAC CSRF / 会话鉴权)"]
        AUTH["单用户认证中心 (scrypt · TOTP 2FA · 双桶 429 限流 · 审计日志)"]
        API["53 个 App Router REST / SSE API 路由"]
    end

    subgraph L3["3. 服务端业务、同步与通知引擎层"]
        SYNC["imap-sync.ts (批量复用 · Expunge 对账 · 远端文件夹 · 先 APPEND 草稿)"]
        SCHED["sync-scheduler.ts (定时轮询 + 轻量 IMAP IDLE 唤醒守卫)"]
        BUS["realtime/event-bus.ts (零 PII SSE 广播 · 上限 20 客户端)"]
        SEND["scheduled-send-service.ts + smtp-send.ts (CAS 撤回/定时状态机)"]
        NOTIFY["notifications/ (6 渠道 AES-256-GCM 加密通知中心)"]
        PARSE["parser.ts + sanitize-html + compose-sanitizer.ts (收发双向净化)"]
    end

    subgraph L4["4. 隔离持久化层 (物理卷强隔离)"]
        DB["SQLite WAL (11 张业务表 + messages_fts 中文 FTS5)"]
        ATT["附件磁盘缓存 (UUID.bin · 20GB 配额 >90% LRU 淘汰)"]
        KEYS["独立密钥卷 (master.key · session.key · auth-override.enc)"]
    end

    subgraph EXT["外部协议边界 (双轨 DNS-Pinned SSRF 守卫)"]
        MAIL_SRV["IMAP 993 / SMTP 465·587 (13 套邮局预设 / 可选私网邮局白名单)"]
        HOOK_SRV["通知渠道 HTTPS 端点 (Bark/TG/ntfy/飞书/企微/Webhook · 仅公网 HTTPS)"]
    end

    WEB --> EDGE_LOCAL
    WEB --> EDGE_CADDY
    PWA -. "仅缓存静态图标与清单" .-> WEB
    SSE_C --> EDGE_LOCAL
    SSE_C --> EDGE_CADDY

    EDGE_LOCAL --> PROXY
    EDGE_CADDY --> PROXY
    PROXY --> GUARD --> API
    GUARD --> AUTH

    API --> SYNC
    API --> SEND
    API --> NOTIFY
    API --> BUS
    SCHED --> SYNC
    SCHED --> SEND
    SCHED --> BUS
    SCHED --> NOTIFY
    SYNC --> PARSE
    SEND --> PARSE

    SYNC --> DB
    SYNC --> ATT
    SEND --> DB
    NOTIFY --> DB
    AUTH --> DB
    AUTH -. "realpathSync 物理隔离" .-> KEYS
    SYNC -. "AES-256-GCM + AAD 解密" .-> KEYS
    NOTIFY -. "AES-256-GCM + AAD 解密" .-> KEYS

    SYNC -- "轨道 A: ssrf.ts (DNS Pin)" --> MAIL_SRV
    SEND -- "轨道 A: ssrf.ts (DNS Pin)" --> MAIL_SRV
    NOTIFY -- "轨道 B: notifications/ssrf-guard.ts (HTTPS-only)" --> HOOK_SRV
```

### 1.2 技术栈与关键依赖

| 层次 | 核心组件 / 依赖 | 代码落点 | 职责说明 |
| --- | --- | --- | --- |
| 运行时与框架 | Next.js `16.5.3` (App Router, `standalone`) + React `19.2.4` + Node.js `24` | `next.config.ts`, `src/app/` | 服务端渲染、边缘代理（`src/proxy.ts`）、53 个 REST/SSE API 路由与独立容器产物 |
| 视觉、主题与交互 | Tailwind CSS `4.3.5` + `lucide-react` + `@tanstack/react-virtual` | `src/app/globals.css`, `src/lib/themes.ts`, `src/components/` | Plan 1 柔光液态玻璃岛屿（`solid`/`liquid`/`mica`）、6 套 Apple WCAG ≥ 4.5:1 主题、虚拟滚动与 HTML5 拖拽归类 |
| 富文本与搜索 | `@tiptap/react` + `starter-kit` + `extension-image` + `extension-link` | `src/components/RichTextEditor.tsx`, `src/lib/client/search-query.ts` | TipTap 富文本 / Markdown 双模写信器、内联 `cid:` 图支持、零 ReDoS O(n) 结构化搜索筹码 |
| 邮件协议与调度 | `imapflow` + `mailparser` + `nodemailer` | `src/lib/mail/` | IMAP 增量同步/批量复用/Expunge 对账/IDLE 唤醒、MIME/GB18030 解析、SMTP 发信与 CAS 定时/撤回队列 |
| 实时事件与通知 | 原生 SSE (`ReadableStream`) + `https` DNS-Pinned 客户端 | `src/lib/realtime/event-bus.ts`, `src/lib/notifications/` | 零 PII `GET /api/events` 实时增量推送、6 渠道 AES-256-GCM 加密通知中心 |
| 持久化与检索 | `better-sqlite3` + `drizzle-orm` + SQLite FTS5 | `src/db/` | WAL 模式嵌入式关系存储（11 张表）、CJK 二元组 + 单字混合中文全文检索与 bm25 加权排序 |
| 安全与校验 | `sanitize-html` + `zod` + Node `crypto`/`dns` | `src/lib/security/` | Fail-Closed 启动/请求门禁、AES-256-GCM 加密、scrypt + TOTP 2FA、双轨 SSRF DNS 固定、收发双向 HTML 清洗 |
| 边缘反代与镜像 | Docker (GHCR 多架构) + Caddy 2 (`caddy:2-alpine`) | `Dockerfile`, `docker-compose*.yml`, `deploy/`, `.github/workflows/` | 非 root 只读容器加固、GHCR `amd64`/`arm64` 预构建镜像 + SBOM/Provenance、自动 HTTPS 与裸 IP `tls internal` |

### 1.3 核心目录结构

```text
├── .github/workflows/
│   ├── ci.yml                    # CI 流水线：仓库卫生、typecheck、lint、Vitest、build、Compose/Caddy 校验与 3 模式只读容器冒烟
│   └── release-docker.yml        # GHCR 多架构镜像发布（linux/amd64 & linux/arm64 + SBOM + Build Provenance）
├── deploy/
│   ├── Caddyfile                 # 在线版方案 A：域名自动申请 Let's Encrypt HTTPS + HSTS + 35MB 限流
│   └── Caddyfile.ip              # 在线版方案 B：公网裸 IP 模式（tls internal 自签 HTTPS）
├── docs/
│   ├── ARCHITECTURE.md           # 本文档（v2.2.0 完整系统架构、Mermaid 图表与部署参考）
│   ├── architecture.svg          # 四层系统架构全景矢量图
│   └── screenshots/              # 2x 桌面浅色、深色与移动端正式截图
├── public/
│   └── sw.js                     # 安全静态壳 PWA Service Worker（严格白名单，绝不缓存邮件/HTML/API）
├── scripts/
│   ├── hash-password.mjs         # scrypt 盐值密码哈希生成器（npm run hash-password）
│   └── init-online-env.mjs       # 在线公网模式一键初始化脚本（npm run init:online，自动写 0600 .env.online）
├── src/
│   ├── instrumentation.ts        # Node 运行时启动钩子：Fail-Closed 安全配置强校验 + 后台调度器启动
│   ├── proxy.ts                  # Next.js 16 边缘请求防线（local/online Host 校验 + 在线会话门禁）
│   ├── app/
│   │   ├── layout.tsx            # 首屏零 FOUC 主题/玻璃脚本注入 + PWA 注册与元数据
│   │   ├── manifest.ts           # Web App Manifest（standalone PWA）
│   │   ├── page.tsx              # 工作台入口（在线模式服务端校验 Session，未登录跳转 /login）
│   │   ├── login/page.tsx        # 在线模式登录页（local 模式自动跳转 /）
│   │   └── api/                  # 53 个 REST / SSE 路由文件（见第 3 节全览矩阵）
│   ├── components/               # 柔光玻璃工作台、虚拟列表、沙箱阅读器、TipTap 写信器、UndoSendToast、通知/规则/存储/安全设置面板
│   ├── db/
│   │   ├── index.ts              # SQLite 初始化、WAL/外键/0600 权限、幂等增量列迁移与 Demo 自动种子
│   │   ├── schema.ts             # Drizzle 11 张业务/安全表结构定义
│   │   └── search.ts             # FTS5（messages_fts）CJK 混合分词与 bm25 检索
│   └── lib/
│       ├── presets.ts            # 13 套邮局预设 + 自定义预设与 7 色防撞色徽章色板
│       ├── themes.ts             # 6 套 Apple WCAG ≥ 4.5:1 主题定义、零 FOUC 初始化脚本与旧主题迁移
│       ├── v2-types.ts / v22-types.ts  # 强类型领域模型、20GB 配额解析与玻璃/撤回偏好枚举
│       ├── demo-mode.ts / demo-seed.ts # 只读演示沙盒门禁与 3 账号 16 封中英邮件种子
│       ├── logger.ts             # 结构化脱敏日志器（自动遮蔽密文、授权码、scrypt 哈希、Token）
│       ├── client/               # API 客户端（自动 CSRF）、i18n 双语、分页协调、零 ReDoS 搜索词法解析、偏好与通知/撤回 API
│       ├── mail/                 # 账号、IMAP 同步、同步与 IDLE 调度器、解析、消息/会话/账单/ICS/EML/联系人/规则/存储/定时与撤回发信
│       ├── notifications/        # 6 渠道加密配置管理、事件分发过滤、独立 HTTPS-only DNS-Pinned SSRF 守卫
│       ├── realtime/event-bus.ts # 零 PII SSE 事件总线（最大 20 连接、25s 心跳、控制字符清洗）
│       └── security/             # 鉴权、TOTP 2FA、离线 QR SVG、审计日志、密钥隔离、加解密、收发双向清洗、附件魔数、SSRF/CSRF/OAuth2/限流
└── tests/                        # Vitest 单元测试与本地自签 TLS 模拟 IMAP / SMTP 集成测试
```

---

## 2. 前端架构：柔光液态玻璃岛屿、6 套 Apple 主题与交互工作流

### 2.1 柔光液态玻璃三栏工作台与安全 PWA

工作台主容器 [`src/components/MaildockWorkspace.tsx`](../src/components/MaildockWorkspace.tsx) 基于 Apple HIG 原则构建 **Plan 1 柔光液态玻璃岛屿** 桌面三栏结构，并在移动端无缝切换至悬浮胶囊底栏与抽屉导航：

1. **三挡玻璃材质与 6 套 Apple WCAG ≥ 4.5:1 主题**（[`src/lib/themes.ts`](../src/lib/themes.ts)、[`GlassStylePicker.tsx`](../src/components/GlassStylePicker.tsx)、[`AmbientBackdrop.tsx`](../src/components/AmbientBackdrop.tsx)）：
   - **玻璃材质模式**：支持 `liquid`（柔光液态玻璃，默认）、`mica`（深邃磨砂）与 `solid`（极简纯色）三档，并通过 `GET / PATCH /api/settings/preferences` 持久化；同时在 CSS 层自动响应 `prefers-reduced-transparency`、`prefers-contrast` 与 `prefers-reduced-motion` 系统辅助功能降级。
   - **6 套精选主题（4 浅主打 + 2 经典深色）**：
     - 浅色：`paper-light`（晴空浅白 / Apple Cloud）、`rose-pine-dawn`（暖纸柔光 / Apple Warm Paper）、`arc-frost`（冰川晨雾 / Apple Glacier）、`apple-mint`（青提薄荷 / Apple Mint Mist）；
     - 深色：`graphite-dark`（石墨深空 / Apple Space Gray）、`tokyo-night`（午夜靛蓝 / Apple Midnight）；
     - 全部通过 WCAG AA `≥ 4.5:1` 文本对比度单测校准，首屏通过 `THEME_EARLY_INIT_SCRIPT` 注入避免闪烁（FOUC），并兼容历史旧主题无损迁移。
2. **单行极简顶部工具栏与可折叠 HIG 侧栏**：
   - 顶部工具栏整合品牌标识、运行模式徽章（`LOCAL` / `ONLINE` / `DEMO`）、全局结构化 FTS5 搜索框（`/`）、实时同步状态、语言/主题快捷切换、系统设置（`,`）与写信按钮（`C`）；
   - 可折叠侧栏提供聚合视图（`统一收件箱`、`已加星标`、`已发送`、`本地草稿`、`归档`、`垃圾邮件`、`回收站`、`稍后提醒`、`定时发送`）、7 色防撞色账号树（含每个账号自动发现的远端自定义文件夹 `remote_folders_json`）、本地自定义文件夹，以及 Apple iCloud 风格 **20GB 存储配额条**（[`StorageMeterCard.tsx`](../src/components/StorageMeterCard.tsx)）。
3. **虚拟滚动列表与 HTML5 拖拽归类（[`MessageListPane.tsx`](../src/components/MessageListPane.tsx)）**：
   - 采用 `@tanstack/react-virtual` 实现万级邮件平滑虚拟滚动，配合 `IntersectionObserver` + [`pagination-coordinator.ts`](../src/lib/client/pagination-coordinator.ts) 实现真分页加载；
   - 支持单封与多选批量 **HTML5 拖拽归类**（直接拖拽邮件至侧栏收件箱、星标、归档、垃圾邮件、回收站或自定义文件夹）及快捷筛选芯片。
4. **隔离安全阅读器与生产力卡片（[`MessageReaderPane.tsx`](../src/components/MessageReaderPane.tsx)）**：
   - 邮件 HTML 正文通过 `<iframe sandbox="allow-popups allow-popups-to-escape-sandbox" src="/api/messages/[id]/body?allowRemote=...">` 严格隔离；默认拦截外部追踪图片与 CSS `url()`，支持单封粒度放行；
   - 内置会话串折叠展开、账单/订阅识别卡片（[`BillSyncBanner.tsx`](../src/components/BillSyncBanner.tsx)，支持 JSON/CSV 导出或推送 `finance-tracker`）、`.ics` 日程邀请卡片、`List-Unsubscribe` 安全退订横幅（[`UnsubscribeBar.tsx`](../src/components/UnsubscribeBar.tsx)）、图片/PDF 沙箱预览弹窗（[`AttachmentPreviewModal.tsx`](../src/components/AttachmentPreviewModal.tsx)）、`.eml` 导出与锁定原收件账号的底部快捷回复栏。
5. **移动端与安全静态壳 PWA（[`MobileBottomBar.tsx`](../src/components/MobileBottomBar.tsx)、[`MobileDrawer.tsx`](../src/components/MobileDrawer.tsx)、[`public/sw.js`](../public/sw.js)）**：
   - 移动端采用 Liquid Glass 悬浮胶囊底栏与 `env(safe-area-inset-bottom)` iOS 安全区适配；
   - Service Worker 仅允许缓存白名单内的无鉴权静态外壳资源（图标与 `manifest.webmanifest`），**严禁**缓存任何 `/api/*`、HTML 文档或携带 `Cookie`/`Authorization` 的请求，确保离线或共享设备上零邮件数据残留。

### 2.2 TipTap 富文本写信器、撤回发信与实时搜索流

- **TipTap 富文本 / Markdown 双模写信器（[`ComposeModal.tsx`](../src/components/ComposeModal.tsx)、[`RichTextEditor.tsx`](../src/components/RichTextEditor.tsx)）**：
  - 支持富文本与 Markdown 双模式切换、常用联系人 Chip 模糊补全（[`RecipientChipInput.tsx`](../src/components/RecipientChipInput.tsx)）、内联 `cid:` 光栅图片粘贴/插入、每账号 HTML 签名档自动附加、1.5s 防抖自动保存草稿与附件魔数/扩展名预检；
- **可配置撤回发信（[`UndoSendToast.tsx`](../src/components/UndoSendToast.tsx)）**：
  - 在偏好设置中可配置 `0 / 30 / 60 / 120s` 发信撤回缓冲期；发信时若启用缓冲期，邮件先以 `kind='undo_grace'` 原子入队并弹出倒计时浮条，用户可在窗口内点击「**撤回编辑**」（从服务端安全恢复正文及最高 **4MB** 合计附件与内联图片回填写信窗口）或点击「**立即发出**」（调用 `/api/scheduled-sends/[id]/send-now` 原子立即投递）；
- **零 ReDoS 结构化搜索筹码（[`src/lib/client/search-query.ts`](../src/lib/client/search-query.ts)）**：
  - 采用 O(n) 单趟状态机词法解析器（绝不使用可能回溯的复杂正则），解析 `from:`、`to:`、`has:attachment`、`is:unread`、`is:starred`、`after:`、`before:`、`in:` 等限定符并生成交互式筛选筹码，与服务端 SQLite FTS5 无缝协同；
- **零 PII SSE 实时客户端（`EventSource('/api/events')`）**：
  - 长连接监听 `sync` / `send` / `unread` / `notification` 增量事件（仅含事件类型、ID、计数增量与时间戳，绝不携带邮件主题/摘要/正文/邮箱地址），自动触发局部列表与未读数静默刷新，并按需弹出隐私模式浏览器桌面通知。

### 2.3 全局效率快捷键

当焦点不在输入框内时响应全局快捷键（按 `?` 呼出 [`ShortcutsModal.tsx`](../src/components/ShortcutsModal.tsx)）：

| 分类 | 快捷键 | 功能说明 |
| --- | --- | --- |
| 导航与视图 | `j` / `k` | 向下 / 向上切换列表中的邮件并自动标为已读 |
| 导航与视图 | `/` | 聚焦顶部跨账号 FTS5 / 结构化全局搜索框 |
| 导航与视图 | `0` | 切换至「统一收件箱」并清除单账号筛选 |
| 导航与视图 | `1` ~ `9` | 快速筛选账号列表中第 1 ~ 9 个绑定邮箱 |
| 邮件处理 | `e` | 归档当前阅读邮件（同步至远端归档箱或 Gmail 移除收件箱标签） |
| 邮件处理 | `s` | 切换当前阅读邮件星标状态（`\Flagged`） |
| 邮件处理 | `u` | 切换当前阅读邮件已读 / 未读状态（`\Seen`） |
| 邮件处理 | `#` | 移至回收站（若已在回收站或草稿箱则彻底删除） |
| 写信与回复 | `c` | 打开写新邮件弹窗 |
| 写信与回复 | `r` | 聚焦底部快捷回复输入框（锁定原收件账号） |
| 写信与回复 | `⌘ / Ctrl + Enter` | 在写信弹窗或快捷回复栏中立即发送邮件 |
| 通用 | `,` | 打开系统设置弹窗（外观、同步、通知、规则、存储、安全中心） |
| 通用 | `?` / `Esc` | 打开或关闭快捷键说明弹窗 / 关闭当前弹窗或退出输入框聚焦 |

---

## 3. 全部 API 路由全览表（53 个路由文件）

所有 API 路由统一先经过 [`src/proxy.ts`](../src/proxy.ts) 的 Host / 代理头 / 在线会话门禁，再在路由入口通过 [`src/lib/security/http-guard.ts`](../src/lib/security/http-guard.ts) 执行 `guardHealthRequest`、`guardReadRequest` 或 `guardMutatingRequest`。

> **统一守卫契约**：
> - **在线模式需鉴权**：标记为「是」的路由未携带有效 `maildock_session` Cookie 时直接返回 `401`（先鉴权后校验 CSRF）；标记为「否」的仅限于公开健康探活、CSRF 签发与登录/登出/会话探测接口（`PUBLIC_API_PATHS`）。
> - **需同源与 CSRF**：所有 `POST` / `PATCH` / `DELETE` 变更接口均强制校验 `Sec-Fetch-Site`、`Origin`/`Referer` 同源性，以及双重提交 HMAC CSRF（`maildock_csrf_nonce` Cookie + `X-Maildock-CSRF` 请求头）。
> - **Demo 沙盒拦截**：当 `MAILDOCK_DEMO=1` 时，所有外联或危险写操作接口额外由 `guardDemoModeMutation` 统一返回 `403`。

### 3.1 认证、安全中心（TOTP 2FA / 会话）、CSRF、Demo 与健康检查

| 方法与路径 | 路由文件 | 在线模式需鉴权 | 需同源与 CSRF | 职责与安全边界 |
| --- | --- | --- | --- | --- |
| `GET /api/health` | `src/app/api/health/route.ts` | 否 | 否（仅校验 Host/代理） | 执行 SQLite `SELECT 1` 探活；在线模式下放行容器回环内部 `HEALTHCHECK` |
| `GET /api/csrf` | `src/app/api/csrf/route.ts` | 否 | 否 | 签发 `maildock_csrf_nonce`（`HttpOnly; SameSite=Strict`）与 HMAC 派生 `csrfToken`（`Cache-Control: no-store`） |
| `GET /api/demo/status` | `src/app/api/demo/status/route.ts` | 是 | 否 | 返回 `{ demoMode }` 运行态标记，供前端展示只读演示横幅 |
| `GET /api/auth/session` | `src/app/api/auth/session/route.ts` | 否 | 否 | 返回 `{ mode, authenticated, username }`（校验时不刷新 `lastSeenAt`） |
| `POST /api/auth/login` | `src/app/api/auth/login/route.ts` | 否（登录入口） | 是 | `16KB` 限流体读取、IP+账号双桶防爆破（15m/5次 → `429`）、scrypt + 可选 TOTP/恢复码校验、签发 `maildock_session` 并写审计日志 |
| `POST /api/auth/logout` | `src/app/api/auth/logout/route.ts` | 否 | 是 | 吊销当前 `sessions.revoked_at`、清空会话 Cookie 并记录审计日志 |
| `POST /api/auth/password` | `src/app/api/auth/password/route.ts` | 是 | 是 | 在线改密（校验原密码 + 防爆破 `429` + 写入隔离目录 `auth-override.enc` 并吊销其他设备会话） |
| `GET /api/auth/sessions` | `src/app/api/auth/sessions/route.ts` | 是 | 否 | 返回安全中心态势（运行模式、TOTP 启用状态、活跃设备会话列表、最近 50 条安全审计日志） |
| `DELETE /api/auth/sessions/[id]` | `src/app/api/auth/sessions/[id]/route.ts` | 是 | 是 | 强制下线指定会话或 `others` 全部其他设备并记录审计日志 |
| `POST /api/auth/totp/setup` | `src/app/api/auth/totp/setup/route.ts` | 是 | 是 | 本地离线生成 RFC 6238 TOTP 密钥与 SVG 二维码（零外网依赖） |
| `POST /api/auth/totp/verify` | `src/app/api/auth/totp/verify/route.ts` | 是 | 是 | 校验动态验证码激活 2FA，并签发 8 组一次性恢复码 |
| `POST /api/auth/totp/disable` | `src/app/api/auth/totp/disable/route.ts` | 是 | 是 | 校验当前密码 + 动态码（或恢复码）后关闭 2FA 并记审计日志 |

### 3.2 邮箱账号管理、OAuth2（`XOAUTH2`）与服务商预设

| 方法与路径 | 路由文件 | 在线模式需鉴权 | 需同源与 CSRF | 职责与安全边界 |
| --- | --- | --- | --- | --- |
| `GET /api/presets` | `src/app/api/presets/route.ts` | 是 | 否 | 返回 13 套内置邮局预设 + 自定义预设配置与 3 步授权码/OAuth 指引 |
| `GET /api/accounts` | `src/app/api/accounts/route.ts` | 是 | 否 | 查询全部账号、收件箱未读计数、远端自定义文件夹列表，仅返回 `hasSecret` 布尔值，绝不返回凭据密文或明文 |
| `POST /api/accounts` | `src/app/api/accounts/route.ts` | 是 | 是 | Zod 校验、SSRF 域名/端口校验、禁止非模拟模式明文传输；支持保存前测试连接；`AES-256-GCM` + 账号 AAD 加密落库 |
| `PATCH /api/accounts/[id]` | `src/app/api/accounts/[id]/route.ts` | 是 | 是 | 更新账号显示名、服务器、徽章配色、同步窗口、HTML/纯文本签名档或轮换加密授权码 |
| `DELETE /api/accounts/[id]` | `src/app/api/accounts/[id]/route.ts` | 是 | 是 | 事务级联删除账号、文件夹、邮件、FTS5 索引与落盘附件缓存 |
| `POST /api/accounts/[id]/test` | `src/app/api/accounts/[id]/test/route.ts` | 是 | 是 | 测试已保存账号或未落盘候选参数的 IMAP（含 163 `IMAP ID`）与 SMTP 连通性 |
| `GET /api/oauth/status` | `src/app/api/oauth/status/route.ts` | 是 | 否 | 返回 Gmail / Outlook OAuth2 环境变量就绪状态、回调 URL 与已绑定 OAuth 账号 |
| `GET /api/oauth/[provider]/start` | `src/app/api/oauth/[provider]/start/route.ts` | 是 | 否 | 生成 PKCE + 随机 `state` + 会话哈希绑定加密事务 Cookie 并 302 跳转授权页 |
| `GET /api/oauth/[provider]/callback` | `src/app/api/oauth/[provider]/callback/route.ts` | 是 | 否（state + 会话校验） | 校验加密事务 Cookie 与 `email_verified` 后换取令牌并 `AES-256-GCM` 加密入库 |

### 3.3 邮件查询、会话串、沙箱正文、附件与归类

| 方法与路径 | 路由文件 | 在线模式需鉴权 | 需同源与 CSRF | 职责与安全边界 |
| --- | --- | --- | --- | --- |
| `GET /api/messages` | `src/app/api/messages/route.ts` | 是 | 否 | 分页列表与 FTS5 + 结构化搜索（`q`、`accountId`、`folder`、`remoteFolder`、`customFolder`、`unread`、`starred`、`attachments`、`from`、`to`、`after`、`before`、`limit`、`offset`） |
| `GET /api/messages/[id]` | `src/app/api/messages/[id]/route.ts` | 是 | 否 | 获取邮件元数据、附件清单、`.ics`/账单解析结果、被拦截外链数与消毒后 HTML（支持 `?allowRemote=1`） |
| `PATCH /api/messages/[id]` | `src/app/api/messages/[id]/route.ts` | 是 | 是 | 更新 `isRead`、`isStarred`、`archive`、`moveToTrash`、`markSpam`；先同步远端 IMAP 成功后提交本地 DB 与 FTS5 |
| `DELETE /api/messages/[id]` | `src/app/api/messages/[id]/route.ts` | 是 | 是 | 若不在 `trash`/`drafts` 则先远端移入回收站；否则从 DB、FTS5 与磁盘彻底删除 |
| `POST /api/messages/batch` | `src/app/api/messages/batch/route.ts` | 是 | 是 | 批量操作 1~100 封邮件（按账号复用单条 IMAP 连接：`markRead`/`markUnread`/`archive`/`moveToTrash`/`markSpam`/`star`/`unstar`/`moveToCustomFolder`） |
| `GET /api/messages/[id]/body` | `src/app/api/messages/[id]/body/route.ts` | 是 | 否 | 独立沙箱正文路由：`X-Frame-Options: SAMEORIGIN`、`nosniff`、`Referrer-Policy: no-referrer` 与无脚本沙箱 CSP |
| `GET /api/messages/[id]/inline/[cid]` | `src/app/api/messages/[id]/inline/[cid]/route.ts` | 是 | 否 | 读取通过魔数校验的邮件内联光栅图片（`nosniff` + 沙箱 CSP） |
| `GET /api/messages/[id]/attachments/[attId]` | `src/app/api/messages/[id]/attachments/[attId]/route.ts` | 是 | 否 | 仅放行 `is_blocked=0` 且通过路径越界校验的附件；强制 `Content-Disposition: attachment`、`nosniff` 与 `CSP: sandbox; default-src 'none'` |
| `GET /api/messages/[id]/attachments/[attId]/preview` | `src/app/api/messages/[id]/attachments/[attId]/preview/route.ts` | 是 | 否 | 白名单与魔数校验后的图片/PDF 安全沙箱内联预览（独立 CSP） |
| `GET /api/messages/[id]/export` | `src/app/api/messages/[id]/export/route.ts` | 是 | 否 | 导出标准 RFC 5322 `.eml` 原始邮件 |
| `POST /api/messages/[id]/snooze` | `src/app/api/messages/[id]/snooze/route.ts` | 是 | 是 | 设置或取消邮件稍后提醒时间戳（`snoozed_until`） |
| `POST /api/messages/[id]/move` | `src/app/api/messages/[id]/move/route.ts` | 是 | 是 | 将邮件移入或移出本地自定义文件夹（或拖拽归类） |
| `GET /api/messages/[id]/bill` | `src/app/api/messages/[id]/bill/route.ts` | 是 | 否 | 解析账单/订阅元数据并输出 JSON / CSV 导出负载 |
| `POST /api/integrations/finance-tracker/push` | `src/app/api/integrations/finance-tracker/push/route.ts` | 是 | 是 | 将用户确认的账单推送至经 SSRF 校验的 `MAILDOCK_FINANCE_TRACKER_URL` |
| `GET /api/threads/[threadId]` | `src/app/api/threads/[threadId]/route.ts` | 是 | 否 | 返回聚合会话串摘要及按时间序排列的完整消息列表 |

### 3.4 写信、草稿、定时发送与撤回发信状态机

| 方法与路径 | 路由文件 | 在线模式需鉴权 | 需同源与 CSRF | 职责与安全边界 |
| --- | --- | --- | --- | --- |
| `POST /api/messages/send` | `src/app/api/messages/send/route.ts` | 是 | 是 | 支持 `multipart/form-data` 与 `application/json`；执行 `compose-sanitizer.ts` 严格白名单清洗、附件与内联 `cid:` 魔数校验；若启用 `undo_send_seconds` 则原子入队 `undo_grace` 任务，否则立即 SMTP 发信、去重入 `sent` 并 `APPEND` 远端已发送箱 |
| `POST / DELETE /api/drafts` | `src/app/api/drafts/route.ts` | 是 | 是 | 创建/更新草稿（支持先 `APPEND` 后删旧稿的 IMAP 草稿安全同步）或仅删除 `folder_role='drafts'` 草稿 |
| `GET / POST / DELETE /api/scheduled-sends` | `src/app/api/scheduled-sends/route.ts` | 是 | 变更需 CSRF | 查询、创建（上限 50 条待发保护）或取消定时发送/撤回发信队列任务 |
| `GET / DELETE /api/scheduled-sends/[id]` | `src/app/api/scheduled-sends/[id]/route.ts` | 是 | DELETE 需 CSRF | 查询单条任务或原子 CAS 撤回 `pending` 任务（撤回时安全恢复正文及 ≤4MB 合计附件与内联图回填编辑器） |
| `POST /api/scheduled-sends/[id]/send-now` | `src/app/api/scheduled-sends/[id]/send-now/route.ts` | 是 | 是 | 将 `undo_grace` 或 `scheduled` 待发任务原子抢占（`pending -> sending`）并立即经 SMTP 发出 |
| `POST /api/scheduled-sends/process` | `src/app/api/scheduled-sends/process/route.ts` | 是 | 是 | 手动触发扫描并投递全部已到期的定时/撤回缓冲任务 |

### 3.5 同步调度、零 PII SSE 与多渠道加密通知中心

| 方法与路径 | 路由文件 | 在线模式需鉴权 | 需同源与 CSRF | 职责与安全边界 |
| --- | --- | --- | --- | --- |
| `POST /api/accounts/[id]/sync` | `src/app/api/accounts/[id]/sync/route.ts` | 是 | 是 | 触发单账号 IMAP 增量同步（单账号并发互斥锁，失败返回 `502` 与脱敏错误） |
| `POST /api/sync` | `src/app/api/sync/route.ts` | 是 | 是 | 并发触发所有启用账号的增量同步并汇总结果 |
| `GET /api/events` | `src/app/api/events/route.ts` | 是 | 否 | 零 PII SSE 实时增量事件流（最大 20 并发客户端，超限返回 `429`，每 25s 发送 `: keepalive`） |
| `GET / POST /api/notifications/channels` | `src/app/api/notifications/channels/route.ts` | 是 | POST 需 CSRF | 列出已配置通知渠道（脱敏视图）或新建渠道（Bark/Telegram/ntfy/飞书/企微/Webhook，凭据 `AES-256-GCM` + AAD 加密落库，保存前通过独立 HTTPS-only SSRF 守卫校验） |
| `PATCH / DELETE /api/notifications/channels/[id]` | `src/app/api/notifications/channels/[id]/route.ts` | 是 | 是 | 更新渠道启用态、过滤规则、免打扰时段或加密凭据，或删除通知渠道 |
| `POST /api/notifications/channels/[id]/test` | `src/app/api/notifications/channels/[id]/test/route.ts` | 是 | 是 | 发送一条不含真实邮件隐私的测试通知，验证 HTTPS-only DNS-Pinned 出站连通性 |

### 3.6 偏好设置、规则、文件夹、联系人、存储配额与备份

| 方法与路径 | 路由文件 | 在线模式需鉴权 | 需同源与 CSRF | 职责与安全边界 |
| --- | --- | --- | --- | --- |
| `GET / PATCH /api/settings/preferences` | `src/app/api/settings/preferences/route.ts` | 是 | PATCH 需 CSRF | 读写 `app_settings` 工作台偏好：`undoSendSeconds`（`0/30/60/120`）、`glassStyle`（`solid/liquid/mica`）、`imapIdleEnabled`、`browserNotificationsEnabled`、`sseEnabled` |
| `GET / PATCH /api/settings/sync` | `src/app/api/settings/sync/route.ts` | 是 | PATCH 需 CSRF | 读取与更新自动同步频率（`0/1/3/5/10` 分钟）及调度器 / IMAP IDLE 实时状态 |
| `GET / POST / PATCH / DELETE /api/rules` | `src/app/api/rules/route.ts` | 是 | 变更需 CSRF | 管理本地邮件过滤规则（内置静态 ReDoS 量词与嵌套上限检查） |
| `POST /api/rules/apply` | `src/app/api/rules/apply/route.ts` | 是 | 是 | 手动扫描存量邮件并批量应用已启用过滤规则 |
| `GET / POST / DELETE /api/folders/custom` | `src/app/api/folders/custom/route.ts` | 是 | 变更需 CSRF | 管理本地自定义文件夹（路径字符白名单校验） |
| `GET /api/contacts` | `src/app/api/contacts/route.ts` | 是 | 否 | 按命中频次与最近使用时间模糊检索常用联系人（支持首次自动历史回溯） |
| `GET /api/storage` | `src/app/api/storage/route.ts` | 是 | 否 | 统计 SQLite、可重拉 IMAP 附件缓存、本地发件/草稿及 `MAILDOCK_STORAGE_QUOTA_GB`（默认 20GB）占用占比 |
| `POST /api/storage/purge-cache` | `src/app/api/storage/purge-cache/route.ts` | 是 | 是 | 安全清理可重拉 IMAP 附件磁盘缓存（严格保留本地已发件与草稿附件） |
| `POST /api/backup/export` | `src/app/api/backup/export/route.ts` | 是 | 是 | 导出不含密码、授权码、OAuth 令牌、通知密钥与主密钥的非敏感 JSON 备份 |

---

## 4. SQLite 数据表与 FTS5 中文检索设计

SQLite 实例在 [`src/db/index.ts`](../src/db/index.ts) 中以 `0600` 权限初始化，启用 `WAL`、`foreign_keys = ON`、`busy_timeout = 5000`，并在启动时事务性执行幂等增量列迁移（`TABLE_COLUMN_MIGRATIONS`），确保 `v1.0.0` / `v2.0.0` / `v2.1.0` 数据库零损平滑升级至 `v2.2.0`。

### 4.1 关系模型与 FTS5 ER 图（11 张业务表 + `messages_fts`）

```mermaid
erDiagram
    ACCOUNTS ||--o{ FOLDERS : "owns (cascade delete)"
    ACCOUNTS ||--o{ MESSAGES : "owns (cascade delete)"
    ACCOUNTS ||--o{ ATTACHMENTS : "owns (cascade delete)"
    MESSAGES ||--o{ ATTACHMENTS : "contains (cascade delete)"
    MESSAGES ||--|| MESSAGES_FTS : "indexed in FTS5"

    ACCOUNTS {
        TEXT id PK
        TEXT email UK "唯一邮箱地址"
        TEXT display_name
        TEXT provider "13 套预设或 custom"
        TEXT imap_host
        INTEGER imap_port
        TEXT imap_security "tls / starttls / plain"
        TEXT smtp_host
        INTEGER smtp_port
        TEXT smtp_security
        TEXT username
        TEXT encrypted_secret "AES-256-GCM + AAD 密文"
        TEXT badge_color "7 色防撞色徽章"
        INTEGER enabled
        TEXT sync_status "idle / syncing / error"
        INTEGER last_synced_at
        TEXT last_error
        INTEGER sync_window_days "默认 90 天"
        TEXT signature_html "HTML 签名档"
        TEXT signature_text "纯文本签名档"
        TEXT auth_type "password / oauth2"
        TEXT oauth_provider "gmail / outlook / null"
        TEXT encrypted_oauth_tokens "AES-256-GCM + OAuth AAD"
        TEXT remote_folders_json "远端自定义文件夹发现缓存"
    }

    FOLDERS {
        TEXT id PK
        TEXT account_id FK
        TEXT remote_path "UK(account_id, remote_path)"
        TEXT raw_path
        TEXT role "inbox/sent/drafts/trash/junk/archive/custom"
        TEXT special_use
        TEXT delimiter
        INTEGER uid_validity
        INTEGER last_uid
        TEXT highest_modseq
        INTEGER total_messages
        INTEGER unread_messages
        INTEGER last_synced_at
    }

    MESSAGES {
        TEXT id PK
        TEXT account_id FK
        TEXT folder_role
        TEXT remote_folder "UK(account_id, remote_folder, imap_uid)"
        INTEGER imap_uid
        TEXT message_id
        TEXT in_reply_to
        TEXT references_header
        TEXT subject
        TEXT from_name
        TEXT from_address
        TEXT to_json
        TEXT cc_json
        TEXT snippet
        TEXT text_body
        TEXT raw_html_body
        INTEGER is_read
        INTEGER is_starred
        INTEGER is_archived
        INTEGER has_attachments
        TEXT thread_id "会话串聚合索引"
        INTEGER snoozed_until "稍后提醒时间戳"
        TEXT list_unsubscribe_url
        TEXT ics_json
        TEXT custom_folder
        TEXT bill_meta_json
        INTEGER date_ms
    }

    ATTACHMENTS {
        TEXT id PK
        TEXT message_id FK
        TEXT account_id FK
        TEXT filename
        TEXT mime_type
        INTEGER size
        TEXT content_id "内联 cid 标识"
        INTEGER is_inline
        INTEGER is_blocked "高危附件标记为 1"
        TEXT block_reason
        TEXT storage_key "UUID.bin，被拦截则为 NULL"
        INTEGER last_accessed_at "20GB 配额 LRU 淘汰依据"
    }

    SESSIONS {
        TEXT id PK
        TEXT token_hash UK "HMAC-SHA256(token, session.key)"
        TEXT username
        TEXT user_agent
        TEXT ip
        INTEGER created_at
        INTEGER last_seen_at
        INTEGER expires_at
        INTEGER revoked_at "登出/踢出吊销时间戳"
    }

    CONTACTS {
        TEXT id PK
        TEXT email UK
        TEXT display_name
        TEXT account_id
        INTEGER hit_count
        INTEGER last_used_at
    }

    MAIL_RULES {
        TEXT id PK
        TEXT name
        INTEGER enabled
        INTEGER priority
        TEXT account_id
        TEXT conditions_json
        TEXT actions_json
    }

    SCHEDULED_SENDS {
        TEXT id PK
        TEXT account_id
        TEXT payload_json "收件人/主题/正文/附件元信息"
        INTEGER send_at "计划或撤回缓冲到期时间戳"
        TEXT status "pending/sending/sent/failed/canceled"
        TEXT kind "scheduled / undo_grace"
        TEXT html_body "消毒后的富文本 HTML"
        TEXT inline_attachments_json "内联 cid 图片元信息"
        TEXT error_message
        INTEGER retry_count
    }

    NOTIFICATION_CHANNELS {
        TEXT id PK
        TEXT name
        TEXT provider "bark/telegram/ntfy/feishu/wecom/webhook"
        TEXT encrypted_config "AES-256-GCM + channel AAD 密文"
        INTEGER enabled
        TEXT filters_json "账号/文件夹/关键词/免打扰过滤"
        TEXT last_status
        TEXT last_error
        INTEGER last_notified_at
    }

    AUTH_AUDIT_LOGS {
        TEXT id PK
        TEXT event_type
        TEXT username
        TEXT ip
        TEXT user_agent
        TEXT detail
        INTEGER created_at
    }

    APP_SETTINGS {
        TEXT key PK "sync_interval / custom_folders / undo_send_seconds / glass_style / imap_idle_enabled / browser_notifications_enabled / sse_enabled"
        TEXT value_json
        INTEGER updated_at
    }

    MESSAGES_FTS {
        TEXT message_id "UNINDEXED"
        TEXT account_id "UNINDEXED"
        TEXT folder_role "UNINDEXED"
        TEXT subject_tokens "CJK bigram + ASCII 词"
        TEXT sender_tokens
        TEXT recipients_tokens
        TEXT body_tokens
        TEXT attachment_tokens
        TEXT cjk_chars "CJK 单字集合"
    }
```

### 4.2 FTS5 中文混合分词与零 ReDoS 结构化搜索协同

1. **写入分词（[`src/db/search.ts`](../src/db/search.ts)）**：
   - `NFKC` 归一化与小写化后，对连续汉字生成 **二元组（bigrams）** 写入各业务列，单字直接保留；全部汉字单字按空格拼接写入 `cjk_chars` 列；
   - 非中文序列（邮箱、域名、连字符词）拆分为纯字母数字子词存入对应 `*_tokens` 列。
2. **结构化限定符 + FTS5 组合查询（[`src/lib/client/search-query.ts`](../src/lib/client/search-query.ts) + `GET /api/messages`）**：
   - 前端 O(n) 词法解析器提取 `from:`、`to:`、`has:attachment`、`is:unread`、`is:starred`、`after:`、`before:`、`in:` 结构化过滤条件，剩余自由文本交由 `buildFtsMatchQuery`；
   - 单汉字命中 `cjk_chars`、2 字及以上汉字构造 FTS5 短语匹配、英文/数字构造前缀匹配 `"<word>"*`，全部经 `escapeFtsTerm` 转义阻断 FTS5 注入；
   - 使用 `bm25(messages_fts, 0.0, 0.0, 0.0, 10.0, 6.0, 4.0, 1.0, 3.0, 0.5)` 加权排序（主题 `10.0` > 发件人 `6.0` > 收件人 `4.0` > 附件名 `3.0` > 正文 `1.0` > 单字 `0.5`）。

---

## 5. 关键业务流程图

### 5.1 多邮箱可靠同步、IMAP IDLE 唤醒、零 PII SSE 与 6 渠道加密通知流

```mermaid
sequenceDiagram
    autonumber
    participant Sched as "sync-scheduler.ts (轮询 + 30s IMAP IDLE 守卫)"
    participant Sync as "imap-sync.ts (互斥锁 + 批量连接复用)"
    participant SSRF_A as "ssrf.ts (轨道 A: 邮件 DNS Pin)"
    participant IMAP as "远端 IMAP 服务器 (13 套预设 / 私网白名单)"
    participant DB as "SQLite + FTS5 + 附件缓存"
    participant Bus as "realtime/event-bus.ts (零 PII SSE)"
    participant Notify as "notifications/dispatcher.ts (6 渠道加密通知)"
    participant SSRF_B as "notifications/ssrf-guard.ts (轨道 B: HTTPS-only)"

    Sched->>Sync: 定时轮询或轻量 IMAP IDLE 唤醒触发 syncAccount(accountId)
    Sync->>DB: 读取账号并用 master.key + AAD 解密授权码 / OAuth2 令牌
    Sync->>SSRF_A: 校验端口与主机并 dns.lookup 固定 IP
    SSRF_A-->>Sync: 返回固定安全 IP 与 TLS 选项 (可选 MAILDOCK_EXTRA_CA_CERT)
    Sync->>IMAP: 建立 TLS 1.2+ / STARTTLS 连接 (指数退避重试)
    opt 网易 163 / 126 账号
        Sync->>IMAP: 发送 RFC 2971 IMAP ID 防 Unsafe Login
    end
    Sync->>IMAP: LIST 发现全部目录 (Modified UTF-7 解码，更新 accounts.remote_folders_json)
    loop 遍历 inbox / sent / drafts / archive / junk / 远端自定义文件夹
        Sync->>IMAP: 校验 UIDVALIDITY + 增量拉取 UID (含 Sent Message-ID 去重合并)
        Sync->>IMAP: 安全 IMAP Expunge 对账 (仅清理远端确已消失且满足窗口条件的 UID)
        Sync->>Sync: mailparser 解析 + GB18030 修复 + 附件魔数校验 + 账单/ICS 识别
        Sync->>DB: 事务写入 messages / attachments / messages_fts / last_uid
    end
    Note over Sync,DB: 本地附件缓存超过配额 90% 时自动 LRU 淘汰可重拉 IMAP 缓存
    Sync-->>Sched: 返回新增邮件摘要列表 (过滤 >24h 历史回溯邮件)

    Sched->>Bus: publishRealtimeEvent({ type: "sync", accountId, delta, ts })
    Note over Bus: 严格剥离主题/摘要/正文/地址，仅广播零 PII 事件至 EventSource("/api/events")

    opt 存在 24h 内新增非垃圾/非草稿邮件
        Sched->>Notify: dispatchNewMailNotifications(newItems)
        Notify->>DB: 读取启用中的 notification_channels 并解密 encrypted_config
        Notify->>Notify: 按账号/文件夹/关键词/免打扰时段过滤
        Notify->>SSRF_B: 独立 HTTPS-only DNS-Pinned 校验 (绝不读取私网邮局白名单)
        SSRF_B-->>Notify: 安全出站投递至 Bark / Telegram / ntfy / 飞书 / 企微 / Webhook
    end
```

### 5.2 TipTap 富文本写信清洗与 SQLite CAS 原子撤回/定时发信状态机

```mermaid
stateDiagram-v2
    [*] --> Composing : ComposeModal + RichTextEditor (富文本/Markdown + cid 内联图)
    Composing --> Sanitized : POST /api/messages/send (compose-sanitizer.ts 白名单清洗 + 魔数校验)

    Sanitized --> SentDirect : undo_send_seconds = 0 (立即 SMTP 发信)
    Sanitized --> Pending : undo_send_seconds 为 30/60/120s (入队 undo_grace / pending)
    Composing --> Pending : POST /api/scheduled-sends (入队 scheduled / pending)

    state Pending {
        [*] --> WaitingWindow : UndoSendToast 倒计时或定时等待队列
    }

    Pending --> Canceled : DELETE /api/scheduled-sends/[id] (SQLite CAS 原子撤回)
    Canceled --> Composing : 安全恢复正文 + 最高 4MB 合计附件与内联图回填写信窗口

    Pending --> Sending : POST .../send-now 或定时到期 (SQLite CAS pending 转 sending)
    Sending --> Sent : SMTP 发送成功 + Message-ID 去重入 sent + APPEND 远端 + 清理草稿
    Sending --> Pending : 临时错误且 retry_count < 3 (回退等待重试)
    Sending --> Failed : 不可恢复错误或 retry_count >= 3 (记录脱敏 error_message)

    SentDirect --> [*]
    Sent --> [*]
    Failed --> [*]
```

> **草稿同步一致性**：通过 `POST /api/drafts` 同步远端草稿箱时，严格采用 **「先 APPEND 新草稿、确认成功后再删除旧草稿 UID」** 的事务顺序，杜绝网络抖动导致草稿丢失；并发冲突下，`scheduled_sends` 全部状态跃迁均通过 SQLite 单条原子 `UPDATE ... WHERE id = ? AND status = 'pending'`（CAS）执行，并带 `STALE_SENDING_TIMEOUT_MS`（10 分钟）僵死恢复，确保「撤回编辑」与「立即发出/到期投递」永不重复发送。

### 5.3 邮件安全阅读与单封放行图片流程

```mermaid
sequenceDiagram
    autonumber
    participant User as "用户 / MessageReaderPane"
    participant DetailAPI as "GET /api/messages/[id]"
    participant Iframe as "iframe sandbox (无 script / 无 same-origin)"
    participant BodyAPI as "GET /api/messages/[id]/body"
    participant Sanitizer as "email-sanitizer.ts + ssrf.ts"

    User->>DetailAPI: 打开邮件 (默认 allowRemote=0)
    DetailAPI->>Sanitizer: 读取通过魔数校验的内联 cid 光栅图
    DetailAPI->>Sanitizer: sanitizeEmailHtml(rawHtml, { allowRemoteImages: false })
    Sanitizer-->>DetailAPI: 移除 script/style/iframe/svg/on* 及 CSS url() 并统计 blockedRemoteCount
    DetailAPI-->>User: 返回元数据、附件状态、账单/ICS 卡片与 blockedRemoteCount

    User->>Iframe: 挂载 src="/api/messages/[id]/body?allowRemote=0"
    Iframe->>BodyAPI: 请求隔离 HTML 文档
    BodyAPI-->>Iframe: 返回 HTML + 独立响应头 (XFO: SAMEORIGIN · CSP: script-src 'none'; connect-src 'none')

    opt 用户主动点击「加载此封图片」
        User->>DetailAPI: GET /api/messages/[id]?allowRemote=1
        Iframe->>BodyAPI: GET /api/messages/[id]/body?allowRemote=1
        BodyAPI->>Sanitizer: 逐一校验外链 URL 拦截私网/元数据 SSRF 地址
        BodyAPI-->>Iframe: CSP img-src 放行公网图片，仍保持 script-src 'none'
    end
```

### 5.4 在线模式登录认证（含 TOTP 2FA）与反代安全校验流程

```mermaid
sequenceDiagram
    autonumber
    participant Browser as "浏览器"
    participant Caddy as "Caddy 2 (Let's Encrypt / 裸 IP tls internal)"
    participant Proxy as "src/proxy.ts (http-guard + online-request)"
    participant AuthAPI as "/api/csrf & /api/auth/login"
    participant RL as "rate-limit.ts + password.ts + totp.ts + auth.ts"
    participant DB as "SQLite (sessions + auth_audit_logs)"

    Browser->>Caddy: HTTPS 请求 / (未登录)
    Caddy->>Proxy: Docker 内网转发 maildock:3000 (附带 X-Real-IP / X-Forwarded-Proto: https)
    Proxy->>Proxy: Fail-Closed 校验 + 严格比对 Host 与 MAILDOCK_PUBLIC_ORIGIN
    Proxy->>DB: authenticateRequestSession() 校验会话 Cookie
    Proxy-->>Browser: 307 重定向至 /login (API 请求返回 401)

    Browser->>AuthAPI: GET /api/csrf
    AuthAPI-->>Browser: Set-Cookie: maildock_csrf_nonce (HttpOnly, SameSite=Strict, Secure) + csrfToken

    Browser->>AuthAPI: POST /api/auth/login (携带 Cookie + X-Maildock-CSRF + 同源 Origin)
    AuthAPI->>Proxy: guardMutatingRequest() 校验 Host、Origin 与双提交 CSRF
    AuthAPI->>RL: extractOnlineClientIp() (取 XFF 最右一跳) -> checkLoginRateLimit()
    alt 15 分钟内 IP 或账号失败 >= 5 次
        RL-->>Browser: 429 Too Many Requests + Retry-After
    else 未超限
        AuthAPI->>RL: 恒定时间比对用户名 + scryptSync 校验密码 (优先读取 auth-override.enc) + 可选 TOTP/恢复码
        alt 验证失败
            RL->>DB: 写入登录失败审计日志并记入 IP/账号双桶
            RL-->>Browser: 401 认证失败 (若仅缺 TOTP 返回需验证码提示)
        else 验证成功
            RL->>DB: 写入 sessions (HMAC-SHA256 哈希) 与成功审计日志
            AuthAPI-->>Browser: 200 OK + Set-Cookie: maildock_session (HttpOnly; SameSite=Lax; Secure; Max-Age=7d)
        end
    end
```

---

## 6. 纵深安全边界图与多层防线汇总

### 6.1 纵深安全边界图（Mermaid）

```mermaid
flowchart LR
    subgraph GATE["边界一：Fail-Closed 三态入口门禁"]
        M_LOCAL["MODE=local (仅 127.0.0.1/localhost · 拒外部反代头)"]
        M_ONLINE["MODE=online (强制 https Origin · scrypt + TOTP 2FA · 缺失配置 exit 1 / 503)"]
        M_DEMO["MAILDOCK_DEMO=1 (合成数据只读沙盒 · 外联与写操作统一 403)"]
    end

    subgraph CONTENT["边界二：收发双向内容净化与隔离"]
        IN_HTML["收信清洗: sanitize-html + iframe sandbox + script-src 'none'"]
        OUT_HTML["写信清洗: compose-sanitizer.ts 白名单 + 内联 cid 光栅魔数校验"]
        ATT_SAFE["附件防线: 白名单 + 禁双扩展名 + 文件头魔数 + nosniff 下载"]
    end

    subgraph SSRF_DUAL["边界三：双轨 DNS-Pinned SSRF 严格隔离"]
        SSRF_MAIL["轨道 A · 邮件连接 (src/lib/security/ssrf.ts)<br/>阻断私网/元数据/混淆 IP/39 敏感端口 + DNS 固定<br/>可选 MAILDOCK_ALLOWED_PRIVATE_MAIL_HOSTS 精确主机白名单"]
        SSRF_NOTIF["轨道 B · 通知出站 (src/lib/notifications/ssrf-guard.ts)<br/>强制 HTTPS-only + 全量私网/元数据/混淆 IP 阻断 + DNS 固定<br/>严禁读取 MAILDOCK_ALLOWED_PRIVATE_MAIL_HOSTS"]
    end

    subgraph VOL["边界四：物理卷隔离 (realpathSync 启动强断言)"]
        V_DATA["数据卷 MAILDOCK_DATA_DIR (0700)<br/>maildock.db (0600) + attachments/"]
        V_KEYS["密钥卷 MAILDOCK_KEY_FILE (0700)<br/>master.key + session.key + auth-override.enc (0600)"]
    end

    GATE --> CONTENT
    GATE --> SSRF_DUAL
    CONTENT --> V_DATA
    SSRF_MAIL x--x|"严格隔离 · 互不串通"| SSRF_NOTIF
    V_DATA x--x|"严禁同目录或嵌套"| V_KEYS
```

### 6.2 多层安全防线汇总

| 安全域 | 核心实现文件 | 防护机制与关键参数 |
| --- | --- | --- |
| **Fail-Closed 三态门禁** | `src/instrumentation.ts`, `src/proxy.ts`, `src/lib/security/runtime-config.ts`, `src/lib/demo-mode.ts` | `online` 缺失 `https://` Origin、用户名、合法密码/`scrypt` 哈希或密钥隔离违规时启动 `process.exit(1)`、请求返回 `503`；`local` 严禁非回环 Host 与外部反代头；`MAILDOCK_DEMO=1` 统一阻断全部外联和敏感写入（`403`） |
| **加密与物理卷隔离** | `src/lib/security/crypto.ts`, `src/lib/security/config-isolation.ts` | 邮箱授权码、OAuth2 令牌与 6 渠道通知配置均采用 `AES-256-GCM` + 独立实体 AAD 加密；HKDF-SHA256 派生 CSRF 密钥；启动用 `realpathSync` 强制断言 `master.key` / `session.key` / `auth-override.enc`（`0600`）绝不位于 `MAILDOCK_DATA_DIR` 内或同目录 |
| **单用户认证、2FA 与审计** | `src/lib/security/auth.ts`, `password.ts`, `rate-limit.ts`, `totp.ts`, `qr-svg.ts`, `auth-override.ts`, `audit.ts` | `scrypt`（`N=16384, r=8, p=1, keylen=64`）；IP + 用户名双桶滑动窗口限流（15m/5次 → `429`）；会话 7d 绝对 / 24h 空闲过期与即时吊销；离线 RFC 6238 TOTP SVG 二维码 + 8 组恢复码；在线改密覆写与最近 50 条审计日志 |
| **双轨 DNS-Pinned SSRF 隔离** | `src/lib/security/ssrf.ts`, `src/lib/notifications/ssrf-guard.ts` | **轨道 A（邮件）**：拦截回环、RFC1918、CGNAT、`169.254.169.254`、混淆 IP 及 39 个非邮件敏感端口，连接前 `dns.lookup` 固定 IP；仅针对 IMAP/SMTP 支持精确主机白名单 `MAILDOCK_ALLOWED_PRIVATE_MAIL_HOSTS`（拒绝通配符/CIDR/元数据）。**轨道 B（通知）**：独立模块强制 HTTPS-only + DNS 固定，**绝不复用**邮件私网白名单 |
| **收发双向 XSS 与附件魔数** | `src/lib/security/email-sanitizer.ts`, `src/lib/security/compose-sanitizer.ts`, `src/lib/security/attachments.ts` | 收信 `sanitize-html` + `<iframe sandbox>` + 无脚本 CSP，默认拦截外链追踪图；写信 `compose-sanitizer.ts` 严格标签/属性白名单与 `cid:` 魔数校验（单图 ≤5MB、最多 10 张）；附件限制单文件 ≤10MB、总计 ≤25MB、最多 10 个，执行白名单 + 禁双扩展名 + 文件头魔数校验 |
| **零 PII SSE 与零 ReDoS** | `src/lib/realtime/event-bus.ts`, `src/lib/client/search-query.ts`, `src/lib/mail/rule-service.ts` | `GET /api/events` 仅推送 `{ type, accountId?, messageId?, delta?, ts }`（上限 20 客户端，剔除换行防帧注入）；结构化搜索使用 O(n) 无回溯词法解析；本地过滤规则保存前执行静态 ReDoS 校验 |
| **CSRF、脱敏日志与容器加固** | `src/lib/security/http-guard.ts`, `src/lib/logger.ts`, `Dockerfile`, `docker-compose*.yml` | 全变更接口校验 `Sec-Fetch-Site`、`Origin`/`Referer` 与双提交 HMAC CSRF；日志器自动脱敏密钥/密文/哈希/Cookie；容器采用非 root `node`、`read_only: true`、`tmpfs: [/tmp]`、`cap_drop: [ALL]`、`no-new-privileges:true` |

---

## 7. Docker 部署架构、环境变量与 CI/CD 流水线

### 7.1 五种运行与部署形态对比

| 运行形态 | 入口 / 配置文件 | 镜像与端口策略 | 认证门禁 | 隔离存储 |
| --- | --- | --- | --- | --- |
| **只读 Demo 沙盒** | `docker run -d -p 127.0.0.1:3000:3000 -e MAILDOCK_DEMO=1 ghcr.io/popo-ai-devil/maildock:latest` | GHCR 多架构预构建镜像，仅回环 `127.0.0.1:3000` | 只读演示模式（拦截写/外联返回 `403`） | 容器临时卷（3 账号 16 封中英种子数据） |
| **本地源码开发** | `.env` + `npm run dev` | 本机 Node 24 监听 `127.0.0.1:3000` | `local` 免登录（禁外部反代头） | `./data` 与 `./secrets/master.key` |
| **Docker 本地单机版** | `docker-compose.yml` | 默认 `ghcr.io/popo-ai-devil/maildock:latest` + `pull_policy: missing`（免本机编译），仅映射 `127.0.0.1:3000:3000` | `local` 免登录（禁外部反代头） | `maildock_data` 卷与 `maildock_keys` 卷 |
| **Docker 在线版（域名 HTTPS）** | `npm run init:online` + `docker-compose.online.yml` + `deploy/Caddyfile` | GHCR 预构建镜像 + `pull_policy: missing`；Caddy 暴露 `80/443/443 udp` 自动 Let's Encrypt；`maildock:3000` 仅内网可达 | `online` 强制登录 + 可选 TOTP 2FA + 防爆破 | `maildock_online_data`、`maildock_online_keys`、`caddy_data`、`caddy_config` |
| **Docker 在线版（裸公网 IP）** | `npm run init:online` + `docker-compose.online.yml` + `deploy/Caddyfile.ip` | 同上，Caddy 启用 `tls internal` 自签 HTTPS（关闭 ACME） | `online` 强制登录 + 严格比对公网 IP `Host` | 同上（后续绑定域名仅需更新 `.env.online` 重启） |

> **低内存 VPS 友好设计**：`docker-compose.yml` 与 `docker-compose.online.yml` 均默认指向 `ghcr.io/popo-ai-devil/maildock:latest`（或通过 `MAILDOCK_IMAGE=ghcr.io/popo-ai-devil/maildock:v2.2.0` 锁定版本）并配置了 `pull_policy: missing`，直接拉取官方预构建 `linux/amd64` / `linux/arm64` 镜像即可运行，无需在 1GB~2GB 内存的小主机上执行 `docker compose build`。

### 7.2 现行核心与可选环境变量清单

| 环境变量 | 默认值 | 适用范围与说明 |
| --- | --- | --- |
| `MAILDOCK_MODE` | `local` | 运行模式：`local`（本机回环免密）或 `online`（公网 HTTPS 强制登录） |
| `MAILDOCK_IMAGE` | `ghcr.io/popo-ai-devil/maildock:latest` | Compose 使用的镜像标签（例如锁定 `ghcr.io/popo-ai-devil/maildock:v2.2.0`） |
| `MAILDOCK_DEMO` | `0` | 设为 `1` / `true` 启用零账号只读演示沙盒模式 |
| `MAILDOCK_DATA_DIR` / `MAILDOCK_KEY_FILE` | `./data` / `./secrets/master.key` | 数据目录与主密钥路径，启动时通过 `realpathSync` 强制断言物理路径隔离 |
| `MAILDOCK_PUBLIC_ORIGIN` / `MAILDOCK_TRUST_PROXY` | 无 / `false` | `online` 模式必填 `https://` 对外 Origin；配合 Caddy 时设 `MAILDOCK_TRUST_PROXY=true` |
| `MAILDOCK_AUTH_USERNAME` / `MAILDOCK_AUTH_PASSWORD_HASH` | 无 | `online` 单用户凭据，推荐通过 `npm run init:online` 自动生成 `0600` `.env.online` 与 `scrypt` 哈希 |
| `MAILDOCK_SESSION_SECRET` / `MAILDOCK_MASTER_KEY` | 自动生成并持久化于密钥卷 | 可选显式传入 32 字节随机密钥；留空时容器自动在隔离密钥卷中以 `0600` 权限生成 |
| `MAILDOCK_ALLOWED_PRIVATE_MAIL_HOSTS` | 未配置 | 逗号分隔的精确主机名或 IPv4/IPv6 字面量（如内网邮局或 Proton Mail Bridge `127.0.0.1`），**仅作用于 IMAP/SMTP**，绝不放宽通知 Webhook 守卫 |
| `MAILDOCK_EXTRA_CA_CERT` | 未配置 | 可选 PEM 格式额外根证书文件路径，供 IMAP/SMTP TLS 握手信任内网/Bridge 自签证书 |
| `MAILDOCK_STORAGE_QUOTA_GB` | `20` | 存储配额上限（GB），超过 `90%` 自动 LRU 淘汰可重拉 IMAP 附件缓存 |
| `MAILDOCK_FINANCE_TRACKER_URL` | 未配置 | 可选宿主机 `finance-tracker` 账单推送端点（仅允许 `http://127.0.0.1:<port>/...` 或公网 `https://`） |
| `MAILDOCK_GOOGLE_CLIENT_ID` / `MAILDOCK_GOOGLE_CLIENT_SECRET` | 未配置 | 可选 Gmail OAuth2 (`XOAUTH2`) 凭据，回调 `<origin>/api/oauth/gmail/callback` |
| `MAILDOCK_MICROSOFT_CLIENT_ID` / `MAILDOCK_MICROSOFT_CLIENT_SECRET` | 未配置 | 可选 Outlook OAuth2 (`XOAUTH2`) 凭据，回调 `<origin>/api/oauth/outlook/callback` |

### 7.3 GitHub Actions CI 与多架构发布流水线

1. **质量与容器安全 CI（[`.github/workflows/ci.yml`](../.github/workflows/ci.yml)）**：
   - **`verify`**：Node 24 环境校验仓库卫生（禁止提交 `secrets/`、`data/`、`.env`、`.key`/`.pem`/`.db`/`.sqlite`）→ `npm run typecheck` → `npm run lint`（0 warning）→ `npm test`（Vitest 全量单测 + 本地自签 TLS 模拟 IMAP / SMTP 集成测试）→ `npm run build`；
   - **`docker`**（依赖 `verify`）：验证 `docker-compose.yml` 与 `docker-compose.online.yml`（域名 & 裸 IP 组合）、用 `caddy:2-alpine` 校验两份 Caddyfile、构建生产镜像并依次执行 **本地只读容器、在线域名只读容器（含 Fail-Closed 退出、401/403 守卫、登录 Cookie 与登出吊销重放）、在线裸 IP 只读容器** 三套全链路冒烟。
2. **多架构 GHCR 镜像发布（[`.github/workflows/release-docker.yml`](../.github/workflows/release-docker.yml)）**：
   - 推送 `v*` Tag 或手动触发 `workflow_dispatch` 时，基于 QEMU + Docker Buildx 构建并推送 `linux/amd64` 与 `linux/arm64` 双架构镜像至 `ghcr.io/popo-ai-devil/maildock`，自动附加语义化版本标签、`:latest`、SPDX SBOM 与 GitHub Build Provenance 供应链证明。
