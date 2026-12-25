# Maildock 系统架构文档

本文档基于 Maildock 仓库当前代码实现撰写，系统阐述前端三栏工作台、API 路由矩阵、SQLite 与 FTS5 中文全文检索设计、IMAP/SMTP 核心业务流、纵深安全防线，以及本地 / 在线（域名与裸 IP）Docker 部署与 CI 架构。

---

## 1. 项目定位与分层架构

**Maildock** 是一个面向单用户场景的多邮箱安全 Web 客户端，支持在一套桌面工作台中统一管理 **网易 163/126、Gmail、QQ 邮箱、iCloud、Outlook、腾讯企业邮、阿里企业邮** 以及自定义标准 IMAP/SMTP 邮箱账号。项目提供 **本地单机模式（`MAILDOCK_MODE=local`）** 与 **在线公网模式（`MAILDOCK_MODE=online`）** 两套安全运行态，兼顾零云端依赖的本地隐私与公网 HTTPS 单用户远程访问。

![Maildock 系统架构示意图](./architecture.svg)

### 1.1 技术栈与关键依赖

| 层次 | 核心组件 / 依赖 | 代码落点 | 职责说明 |
| --- | --- | --- | --- |
| 运行时与框架 | Next.js `16.5.3` (App Router, `standalone`) + React `19.2.4` + Node.js 24 | `next.config.ts`, `src/app/` | 服务端渲染、路由中间件代理（`src/proxy.ts`）、REST API 路由与静态产物打包 |
| 样式与主题 | Tailwind CSS `4.3.5` + `lucide-react` | `src/app/globals.css`, `src/lib/client/theme.ts` | 方案 A 极简纸感浅色 / 石墨深色双主题、桌面三栏高密度工作台 |
| 邮件协议引擎 | `imapflow` + `mailparser` + `nodemailer` | `src/lib/mail/` | IMAP 增量同步与远端状态更新、MIME/GB18030 解析、SMTP 授权码发信 |
| 持久化与检索 | `better-sqlite3` + `drizzle-orm` + SQLite FTS5 | `src/db/` | WAL 模式嵌入式关系存储、CJK 二元组+单字混合中文全文检索 |
| 安全与校验 | `sanitize-html` + `zod` + Node `crypto`/`dns` | `src/lib/security/` | Fail-Closed 启动门禁、AES-256-GCM 加密、scrypt 认证、SSRF DNS 固定、CSRF/XSS 防护 |
| 边缘反代与容器 | Docker + Caddy 2 (`caddy:2-alpine`) | `Dockerfile`, `docker-compose*.yml`, `deploy/` | 非 root 只读容器加固、Let's Encrypt 自动 HTTPS 与裸 IP `tls internal` 自签 HTTPS |

### 1.2 核心目录结构

```text
├── deploy/
│   ├── Caddyfile                 # 在线版方案 A：域名自动申请 Let's Encrypt HTTPS + HSTS + 35MB 限流
│   └── Caddyfile.ip              # 在线版方案 B：公网裸 IP 模式（tls internal 自签 HTTPS）
├── docs/
│   ├── architecture.svg          # 四层系统架构示意图
│   └── ARCHITECTURE.md           # 本文档
├── scripts/
│   └── hash-password.mjs         # scrypt 盐值密码哈希生成器（npm run hash-password）
├── src/
│   ├── instrumentation.ts        # Node 运行时启动钩子：Fail-Closed 安全配置强校验
│   ├── proxy.ts                  # Next.js 16 边缘请求防线（local/online Host 校验 + 在线会话门禁）
│   ├── app/
│   │   ├── globals.css           # 方案 A 双主题 CSS 变量（浅色/深色）
│   │   ├── page.tsx              # 工作台入口（在线模式服务端校验 Session，未登录跳转 /login）
│   │   ├── login/page.tsx        # 在线模式登录页（local 模式自动跳转 /）
│   │   └── api/                  # 18 个路由文件（见第 3 节矩阵）
│   ├── components/               # 三栏工作台、邮件列表、安全阅读器、写信/账号向导/快捷键弹窗
│   ├── db/
│   │   ├── index.ts              # SQLite 初始化、WAL/外键/0600 权限与自动建表
│   │   ├── schema.ts             # Drizzle 表结构（accounts/folders/messages/attachments/sessions）
│   │   └── search.ts             # FTS5（messages_fts）CJK 混合分词与 bm25 检索
│   └── lib/
│       ├── presets.ts            # 8 种邮箱预设与 7 色防撞色徽章色板
│       ├── logger.ts             # 结构化脱敏日志器（自动遮蔽密文、授权码、scrypt 哈希、Token）
│       ├── client/               # 前端 API 客户端（自动获取/刷新 CSRF 令牌、401 跳登录）与主题 Hook
│       ├── mail/                 # 账号管理、IMAP 同步、邮件解析、消息服务、服务商适配、SMTP 发信
│       └── security/             # 鉴权、密钥/数据隔离、加解密、XSS 清洗、附件策略、SSRF/CSRF/限流
└── tests/                        # Vitest 单元测试与本地 TLS 模拟 IMAP/SMTP 集成测试
```

---

## 2. 前端架构：三栏工作台、双主题与键盘效率流

### 2.1 三栏桌面工作台布局

工作台主容器 [`src/components/MaildockWorkspace.tsx`](../src/components/MaildockWorkspace.tsx) 采用经典高密度桌面三栏结构，并配合全局顶部栏与统一 Toast 反馈：

1. **顶部工具栏（`h-13`）**：
   - 左侧展示品牌标识与当前运行模式徽章（`LOCAL` / `ONLINE`）；
   - 中央为全局跨账号 FTS5 搜索框（`220ms` 防抖，快捷键 `/` 聚焦）；
   - 右侧集成一键增量同步按钮（显示最新同步时间或异常状态）、深浅主题切换、快捷键说明（`?`）、写信按钮（`C`）；在线模式下额外显示当前登录用户名与「退出登录」按钮。
