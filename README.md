# Maildock

Maildock 是一个面向本地单用户的多邮箱安全 Web 客户端（首版），支持在一套简洁桌面工作台中统一管理网易 163/126、Gmail、QQ 邮箱、iCloud、Outlook、腾讯/阿里企业邮及自定义 IMAP/SMTP 账号。

## 核心特性

- **多邮箱开箱适配与防撞色体系**：
  - **网易 163 / 126**（翡翠绿徽章）：自动发送 RFC 2971 `IMAP ID`，避免服务端报 `Unsafe Login` 拒绝 `SELECT`；支持 modified UTF-7 中文文件夹映射（`已发送`、`已删除`、`草稿箱`、`垃圾邮件`）及 `GBK / GB18030` 编码邮件头与正文解析。
  - **Gmail**（珊瑚红徽章）：支持应用专用密码、精确映射 `[Gmail]/Sent Mail`、`[Gmail]/Trash`、`[Gmail]/Drafts`、`[Gmail]/Starred`、`[Gmail]/All Mail`，避免与 `All Mail` 重复索引，并遵循 Gmail 归档语义（移除 Inbox 标签并保留于 All Mail）。
  - **QQ 邮箱**（晴空蓝徽章）：内置 16 位授权码指引，精确映射 `Sent Messages`、`Deleted Messages`、`Drafts`、`Junk`。
  - 支持 iCloud、Outlook、腾讯企业邮、阿里企业邮及自定义服务器，并可自定义账号徽章颜色。
- **中文跨账号全文检索**：基于 SQLite + Drizzle ORM + FTS5（`messages_fts`），采用 CJK 二元组与单字混合分词策略与 `bm25` 排序，支持跨账号、单账号、混合中英文及附件名称检索，并转义输入防止 FTS5 语法注入。
- **增量同步与断线重试**：基于 `IMAPFlow`，支持 `UIDVALIDITY` 变更自动重建、增量 `UID` 拉取、近期旗标同步、单账号防并发锁及针对临时网络异常的指数退避重试。
- **发信、回复与本地草稿**：基于 `Nodemailer` SMTP 授权码收发，支持 `In-Reply-To` / `References` 线程回复、自动锁定原收件账号防发错邮箱、抄送/密送、定时自动保存本地草稿与附件安全上传。
- **方案 A 双主题桌面三栏界面**：默认极简纸感浅色 + 内置一键护眼石墨深色切换（`localStorage` 持久化），支持效率键盘流（`j/k`、`/`、`c`、`r`、`e`、`s`、`u`、`#`、`0/1/2/3`、`?`、`⌘+Enter`）。

## 安全架构设计

1. **仅本机访问与请求隔离**：
   - 本地开发默认绑定 `127.0.0.1`，Docker Compose 仅映射宿主机 `127.0.0.1:3000:3000`。
   - 中间件（`src/proxy.ts`）与 API 守卫校验 `Host`、`X-Forwarded-Host`、`X-Forwarded-For`（拒绝非 `localhost` / `127.0.0.1` / `[::1]` 代理或 DNS 重绑定请求）。
2. **凭据加密与密钥数据隔离**：
   - 使用 `AES-256-GCM` 加密保存各账号授权码，并绑定账号上下文 AAD（`maildock:v1:account:<id>:secret`），防止密文跨账号移植。
   - 强制校验密钥文件路径（`MAILDOCK_KEY_FILE`，默认 `./secrets/master.key` 或容器 `/var/lib/maildock/keys/master.key`）不得位于数据目录（`MAILDOCK_DATA_DIR`）内部或共用目录；自动初始化密钥文件权限 `0600`。
3. **CSRF 防护**：
   - 所有变更接口校验 `Sec-Fetch-Site`、`Origin`/`Referer` 同源性，并要求双重提交 HMAC 令牌（`HttpOnly SameSite=Strict` Cookie + `X-Maildock-CSRF` 请求头）。
4. **SSRF 防护与 DNS 固定**：
   - 严格拦截回环、RFC1918 私网、链路本地与云元数据 IP（`169.254.169.254`）、CGNAT、IPv6 ULA/映射地址、八进制/十六进制混淆 IP 与敏感非邮件端口；连接前解析并固定 IP，防止 DNS 重绑定。
   - 仅当测试显式开启 `MAILDOCK_ALLOW_LOCAL_MOCK_MAIL=1` 时放行本机回环模拟服务器，但仍持续拦截云元数据与私网地址。
5. **邮件 XSS 消毒、沙箱与默认阻止远程资源**：
   - 服务端使用 `sanitize-html` 移除脚本、危险元素、`on*` 事件、危险 URI 及 CSS `url(...)` 追踪。
   - 默认拦截所有远程图片与外部资源并显示隐私提示条，仅在用户主动点击单封「加载此封图片」时加载公网图片（仍持续阻止内网 SSRF URL）。
   - HTML 正文在 `<iframe sandbox="allow-popups allow-popups-to-escape-sandbox">` + 严格 CSP（`script-src 'none'; connect-src 'none'; object-src 'none'`）中隔离渲染。
