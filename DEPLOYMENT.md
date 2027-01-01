# 参禅町 Sanzencho · 生产部署指南

本指南把项目部署为**单台阿里云 ECS、单 Node.js 实例、SQLite 数据库、Caddy HTTPS 反向代理**的生产服务，适用于小规模、受控用户或私人使用。

当前指南按以下目标实例编写：

| 项目 | 值 |
| --- | --- |
| 云服务器 | 阿里云 ECS |
| 操作系统 | Alibaba Cloud Linux 3（RHEL 8 / CentOS 8 兼容，使用 `dnf`、`systemd`、`firewalld`） |
| C/C++ 工具链 | GCC 10、Python 3.8、node-gyp 11.4.1（用于编译 `better-sqlite3`） |
| 地域 | 中国内地（成都） |
| 公网 IPv4 | `47.108.228.238` |
| 站点域名 | `sanzencho.com` |
| HTTPS 地址 | `https://sanzencho.com` |
| 域名 A 记录 | `sanzencho.com` → `47.108.228.238`（已核对，部署前再次确认） |
| SMTP 服务 | 阿里云邮件推送（DirectMail），`smtpdm.aliyun.com:465` |
| SMTP 加密 | `SMTP_SECURE=true`（465 端口 SSL/TLS 直连） |
| SMTP 登录账号 | `no-reply@sanzencho.com` |
| 发件人 | `参禅町 Sanzencho <no-reply@sanzencho.com>` |

说明：

- 站点只使用不带 `www` 的 `sanzencho.com`。以后如需 `www.sanzencho.com`，要另行添加 DNS 记录、Caddy 站点配置和跳转规则。
- **SMTP 密码不写入仓库、文档或模板。** 首次部署时只为服务器 `/etc/sanzencho/sanzencho.env` 的 `SMTP_PASS` 填写真实密码，并保持该文件为 `root:sanzencho`、权限 `640`。
- Alibaba Cloud Linux 3 的 GLIBC 为 **2.32**，而 `better-sqlite3@13.2.0` 自带的 Linux 预编译二进制要求 GLIBC 2.33 / 2.34。因此生产环境不能直接使用该预编译文件，必须在 ECS 上通过 GCC + node-gyp 从源码编译；仓库的首次部署步骤与发布脚本已自动化此过程。
- 该 ECS 位于中国内地。通过域名对外提供网站服务前，必须确认 `sanzencho.com` 已完成 **ICP 备案**并接入阿里云；未完成备案时，80 / 443 上的公网访问可能被拦截。备案不影响先在 ECS 内完成本机部署和健康检查。
- 如果以后更换 ECS 或公网 IP，必须同步更新域名 A 记录，并在 Caddy 启动前确认新地址的 80 / 443 已放行。

不适合直接作为多实例、高可用或大规模公网服务：SQLite 与当前账号/同步设计以单机单实例为前提。需要水平扩展时，应先迁移到 PostgreSQL / MySQL 并重新评估会话、限流、邮件队列与备份方案。

## 部署组成

仓库已经提供以下生产配置：

| 文件 | 用途 |
| --- | --- |
| `deploy/systemd/sanzencho.service` | 运行 Node 服务、故障自动重启与 systemd 沙箱 |
| `deploy/systemd/sanzencho-backup.service` | 执行一次 SQLite 在线备份并校验 |
| `deploy/systemd/sanzencho-backup.timer` | 每日 03:30（系统时区）自动备份，错过可补跑 |
| `deploy/caddy/Caddyfile` | `sanzencho.com` 的 Caddy 自动 HTTPS 与反向代理配置 |
| `deploy/env/production.env.example` | 已按 `sanzencho.com` 与阿里云邮件推送预填的生产环境模板 |
| `deploy/scripts/deploy.sh` | 后续版本发布：拉取标签、备份、迁移、切换、健康检查 |
| `deploy/scripts/build-native.sh` | 在目标 ECS 上编译并验证 `better-sqlite3` 原生模块 |
| `scripts/bootstrap-admin.mjs` | 空数据库首次创建超级管理员 |
| `scripts/backup.mjs` | 基于 better-sqlite3 在线备份 API 的备份工具 |

部署使用以下固定路径；如修改，需要同步修改 systemd、Caddy 与脚本参数：

| 路径 | 内容 |
| --- | --- |
| `/opt/sanzencho/releases/<时间>-<标签>` | 每个版本的独立代码目录 |
| `/opt/sanzencho/current` | 指向当前 release 的软链接 |
| `/var/lib/sanzencho/sanzencho.db` | 生产 SQLite 数据库 |
| `/var/backups/sanzencho/` | 本地备份目录 |
| `/etc/sanzencho/sanzencho.env` | 生产环境变量与 SMTP 凭据 |
| `/etc/systemd/system/sanzencho*.service` | 服务与备份单元 |
| `/etc/caddy/Caddyfile` | Caddy 配置 |