2. **左侧导航与账号树（`204px` 固定宽度）**：
   - 六大聚合视图：`统一收件箱`（显示未读数）、`已加星标`、`已发送`、`本地草稿`、`归档`、`回收站`；
   - 邮箱账号树：列出已绑定账号及对应防撞色圆点、收件箱未读计数、悬停单账号同步与账号配置入口；
   - 底部安全状态卡：明确标识当前处于「凭据加密 · 密钥隔离 · 本机访问/会话鉴权」。
3. **中间邮件列表栏（[`MessageListPane.tsx`](../src/components/MessageListPane.tsx)，`320px` / `lg:344px`）**：
   - 支持全选复选框与批量操作栏（批量标已读、批量归档、批量移至回收站）；
   - 提供快捷筛选芯片：`全部`、`仅未读`、`带附件`；
   - 列表项展示未读指示点、发件人、智能时间、主题、附件图标、悬停星标切换、正文摘要与 **防撞色账号徽章（[`AccountBadge.tsx`](../src/components/AccountBadge.tsx)）**。
4. **右侧安全阅读器（[`MessageReaderPane.tsx`](../src/components/MessageReaderPane.tsx)，自适应余宽）**：
   - 顶部操作栏：归档（`E`）、切换已读/未读（`U`）、星标（`S`）、回收站/彻底删除（`#`）、回复/全部回复、`安全 HTML / 纯文本` 视图切换；
   - 隐私拦截横幅：当检测到被拦截的外部图片或 CSS `url()` 时显示拦截计数，提供单封粒度的「加载此封图片」按钮；
   - 隔离正文区：通过 `<iframe sandbox="allow-popups allow-popups-to-escape-sandbox" src="/api/messages/[id]/body?allowRemote=...">` 加载严格消毒后的文档；
   - 附件区：安全附件提供受控下载链接，被拦截的高危附件显示拦截原因且禁用下载；
   - 底部快捷回复栏：默认锁定原收件账号（`Lock` 图标 + 防撞色圆点提示「防发错邮箱」），支持 `r` 聚焦与 `⌘/Ctrl + Enter` 发送，或一键展开至完整编辑窗口。

### 2.2 方案 A 双主题与防撞色账号体系

- **双主题切换（[`globals.css`](../src/app/globals.css)、[`theme.ts`](../src/lib/client/theme.ts)）**：
  - 通过 `useSyncExternalStore` 订阅 `localStorage["maildock_theme"]` 与自定义事件，无水合闪烁地切换 `html.dark` 类。
  - **极简纸感浅色（默认）**：背景 `--md-bg: #fcfcfb`，侧栏 `--md-sidebar: #f7f7f5`，卡片 `--md-surface: #ffffff`，描边 `--md-border: #e7e7e4`，选中态 `--md-selected-bg: #eef4ff` / `--md-selected-border: #2563eb`。
  - **护眼石墨深色**：背景 `--md-bg: #111317`，侧栏 `--md-sidebar: #15181e`，卡片 `--md-surface: #181c23`，描边 `--md-border: #262c38`，选中态 `--md-selected-bg: #1b2842` / `--md-selected-border: #60a5fa`。
- **7 色防撞色账号徽章（[`presets.ts`](../src/lib/presets.ts)）**：
  - 每个预设自带默认配色，且可在向导中自由调整，兼顾浅色与深色背景对比度：
    - `emerald`（翡翠绿，默认网易 163/126）
    - `coral`（珊瑚红，默认 Gmail）
    - `sky`（晴空蓝，默认 QQ 邮箱）
    - `cyan`（青碧蓝，默认 iCloud）
    - `violet`（紫罗兰，默认 Outlook）
    - `amber`（琥珀金，默认腾讯/阿里企业邮）
    - `slate`（石墨灰，默认自定义邮箱）

### 2.3 核心弹窗组件与键盘流快捷键

- **添加/编辑账号向导（[`AccountWizardModal.tsx`](../src/components/AccountWizardModal.tsx)）**：提供 8 大服务商一键预设、右侧 3 步授权码获取指引、可折叠高级 IMAP/SMTP 参数区、以及「先测试连接再保存/更新」防误配置流（编辑模式下点击测试会先验证新参数连通性，通过后再更新数据库）。
- **写信与回复弹窗（[`ComposeModal.tsx`](../src/components/ComposeModal.tsx)）**：支持收件人/抄送/密送、`In-Reply-To` / `References` 线程回复、回复默认匹配原收件邮箱、1500ms 防抖自动保存本地草稿、前端附件预检（提前拦截危险扩展名、超 10MB 单文件、超 25MB 总量或超过 10 个附件）。
- **在线登录表单（[`LoginForm.tsx`](../src/components/LoginForm.tsx)）**：支持 429 冷却倒计时提示、密码显隐切换与主题切换。
- **键盘效率流（[`ShortcutsModal.tsx`](../src/components/ShortcutsModal.tsx)）**：当焦点不在输入框内时全局响应以下快捷键：

| 分类 | 快捷键 | 功能说明 |
| --- | --- | --- |
| 导航与视图 | `j` / `k` | 向下 / 向上切换列表中的邮件并自动标为已读 |
| 导航与视图 | `/` | 聚焦顶部跨账号 FTS5 全局搜索框 |
| 导航与视图 | `0` | 切换至「统一收件箱」并清除单账号筛选 |
| 导航与视图 | `1` ~ `9`（帮助面板展示 `1/2/3`） | 快速筛选账号列表中第 1 ~ 9 个绑定邮箱 |
| 邮件处理 | `e` | 归档当前阅读邮件（同步至远端归档箱或 Gmail 移除收件箱标签） |
| 邮件处理 | `s` | 切换当前阅读邮件星标状态（`\Flagged`） |
| 邮件处理 | `u` | 切换当前阅读邮件已读 / 未读状态（`\Seen`） |
| 邮件处理 | `#` | 移至回收站（若已在回收站或草稿箱则彻底删除） |
| 写信与回复 | `c` | 打开写新邮件弹窗 |
| 写信与回复 | `r` | 聚焦底部快捷回复输入框 |
| 写信与回复 | `⌘ / Ctrl + Enter` | 在写信弹窗或快捷回复栏中立即发送邮件 |
| 通用 | `?` | 打开 / 关闭键盘快捷键说明弹窗 |
| 通用 | `Esc` | 关闭当前弹窗或退出输入框聚焦 |

