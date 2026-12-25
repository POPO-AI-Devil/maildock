# Maildock

**轻量、安全、可自托管的单用户多邮箱桌面级 Web 客户端。**

[![License: MIT](https://img.shields.io/badge/License-MIT-18181B.svg)](LICENSE)
[![Next.js 16](https://img.shields.io/badge/Next.js-16.5-000000.svg?logo=nextdotjs&logoColor=white)](package.json)
[![SQLite FTS5](https://img.shields.io/badge/SQLite-FTS5_CJK-059669.svg?logo=sqlite&logoColor=white)](src/db/search.ts)
[![Docker Ready](https://img.shields.io/badge/Docker-Local_%26_Online_HTTPS-2563EB.svg?logo=docker&logoColor=white)](docker-compose.online.yml)

在一套极简纸感桌面三栏工作台中，统一聚合管理 **网易 163 / 126、Gmail、QQ 邮箱、iCloud、Outlook、腾讯企业邮、阿里企业邮** 及自定义 IMAP / SMTP 邮箱；同时提供 **本地单机免密模式** 与 **公网 HTTPS + 单用户登录保护模式**。

![Maildock 系统架构图](docs/architecture.svg)

---

## 核心功能全景

### 1. 多邮箱深度适配与防撞色视觉体系
- **网易 163 / 126（翡翠绿徽章）**：自动发送 RFC 2971 `IMAP ID`，避免服务端报 `Unsafe Login` 拒绝 `SELECT`；支持 Modified UTF-7 中文文件夹映射（`已发送`、`已删除`、`草稿箱`、`垃圾邮件`）及 `GBK / GB18030` 编码邮件头与正文修复。
- **Gmail（珊瑚红徽章）**：支持 16 位应用专用密码、精确映射 `[Gmail]/Sent Mail`、`[Gmail]/Trash`、`[Gmail]/Drafts`、`[Gmail]/Starred`、`[Gmail]/All Mail`，默认跳过 `[Gmail]/All Mail` 重复索引，并遵循 Gmail 归档语义（移除 Inbox 标签并追踪目标 UID）。
- **QQ 邮箱（晴空蓝徽章）**：内置 16 位授权码三步指引，精确映射 `Sent Messages`、`Deleted Messages`、`Drafts`、`Junk`。
- **更多邮局与自定义防撞色**：内置 iCloud、Outlook、腾讯企业邮、阿里企业邮与自定义服务器预设，支持 7 色防撞色徽章自定义与「先测试连接再保存/更新」。

### 2. 跨账号中文秒搜与可靠增量同步
- **中文混合分词全文检索**：基于 SQLite WAL + Drizzle ORM + FTS5（`messages_fts`），采用 **CJK 二元组 + 单字混合分词** 与英文前缀匹配，结合 `bm25` 字段加权排序（主题 > 发件人 > 收件人 > 附件 > 正文），并自动转义输入防御 FTS5 语法注入。
- **增量同步与断线容错**：基于 `imapflow` 实现 `UIDVALIDITY` 变更自动重建缓存、增量 `UID` 拉取、近期 50 封旗标同步、单账号并发互斥锁及临时网络异常指数退避重试。

### 3. 安全阅读器、防追踪与防发错写信
- **沙箱隔离与默认防追踪**：服务端 `sanitize-html` 剥离脚本、`on*` 事件与 CSS `url(...)` 追踪，HTML 正文在 `<iframe sandbox="allow-popups allow-popups-to-escape-sandbox">` + 严格 CSP（`script-src 'none'; connect-src 'none'; object-src 'none'`）独立路由中渲染；默认拦截所有远程图片并显示隐私横幅，仅在用户主动点击「加载此封图片」后放行该封公网图片（持续阻断内网 SSRF 地址）。
- **防发错回复与草稿箱**：基于 `nodemailer` SMTP 收发，支持 `In-Reply-To` / `References` 线程回复与抄送/密送；回复及底部快捷回复栏默认锁定原收件账号并显示防撞色标识，防止误用错误邮箱发信；支持 1.5s 防抖自动保存本地草稿与安全附件上传（白名单 + 文件头魔数校验 + 拦截双扩展名与可执行文件，单文件 `≤ 10MB`、单封 `≤ 25MB`、最多 `10` 个）。

### 4. 多主题系统、系统设置与苹果级桌面体验
- **8 套精选浅/深色主题**：内置 4 套浅色主题（极简纸感 `paper-light`、晨雾玫瑰纸 `rose-pine-dawn`、拿铁粉彩 `catppuccin-latte`、北欧冰雾白 `arc-frost`）与 4 套深色主题（护眼石墨 `graphite-dark`、摩卡丝绒 `catppuccin-mocha`、东京午夜 `tokyo-night`、迷雾森林 `everforest-dark`），支持无闪烁初始化、旧版 `"light"`/`"dark"` 迁移、独立阅读沙箱自适应与账号防撞色徽章联动。
- **系统设置中心与中英双语**：支持顶部/侧栏或快捷键 `,` 打开「系统设置」，实时切换主题色卡、列表密度与字号（紧凑 / 舒适 / 大字护眼）、简体中文 / English 双语界面、默认邮件视图偏好与快捷键开关。
- **Apple 排版与 SF Symbols 矢量图标**：采用 `SF Pro + PingFang SC` 字体排版、`tabular-nums` 等宽数字对齐、克制 Liquid Glass 通透浮层质感及纯手写轻量 SF Symbols 风格线性 SVG 图标集。
- **全局效率快捷键**：`j / k` 上下切换邮件、`/` 聚焦跨账号搜索、`0` 切回统一收件箱、`1-9` 快速筛选账号、`c` 写信、`r` 快捷回复、`e` 归档、`s` 星标、`u` 切换已读、`#` 移至回收站、`⌘ / Ctrl + Enter` 立即发送、`,` 打开系统设置、`?` 查看全部快捷键。

### 5. 效率工具链、存储配额与智能联动（v2.0 新增）
- **会话串与后台调度**：支持 `In-Reply-To` / `References` 会话聚合折叠视图、首次同步窗口与按需「加载更早邮件」回溯；内置可配置周期（`0/1/3/5/10` 分钟）的后台自动增量同步调度器与 1 分钟定时发信扫描（带单飞并发锁与指数退避）。
- **20GB 存储配额与缓存管控**：侧栏实时展示 SQLite（含 WAL/SHM）与本地附件缓存占用，达到 90% 水位自动按 LRU 淘汰可重拉 IMAP 附件缓存（永不删除本地发件与草稿附件，并拦截符号链接逃逸），支持一键手动清理缓存。
- **写信与阅读效率工具**：自动聚合常用联系人实现模糊搜索 Chip 补全、账号独立签名档、剪贴板粘贴截图安全校验、定时发送队列、稍后提醒（Snooze）、自定义文件夹、本地过滤规则（新邮件同步自动执行，带 ReDoS 静态检查）、安全 `List-Unsubscribe` 退订栏、图片/PDF 沙箱预览、`.ics` 日程卡片、`.eml` 导出与非敏感 JSON 备份导出。
- **移动端适配、PWA 外壳与账单联动**：全面适配桌面三栏 / 平板抽屉 / 手机单栏及底部导航栏；提供仅缓存静态外壳、不缓存任何邮件或 API 数据的 PWA Service Worker；自动识别账单与订阅邮件并支持 JSON/CSV 导出或安全推送至宿主机 `finance-tracker`。

### 6. 安全中心、2FA 与本地 / 在线双模式纵深防御
- **安全中心与两步验证（在线模式）**：支持 Web 登录密码在线覆盖修改（写入隔离密钥目录 `auth-override.enc` 并强制下线其他会话）、RFC 6238 TOTP 两步验证（纯本地离线 SVG 二维码 + 8 组一次性恢复码）、活跃设备会话管理/强制踢出及最近 50 条安全审计日志。
- **可选 Gmail / Outlook OAuth2（XOAUTH2）**：支持 Google / Microsoft OAuth2（PKCE + CSRF `state` 会话绑定 + `AES-256-GCM` 令牌加密存储与过期自动刷新），打通 `ImapFlow`、`nodemailer` 与连接测试的 `XOAUTH2` 全链路；未配置环境变量时授权码模式完全正常可用。
- **本地直连模式（`MAILDOCK_MODE=local`）**：仅绑定 `127.0.0.1:3000`，中间件 `src/proxy.ts` 与 API 守卫校验 `Host`、`X-Forwarded-Host`、`Forwarded` 与 `X-Forwarded-For`，拒收外部反代或 DNS 重绑定请求。
- **在线公网模式（`MAILDOCK_MODE=online`）**：强制 **Fail-Closed** 启动与请求校验，配备单用户 `scrypt` 登录、IP+账号双桶 `429` 防爆破、HMAC-SHA256 落库会话（7 天绝对 / 24 小时空闲过期、登出即吊销）与内置 Caddy 2 自动 HTTPS / 裸 IP 自签 HTTPS。
- **加密隔离与 SSRF 防护**：`AES-256-GCM` + 账号上下文 AAD 加密授权码；强制校验密钥目录（`master.key` / `session.key` `0600`）与数据目录物理隔离；全业务变更接口校验同源与双提交 HMAC CSRF；IMAP/SMTP 连接前解析并固定 IP 防止 DNS 重绑定，拦截回环、RFC1918 私网、云元数据（`169.254.169.254`）与混淆 IP。

> 更多协议细节、API 路由全览表、SQLite/FTS5 ER 图与安全流程，请参阅 **[完整系统架构文档（docs/ARCHITECTURE.md）](docs/ARCHITECTURE.md)**。

---

## 可选环境变量说明（v2.0）

| 变量名 | 默认值 | 说明 |
| --- | --- | --- |
| `MAILDOCK_STORAGE_QUOTA_GB` | `20` | 存储配额上限（单位 GB，需为正有限数值），超过 `90%` 时自动触发可重拉 IMAP 附件缓存 LRU 淘汰 |
| `MAILDOCK_FINANCE_TRACKER_URL` | 未配置 | 可选宿主机 `finance-tracker` 导入地址（仅允许 `http://127.0.0.1:<port>/...` 或通过 SSRF 校验的公网 `https://`） |
| `MAILDOCK_GOOGLE_CLIENT_ID` / `MAILDOCK_GOOGLE_CLIENT_SECRET` | 未配置 | 可选 Gmail OAuth2 客户端凭据（回调地址 `<origin>/api/oauth/gmail/callback`） |
| `MAILDOCK_MICROSOFT_CLIENT_ID` / `MAILDOCK_MICROSOFT_CLIENT_SECRET` | 未配置 | 可选 Outlook OAuth2 客户端凭据（回调地址 `<origin>/api/oauth/outlook/callback`） |

---

## 快速上手

### 方式一：本地开发启动

要求 **Node.js 24+** 及系统 C++ 编译工具（用于编译原生模块 `better-sqlite3`）。

```bash
cp .env.example .env
npm install
npm run dev
```

浏览器访问 `http://127.0.0.1:3000`（本地模式下请勿使用非本机域名访问）。

---

### 方式二：Docker Compose 本地单机部署

适用于个人电脑或本机工作站，非 root 只读容器运行，服务仅暴露于宿主机回环地址 `http://127.0.0.1:3000`：

```bash
docker compose up -d --build
```

容器内数据卷（`maildock_data`）与密钥卷（`maildock_keys`）完全物理隔离，默认开箱即用。

---

### 方式三：Docker Compose 在线公网部署（Caddy HTTPS + 登录保护）

适用于部署在自有云服务器（例如 `/opt/maildock`），通过公网 HTTPS 安全访问单用户邮箱工作台（`MAILDOCK_MODE=online`）。提供 **方案 A（绑定域名自动申请 Let's Encrypt HTTPS）** 与 **方案 B（无域名先用服务器公网裸 IP 自签 HTTPS）**，两方案全程均走 HTTPS 加密传输，绝不通过明文 HTTP 传递登录密码或邮箱授权码。

#### 1. 放行防火墙端口
- 放行服务器 `80/tcp`、`443/tcp`、`443/udp` 入站端口。
- **无需且严禁**将 `3000` 端口暴露到公网；`docker-compose.online.yml` 仅在内部 Docker 网络向 Caddy 暴露 `maildock:3000`。

#### 2. 生成 scrypt 登录密码哈希
```bash
cd /opt/maildock
npm run hash-password
```
按提示输入至少 12 位的强密码，工具会输出形如 `MAILDOCK_AUTH_PASSWORD_HASH=scrypt:16384:8:1:...` 的配置行（不含 `$` 符号，避免 Docker Compose 变量转义问题）。若服务器未预装 Node，也可在本地执行后复制哈希到服务器 `.env.online`。

#### 3. 选择部署方案并填写 `.env.online`
```bash
cp .env.online.example .env.online
```

- **方案 A：有域名自动申请 Let's Encrypt HTTPS（推荐正式长期使用）**
  - 提前将域名（如 `mail.example.com`）的 `A / AAAA` 记录解析到服务器公网 IP。
  - 在 `.env.online` 中设置：
    ```env
    CADDYFILE_PATH=./deploy/Caddyfile
    MAILDOCK_DOMAIN=mail.example.com
    CADDY_ACME_EMAIL=admin@example.com
    MAILDOCK_AUTH_USERNAME=admin
    MAILDOCK_AUTH_PASSWORD_HASH=scrypt:...
    ```

- **方案 B：暂不绑域名，先用公网裸 IP 部署（`tls internal` 自签名 HTTPS）**
  - 无需域名与 DNS 解析，直接通过 `https://<公网IP>` 访问，由 Caddy 内置 CA 自动签发自签名证书（关闭 ACME 申请）。
  - 在 `.env.online` 中设置：
    ```env
    CADDYFILE_PATH=./deploy/Caddyfile.ip
    MAILDOCK_DOMAIN=你的服务器公网IP
    CADDY_ACME_EMAIL=
    MAILDOCK_AUTH_USERNAME=admin
    MAILDOCK_AUTH_PASSWORD_HASH=scrypt:...
    ```
  - 首次在浏览器访问 `https://<公网IP>` 时点击一次「高级 → 继续前往」确认自签名证书即可；后续绑定域名后，只需把 `.env.online` 改回 `CADDYFILE_PATH=./deploy/Caddyfile` 与真实域名/邮箱并重启容器，即可自动平滑切换为 Let's Encrypt 正式证书。

#### 4. 启动在线版服务
```bash
docker compose --env-file .env.online -f docker-compose.online.yml up -d --build
```
访问 `https://<你的域名或公网IP>`，系统将自动跳转至登录页；除 `/login`、`/api/health`、`/api/csrf` 与认证接口外，所有页面与 API（含沙箱正文与附件下载）均强制要求有效登录会话。

#### 5. 在线安全机制、反代注意与升级备份
- **Fail-Closed 校验**：`MAILDOCK_MODE=online` 下若缺失 `MAILDOCK_PUBLIC_ORIGIN`（必须为 `https://`）、用户名、密码哈希或 `MAILDOCK_MASTER_KEY` 格式无效，服务将直接拒绝启动（`exit 1`）或拒绝放行，绝不降级为免登录。
- **防爆破与会话控制**：登录接口内置按 IP 与账号双独立桶的滑动窗口限流（15 分钟内连续失败 5 次返回 `429`）；SQLite 仅存储会话 Token 的 HMAC-SHA256 哈希，支持 7 天绝对过期、24 小时空闲过期与登出立即吊销，`Set-Cookie` 强制设置 `HttpOnly; SameSite=Lax; Secure; Path=/`。
- **替换前置反向代理注意**：`MAILDOCK_TRUST_PROXY=true` 模式下程序优先采信直接反代追加的 `X-Forwarded-For` 最右一跳；若你在最外层使用 Nginx / Cloudflare / 负载均衡替代内置 Caddy，务必配置其剥离或覆写客户端传入的外部 `X-Real-IP` 并正确追加 `X-Forwarded-For`。
- **升级服务**：
  ```bash
  cd /opt/maildock
  git pull
  docker compose --env-file .env.online -f docker-compose.online.yml up -d --build
  ```
- **数据与密钥备份**：`maildock_online_data`（SQLite 与附件）与 `maildock_online_keys`（`master.key` 与 `session.key`）分别独立存储，请分别备份两套卷以防凭据无法解密。

---

## 测试与质量验证

```bash
npm run typecheck
npm run lint
npm test
npm run build
```

所有测试均在隔离临时目录中执行，并通过本机自签 TLS 模拟 IMAP 与 `smtp-server` 模拟 SMTP 服务验证协议交互与安全策略，**严禁在测试或仓库中使用真实账号凭据或真实对外发信**。

---

## 已知限制

- 当前版本聚焦单用户独立部署运行场景，暂不提供多租户注册体系或云端账号同步。
- 宿主机若未安装 Docker，无法在本地直接运行容器构建测试，需通过 GitHub Actions CI 中的 Docker 任务完成验证。
- Gmail / Outlook 支持配置 OAuth2 `XOAUTH2` 或应用专用密码；其他邮箱服务商需开启 IMAP / SMTP 并使用客户端授权码。

---

## 文档与开源协议

- 版本更新日志：[CHANGELOG.md](CHANGELOG.md)
- 详细系统架构、接口矩阵与安全设计：[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)
- 系统架构图源文件：[docs/architecture.svg](docs/architecture.svg)
- 开源协议：本项目基于 [MIT License](LICENSE) 开源。