**绝不要把本地开发数据库（`data/sanzencho.db`）或本地 `.env` 复制到生产。** 本地数据库包含测试账号与已知密码；生产数据库必须从空库开始，并只通过初始化命令创建首个超级管理员。

## 一、首次部署前准备

### 1. 域名、备案与邮件准备

1. **确认域名解析**：`sanzencho.com` 的 A 记录当前已指向 `47.108.228.238`。在服务器上复核：

   ```bash
   getent ahostsv4 sanzencho.com
   ```

   输出应包含 `47.108.228.238`。不要保留指向旧服务器或占位地址的 AAAA 记录；没有 IPv6 时不要把 AAAA 指向 ECS。以后更换公网 IP 时，先更新 A 记录，再部署或重启 Caddy。

2. **确认 ICP 备案**：该 ECS 位于中国内地（成都）。在通过 `sanzencho.com` 对外提供网站服务前，必须确认域名已完成 ICP 备案并接入阿里云。备案完成前，先完成本机部署与验收，不要把 80 / 443 公网访问当作可用上线。

3. **配置阿里云邮件推送（DirectMail）**：
   - 在邮件推送控制台确认发信域名 `sanzencho.com` 已验证，并按控制台给出的记录配置 SPF、DKIM；建议同时配置 DMARC。
   - 确认发信地址 `no-reply@sanzencho.com` 可用，SMTP 登录账号与发件地址保持一致。
   - 确认 ECS 可出网访问 `smtpdm.aliyun.com` 的 TCP 465 端口。
   - 准备该账号的 SMTP 密码，只写入服务器上的 `/etc/sanzencho/sanzencho.env`。`SMTP_SECURE=true` 对应 465 端口的 SSL/TLS 直连。

4. **准备管理员邮箱**：用一个真实、可长期管理的邮箱初始化超级管理员。该邮箱会直接标记为已验证，初始化命令不会向它发送验证邮件。

### 2. 安装 Node.js 22 与 Caddy

Alibaba Cloud Linux 3 使用 `dnf`。先安装基础工具、Node.js 22、Caddy 2，以及编译 `better-sqlite3` 所需的 GCC / Python / node-gyp：

```bash
sudo dnf makecache
sudo dnf update -y
sudo dnf install -y git curl tar ca-certificates dnf-plugins-core
sudo dnf install -y gcc-c++ make python38

# Node.js 22（NodeSource RPM 仓库）
curl -fsSL https://rpm.nodesource.com/setup_22.x -o /tmp/nodesource_setup.sh
sudo bash /tmp/nodesource_setup.sh
sudo dnf install -y nodejs
rm -f /tmp/nodesource_setup.sh

# Caddy 2（Caddy 官方 COPR，面向 RHEL / CentOS 8 兼容系统）
sudo dnf copr enable -y @caddy/caddy
sudo dnf install -y caddy

# better-sqlite3 本地编译工具
sudo /usr/bin/npm install --global node-gyp@11.4.1
```

安装后确认：

```bash
/usr/bin/node --version                         # 应显示 v22.x
/usr/bin/npm --version
/usr/bin/node /usr/bin/node-gyp --version       # 应显示 node-gyp 版本
/usr/bin/python3.8 --version
g++ --version
git --version
curl --version
caddy version
rpm -q caddy
```

**不要使用 nvm 安装的 `/root/.nvm/...` Node/npm 来运行服务或发布脚本。** 即使 root 交互 shell 中的 `command -v node` 因 nvm 排在前面而显示 nvm 路径，也请以 `/usr/bin/node -v` 和 `/usr/bin/npm -v` 为准。systemd 单元固定使用 `/usr/bin/node`，`deploy.sh` 默认优先使用 `/usr/bin/node` 与 `/usr/bin/npm`；`/root/.nvm` 目录通常无法被 `sanzencho` 服务用户访问。如果不使用 nvm，也可以忽略这套路径差异。

`better-sqlite3@13.2.0` 的 Linux 预编译文件要求 GLIBC 2.33 / 2.34，而 Alibaba Cloud Linux 3 提供 GLIBC 2.32。构建步骤会用这里的 GCC、Python 3.8 与 node-gyp 在本机重新编译；node-gyp 首次构建会下载匹配 `/usr/bin/node` 版本的头文件，ECS 需能访问 `nodejs.org`。