---

## 3. 全部 API 路由全览表

所有 API 路由统一通过 [`src/lib/security/http-guard.ts`](../src/lib/security/http-guard.ts) 提供的 `guardHealthRequest`、`guardReadRequest` 或 `guardMutatingRequest` 进行入口守卫；且在此之前先经过 [`src/proxy.ts`](../src/proxy.ts) 的 Host / 代理头 / 会话前置校验。

> **守卫语义说明**：
> - **在线模式需鉴权**：若为「是」，未携带有效 `maildock_session` Cookie 时返回 `401`（先鉴权后校验 CSRF）；若为「否」，表示属于公开白名单（`PUBLIC_API_PATHS`）以支持健康探活与登录流程。
> - **需同源与 CSRF**：所有变更请求（`POST` / `PATCH` / `DELETE`）均执行 `Sec-Fetch-Site`、`Origin`/`Referer` 同源校验，以及双重提交 HMAC CSRF 校验（`maildock_csrf_nonce` Cookie 与 `X-Maildock-CSRF` 请求头）。

### 3.1 认证、CSRF 与健康检查

| 方法与路径 | 路由文件 | 在线模式需鉴权 | 需同源与 CSRF | 职责与安全边界 |
| --- | --- | --- | --- | --- |
| `GET /api/health` | `src/app/api/health/route.ts` | 否 | 否（仅校验 Host/代理） | 执行 SQLite `SELECT 1` 探活；在线模式下额外放行容器回环内部 `HEALTHCHECK` |
| `GET /api/csrf` | `src/app/api/csrf/route.ts` | 否 | 否 | 签发 `maildock_csrf_nonce`（`HttpOnly; SameSite=Strict`）及 HMAC 派生 `csrfToken`，响应头带 `Cache-Control: no-store` |
| `GET /api/auth/session` | `src/app/api/auth/session/route.ts` | 否 | 否 | 返回 `{ mode, authenticated, username }`（校验会话时不刷新 `lastSeenAt`） |
| `POST /api/auth/login` | `src/app/api/auth/login/route.ts` | 否（登录入口） | 是 | 限流 `16KB` JSON 体读取、IP+账号双桶防爆破（15m/5次 → `429`）、scrypt 校验、落库会话并签发 `maildock_session` |
| `POST /api/auth/logout` | `src/app/api/auth/logout/route.ts` | 否 | 是 | 吊销当前 `sessions.revoked_at` 并清空 `maildock_session` Cookie |

### 3.2 邮箱账号管理与连接测试

| 方法与路径 | 路由文件 | 在线模式需鉴权 | 需同源与 CSRF | 职责与安全边界 |
| --- | --- | --- | --- | --- |
| `GET /api/accounts` | `src/app/api/accounts/route.ts` | 是 | 否 | 查询全部已配置账号及各自 `inbox` 未读计数，仅返回 `hasSecret` 布尔值，绝不返回授权码明文或密文 |
| `POST /api/accounts` | `src/app/api/accounts/route.ts` | 是 | 是 | Zod 校验参数、SSRF 域名/端口校验、禁止非模拟模式明文传输；可选 `verifyConnection` 同步预验 IMAP/SMTP；以账号 AAD 加密落库 |
| `PATCH /api/accounts/[id]` | `src/app/api/accounts/[id]/route.ts` | 是 | 是 | 更新账号显示名、服务器配置、徽章颜色、启用状态或轮换加密授权码 |
| `DELETE /api/accounts/[id]` | `src/app/api/accounts/[id]/route.ts` | 是 | 是 | 事务级联删除账号、文件夹、邮件、FTS5 索引及落盘附件缓存文件 |
| `POST /api/accounts/[id]/test` | `src/app/api/accounts/[id]/test/route.ts` | 是 | 是 | 测试已保存账号或请求体传入候选参数（未落盘前验证）的 IMAP（含 `IMAP ID`）与 SMTP 连通性 |

### 3.3 邮件查询、沙箱正文与附件下载

| 方法与路径 | 路由文件 | 在线模式需鉴权 | 需同源与 CSRF | 职责与安全边界 |
| --- | --- | --- | --- | --- |
| `GET /api/messages` | `src/app/api/messages/route.ts` | 是 | 否 | 分页列表与 FTS5 检索；支持 `q`（≤500字）、`accountId`、`folder`、`unread=1`、`starred=1`、`attachments=1`、`limit`（1~100）、`offset` |
| `GET /api/messages/[id]` | `src/app/api/messages/[id]/route.ts` | 是 | 否 | 获取邮件元数据、附件列表、被拦截外部资源数与消毒后 HTML；支持 `?allowRemote=1` 单封放行公网图 |
| `PATCH /api/messages/[id]` | `src/app/api/messages/[id]/route.ts` | 是 | 是 | 更新 `isRead`、`isStarred`、`archive`、`moveToTrash`；先同步远端 IMAP 成功后提交本地 DB 与 FTS5 |
| `DELETE /api/messages/[id]` | `src/app/api/messages/[id]/route.ts` | 是 | 是 | 若当前不在 `trash`/`drafts` 则先执行远端移入回收站；否则从本地 DB、FTS5 与附件磁盘中彻底删除 |
| `GET /api/messages/[id]/body` | `src/app/api/messages/[id]/body/route.ts` | 是 | 否 | 独立沙箱正文 HTML 路由；响应头强制 `X-Frame-Options: SAMEORIGIN`、`nosniff`、`Referrer-Policy: no-referrer` 与无脚本沙箱 CSP |
| `GET /api/messages/[id]/attachments/[attId]` | `src/app/api/messages/[id]/attachments/[attId]/route.ts` | 是 | 否 | 仅放行 `is_blocked=0` 且通过路径越界校验的缓存附件；强制 `Content-Disposition: attachment`、`nosniff` 与 `CSP: sandbox; default-src 'none'` |
| `POST /api/messages/batch` | `src/app/api/messages/batch/route.ts` | 是 | 是 | 批量操作 1~100 封邮件（`markRead` / `markUnread` / `archive` / `moveToTrash` / `star` / `unstar`） |

