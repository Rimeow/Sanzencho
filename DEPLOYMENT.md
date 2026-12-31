# 参禅町 Sanzencho · 生产部署指南

本指南把项目部署为**单台 Linux 服务器、单 Node.js 实例、SQLite 数据库、Caddy HTTPS 反向代理**的生产服务，适用于小规模、受控用户或私人使用。

不适合直接作为多实例、高可用或大规模公网服务：SQLite 与当前账号/同步设计以单机单实例为前提。需要水平扩展时，应先迁移到 PostgreSQL / MySQL 并重新评估会话、限流、邮件队列与备份方案。

## 部署组成

仓库已经提供以下生产配置：

| 文件 | 用途 |
| --- | --- |
| `deploy/systemd/sanzencho.service` | 运行 Node 服务、故障自动重启与 systemd 沙箱 |
| `deploy/systemd/sanzencho-backup.service` | 执行一次 SQLite 在线备份并校验 |
| `deploy/systemd/sanzencho-backup.timer` | 每日 03:30（系统时区）自动备份，错过可补跑 |
| `deploy/caddy/Caddyfile` | Caddy 自动 HTTPS 与反向代理示例 |
| `deploy/env/production.env.example` | 生产环境变量模板 |
| `deploy/scripts/deploy.sh` | 后续版本发布：拉取标签、备份、迁移、切换、健康检查 |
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

### 1. 外部条件

在服务器上开始之前，先准备好：

- 一个 Linux VPS，推荐 Ubuntu 24.04 LTS 或 Debian 稳定版，至少 1–2 核、1–2 GB 内存。
- 一个域名，A / AAAA 记录指向 VPS。云安全组与系统防火墙只开放 SSH、80、443。
- 一个可用的 SMTP 服务：服务器地址、端口、用户名、密码、已验证的发件地址；建议同时配置 SPF、DKIM、DMARC。
- 一个真实的管理员邮箱，用来初始化超级管理员。该邮箱会直接标记为已验证，不发送初始化验证邮件。
- 安装 Node.js 22（含 npm）、Git、curl、Caddy 2。Node.js 应安装在 `/usr/bin/node`，因为 systemd 单元使用该绝对路径；如路径不同，请修改单元中的 `ExecStart`。