6. **附件类型与大小限制**：
   - 限制单文件 `≤ 10MB`、单封总计 `≤ 25MB`、最多 `10` 个附件。
   - 采用白名单与高危后缀黑名单（拦截 `.exe/.bat/.js/.html/.svg` 等与双重扩展名）、文件头魔数校验（PDF/PNG/JPEG/GIF/WEBP 与 PE/ELF 检测），下载响应强制 `Content-Disposition: attachment` 与 `X-Content-Type-Options: nosniff`。
7. **敏感信息不入日志或仓库**：
   - 关闭 IMAPFlow / Nodemailer 原始调试日志，日志器统一对密码、授权码、密文、Token 做脱敏。

## 快速开始

### 本地开发

要求 Node.js 24+ 及系统 C++ 编译工具（用于 `better-sqlite3`）。

```bash
cp .env.example .env
npm install
npm run dev
```

浏览器访问 `http://127.0.0.1:3000`（请勿使用非本机域名访问）。

### Docker Compose 单容器部署（本地单机模式）

```bash
docker compose up -d --build
```

容器内数据卷（`maildock_data`）与密钥卷（`maildock_keys`）完全隔离，服务仅暴露于宿主机 `http://127.0.0.1:3000`。

### 在线版 Docker Compose 部署（自带 Caddy HTTPS + 登录保护）

适用于部署在自有云服务器（例如 `/opt/maildock`）并通过公网 HTTPS 安全访问单用户邮箱工作台（`MAILDOCK_MODE=online`）。支持**方案 A（绑定域名自动申请 Let's Encrypt HTTPS）**与**方案 B（无域名先用服务器公网裸 IP 自签 HTTPS）**，两方案全程均走 HTTPS 加密传输，绝不通过明文 HTTP 传递登录密码或邮箱授权码。

1. **放行防火墙端口**：
   - 放行服务器 `80/tcp`、`443/tcp`、`443/udp` 入站端口。
   - **无需且严禁**将 `3000` 端口暴露到公网；`docker-compose.online.yml` 仅在内部 Docker 网络向 Caddy 暴露 `maildock:3000`。

2. **拉取代码并生成 scrypt 登录密码哈希**：
   ```bash
   cd /opt/maildock
   npm run hash-password
   ```
   按提示输入至少 12 位的强密码，工具会输出形如 `MAILDOCK_AUTH_PASSWORD_HASH=scrypt:16384:8:1:...` 的配置行（不含 `$` 符号，避免 Docker Compose 变量转义问题）。（若服务器未预装 Node，也可在本机执行后复制哈希到服务器 `.env.online`。）

3. **选择部署方案并填写 `.env.online`**：
   ```bash
   cp .env.online.example .env.online
   ```
   - **方案 A：有域名自动申请 Let's Encrypt HTTPS（推荐正式长期使用）**
     - 提前将域名（如 `mail.example.com`）A / AAAA 记录解析到服务器公网 IP。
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
     - 首次在浏览器访问 `https://<公网IP>` 时点击一次「高级 → 继续访问」确认自签名证书即可；后续购买或绑定域名后，只需把 `.env.online` 改回 `CADDYFILE_PATH=./deploy/Caddyfile` 与真实域名/邮箱并重启容器即可自动平滑切换为 Let's Encrypt 正式证书。

4. **启动在线版服务**：
   ```bash
   docker compose --env-file .env.online -f docker-compose.online.yml up -d --build
   ```
   访问 `https://<你的域名或公网IP>`，系统将自动跳转至登录页；除 `/login`、`/api/health`、`/api/csrf` 与认证接口外，所有页面与 API（含邮箱正文沙箱与附件下载）均强制要求有效登录会话。

5. **在线安全机制、自定义反代注意事项与备份升级**：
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

## 测试与质量验证

```bash
npm run typecheck
npm run lint
npm test
npm run build
```

所有测试均在隔离临时目录中执行，并通过本机 TLS 模拟 IMAP 与 `smtp-server` 模拟 SMTP 服务验证协议交互与安全策略，**严禁在测试或仓库中使用真实账号凭据或真实对外发信**。

## 已知限制

- 当前版本聚焦本地单用户单容器运行场景，未实现多用户登录体系或远程云端同步。
- 宿主机若未安装 Docker，无法在本地直接运行容器构建测试，需通过 GitHub Actions CI 中的 Docker 任务完成验证。
- 邮件推送依赖外部服务商开启 IMAP/SMTP 与应用专用授权码（暂不支持 OAuth2 交互式授权流）。

## License

本项目采用 [MIT License](LICENSE) 开源协议。