### 3.4 发信、草稿、同步与服务商预设

| 方法与路径 | 路由文件 | 在线模式需鉴权 | 需同源与 CSRF | 职责与安全边界 |
| --- | --- | --- | --- | --- |
| `POST /api/messages/send` | `src/app/api/messages/send/route.ts` | 是 | 是 | 支持 `multipart/form-data`（含附件上传）与 `application/json`；校验地址格式/换行注入/附件魔数，通过 SMTP 发信后写入 `sent` 并清理关联 `draftId` |
| `POST /api/drafts` | `src/app/api/drafts/route.ts` | 是 | 是 | 创建或更新本地草稿（`folder_role='drafts'`, `remote_folder='LocalDrafts'`）并同步更新 FTS5 索引 |
| `DELETE /api/drafts?id=<id>` | `src/app/api/drafts/route.ts` | 是 | 是 | 仅允许永久删除 `folder_role='drafts'` 的本地草稿，防止误删常规邮件 |
| `POST /api/accounts/[id]/sync` | `src/app/api/accounts/[id]/sync/route.ts` | 是 | 是 | 触发单账号 IMAP 增量同步（共享单账号并发互斥锁，失败返回 `502` 与脱敏报错） |
| `POST /api/sync` | `src/app/api/sync/route.ts` | 是 | 是 | 并发触发所有 `enabled=true` 账号的增量同步并聚合每账号结果 |
| `GET /api/presets` | `src/app/api/presets/route.ts` | 是 | 否 | 返回 `MAIL_PROVIDER_LIST` 8 种服务商默认服务器配置、加密模式与 3 步授权指引 |

---

## 4. SQLite 数据表与 FTS5 中文检索设计

SQLite 实例在 [`src/db/index.ts`](../src/db/index.ts) 中以 `0600` 权限初始化，默认开启三项核心 PRAGMA：
- `PRAGMA journal_mode = WAL`（支持读写并发并减少锁竞争）
- `PRAGMA foreign_keys = ON`（账号删除级联清理文件夹、邮件与附件记录）
- `PRAGMA busy_timeout = 5000`（高并发同步时自动等待至多 5 秒）

