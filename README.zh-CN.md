# Maildock

**轻量、安全、可自托管的单用户多邮箱桌面级 Web 客户端。**

[![License: MIT](https://img.shields.io/badge/License-MIT-18181B.svg)](LICENSE)
[![CI](https://github.com/POPO-AI-Devil/maildock/actions/workflows/ci.yml/badge.svg)](https://github.com/POPO-AI-Devil/maildock/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/POPO-AI-Devil/maildock?color=2563EB)](https://github.com/POPO-AI-Devil/maildock/releases)
[![Next.js 16](https://img.shields.io/badge/Next.js-16.5-000000.svg?logo=nextdotjs&logoColor=white)](package.json)
[![SQLite FTS5](https://img.shields.io/badge/SQLite-FTS5_CJK-059669.svg?logo=sqlite&logoColor=white)](src/db/search.ts)
[![Docker Ready](https://img.shields.io/badge/Docker-Local_%26_Online_HTTPS-2563EB.svg?logo=docker&logoColor=white)](docker-compose.online.yml)

[English](README.md) | **简体中文**

<p align="center">
  <img src="docs/screenshots/desktop-light.png" alt="Maildock v2.1.0 桌面工作台（极简纸感浅色主题）：Apple HIG 三栏布局、单行极简工具栏、可折叠侧栏、20G 轻量存储条与招行账单智能识别卡片" width="100%" />
</p>

<table>
  <tr>
    <td width="73%" valign="top">
      <img src="docs/screenshots/desktop-dark.png" alt="Maildock v2.1.0 桌面工作台（护眼石墨深色主题）：WCAG AA 高对比度深色界面与 .ics 日程邀请卡片" width="100%" />
      <p align="center"><sub><strong>桌面深色（护眼石墨）</strong> — 高对比度深色三栏、.ics 日程卡片与安全沙箱阅读器</sub></p>
    </td>
    <td width="27%" valign="top">
      <img src="docs/screenshots/mobile-ios.png" alt="Maildock v2.1.0 移动端视图：iOS 26 悬浮胶囊毛玻璃底栏与单行极简列表头" width="100%" />
      <p align="center"><sub><strong>移动端安全 PWA</strong> — iOS 26 悬浮胶囊毛玻璃底栏</sub></p>
    </td>
  </tr>
</table>

在一套极简纸感桌面三栏工作台中，统一聚合管理 **网易 163 / 126、Gmail、QQ 邮箱、iCloud、Outlook、腾讯企业邮、阿里企业邮** 及任意标准 **IMAP / SMTP** 邮箱；基于嵌入式 **SQLite + FTS5**（无需外部重型数据库），同时提供 **本地单机免密模式** 与 **公网 HTTPS + 单用户登录与 2FA 保护模式**。

---

## 核心功能亮点

| 能力域 | 核心特性 |
| --- | --- |
| **多邮箱深度适配** | 原生适配 **网易 163 / 126**（自动发送 RFC 2971 `IMAP ID` 防止 `Unsafe Login` 拒绝 `SELECT`、Modified UTF-7 中文文件夹映射、`GBK / GB18030` 邮件头与正文修复）、**Gmail**（`[Gmail]/*` 精确映射、默认跳过 `All Mail` 重复索引、遵循 Gmail 归档语义、向导页直出可选 OAuth2 `XOAUTH2`）、**QQ 邮箱**、**iCloud**、**Outlook**（可选 OAuth2 `XOAUTH2`）、**腾讯/阿里企业邮** 与自定义服务器（支持通过 `MAILDOCK_ALLOWED_PRIVATE_MAIL_HOSTS` 显式白名单安全对接内网自建邮局）；7 色防撞色徽章与保存前连接测试。 |
| **跨账号中文秒搜、真分页与可靠同步** | 基于 SQLite WAL + Drizzle ORM + FTS5（`messages_fts`），采用 **CJK 二元组 + 单字混合分词** 与英文前缀匹配，结合 `bm25` 字段加权排序（主题 > 发件人 > 收件人 > 附件 > 正文）并防御 FTS5 语法注入。支持 `IntersectionObserver` 邮件列表真分页（破除 50 封截断）、`Junk` 垃圾邮件与 `Trash` 回收站完整同步及侧栏视图、批量操作 IMAP 单连接复用、SMTP 发件 `Message-ID` 去重与 `APPEND`、`UIDVALIDITY` 自动重建及后台自动增量同步（`0/1/3/5/10` 分钟）。 |
| **安全阅读器与防发错写信** | 服务端 `sanitize-html` 清洗 + 独立路由 `<iframe sandbox="allow-popups allow-popups-to-escape-sandbox">` + 严格 CSP（`script-src 'none'; connect-src 'none'; object-src 'none'`）；默认拦截所有远程图片与 CSS `url()` 追踪像素，支持单封按需放行公网图片（持续阻断内网 SSRF 地址）。回复与底部快捷回复栏默认锁定原收件账号防发错邮箱；支持 1.5s 防抖本地草稿与安全附件上传（白名单 + 魔数校验 + 拦截双扩展名，单文件 `≤ 10MB`、单封 `≤ 25MB`、最多 `10` 个）。 |
| **效率工具链** | `In-Reply-To` / `References` 会话串聚合折叠、常用联系人自动聚合与 Chip 模糊补全、账号独立签名档、剪贴板截图魔数校验粘贴、定时发送队列、稍后提醒（Snooze）、自定义文件夹、本地过滤规则（带 ReDoS 静态检查，新邮件同步自动执行）、安全校验 `List-Unsubscribe` 退订栏、图片/PDF 沙箱预览、内联 `cid:` 图片、`.ics` 日程卡片、`.eml` 导出、非敏感 JSON 备份导出，以及账单/订阅智能解析（支持 JSON/CSV 导出或安全推送至宿主机 `finance-tracker`）。 |
| **Apple HIG、8 套主题与安全 PWA** | 内置 8 套通过 WCAG ≥ 4.5:1 对比度校准的浅/深色主题（浅色：`paper-light` 极简纸感、`rose-pine-dawn` 晨雾玫瑰纸、`catppuccin-latte` 拿铁粉彩、`arc-frost` 北欧冰雾白；深色：`graphite-dark` 护眼石墨、`catppuccin-mocha` 摩卡丝绒、`tokyo-night` 东京午夜、`everforest-dark` 迷雾森林），无闪烁初始化并与阅读沙箱主题联动。采用 Apple Mail 单行极简顶栏/列表头/阅读工具条、可折叠侧栏、Body-Portaled 实体 Popover、中英双语、3 档密度字号、iOS 26 悬浮胶囊毛玻璃底栏及仅缓存静态外壳的 PWA Service Worker。 |
| **20GB 存储配额与缓存管控** | 侧栏采用 Apple iCloud 风格轻量单行存储条实时监控 SQLite（含 WAL/SHM）与本地附件缓存占用（默认 `20GB`，可通过 `MAILDOCK_STORAGE_QUOTA_GB` 调节）；超过 `90%` 水位自动按 LRU 淘汰可重拉的 IMAP 附件缓存（绝不删除本地已发送与草稿附件，并拦截符号链接逃逸），支持一键手动清理缓存。 |

---

## 为什么选择 Maildock？与主流方案对比

Maildock 的定位非常聚焦：**运行在你现有邮箱账号之上的「单用户自托管多邮箱聚合 Web 客户端」**。以下从架构与使用场景出发，客观对比常见替代方案：

| 对比维度 | **Maildock** | **Roundcube / SnappyMail** *（传统 PHP Webmail）* | **Thunderbird / Foxmail** *（传统桌面客户端）* | **Mailcow / Stalwart / docker-mailserver** *（自建邮局 / MTA）* |
| --- | --- | --- | --- | --- |
| **核心定位** | 单用户多邮箱统一聚合 Web 客户端 | 面向多用户的传统 IMAP Webmail 前端 | 本地原生桌面邮件客户端 | 完整邮件服务器（SMTP/IMAP/MTA/反垃圾） |
| **多邮箱聚合与跨账号搜索** | 原生为多邮箱聚合设计（163/Gmail/QQ/iCloud/Outlook/自定义 IMAP 统一收发）+ SQLite FTS5 跨账号中文混合分词秒搜，无需来回切登录 | 多为单账号会话或手动切换登录，检索主要依赖远端 IMAP `SEARCH` | 本地多账号能力成熟，但索引分散在各自电脑设备中 | 侧重域名邮箱托管，Webmail 通常依赖外挂（如 SOGo / Roundcube） |
| **跨设备体验** | 自托管 Web + 响应式手机安全 PWA，一套索引集中存放在个人主机/VPS | 浏览器可访问，通常依附于既有邮局栈 | 需在每台电脑单独安装与重复同步邮件 | 服务端常驻，需另配客户端使用 |
| **运行依赖与运维门槛** | 纯 Node.js 单容器 + 嵌入式 SQLite（零 PHP / MySQL / Redis 依赖）+ 可选 Caddy 2 自动 HTTPS | 依赖 PHP-FPM + Web 服务器（Roundcube 另需数据库） | 本地桌面安装，无服务器依赖 | 多容器或独立邮局运维，需处理 25 端口、rDNS、SPF/DKIM/DMARC 与入垃圾箱问题 |
| **界面、安全与特色功能** | Apple HIG 排版 + 克制 Liquid Glass 8 套主题、内置账单识别导出、20GB 配额与 LRU 缓存清理、在线版 TOTP 2FA 与设备会话踢出 | 经典工具型界面，插件生态悠久 | 桌面功能完备；其中 Foxmail 为闭源商业软件 | 专注邮件投递、反垃圾与多域管理 |
| **适用场景** | 个人私有化聚合多个既有邮箱，希望跨设备随开随用、秒搜中文邮件并掌握全部数据 | 多用户虚拟主机面板或企业/ISP 共享 Webmail | 重度离线优先、仅在固定电脑收发邮件的桌面用户 | 需要从零自建域名邮箱与独立收发信基础设施的团队或玩家 |

### 坦诚的定位边界（Maildock 不是什么）
- **不是多租户 SaaS**：专为单用户私有自托管设计，不提供公开注册、团队协作或多租户隔离。
- **不是自建邮局（MTA）**：不负责 25 端口收信与 SPF/DKIM/DMARC 投递信誉，直接连接你已有的 IMAP/SMTP 邮箱（如果你已经自建了 Mailcow / Stalwart / docker-mailserver，也可以把 Maildock 作为它的现代 Web 前端）。
- **不是原生移动 App**：移动端通过响应式页面与仅缓存静态外壳的安全 PWA 提供访问（绝不离线缓存邮件正文或 API 数据）。

---

## 系统架构

![Maildock 系统架构图](docs/architecture.svg)

> 更多协议细节、完整 API 路由矩阵、SQLite/FTS5 ER 图与安全流程，请参阅 **[完整系统架构文档（docs/ARCHITECTURE.md）](docs/ARCHITECTURE.md)**。

---

## 快速上手

### 方式一：零配置体验内置演示沙箱（`MAILDOCK_DEMO=1`）

无需绑定任何真实邮箱，即可直接体验三栏工作台、中英 FTS5 全文搜索、账单识别、`.ics` 日程卡片与 8 套主题。沙箱模式会自动灌入 3 个防撞色演示账号与 16 封中英模拟邮件，并在 API 层严格拦截发信、同步、测连、建号与外部 OAuth2 请求（统一返回 `403`）：

```bash
# 本地开发沙箱试玩
MAILDOCK_DEMO=1 npm run dev

# 或直接运行 GHCR 预构建多架构镜像（linux/amd64 & linux/arm64）
docker run --rm -p 127.0.0.1:3000:3000 -e MAILDOCK_DEMO=1 ghcr.io/popo-ai-devil/maildock:latest
```

浏览器访问 `http://127.0.0.1:3000` 即可试玩。

---

### 方式二：本地开发启动

要求 **Node.js 24+** 及系统 C++ 编译工具（用于编译原生模块 `better-sqlite3`）。

```bash
cp .env.example .env
npm install
npm run dev
```

浏览器访问 `http://127.0.0.1:3000`（本地模式下会主动拦截非本机域名与外部反代请求）。

---

### 方式三：Docker Compose 本地单机部署（GHCR 预构建镜像免编译）

适用于个人电脑或本机工作站，采用非 root 只读容器运行，服务仅暴露于宿主机回环地址 `http://127.0.0.1:3000`，数据卷（`maildock_data`）与密钥卷（`maildock_keys`）物理隔离。`docker-compose.yml` 默认直接拉取 GHCR 多架构预构建镜像 **`ghcr.io/popo-ai-devil/maildock:latest`**（支持 `linux/amd64` 与 `linux/arm64`），免现场编译：

```bash
docker compose pull
docker compose up -d
# 如需从本地源码构建，可执行：
# docker compose up -d --build
```

启动后访问 `http://127.0.0.1:3000` 即可使用。

---

### 方式四：Docker Compose 在线公网部署（Caddy 2 HTTPS + 一键初始化）

适用于部署在自有云服务器（例如 `/opt/maildock`），通过公网 HTTPS 安全访问单用户邮箱工作台（`MAILDOCK_MODE=online`）。提供 **方案 A（绑定域名自动申请 Let's Encrypt HTTPS）** 与 **方案 B（无域名先用服务器公网裸 IP 自签 HTTPS）**，两方案全程均走 HTTPS 加密传输，绝不通过明文 HTTP 传递登录密码或邮箱授权码。

#### 1. 放行防火墙端口
- 放行服务器 `80/tcp`、`443/tcp`、`443/udp` 入站端口。
- **无需且严禁**将 `3000` 端口暴露到公网；`docker-compose.online.yml` 仅在内部 Docker 网络向 Caddy 暴露 `maildock:3000`。

#### 2. 一键初始化 `.env.online`（推荐）
运行 `npm run init:online` 即可自动识别域名或公网裸 IP、选择对应 Caddyfile、派生 `scrypt` 盐值密码哈希（留空自动生成 24 位高熵随机密码），并以 `0600` 权限写出 `.env.online`：

```bash
# 交互式引导生成
npm run init:online

# 或命令行参数一键生成（方案 A：域名 + Let's Encrypt 自动 HTTPS）
npm run init:online -- --domain mail.example.com --username admin --email admin@example.com

# 或方案 B：公网裸 IP + Caddy 内置 tls internal 自签名 HTTPS
npm run init:online -- --domain 203.0.113.10 --username admin
```

> 若服务器未预装 Node.js，也可在本地运行 `npm run hash-password` 生成 `scrypt:16384:8:1:...` 哈希后，复制 `.env.online.example` 为 `.env.online` 并手动填写 `CADDYFILE_PATH`（域名用 `./deploy/Caddyfile`，裸 IP 用 `./deploy/Caddyfile.ip`）、`MAILDOCK_DOMAIN`、`CADDY_ACME_EMAIL`、`MAILDOCK_AUTH_USERNAME` 与 `MAILDOCK_AUTH_PASSWORD_HASH`。

#### 3. 拉取预构建镜像并启动在线版服务
`docker-compose.online.yml` 默认直接拉取 **`ghcr.io/popo-ai-devil/maildock:latest`** 多架构预构建镜像（含 SBOM 与 Build Provenance 证明）：

```bash
docker compose --env-file .env.online -f docker-compose.online.yml pull
docker compose --env-file .env.online -f docker-compose.online.yml up -d
# 如需从源码现场构建，可执行：
# docker compose --env-file .env.online -f docker-compose.online.yml up -d --build
```
访问 `https://<你的域名或公网IP>`，系统将自动跳转至登录页；除 `/login`、`/api/health`、`/api/csrf` 与认证接口外，所有页面与 API（含沙箱正文与附件下载）均强制要求有效登录会话。

#### 4. 升级、备份与替换前置反代注意
- **升级服务**：
  ```bash
  git pull
  docker compose --env-file .env.online -f docker-compose.online.yml pull
  docker compose --env-file .env.online -f docker-compose.online.yml up -d
  ```
- **数据与密钥备份**：`maildock_online_data`（SQLite 与附件）与 `maildock_online_keys`（`master.key`、`session.key` 及可选 `auth-override.enc`）分别独立存储，请**同时备份两套卷**以防凭据无法解密。
- **替换前置反向代理注意**：`MAILDOCK_TRUST_PROXY=true` 模式下程序优先采信直接反代追加的 `X-Forwarded-For` 最右一跳并要求 `X-Forwarded-Proto: https`；若在最外层使用 Nginx / Cloudflare / 负载均衡替代内置 Caddy，务必配置其剥离或覆写客户端传入的外部 `X-Real-IP` 并正确追加 `X-Forwarded-For`。

---

## 可选环境变量说明

| 变量名 | 默认值 | 说明 |
| --- | --- | --- |
| `MAILDOCK_IMAGE` | `ghcr.io/popo-ai-devil/maildock:latest` | 覆盖 `docker-compose.yml` / `docker-compose.online.yml` 拉取的镜像版本（例如锁定 `ghcr.io/popo-ai-devil/maildock:v2.1.0`） |
| `MAILDOCK_DEMO` | `0` | 设为 `1` 或 `true` 开启只读演示沙箱模式（自动灌入 3 个中英模拟账号与 16 封示例邮件，对发信、同步、测连、建号与外部 OAuth2 统一返回 `403`） |
| `MAILDOCK_ALLOWED_PRIVATE_MAIL_HOSTS` | 未配置 | 逗号分隔的精确主机名或 IPv4/IPv6 字面量白名单（如 `mail.corp.internal,10.0.0.25`），**仅作用于 IMAP/SMTP 邮件连接**以安全对接局域网或企业内网自建邮局；严格拒绝通配符（`*`/`?`）、CIDR（`/`）、混淆 IP 与云元数据地址（`169.254.169.254`），绝不放宽 HTTP Webhook 或远程图片校验 |
| `MAILDOCK_STORAGE_QUOTA_GB` | `20` | 存储配额上限（单位 GB，需为正有限数值），超过 `90%` 时自动触发可重拉 IMAP 附件缓存 LRU 淘汰 |
| `MAILDOCK_FINANCE_TRACKER_URL` | 未配置 | 可选宿主机 `finance-tracker` 导入地址（仅允许 `http://127.0.0.1:<port>/...` 或通过 SSRF 校验的公网 `https://`） |
| `MAILDOCK_GOOGLE_CLIENT_ID` / `MAILDOCK_GOOGLE_CLIENT_SECRET` | 未配置 | 可选 Gmail OAuth2 客户端凭据（回调地址 `<origin>/api/oauth/gmail/callback`） |
| `MAILDOCK_MICROSOFT_CLIENT_ID` / `MAILDOCK_MICROSOFT_CLIENT_SECRET` | 未配置 | 可选 Outlook OAuth2 客户端凭据（回调地址 `<origin>/api/oauth/outlook/callback`） |

---

## 安全架构亮点

安全模型与漏洞私密上报指引详见 **[SECURITY.md](SECURITY.md)**：

- **Fail-Closed 启动与请求门禁**：`online` 模式下若缺失 `https://` `MAILDOCK_PUBLIC_ORIGIN`、用户名、合法密码/`scrypt` 哈希或密钥路径未隔离，启动直接失败退出（`exit 1`）并拒绝请求（`503`），绝不降级为免登录。
- **凭据加密与物理密钥隔离**：邮箱授权码与 OAuth2 令牌采用 `AES-256-GCM` + 账号上下文 AAD 加密；启动时通过 `realpathSync` 强制断言 `master.key` / `session.key`（`0600`）绝不位于 `MAILDOCK_DATA_DIR` 内部。
- **安全中心、2FA 与会话审计**：单用户 `scrypt` 认证、IP + 账号双桶 `429` 防爆破（15 分钟 5 次失败）、HMAC-SHA256 落库会话（7 天绝对 / 24 小时空闲过期、登出即吊销）、离线生成 SVG 二维码的 RFC 6238 TOTP 两步验证 + 8 组一次性恢复码、在线改密、活跃设备强制踢出与最近 50 条安全审计日志。
- **正文沙箱与附件纵深防御**：`sanitize-html` + `<iframe sandbox>` + 严格 CSP（`script-src 'none'`）、默认拦截远程追踪图片、附件扩展名白名单 + 双扩展名拦截 + 文件头魔数校验。
- **SSRF、CSRF 与最小权限容器**：IMAP/SMTP 连接前解析并固定 IP 阻断回环、RFC1918 私网、云元数据（`169.254.169.254`）与混淆 IP；全变更接口校验同源与双提交 HMAC CSRF；过滤规则内置 ReDoS 静态检查；Docker 容器采用非 root 只读文件系统、`cap_drop: [ALL]` 与 `no-new-privileges:true`。

---

## 全局效率快捷键

在非输入框焦点下按 `?` 可随时呼出快捷键速查面板：

| 分类 | 快捷键 | 功能说明 |
| --- | --- | --- |
| **导航与视图** | `j` / `k` | 向下 / 向上切换邮件 |
| **导航与视图** | `/` | 聚焦顶部跨账号 FTS5 全局搜索框 |
| **导航与视图** | `0` | 切换至统一收件箱 |
| **导航与视图** | `1`–`9` | 快速筛选第 1–9 个已绑定账号 |
| **邮件处理** | `e` | 归档当前邮件 |
| **邮件处理** | `s` | 切换星标（`\Flagged`） |
| **邮件处理** | `u` | 切换已读 / 未读（`\Seen`） |
| **邮件处理** | `#` | 移至回收站（若已在回收站或草稿箱则彻底删除） |
| **写信与回复** | `c` | 打开写新邮件弹窗 |
| **写信与回复** | `r` | 聚焦底部快捷回复栏（默认锁定原收件账号） |
| **写信与回复** | `⌘ / Ctrl + Enter` | 立即发送邮件 |
| **通用** | `,` | 打开系统设置 |
| **通用** | `?` / `Esc` | 打开或关闭快捷键面板 / 关闭弹窗 |

---

## 已知限制与路线图

### 已知限制
- **单用户架构定位**：当前版本聚焦单用户独立自托管运行场景，暂不提供多租户注册体系或云端账号同步。
- **邮箱服务商鉴权**：Gmail / Outlook 支持配置 OAuth2 `XOAUTH2` 或应用专用密码；其他邮箱服务商需开启 IMAP / SMTP 并使用客户端授权码。
- **本地容器测试**：宿主机若未安装 Docker，无法在本地直接运行容器构建测试，可依托 GitHub Actions CI 中的 Docker 流水线完成验证。

### 路线图（Roadmap）
- **v2.1.0（已发布）**：Apple HIG + Liquid Glass 视觉对齐、8 套主题 WCAG ≥ 4.5:1 对比度校准、Apple Mail 单行极简工具栏与可折叠侧栏、邮件列表真分页与 `Junk` 同步、IMAP 批量单连接复用与 SMTP 发件去重、GHCR 多架构镜像、`npm run init:online`、`MAILDOCK_DEMO=1` 沙箱与双端 2x 正式截图。
- **后续方向**：持续优化多账号会话体验、键盘效率流与社区高频反馈的邮局预设（欢迎通过 [Feature Request](https://github.com/POPO-AI-Devil/maildock/issues/new/choose) 提出建议）。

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

## 文档、贡献与开源协议

- 详细系统架构、接口矩阵与安全设计：[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)
- 版本更新日志：[CHANGELOG.md](CHANGELOG.md)
- 贡献指南：[CONTRIBUTING.md](CONTRIBUTING.md)
- 安全策略与漏洞反馈：[SECURITY.md](SECURITY.md)
- 开源协议：本项目基于 [MIT License](LICENSE) 开源。