安装方式参考各官方文档：[Node.js 22 LTS 与 npm](https://github.com/nodesource/distributions)（或 Node.js 官方发行包）以及 [Caddy 2 的 Debian / Ubuntu 安装说明](https://caddyserver.com/docs/install#debian-ubuntu-raspbian)。安装后确认：

```bash
node --version   # 应显示 v22.x
npm --version
git --version
curl --version
caddy version
```

> 上表中的发布脚本按 Ubuntu / Debian 环境编写，使用 `systemctl`、`runuser`、`mv -T` 与 `/usr/bin/node`。其他发行版需要对应调整。

### 2. 创建系统用户与目录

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

### 3. 防火墙

确认当前 SSH 端口后再启用防火墙，避免把自己锁在服务器外：

```bash
sudo ufw allow OpenSSH
sudo ufw allow 80/tcp
sudo ufw allow 443/tcp
sudo ufw enable
sudo ufw status
```

不要放行 5173；它只监听 `127.0.0.1`。云厂商安全组也要做同样的限制。

## 二、获取首个 release

下面的示例使用首个发布标签 `v1.0.0`。如果仓库最新标签不同，请替换命令与目录名。

```bash
RELEASE="$(date -u +%Y%m%dT%H%M%SZ)-v1.0.0"

sudo git clone --depth 1 --branch v1.0.0 \
  https://github.com/Rimeow/Sanzencho.git \
  "/opt/sanzencho/releases/$RELEASE"

sudo chown -R sanzencho:sanzencho "/opt/sanzencho/releases/$RELEASE"
sudo install -d -o sanzencho -g sanzencho -m 700 /tmp/sanzencho-npm-cache
sudo -u sanzencho env HOME=/tmp/sanzencho-npm-cache \
  npm_config_cache=/tmp/sanzencho-npm-cache \
  npm_config_ignore_scripts=true \
  bash -c "cd '/opt/sanzencho/releases/$RELEASE' && npm ci --omit=dev"
sudo rm -rf /tmp/sanzencho-npm-cache

sudo chown -R root:root "/opt/sanzencho/releases/$RELEASE"
sudo ln -sfn "/opt/sanzencho/releases/$RELEASE" /opt/sanzencho/current
```

说明：

- 代码目录安装后归 root 所有、服务用户只读，Node 进程不能修改自己的代码。
- `.npmrc` 默认关闭安装脚本；`npm_config_ignore_scripts=true` 是额外保护。`better-sqlite3` 使用随包预编译二进制。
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
sudo editor /etc/caddy/Caddyfile
```

必须把以下占位值替换为实际值：

- `APP_BASE_URL`、`APP_ORIGIN`：实际 `https://` 域名，通常不带末尾斜杠。
- `SMTP_HOST`、`SMTP_PORT`、`SMTP_USER`、`SMTP_PASS`、`MAIL_FROM`：真实 SMTP 凭据。
- Caddy 配置中的 `sanzencho.example.com`：实际域名。
- 如果修改了 `PORT`，还必须同步修改 Caddy 配置中的 `reverse_proxy 127.0.0.1:5173`，并在发布时设置对应的 `SANZENCHO_HEALTH_URL`。
- `MAIL_FROM` 如果包含空格，请保持引号；含 `#`、空格等字符的密码也应加引号。环境文件需同时兼容 systemd 与 Node 的 `--env-file` 解析。

生产环境保留：

- `NODE_ENV=production`
- `HOST=127.0.0.1`
- `DATA_DIR=/var/lib/sanzencho`
- `DATABASE_PATH=/var/lib/sanzencho/sanzencho.db`
- `BACKUP_DIR=/var/backups/sanzencho`
- `TRUST_PROXY=1`（单层 Caddy 时）
- `AUTH_RATE_LIMIT_DISABLED=false`
- `DEV_MAILBOX=false`

生产环境缺少 `SMTP_HOST` 时，Node 服务会拒绝启动。不要把 SMTP 密码提交到 Git，也不要在命令行参数中传递。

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

如果 Caddy 原本已在运行，`enable --now` 不会重启它，随后用 `reload` 加载新配置。实际域名解析生效后，Caddy 会自动申请 HTTPS 证书。

访问 `https://你的域名/`，确认证书有效。`http://` 访问应被重定向到 HTTPS。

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
- [ ] 本机 `curl -fsS http://127.0.0.1:5173/api/health` 返回 `{"ok":true}`，公网 `https://域名/api/health` 同样返回 `ok`。
- [ ] 浏览器访问 HTTPS 地址，证书有效，HTTP 自动跳转 HTTPS。
- [ ] 用初始化的超级管理员登录，打开管理工具，能看到唯一账号与初始化审计记录。
- [ ] 登录后浏览器的会话 Cookie 带 `Secure`、`HttpOnly`、`SameSite=Lax`。
- [ ] 使用真实邮箱注册，能收到验证邮件；验证后能登录。
- [ ] 忘记密码能收到邮件，重置后旧密码失效，旧会话被撤销。
- [ ] 登录后用两台设备或两个浏览器验证云端数据同步与个性设置同步。
- [ ] `GET https://域名/api/dev/outbox` 返回 404。
- [ ] `sudo -u sanzencho ... backup.mjs --label manual` 能生成并校验一份备份；尝试恢复到临时目录验证可用。
- [ ] 从公网无法直接访问 5173；云安全组与 UFW 只开放 SSH / 80 / 443。
- [ ] 确认生产数据库中没有本地测试账号，也没有把本地 `data/` 复制上来。
- [ ] Caddy 与 Node 访问日志中没有暴露 `.env`、数据库或认证令牌。

SMTP 的真实投递、重置链接和 Cookie 只能在正式域名与正式邮件服务下完成最终验证；本地测试通过不等于这些项目已经完成。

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
   git tag -a v1.1.0 -m "Sanzencho v1.1.0"
   git push origin v1.1.0
   ```

当前 CI 工作流由 `main` 推送与 Pull Request 触发；打标签前要确认该提交本身已经在 CI 中通过。

### 2. 在服务器上发布

```bash
sudo bash /opt/sanzencho/current/deploy/scripts/deploy.sh v1.1.0
```

脚本会按顺序执行：

1. 验证当前服务健康、参数与目录；
2. 把指定标签克隆到新的 release 目录；
3. 以服务用户安装生产依赖（禁用 npm 安装脚本）；
4. 停止 systemd 服务，把代码目录设为 root 只读所有；
5. 生成部署前备份并校验；
6. 运行数据库迁移；
7. 原子切换 `current` 软链接；
8. 启动服务并轮询 `http://127.0.0.1:5173/api/health` 约 20 秒；
9. 成功时打印版本、上一版本、备份文件与数据库结构版本。

**更新期间服务会短暂停止。** 对当前规模，这比让旧进程继续访问可能已迁移的数据库更安全。脚本在备份或迁移失败时不会切换版本；服务原本在运行则尝试恢复旧服务。

如果在服务启动或健康检查阶段失败：

- 本次没有新增数据库迁移（结构版本未变）时，脚本会停止新服务、切回上一版本并尝试启动；
- 数据库结构版本已增加时，脚本不会让旧版本直接读取新数据库，也不会自动恢复数据库，而是停止服务并打印部署前备份路径与上一版本目录，等待按「回滚」操作恢复。

如果修改了应用的 `PORT`，或使用不同的内部健康检查地址，发布前必须指定：

```bash
sudo env SANZENCHO_HEALTH_URL=http://127.0.0.1:5174/api/health \
  bash /opt/sanzencho/current/deploy/scripts/deploy.sh v1.1.0
```

脚本使用 `https://github.com/Rimeow/Sanzencho.git`。如果仓库改为私有，需为 root 配置部署密钥，并通过 `SANZENCHO_REPO_URL` 指向可拉取的地址。

### 3. 更新后

- 查看脚本输出的备份路径与数据库结构版本。
- 用 `journalctl -u sanzencho -n 100 --no-pager` 检查启动日志。
- 手工验证登录、云端同步、管理工具、验证/重置邮件。
- 确认服务与备份均正常后再结束维护窗口。
- 上一次发布目录与部署前备份先保留，确认稳定后再按保留策略清理。

前端无构建步骤且当前静态资源使用 `no-store`，浏览器刷新即可拿到新静态文件；但后端代码更新仍须切换版本并重启服务，统一使用部署脚本即可。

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

- 使用外部监控每 1–5 分钟请求 `https://域名/api/health`，非 200 或超时告警。
- 监控 `systemctl is-active sanzencho`、`systemctl is-active caddy` 与 `systemctl is-active sanzencho-backup.timer`。
- 查看 `journalctl -u sanzencho` 中的启动失败、迁移失败、5xx、邮件发送失败与异常登录。
- 监控磁盘使用率、数据库与 WAL 增长、备份目录占用。
- 监控 HTTPS 证书有效期（Caddy 会自动续期，但外部检查仍必要）。

当前 `/api/health` 是浅层存活检查，不验证数据库可读性、SMTP、磁盘空间或迁移版本；这些依赖日志、备份校验和外部监控补充。邮件发送也没有持久队列，当前请求内最多重试 3 次，SMTP 长时间故障会导致发送失败。

## 十一、安全与维护清单

- 生产只使用 HTTPS，Node 只监听 `127.0.0.1`，不直接开放 5173。
- 不向公网暴露 `.env`、`data/`、数据库、备份、控制台日志或开发接口。
- 生产保持 `DEV_MAILBOX=false`、`AUTH_RATE_LIMIT_DISABLED=false`，并验证反向代理后的客户端 IP。
- 设置强超级管理员密码并妥善保管；初始化命令不保存明文密码，也无法替代密码管理。
- 使用 SSH 密钥登录，禁止 root 密码登录，定期安装系统与 Node.js 安全更新。
- 定期执行 `npm audit --omit=dev --audit-level=high`，升级依赖后先跑完整测试。
- 定期检查 `journalctl`、备份任务与磁盘空间，按要求完成恢复演练。
- 管理工具中的禁用、角色调整、授权与初始化审计是账号治理依据；不要绕过管理流程直接修改生产数据库。
- 不把本地测试账号、测试 SMTP、示例域名或开发凭据带入生产。

更完整的项目能力与已知限制见根目录 `README.md`。本指南只覆盖当前单实例 SQLite 部署，不代表已经具备高可用、横向扩展或持久邮件队列能力。