### 4.1 关系模型与 FTS5 ER 图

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
        TEXT provider "163/gmail/qq/icloud/outlook/..."
        TEXT imap_host
        INTEGER imap_port
        TEXT imap_security "tls/starttls/plain"
        TEXT smtp_host
        INTEGER smtp_port
        TEXT smtp_security "tls/starttls/plain"
        TEXT username
        TEXT encrypted_secret "AES-256-GCM + AAD 密文"
        TEXT badge_color "默认 slate"
        INTEGER enabled
        TEXT sync_status "idle/syncing/error"
        INTEGER last_synced_at
        TEXT last_error
    }

    FOLDERS {
        TEXT id PK
        TEXT account_id FK
        TEXT remote_path "UK(account_id, remote_path)"
        TEXT raw_path
        TEXT role "inbox/sent/drafts/trash/junk/starred/all/archive/custom"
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
        INTEGER date_ms
    }

    ATTACHMENTS {
        TEXT id PK
        TEXT message_id FK
        TEXT account_id FK
        TEXT filename
        TEXT mime_type
        INTEGER size
        TEXT content_id
        INTEGER is_inline
        INTEGER is_blocked "高危附件标记为 1"
        TEXT block_reason
        TEXT storage_key "UUID.bin，被拦截则为 NULL"
    }

    SESSIONS {
        TEXT id PK
        TEXT token_hash UK "HMAC-SHA256(token, session.key)"
        TEXT username
        INTEGER created_at
        INTEGER last_seen_at
        INTEGER expires_at
        INTEGER revoked_at "登出吊销时间戳"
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

### 4.2 FTS5 中文混合分词与排序机制（`src/db/search.ts`）

SQLite 内置的 `unicode61` 分词器默认按单字切分汉字且缺乏中文词组边界感知。为此，Maildock 在应用层实现了针对中英混排的混合分词索引：

1. **写入分词（`tokenizeTextForFts`）**：
   - 先对输入执行 `NFKC` 归一化与小写化；
   - 对连续中文字符生成 **二元组（bigrams）** 写入各业务列（`subject_tokens`、`sender_tokens`、`recipients_tokens`、`body_tokens`、`attachment_tokens`），单字则直接保留；同时将全部汉字单字按空格拼接写入 `cjk_chars` 列；
   - 对非中文序列（如邮箱、域名、连字符英文）拆分为纯字母数字子词存入各 `*_tokens` 列。
2. **查询构建与防注入（`buildFtsMatchQuery`）**：
   - 截取前 500 字符按空白分组；
   - 若词段为 **单汉字**，匹配 `cjk_chars : "<字>"`；
   - 若词段为 **2 个及以上汉字**，拆为相邻二元组并用 FTS5 短语匹配 `{subject_tokens ... attachment_tokens} : "<双字1> <双字2> ..."`，保证精确子串匹配；
   - 若词段为 **2 字符及以上英文/数字**，生成前缀匹配 `"<word>"*`（如 `invoic` 可命中 `invoice`）；
   - 所有词项通过 `escapeFtsTerm`（包裹双引号并将内部 `"` 转义为 `""`）严格阻断 FTS5 布尔操作符与语法注入。
3. **默认过滤与 BM25 权重排序（`searchMessageIdsFts`）**：
   - 未指定特定文件夹时，默认排除 `trash` 与 `junk` 文件夹；
   - 使用 SQLite `bm25(messages_fts, 0.0, 0.0, 0.0, 10.0, 6.0, 4.0, 1.0, 3.0, 0.5)` 加权排序：主题（`10.0`） > 发件人（`6.0`） > 收件人（`4.0`） > 附件名（`3.0`） > 正文（`1.0`） > 单字兜底（`0.5`），同分按 `date_ms DESC` 降序。

---

## 5. 关键业务流程图

### 5.1 163 / Gmail / QQ 多邮箱同步与状态操作流程

```mermaid
sequenceDiagram
    autonumber
    participant UI as 前端工作台
    participant API as /api/accounts/[id]/sync & /api/messages/[id]
    participant Sync as imap-sync.ts (单账号互斥锁 + 重试)
    participant SSRF as ssrf.ts (resolveAndPinHost)
    participant IMAP as 远端 IMAP 服务器 (163 / Gmail / QQ)
    participant DB as SQLite + FTS5 + 附件目录

    UI->>API: POST /api/accounts/[id]/sync
    API->>Sync: syncAccount(accountId)
    Sync->>DB: 读取 accounts 并用 master.key + AAD 解密授权码
    Sync->>SSRF: 校验端口与主机并 dns.lookup 固定 IP
    SSRF-->>Sync: 返回安全 IP 与固定 lookup
    Sync->>IMAP: 建立 TLS 1.2+ / STARTTLS 连接 (withRetry 指数退避)
    opt 网易 163 / 126 账号
        Sync->>IMAP: 发送 RFC 2971 IMAP ID (防 Unsafe Login 拒绝 SELECT)
    end
    Sync->>IMAP: LIST 邮箱目录 (Modified UTF-7 解码中文文件夹)
    Note over Sync,DB: Gmail 映射 [Gmail]/All Mail 等目录<br/>同步时跳过 [Gmail]/All Mail 防止与 Inbox 重复索引
    loop 遍历目标目录 (INBOX 优先: inbox, sent, drafts, archive)
        Sync->>IMAP: 获取文件夹锁与 UIDVALIDITY
        alt UIDVALIDITY 变更
            Sync->>DB: 事务清理该目录旧邮件、FTS5 及附件文件，重置 last_uid=0
        end
        Sync->>IMAP: SEARCH 增量 UID (首次最多取最近 100 封)
        Sync->>IMAP: 预检 RFC822.SIZE (跳过 >50MiB) 并 FETCH source
        Sync->>Sync: mailparser 解析 + GBK/GB18030 修复 + 附件魔数校验
        Sync->>DB: 事务写入 messages / attachments / messages_fts / last_uid
        Sync->>IMAP: 刷新最近 50 封已缓存邮件的 \Seen / \Flagged 旗标
    end
    Sync-->>API: 返回各目录同步统计

    Note over UI,IMAP: 归档与删除语义 (updateMessageState)
    UI->>API: PATCH /api/messages/[id] { archive: true }
    alt Gmail 账号
        API->>IMAP: MOVE 邮件至 [Gmail]/All Mail (若无则从 INBOX 移除标签)
        API->>IMAP: 通过 UIDPLUS uidMap 或 Message-ID 检索更新新 UID
    else 163 / QQ / 其他账号
        API->>IMAP: 查找或尝试创建 Archive，成功则 MOVE，否则本地归档保留远端 UID
    end
    API->>DB: 远端成功后事务更新 messages 与 messages_fts.folder_role
```

### 5.2 邮件安全阅读与单封放行图片流程

```mermaid
sequenceDiagram
    autonumber
    participant User as 用户 / Reader 组件
    participant DetailAPI as GET /api/messages/[id]
    participant Iframe as <iframe sandbox>
    participant BodyAPI as GET /api/messages/[id]/body
    participant Sanitizer as email-sanitizer.ts + ssrf.ts

    User->>DetailAPI: 点击邮件 (默认 allowRemote=0)
    DetailAPI->>Sanitizer: 读取附件内联 cid: 安全光栅图 (≤2MB 转 base64)
    DetailAPI->>Sanitizer: sanitizeEmailHtml(rawHtml, { allowRemoteImages: false })
    Sanitizer-->>DetailAPI: 移除 script/style/iframe/svg/on* 及 CSS url()<br/>拦截外部图片并统计 blockedRemoteCount
    DetailAPI-->>User: 返回元数据、附件状态与 blockedRemoteCount
    alt blockedRemoteCount > 0
        User->>User: 显示隐私警示条「已拦截 N 处外部资源」与「加载此封图片」按钮
    end

    User->>Iframe: 挂载 src="/api/messages/[id]/body?allowRemote=0"
    Iframe->>BodyAPI: 请求隔离 HTML 文档
    BodyAPI-->>Iframe: 返回 HTML + 响应头:<br/>X-Frame-Options: SAMEORIGIN<br/>CSP: sandbox allow-popups ...; default-src 'none';<br/>img-src data:; script-src 'none'; connect-src 'none'

    opt 用户主动点击「加载此封图片」
        User->>DetailAPI: GET /api/messages/[id]?allowRemote=1
        Iframe->>BodyAPI: GET /api/messages/[id]/body?allowRemote=1
        BodyAPI->>Sanitizer: 对每张外链图片调用 isUnsafeRemoteUrl() (拦截内网/元数据 SSRF URL)
        BodyAPI-->>Iframe: CSP img-src 放行 https: http: data:，仍保持 script-src 'none'
    end
```

### 5.3 在线模式登录认证与反代安全校验流程

```mermaid
sequenceDiagram
    autonumber
    participant Browser as 浏览器
    participant Caddy as Caddy 2 (HTTPS / tls internal)
    participant Proxy as src/proxy.ts (http-guard + online-request)
    participant AuthAPI as /api/csrf & /api/auth/login
    participant RL as rate-limit.ts + password.ts + auth.ts
    participant DB as SQLite (sessions)

    Browser->>Caddy: HTTPS 请求 / (未登录)
    Caddy->>Proxy: HTTP 转发至 maildock:3000<br/>附带 X-Real-IP / X-Forwarded-Proto: https / X-Forwarded-Host
    Proxy->>Proxy: Fail-Closed 配置校验 + 严格比对 Host 与 MAILDOCK_PUBLIC_ORIGIN<br/>检查 X-Forwarded-Proto=https 与伪造 Forwarded 头
    Proxy->>DB: authenticateRequestSession() 校验 Cookie
    Proxy-->>Browser: 307 重定向至 /login (API 请求则返回 401)

    Browser->>AuthAPI: GET /api/csrf
    AuthAPI-->>Browser: Set-Cookie: maildock_csrf_nonce (HttpOnly, SameSite=Strict, Secure) + csrfToken

    Browser->>AuthAPI: POST /api/auth/login (携带 Cookie + X-Maildock-CSRF + 同源 Origin)
    AuthAPI->>Proxy: guardMutatingRequest() 验证 Host、Origin 与双提交 CSRF
    AuthAPI->>RL: extractOnlineClientIp() (取 XFF 最右一跳) -> checkLoginRateLimit()
    alt 15 分钟内 IP 或账号连续失败 ≥ 5 次
        RL-->>Browser: 429 Too Many Requests + Retry-After 头
    else 未超限
        AuthAPI->>RL: verifyOnlineLoginCredentials() 恒定时间比对用户名 + scryptSync 校验密码
        alt 验证失败
            RL->>RL: recordFailedLoginAttempt() 记入 IP 与账号双独立桶
            RL-->>Browser: 401 用户名或密码错误
        else 验证成功
            RL->>RL: clearLoginRateLimit() 并生成 32 字节随机 Token
            RL->>DB: 写入 sessions (存 HMAC-SHA256(token, session.key))
            AuthAPI-->>Browser: 200 OK + Set-Cookie: maildock_session (HttpOnly; SameSite=Lax; Secure; Max-Age=7d)
        end
    end
```

---

## 6. 多层安全防线汇总

| 安全域 | 核心实现文件 | 防护机制与关键参数 |
| --- | --- | --- |
| **Fail-Closed 启动与配置门禁** | `src/instrumentation.ts`, `src/lib/security/runtime-config.ts`, `src/lib/security/http-guard.ts` | 启动时校验密钥可用性、密钥/数据隔离与在线模式必填项（`https://` `MAILDOCK_PUBLIC_ORIGIN`、用户名、≥12 位密码或合法 `scrypt` 哈希）；任意校验失败启动期 `process.exit(1)`、请求期返回 `503`，绝不降级放行 |
| **双模式请求与反代边界** | `src/proxy.ts`, `src/lib/security/local-request.ts`, `src/lib/security/online-request.ts` | **Local**：强制 `Host` 为 `localhost`/`127.0.0.1`/`[::1]`，拒收外部 `X-Forwarded-Host`、RFC 7239 `Forwarded` 与多跳代理；**Online**：严格匹配 `MAILDOCK_PUBLIC_ORIGIN` 主机与端口（拒绝 `@` userinfo 绕过），`MAILDOCK_TRUST_PROXY=true` 下强制 `X-Forwarded-Proto: https` 并优先取 `X-Forwarded-For` 最右一跳防伪造 |
| **加密与物理路径隔离** | `src/lib/security/crypto.ts`, `src/lib/security/config-isolation.ts` | `AES-256-GCM` 加密邮箱授权码并绑定 `maildock:v1:account:<id>:secret` AAD；HKDF-SHA256 派生 CSRF 子密钥；通过 `realpathSync` 规范化路径强制断言 `MAILDOCK_KEY_FILE` 及同目录 `session.key` 绝不位于 `MAILDOCK_DATA_DIR` 内部或共用目录；目录 `0700`、密钥与 DB 文件 `0600` |
| **单用户认证、会话与限流** | `src/lib/security/auth.ts`, `src/lib/security/password.ts`, `src/lib/security/rate-limit.ts` | `scrypt` 盐值哈希（`N=16384, r=8, p=1, keylen=64`，无 `$` 格式）；IP 与用户名双桶滑动窗口限流（15 分钟 5 次失败触发 `429`，带容量 LRU 淘汰防内存溢出）；会话 7 天绝对 / 24 小时空闲过期、登出即吊销 `revoked_at` |
| **双提交 CSRF 与同源校验** | `src/lib/security/http-guard.ts` | 校验 `Sec-Fetch-Site`（仅放行 `same-origin`/`none`）与 `Origin`/`Referer` 同源；校验 `maildock_csrf_nonce` Cookie 与 `X-Maildock-CSRF` HMAC 签名头（`timingSafeEqual`）；在线模式非白名单接口先鉴权（`401`）再校验 CSRF（`403`） |
| **SSRF 防护与 DNS 固定** | `src/lib/security/ssrf.ts` | 拦截回环、RFC1918 私网、云元数据（`169.254.169.254` / `metadata.google.internal`）、CGNAT（`100.64.0.0/10`）、IPv6 ULA/映射/NAT64/6to4、短缩/八进制/十六进制混淆 IP 与 39 个非邮件敏感端口；连接前 `dns.lookup` 校验全部解析地址并向传输层固定 IP 防止 DNS 重绑定（仅测试显式设置 `MAILDOCK_ALLOW_LOCAL_MOCK_MAIL=1` 时放行本机回环模拟邮件服务） |
| **邮件 XSS 消毒与沙箱隔离** | `src/lib/security/email-sanitizer.ts`, `next.config.ts`, `src/app/api/messages/[id]/body/route.ts` | `sanitize-html` 移除 `script`/`style`/`iframe`/`object`/`svg`/`math`、`on*` 事件与内联样式 `url()`/`expression()`/`@import`；应用页面响应头全局下发 `X-Frame-Options: DENY` 与应用 CSP；正文路由单独放行 `SAMEORIGIN` 并下发独立 CSP（`script-src 'none'; connect-src 'none'; object-src 'none'`）配合 `<iframe sandbox>` |
| **附件白名单与魔数校验** | `src/lib/security/attachments.ts`, `src/app/api/messages/[id]/attachments/[attId]/route.ts` | 限制单文件 `≤ 10MB`、单封总计 `≤ 25MB`、最多 `10` 个；采用扩展名+MIME 白名单 + 高危后缀黑名单（`.exe/.bat/.js/.html/.svg` 等）+ 禁止双扩展名 + PNG/JPEG/GIF/WEBP/PDF 与 MZ/ELF 可执行文件魔数校验；下载响应强制 `attachment` 与 `nosniff` |
| **敏感信息脱敏日志** | `src/lib/logger.ts` | 关闭 `imapflow` 与 `nodemailer` 原始调试日志；统一 JSON 日志器自动遮蔽密钥字段、`v1:...` 密文、`scrypt:...` 哈希与 Bearer/Cookie 凭证 |
| **容器最小权限加固** | `Dockerfile`, `docker-compose*.yml` | 多阶段 `node:24-bookworm-slim` 构建仅保留 `standalone` 产物；切换非 root `node` 用户运行；Compose 启用 `read_only: true`、`tmpfs: [/tmp]`、`no-new-privileges:true` 与 `cap_drop: [ALL]` |

---

## 7. Docker 部署架构与 GitHub Actions CI 流水线

### 7.1 四种运行与部署形态对比

| 运行形态 | 配置文件 | 暴露端口与 TLS | 认证门禁 | 隔离存储 |
| --- | --- | --- | --- | --- |
| **本地开发** | `.env` + `npm run dev` | `127.0.0.1:3000` (HTTP) | `local` 免登录（禁外部反代） | `./data` 与 `./secrets/master.key` |
| **Docker 本地单机版** | `docker-compose.yml` | 仅映射宿主机 `127.0.0.1:3000:3000` | `local` 免登录（禁外部反代） | `maildock_data` 卷与 `maildock_keys` 卷 |
| **Docker 在线版（域名 HTTPS）** | `docker-compose.online.yml` + `deploy/Caddyfile` | Caddy 暴露 `80/443/443 udp`，自动申请 Let's Encrypt 证书；`maildock:3000` 仅内网可达 | `online` 强制登录 + 防爆破 + 会话吊销 | `maildock_online_data`、`maildock_online_keys`、`caddy_data`、`caddy_config` |
| **Docker 在线版（裸公网 IP）** | `docker-compose.online.yml` + `deploy/Caddyfile.ip` | Caddy 暴露 `80/443/443 udp`，通过 `tls internal` 签发自签名 HTTPS 证书（关闭 ACME） | `online` 强制登录 + 严格比对 IP `Host` | 同上（后续切域名只需改 `.env.online` 重启） |

### 7.2 GitHub Actions CI 架构（`.github/workflows/ci.yml`）

每次推送 `main`、`POPO-AI-Devil/**` 分支或向 `main` 发起 PR 时，自动串联运行两个作业：

1. **`verify`（代码质量、安全与集成测试）**：
   - 在 Node.js 24 环境校验仓库卫生（禁止提交 `secrets/`、`data/`、`.env`（`.example` 除外）、`.key`/`.pem`/`.db`/`.sqlite` 文件）；
   - 依次执行 `npm run typecheck`、`npm run lint`、`npm test`（Vitest 单元测试 + 基于本机自签 TLS 模拟 IMAP 与 `smtp-server` 模拟 SMTP 的端到端集成测试）及 `npm run build`。
2. **`docker`（编排校验与只读容器全链路冒烟，依赖 `verify` 通过）**：
   - 校验 `docker-compose.yml` 与 `docker-compose.online.yml`（含域名版与裸 IP 版参数组合）；
   - 使用 `caddy:2-alpine` 验证 `deploy/Caddyfile` 与 `deploy/Caddyfile.ip` 语法合法性；
   - 构建生产镜像 `maildock:ci`，并依次对三种只读非 root 容器模式执行实测冒烟：
     1. **本地模式容器**：验证 `/api/health`、`/api/csrf`、首页渲染，并确认伪造 `Host` 或 `X-Forwarded-For` 返回 `403`；
     2. **在线域名模式容器**：验证缺失配置时容器 Fail-Closed 退出（非 0 且非超时）、未登录访问业务 API 返回 `401`、伪造 `Host` / userinfo `@` / `X-Forwarded-Proto: http` 返回 `403`、错误密码返回 `401`、正确登录签发 `HttpOnly; SameSite=Lax; Secure; Path=/` Cookie、登出吊销后重放旧 Cookie 返回 `401`；
     3. **在线裸 IP 模式容器**：验证仅允许目标公网 IP 的 `Host` 通过验证并完成全套 CSRF + 登录 + 业务访问闭环。

---

## 8. v2.0.0 新增架构增补（数据表、扩展列与新增路由）

Maildock `v2.0.0` 在保持 `v1.0.0` SQLite 数据库无损幂等迁移（`src/db/index.ts`）的基础上，新增了 5 张业务/安全表、扩展列以及对应受守卫保护的 REST API 路由。

### 8.1 新增与扩展 SQLite 表结构（`src/db/schema.ts`）

- **`accounts` 扩展列**：`sync_window_days`（默认 `90`）、`signature_html`、`signature_text`、`auth_type`（`password | oauth2`）、`oauth_provider`（`gmail | outlook | null`）、`encrypted_oauth_tokens`（`AES-256-GCM` + `account:<id>:oauth` AAD 密文）。
- **`messages` 扩展列**：`thread_id`（索引 `idx_messages_thread_id`）、`snoozed_until`（索引 `idx_messages_snoozed_until`）、`list_unsubscribe_url`、`ics_json`、`custom_folder`、`bill_meta_json`。
- **`attachments` 扩展列**：`last_accessed_at`（用于 20GB 配额下的 LRU 缓存淘汰）。
- **`contacts`**：常用联系人自动聚合表（`id`, `email` 唯一索引, `display_name`, `account_id`, `hit_count`, `last_used_at`, `created_at`）。
- **`mail_rules`**：本地邮件过滤规则表（`id`, `name`, `enabled`, `priority`, `account_id`, `conditions_json`, `actions_json`, `created_at`, `updated_at`）。
- **`scheduled_sends`**：定时发送持久化队列表（`id`, `account_id`, `payload_json`, `send_at`, `status` [`pending|sending|sent|failed|canceled`], `error_message`, `retry_count`, `created_at`, `updated_at`，复合索引 `idx_scheduled_sends_due`）。
- **`auth_audit_logs`**：安全审计日志表（`id`, `event_type`, `username`, `ip`, `user_agent`, `detail`, `created_at`）。
- **`app_settings`**：键值配置表（存储自动同步间隔 `sync_interval_minutes` 与自定义文件夹列表 `custom_folders`）。

### 8.2 v2.0.0 新增 API 路由矩阵

| 方法与路径 | 路由文件 | 在线模式需鉴权 | 需同源与 CSRF | 职责与安全边界 |
| --- | --- | --- | --- | --- |
| `POST /api/auth/password` | `src/app/api/auth/password/route.ts` | 是 | 是 | 在线改密（校验原密码 + 防爆破 429 + 写入隔离 `auth-override.enc` 并吊销其他会话） |
| `GET /api/auth/sessions` | `src/app/api/auth/sessions/route.ts` | 是 | 否 | 返回当前安全态势（在线/本地模式、TOTP 状态、活跃设备、最近 50 条审计日志） |
| `DELETE /api/auth/sessions/[id]` | `src/app/api/auth/sessions/[id]/route.ts` | 是 | 是 | 强制下线指定会话或 `others` 全部其他设备并记录审计日志 |
| `POST /api/auth/totp/setup` / `verify` / `disable` | `src/app/api/auth/totp/*/route.ts` | 是 | 是 | 本地离线生成 TOTP SVG 二维码、激活校验并签发 8 组一次性恢复码、密码+动态码关闭 2FA |
| `GET /api/oauth/status` | `src/app/api/oauth/status/route.ts` | 是 | 否 | 返回 Gmail / Outlook OAuth2 环境变量就绪状态、回调 URL 与已绑定账号列表 |
| `GET /api/oauth/[provider]/start` | `src/app/api/oauth/[provider]/start/route.ts` | 是 | 否 | 生成 PKCE + 随机 `state` + 会话哈希绑定加密 Cookie 并 302 跳转至提供商授权页 |
| `GET /api/oauth/[provider]/callback` | `src/app/api/oauth/[provider]/callback/route.ts` | 是 | 否（state + 会话校验） | 验证加密事务 Cookie 与 `email_verified` 后换取令牌并加密入库，跳转 `/?oauth=...` |
| `GET /api/threads/[threadId]` | `src/app/api/threads/[threadId]/route.ts` | 是 | 否 | 返回聚合会话串摘要及按时间序排列的消息详情列表 |
| `GET /api/messages/[id]/inline/[cid]` | `src/app/api/messages/[id]/inline/[cid]/route.ts` | 是 | 否 | 安全读取邮件内联光栅图片（`nosniff` + 沙箱 CSP） |
| `GET /api/messages/[id]/attachments/[attId]/preview` | `src/app/api/messages/[id]/attachments/[attId]/preview/route.ts` | 是 | 否 | 白名单与魔数校验后的图片/PDF 安全沙箱内联预览（独立 CSP） |
| `GET /api/messages/[id]/export` | `src/app/api/messages/[id]/export/route.ts` | 是 | 否 | 导出标准 RFC 5322 `.eml` 原始邮件文件 |
| `POST /api/messages/[id]/snooze` | `src/app/api/messages/[id]/snooze/route.ts` | 是 | 是 | 设置或取消邮件稍后提醒时间戳（`snoozed_until`） |
| `POST /api/messages/[id]/move` | `src/app/api/messages/[id]/move/route.ts` | 是 | 是 | 将邮件移入或移出自定义文件夹 |
| `GET /api/messages/[id]/bill` | `src/app/api/messages/[id]/bill/route.ts` | 是 | 否 | 解析邮件账单/订阅元数据并生成 JSON / CSV 导出负载 |
| `POST /api/integrations/finance-tracker/push` | `src/app/api/integrations/finance-tracker/push/route.ts` | 是 | 是 | 将确认账单推送至经 SSRF 严格校验的宿主机 `MAILDOCK_FINANCE_TRACKER_URL` |
| `GET /api/contacts` | `src/app/api/contacts/route.ts` | 是 | 否 | 按命中频次与最近使用时间模糊检索联系人补全列表（支持首次自动回溯） |
| `GET / POST / DELETE /api/folders/custom` | `src/app/api/folders/custom/route.ts` | 是 | 变更请求需 CSRF | 查询、创建与删除自定义文件夹（路径字符白名单校验） |
| `GET / POST / PATCH / DELETE /api/rules` | `src/app/api/rules/route.ts` | 是 | 变更请求需 CSRF | 管理本地邮件过滤规则（正则静态 ReDoS 量词与嵌套上限校验） |
| `POST /api/rules/apply` | `src/app/api/rules/apply/route.ts` | 是 | 是 | 手动扫描存量邮件并应用已启用的本地过滤规则 |
| `GET / POST / DELETE /api/scheduled-sends` | `src/app/api/scheduled-sends/route.ts` | 是 | 变更请求需 CSRF | 查询、创建（含队列上限 50 保护）与取消定时发送任务 |
| `POST /api/scheduled-sends/process` | `src/app/api/scheduled-sends/process/route.ts` | 是 | 是 | 立即扫描并执行到期的定时发送队列 |
| `GET /api/storage` & `POST /api/storage/purge-cache` | `src/app/api/storage/route.ts`, `src/app/api/storage/purge-cache/route.ts` | 是 | 清理需 CSRF | 统计 20GB 存储配额占比并安全清理可重拉 IMAP 附件缓存（保留本地发件与草稿） |
| `GET / PATCH /api/settings/sync` | `src/app/api/settings/sync/route.ts` | 是 | PATCH 需 CSRF | 读取与更新后台自动同步频率（`0/1/3/5/10` 分钟）及调度器运行状态 |
| `POST /api/backup/export` | `src/app/api/backup/export/route.ts` | 是 | 是 | 导出不含凭据、授权码、OAuth 令牌与密钥的非敏感 JSON 备份 |