> 如果 `dnf copr enable @caddy/caddy` 因该镜像的仓库映射而失败，可改用 Caddy [官方 Linux 静态二进制](https://caddyserver.com/docs/install#static-binaries) 安装到 `/usr/local/bin/caddy` 并按官方说明创建 `caddy` systemd 服务，或启用 EPEL 后安装其 `caddy` 包（版本可能较旧）。下方命令仍以 Caddy 已作为 `caddy` 服务安装为前提。参考 [NodeSource 安装说明](https://github.com/nodesource/distributions) 与 [Caddy 安装说明](https://caddyserver.com/docs/install#fedora-redhat-centos)。

### 3. 创建系统用户与目录

```bash
sudo useradd --system --user-group \
  --home-dir /var/lib/sanzencho --no-create-home \
  --shell /usr/sbin/nologin sanzencho

sudo install -d -o root -g root -m 755 /opt/sanzencho /opt/sanzencho/releases
sudo install -d -o sanzencho -g sanzencho -m 750 /var/lib/sanzencho
sudo install -d -o root -g sanzencho -m 750 /etc/sanzencho
sudo install -d -o sanzencho -g sanzencho -m 700 /var/backups/sanzencho
```

如果 `sanzencho` 用户已存在，`useradd` 报错可忽略，继续执行后面的目录命令。

### 4. 安全组、firewalld 与 SELinux

阿里云 **ECS 安全组**是第一层防火墙，必须先在控制台添加入方向规则：

| 方向 | 协议 / 端口 | 授权对象 | 用途 |
| --- | --- | --- | --- |
| 入方向 | TCP 22 | 尽量限制为你的管理 IP | SSH 管理 |
| 入方向 | TCP 80 | `0.0.0.0/0` | Caddy 申请 ACME 证书（HTTP-01）与 HTTP → HTTPS 跳转 |
| 入方向 | TCP 443 | `0.0.0.0/0` | HTTPS 对外服务 |

不要开放 5173（Node 只监听 `127.0.0.1`）。安全组的最小权限规则不能省略；如果只依赖安全组，务必确认没有多余的宽泛入方向规则。

Alibaba Cloud Linux 3 的 `firewalld` 可能未运行。先检查：

```bash
sudo firewall-cmd --state
```

如果显示 `running`，持久放行 SSH、HTTP 与 HTTPS：

```bash
sudo firewall-cmd --permanent --add-service=ssh
sudo firewall-cmd --permanent --add-service=http
sudo firewall-cmd --permanent --add-service=https
sudo firewall-cmd --reload
sudo firewall-cmd --list-all
```

如果提示 `not running` 或 `command not found`，主机防火墙当前没有生效，安全组就是当前边界。建议在确认当前 SSH 端口已放行后启用它：

```bash
sudo dnf install -y firewalld
sudo systemctl enable --now firewalld
sudo firewall-cmd --permanent --add-service=ssh
sudo firewall-cmd --permanent --add-service=http
sudo firewall-cmd --permanent --add-service=https
sudo firewall-cmd --reload
sudo firewall-cmd --list-all
```

不要在未确认 SSH 规则前启用防火墙或更改默认区域，以免失去远程连接。

查看 SELinux：

```bash
getenforce
```

本部署不要求关闭 SELinux。若为 `Enforcing` 且 Caddy 无法连接 `127.0.0.1:5173`，先查看 `sudo ausearch -m avc -ts recent` 与 `journalctl -u caddy`，再设置针对性的策略；不要直接把整台服务器切换为 Permissive。

## 二、获取首个 release

下面的示例使用当前功能的发布标签 `v1.2.1`。如果仓库最新标签不同，请替换变量中的标签。

```bash
RELEASE_TAG="v1.2.1"
RELEASE="$(date -u +%Y%m%dT%H%M%SZ)-${RELEASE_TAG}"

sudo git clone --depth 1 --branch "$RELEASE_TAG" \
  https://github.com/Rimeow/Sanzencho.git \
  "/opt/sanzencho/releases/$RELEASE"

sudo chown -R sanzencho:sanzencho "/opt/sanzencho/releases/$RELEASE"
sudo install -d -o sanzencho -g sanzencho -m 700 /tmp/sanzencho-npm-cache
sudo -u sanzencho env HOME=/tmp/sanzencho-npm-cache PATH=/usr/bin:/bin \
  npm_config_cache=/tmp/sanzencho-npm-cache \
  npm_config_ignore_scripts=true \
  bash -c "cd '/opt/sanzencho/releases/$RELEASE' && /usr/bin/npm ci --omit=dev"
sudo rm -rf /tmp/sanzencho-npm-cache

sudo chown -R root:root "/opt/sanzencho/releases/$RELEASE"
sudo bash "/opt/sanzencho/releases/$RELEASE/deploy/scripts/build-native.sh" \
  "/opt/sanzencho/releases/$RELEASE"
sudo ln -sfn "/opt/sanzencho/releases/$RELEASE" /opt/sanzencho/current
```

说明：

- 代码目录安装后归 root 所有、服务用户只读，Node 进程不能修改自己的代码。
- `.npmrc` 默认关闭安装脚本；`npm_config_ignore_scripts=true` 是额外保护。`npm ci` 之后必须执行 `build-native.sh`，用当前 ECS 的 GCC 10 / Python 3.8 / node-gyp 重新编译 `better-sqlite3`。
- 该编译步骤会生成 `node_modules/better-sqlite3/build/Release/better_sqlite3.node`；`better-sqlite3` 的加载器优先使用这个本地构建，因此不会再加载要求 GLIBC 2.33 / 2.34 的随包预编译文件。脚本会自动做一次 `:memory:` 数据库加载验证。
- 不要把本地平台（例如 Windows）构建出的 `.node` 文件复制到 ECS，也不要跳过原生编译步骤。
- 发布必须使用明确标签，不要在生产服务器用 `git pull` 覆盖当前目录。
- 不要把本地 `node_modules`、`data/`、`.env` 上传到服务器；服务器用 `npm ci --omit=dev` 自己安装依赖。

## 三、配置环境、systemd 与 Caddy

### 1. 编写生产环境文件

```bash
sudo install -m 640 -o root -g sanzencho \
  /opt/sanzencho/current/deploy/env/production.env.example \
  /etc/sanzencho/sanzencho.env
sudo install -d -o root -g root -m 755 /etc/caddy
sudo install -m 644 -o root -g root \
  /opt/sanzencho/current/deploy/caddy/Caddyfile \
  /etc/caddy/Caddyfile
sudo editor /etc/sanzencho/sanzencho.env
sudo chown root:sanzencho /etc/sanzencho/sanzencho.env
sudo chmod 640 /etc/sanzencho/sanzencho.env
```

模板已经按这台实例预填以下值，安装后需要填写真实的 `SMTP_PASS` 并复核：

- `APP_BASE_URL=https://sanzencho.com`
- `APP_ORIGIN=https://sanzencho.com`
- `DATA_DIR=/var/lib/sanzencho`
- `DATABASE_PATH=/var/lib/sanzencho/sanzencho.db`
- `BACKUP_DIR=/var/backups/sanzencho`
- `SMTP_HOST=smtpdm.aliyun.com`
- `SMTP_PORT=465`
- `SMTP_SECURE=true`
- `SMTP_USER=no-reply@sanzencho.com`
- `MAIL_FROM="参禅町 Sanzencho <no-reply@sanzencho.com>"`
- `SMTP_PASS`：填写 `no-reply@sanzencho.com` 对应的阿里云邮件推送 SMTP 密码。该值只保存在服务器的环境文件中，不提交到 Git，也不写入 shell 历史或命令参数。如果密码包含 `#`、空格等字符，请用双引号包裹。

`/etc/caddy/Caddyfile` 已固定使用 `sanzencho.com` 并反代到 `127.0.0.1:5173`。只有当应用端口被修改时，才需要同步修改 `reverse_proxy` 并在发布时设置 `SANZENCHO_HEALTH_URL`。环境文件需要同时兼容 systemd 与 Node 的 `--env-file` 解析；编辑后已通过上面的 `chown` / `chmod` 恢复权限，可用 `sudo stat -c '%a %U:%G %n' /etc/sanzencho/sanzencho.env` 确认是 `640 root:sanzencho`。

以下生产环境设置必须保留：

- `NODE_ENV=production`
- `HOST=127.0.0.1`
- `DATA_DIR=/var/lib/sanzencho`
- `DATABASE_PATH=/var/lib/sanzencho/sanzencho.db`
- `BACKUP_DIR=/var/backups/sanzencho`
- `TRUST_PROXY=1`（单层 Caddy 时）
- `AUTH_RATE_LIMIT_DISABLED=false`
- `DEV_MAILBOX=false`

可以用不打印密码的方式核对关键项：

```bash
sudo grep -E '^(NODE_ENV|HOST|PORT|APP_BASE_URL|APP_ORIGIN|SMTP_HOST|SMTP_PORT|SMTP_SECURE|SMTP_USER|MAIL_FROM|TRUST_PROXY|AUTH_RATE_LIMIT_DISABLED|DEV_MAILBOX)=' \
  /etc/sanzencho/sanzencho.env
```

生产环境缺少 `SMTP_HOST` 时，Node 服务会拒绝启动。不要把 `SMTP_PASS` 的值复制到文档、工单、提交记录或命令行参数中。

### 2. 安装 systemd 单元

```bash
sudo install -m 644 /opt/sanzencho/current/deploy/systemd/sanzencho.service /etc/systemd/system/
sudo install -m 644 /opt/sanzencho/current/deploy/systemd/sanzencho-backup.service /etc/systemd/system/
sudo install -m 644 /opt/sanzencho/current/deploy/systemd/sanzencho-backup.timer /etc/systemd/system/
sudo systemctl daemon-reload
```

服务单元使用：

- 专用用户 `sanzencho`；
- 只读代码、只写 `/var/lib/sanzencho`；
- `EnvironmentFile=/etc/sanzencho/sanzencho.env`；
- `UMask=0077`；
- 异常退出自动重启。

## 四、初始化生产数据库

### 1. 执行迁移

```bash
sudo -u sanzencho bash -c 'umask 077; exec /usr/bin/node \
  --env-file=/etc/sanzencho/sanzencho.env \
  /opt/sanzencho/current/scripts/migrate.mjs'
```

输出应包含 `数据库迁移完成，当前结构版本：3` 和正式数据库路径。

### 2. 创建首个超级管理员

```bash
sudo -u sanzencho bash -c 'umask 077; exec /usr/bin/node \
  --env-file=/etc/sanzencho/sanzencho.env \
  /opt/sanzencho/current/scripts/bootstrap-admin.mjs \
  --email admin@example.com --name "站点管理员"'
```

命令会在终端中隐藏输入并要求输入两次密码。密码规则与普通注册一致：8–72 个字符，至少包含一个字母和一个数字。不要把密码写在命令行参数中，也不要使用本地测试账号的密码。

该命令的安全边界：

- 只允许在**没有任何账号**的数据库上执行；已有账号时直接拒绝，不修改任何数据。
- 会直接创建 `email_verified_at` 已设置、角色为 `super_admin` 的账号，不发送验证邮件、不创建会话。
- 账号与 `bootstrap.super_admin` 审计记录在同一事务中写入。
- 不会重复执行或覆盖已创建的管理员。
- 不接受 `--password` 参数，只接受隐藏终端输入或 `--password-stdin`。

初始化完成后应只存在这一个账号。首次公开前不要先开放注册再绕过初始化命令创建管理员。

### 3. 自动化场景的密码输入

不建议在生产终端历史中留下密码。确需无交互初始化时，可通过标准输入传入单行密码：

```bash
printf '%s\n' "$BOOTSTRAP_PASSWORD" | \
  sudo -u sanzencho bash -c 'umask 077; exec /usr/bin/node \
  --env-file=/etc/sanzencho/sanzencho.env \
  /opt/sanzencho/current/scripts/bootstrap-admin.mjs \
  --email admin@example.com --password-stdin'
```

使用后清除 shell 中的密码变量，不要把密码写入脚本或日志。

## 五、启动服务与 HTTPS

先启动 Node，确认本机健康，再开放 Caddy：

```bash
sudo systemctl enable --now sanzencho
sudo systemctl status sanzencho --no-pager
curl -fsS http://127.0.0.1:5173/api/health
```

预期返回 `{"ok":true}`。

检查并启动 Caddy：

```bash
sudo caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile
sudo systemctl enable --now caddy
sudo systemctl reload caddy
sudo systemctl status caddy --no-pager
```

如果 Caddy 原本已在运行，`enable --now` 不会重启它，随后用 `reload` 加载新配置。`sanzencho.com` 的 A 记录已指向 `47.108.228.238`；在安全组已放行 80 / 443 且 ICP 备案可用时，Caddy 会自动申请 HTTPS 证书。

访问 `https://sanzencho.com/`，确认证书有效。`http://sanzencho.com/` 访问应被重定向到 HTTPS，公网健康检查应返回 `{"ok":true}`：

```bash
curl -fsS https://sanzencho.com/api/health
```

如果证书签发失败，优先检查 DNS A 记录、ECS 安全组和 `firewalld` 是否放行 80 / 443、以及 ICP 备案状态，然后查看 Caddy 日志：

```bash
sudo journalctl -u caddy -n 100 --no-pager
```

## 六、启用备份定时器

```bash
sudo systemctl enable --now sanzencho-backup.timer
sudo systemctl start sanzencho-backup.service
sudo systemctl status sanzencho-backup.timer --no-pager
sudo journalctl -u sanzencho-backup.service -n 30 --no-pager
sudo ls -lh /var/backups/sanzencho
```

备份服务使用 `BACKUP_DIR` 指定的目录，执行 `scripts/backup.mjs`，输出完整性检查与外键检查结果。备份脚本本身：

- 只读打开生产数据库，不运行迁移、不修改源库；
- 使用 better-sqlite3 在线备份 API，正确包含 WAL 中已提交的数据；
- 每个备份文件权限为 `600`，文件名包含 UTC 时间与标签；
- 校验失败时删除不可信的备份文件并返回非零退出码。

该定时器只负责生成备份，不自动清理旧文件，也不自动上传异地。请配置异地副本、保留策略和失败告警，见后文。

## 七、首次上线验收

以下项目全部通过后，再对外公布地址：

- [ ] `systemctl is-active sanzencho`、`systemctl is-active caddy`、`systemctl is-active sanzencho-backup.timer` 均为 active。
- [ ] 本机 `curl -fsS http://127.0.0.1:5173/api/health` 返回 `{"ok":true}`，公网 `https://sanzencho.com/api/health` 同样返回 `ok`。
- [ ] `sanzencho.com` 的 A 记录指向 `47.108.228.238`，且该 ECS 的 ICP 备案已确认可用。
- [ ] 浏览器访问 `https://sanzencho.com/`，证书有效，HTTP 自动跳转 HTTPS。
- [ ] 用初始化的超级管理员登录，打开管理工具，能看到唯一账号与初始化审计记录。
- [ ] 登录后浏览器的会话 Cookie 带 `Secure`、`HttpOnly`、`SameSite=Lax`。
- [ ] 使用真实邮箱注册，能通过 `smtpdm.aliyun.com:465`（SSL/TLS）收到验证邮件；验证后能登录。
- [ ] 忘记密码能收到邮件，重置后旧密码失效，旧会话被撤销。
- [ ] 登录后用两台设备或两个浏览器验证云端数据同步与个性设置同步。
- [ ] `GET https://sanzencho.com/api/dev/outbox` 返回 404。
- [ ] `sudo -u sanzencho ... backup.mjs --label manual` 能生成并校验一份备份；尝试恢复到临时目录验证可用。
- [ ] 从公网无法直接访问 5173；阿里云安全组只开放 SSH / 80 / 443，若启用 `firewalld` 其规则与安全组一致。
- [ ] 确认生产数据库中没有本地测试账号，也没有把本地 `data/` 复制上来。
- [ ] Caddy 与 Node 访问日志中没有暴露 `.env`、数据库或认证令牌。
- [ ] 阿里云邮件推送控制台中的发信域名、发信地址验证通过，SPF / DKIM（以及建议的 DMARC）已生效。

SMTP 的真实投递、重置链接和 Cookie 只能在正式域名与正式邮件服务下完成最终验证；本地测试通过不等于这些项目已经完成。

### 常见错误：GLIBC_2.33 / GLIBC_2.34 not found

如果日志出现：

```text
/lib64/libc.so.6: version `GLIBC_2.33' not found
```

原因是部署到了 `better-sqlite3@13.2.0` 自带的预编译二进制，而 Alibaba Cloud Linux 3 的 GLIBC 2.32 不满足要求。`npm ci` 后没有执行本地编译，或编译失败后仍继续使用该 release，都会触发此错误。

- 使用 `v1.0.2` 或更新版本时，每个 release 都应包含 `deploy/scripts/build-native.sh`。在已执行 `npm ci` 的 release 上重新编译：

  ```bash
  sudo bash /opt/sanzencho/current/deploy/scripts/build-native.sh /opt/sanzencho/current
  ls -l /opt/sanzencho/current/node_modules/better-sqlite3/build/Release/better_sqlite3.node
  ```

  编译脚本会验证 `:memory:` 数据库可以加载；成功后重新执行迁移和初始化命令。

- 如果 `/opt/sanzencho/current/deploy/scripts/build-native.sh` 不存在，说明当前仍是 `v1.0.1` 或更早版本。请按「获取首个 release」使用 `v1.0.2` 重新准备 release 并更新 `current` 软链接，再继续初始化和启动；不要使用旧版本发布脚本更新到新版本。
- 如果提示缺少编译工具或 node-gyp，按「安装 Node.js 22 与 Caddy」补齐 `gcc-c++`、`make`、`python38` 与 `node-gyp@11.4.1`，然后重试。

不要通过替换 `/lib64`、升级或混用系统 glibc、修改 `/etc/ld.so.conf`、使用 nvm Node 或强行指向其它平台二进制来解决该问题；这些做法会破坏系统运行库或 Node ABI 的一致性。

## 八、后续更新

### 1. 发布前

1. 在开发机完成修改并运行：

   ```bash
   npm test
   npm audit --omit=dev --audit-level=high
   ```

2. 提交到 `main` 并等待 GitHub Actions 通过。
3. 为该提交打版本标签并推送：

   ```bash
   git tag -a v1.2.1 -m "Sanzencho v1.2.1"
   git push origin v1.2.1
   ```

当前 CI 工作流由 `main` 推送与 Pull Request 触发；打标签前要确认该提交本身已经在 CI 中通过。

### 2. 在服务器上发布

```bash
sudo bash /opt/sanzencho/current/deploy/scripts/deploy.sh v1.2.1
```

脚本会按顺序执行：

1. 验证当前服务健康、参数与目录，并检查 Node、npm、node-gyp、Python 3.8 与 GCC/G++/make；
2. 把指定标签克隆到新的 release 目录；
3. 以服务用户安装生产依赖，并保持 npm 安装脚本禁用；
4. 将代码目录设为 root 只读所有，并用新 release 中的 `build-native.sh` 编译 `better-sqlite3`；
5. 停止 systemd 服务；
6. 生成部署前备份并校验；
7. 运行数据库迁移；
8. 原子切换 `current` 软链接；
9. 启动服务并轮询 `http://127.0.0.1:5173/api/health` 约 20 秒；
10. 成功时打印版本、上一版本、备份文件与数据库结构版本。

原生模块编译发生在新 release 目录中，并且在停止旧服务之前完成；编译失败不会影响正在运行的当前版本。发布服务器必须已按「安装 Node.js 22 与 Caddy」安装 `gcc-c++`、`make`、`python38` 与 `node-gyp@11.4.1`，否则 `deploy.sh` 会在预检阶段停止。

**更新期间服务会短暂停止。** 对当前规模，这比让旧进程继续访问可能已迁移的数据库更安全。脚本在备份或迁移失败时不会切换版本；服务原本在运行则尝试恢复旧服务。

如果在服务启动或健康检查阶段失败：

- 本次没有新增数据库迁移（结构版本未变）时，脚本会停止新服务、切回上一版本并尝试启动；
- 数据库结构版本已增加时，脚本不会让旧版本直接读取新数据库，也不会自动恢复数据库，而是停止服务并打印部署前备份路径与上一版本目录，等待按「回滚」操作恢复。

如果修改了应用的 `PORT`，或使用不同的内部健康检查地址，发布前必须指定：

```bash
sudo env SANZENCHO_HEALTH_URL=http://127.0.0.1:5174/api/health \
  bash /opt/sanzencho/current/deploy/scripts/deploy.sh v1.2.1
```

脚本使用 `https://github.com/Rimeow/Sanzencho.git`。如果仓库改为私有，需为 root 配置部署密钥，并通过 `SANZENCHO_REPO_URL` 指向可拉取的地址。

### 3. 更新后

- 查看脚本输出的备份路径与数据库结构版本。
- 用 `journalctl -u sanzencho -n 100 --no-pager` 检查启动日志。
- 手工验证登录、云端同步、管理工具、验证/重置邮件。
- 确认服务与备份均正常后再结束维护窗口。
- 上一次发布目录与部署前备份先保留，确认稳定后再按保留策略清理。

前端无构建步骤；静态资源现在使用分级浏览器缓存：HTML 每次协商（`no-cache`），CSS / JS 通过 ETag 与 Last-Modified 在未变化时返回 304，图片使用 7 天缓存并带 `stale-while-revalidate`。发布后浏览器刷新仍会拿到新的入口与代码，后端更新仍需切换版本并重启服务，统一使用部署脚本即可。

## 九、回滚

数据库迁移只向前、没有 down migration。回滚前先确认本次部署是否改变了数据库结构：

- **代码回滚且数据库结构未变**：只切回旧 release。
- **数据库结构已升级**：必须停止服务，切回旧 release，并恢复部署前备份。恢复备份会丢失备份时间点之后写入的数据；部署脚本在健康检查失败后会及时停止服务，但回滚前仍应确认是否有新数据需要保留。

### 1. 只回滚代码

```bash
sudo systemctl stop sanzencho
sudo ln -sfn /opt/sanzencho/releases/<上一版本目录> /opt/sanzencho/.current-rollback
sudo mv -Tf /opt/sanzencho/.current-rollback /opt/sanzencho/current
sudo systemctl start sanzencho
curl -fsS http://127.0.0.1:5173/api/health
```

### 2. 回滚代码并恢复数据库

先确认备份文件存在，并知道要恢复的上一版本目录：

```bash
sudo systemctl stop sanzencho

Q="/var/lib/sanzencho/rollback-$(date -u +%Y%m%dT%H%M%SZ)"
sudo install -d -o sanzencho -g sanzencho -m 700 "$Q"
sudo mv /var/lib/sanzencho/sanzencho.db* "$Q"/

sudo install -o sanzencho -g sanzencho -m 600 \
  /var/backups/sanzencho/<部署前备份文件>.db \
  /var/lib/sanzencho/sanzencho.db

sudo ln -sfn /opt/sanzencho/releases/<上一版本目录> /opt/sanzencho/.current-rollback
sudo mv -Tf /opt/sanzencho/.current-rollback /opt/sanzencho/current

sudo systemctl start sanzencho
curl -fsS http://127.0.0.1:5173/api/health
```

说明：

- 把原数据库与残留的 `-wal` / `-shm` 一起移入隔离目录，避免旧 WAL 与新恢复的主文件混用；确认恢复成功前不要删除隔离目录。
- 恢复后执行 `PRAGMA integrity_check`，或以脚本备份输出的完整性结果为准。
- 重新验证超级管理员登录、用户数据、会话、管理工具与同步。
- 如果恢复后的旧版本仍无法启动，查看 `journalctl -u sanzencho -n 100 --no-pager`，不要反复覆盖隔离目录中的原始数据库。

恢复成功后，如需保留隔离目录中的原数据库作取证，可将其移出 `/var/lib/sanzencho` 并限制访问；确认不再需要后再删除。

## 十、备份、恢复与监控

### 1. 手动备份

```bash
sudo -u sanzencho bash -c 'umask 077; exec /usr/bin/node \
  --env-file=/etc/sanzencho/sanzencho.env \
  /opt/sanzencho/current/scripts/backup.mjs --label manual'
```

本地默认目录为 `/var/backups/sanzencho`。也可以用 `--output-dir` 指定其他目录。备份输出会打印精确文件路径与结构版本。

### 2. 异地与保留

- 至少保留一份异地加密副本（例如使用 restic / rclone / 云对象存储）。
- 建议至少保留 14 份每日备份与 8 份每周备份，再按实际规模调整。
- 将“最新备份过旧”“备份任务失败”“磁盘占用过高”接入告警；备份文件存在不等于可恢复。
- 每月或每季度做一次恢复演练，在独立目录启动临时实例验证登录与数据。
- 清理本地旧备份前，确认异地副本完整且已完成恢复验证。不要在没有验证的情况下让自动清理脚本删除最近可用备份。
- 备份包含用户资料、密码哈希、会话、云端数据与审计，需限制访问并保护异地存储凭据。

### 3. 监控建议

- 使用阿里云云监控站点监控或外部监控（如 Uptime Kuma、Healthchecks.io）每 1–5 分钟请求 `https://sanzencho.com/api/health`，非 200 或超时告警。
- 监控 `systemctl is-active sanzencho`、`systemctl is-active caddy` 与 `systemctl is-active sanzencho-backup.timer`。
- 查看 `journalctl -u sanzencho` 中的启动失败、迁移失败、5xx、邮件发送失败与异常登录。
- 监控磁盘使用率、数据库与 WAL 增长、备份目录占用。
- 监控 HTTPS 证书有效期（Caddy 会自动续期，但外部检查仍必要）。

当前 `/api/health` 是浅层存活检查，不验证数据库可读性、SMTP、磁盘空间或迁移版本；这些依赖日志、备份校验和外部监控补充。邮件发送也没有持久队列，当前请求内最多重试 3 次，SMTP 长时间故障会导致发送失败。

## 十一、安全与维护清单

- 生产只使用 HTTPS，Node 只监听 `127.0.0.1`，不直接开放 5173。
- 阿里云 ECS 安全组是主要网络边界：只保留 SSH、80、443，定期检查是否有宽泛的 0.0.0.0/0 数据库端口或临时规则；如启用 `firewalld`，同步核对规则。
- 不向公网暴露 `.env`、`data/`、数据库、备份、控制台日志或开发接口。
- 生产保持 `DEV_MAILBOX=false`、`AUTH_RATE_LIMIT_DISABLED=false`，并验证反向代理后的客户端 IP。
- `SMTP_PASS` 只保存在 `/etc/sanzencho/sanzencho.env`（`root:sanzencho`，`640`）；不要把真实值写入仓库、工单、聊天记录或命令历史。本部署不需要阿里云 AccessKey，不要额外创建或放到 ECS 上。
- 设置强超级管理员密码并妥善保管；初始化命令不保存明文密码，也无法替代密码管理。
- 使用 SSH 密钥登录，禁止 root 密码登录，定期安装系统与 Node.js 安全更新。
- 定期执行 `npm audit --omit=dev --audit-level=high`，升级依赖后先跑完整测试。
- 定期检查 `journalctl`、备份任务与磁盘空间，按要求完成恢复演练。
- 管理工具中的禁用、角色调整、授权与初始化审计是账号治理依据；不要绕过管理流程直接修改生产数据库。
- 不把本地测试账号、本地 SMTP 配置或开发凭据带入生产；生产只使用 `sanzencho.com` 与 `smtpdm.aliyun.com:465` 的正式配置。

更完整的项目能力与已知限制见根目录 `README.md`。本指南只覆盖当前单实例 SQLite 部署，不代表已经具备高可用、横向扩展或持久邮件队列能力。
