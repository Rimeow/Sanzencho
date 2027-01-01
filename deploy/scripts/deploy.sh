#!/usr/bin/env bash
# 参禅町 Sanzencho · Linux 发布脚本
# 仅用于已经完成首次部署（存在 current 与 systemd 服务）的服务器。
# 流程：准备 release（含编译原生模块）→ 停止服务 → 部署前备份 → 数据库迁移 → 切换 current → 启动并健康检查。
set -Eeuo pipefail
umask 022

SERVICE_NAME="${SANZENCHO_SERVICE_NAME:-sanzencho}"
RUN_USER="${SANZENCHO_USER:-sanzencho}"
APP_ROOT="${SANZENCHO_APP_ROOT:-/opt/sanzencho}"
RELEASES_DIR="${APP_ROOT}/releases"
CURRENT_LINK="${APP_ROOT}/current"
ENV_FILE="${SANZENCHO_ENV_FILE:-/etc/sanzencho/sanzencho.env}"
BACKUP_DIR="${SANZENCHO_BACKUP_DIR:-/var/backups/sanzencho}"
REPO_URL="${SANZENCHO_REPO_URL:-https://github.com/Rimeow/Sanzencho.git}"
HEALTH_URL="${SANZENCHO_HEALTH_URL:-http://127.0.0.1:5173/api/health}"
if [[ -z "${NODE_BIN:-}" ]]; then
  if [[ -x /usr/bin/node ]]; then
    NODE_BIN="/usr/bin/node"
  else
    NODE_BIN="$(command -v node || true)"
  fi
fi
if [[ -z "${NPM_BIN:-}" ]]; then
  if [[ -x /usr/bin/npm ]]; then
    NPM_BIN="/usr/bin/npm"
  else
    NPM_BIN="$(command -v npm || true)"
  fi
fi
NODE_GYP_BIN="${NODE_GYP_BIN:-/usr/bin/node-gyp}"
PYTHON_BIN="${PYTHON_BIN:-/usr/bin/python3.8}"

usage() {
  cat <<'EOF'
用法：sudo bash deploy/scripts/deploy.sh <版本标签>

示例：
  sudo bash deploy/scripts/deploy.sh v1.2.0

该脚本用于已上线服务器的后续发布，会短暂停止服务：
  1. 拉取指定 Git 标签到新的 releases 目录、安装生产依赖并编译 better-sqlite3
  2. 停止 systemd 服务
  3. 生成并校验部署前数据库备份
  4. 运行数据库迁移
  5. 原子切换 current 软链接，重启服务并检查 /api/health

可通过同名环境变量覆盖（例如 sudo env SANZENCHO_HEALTH_URL=... bash deploy/scripts/deploy.sh v1.2.0）：
  SANZENCHO_APP_ROOT      默认 /opt/sanzencho
  SANZENCHO_ENV_FILE      默认 /etc/sanzencho/sanzencho.env
  SANZENCHO_BACKUP_DIR    默认 /var/backups/sanzencho
  SANZENCHO_HEALTH_URL    默认 http://127.0.0.1:5173/api/health
  SANZENCHO_REPO_URL      默认 https://github.com/Rimeow/Sanzencho.git
  SANZENCHO_USER          默认 sanzencho
  SANZENCHO_SERVICE_NAME  默认 sanzencho
  NODE_BIN / NPM_BIN      默认优先 /usr/bin/node、/usr/bin/npm，不使用 /root/.nvm
  NODE_GYP_BIN            默认 /usr/bin/node-gyp
  PYTHON_BIN              默认 /usr/bin/python3.8

首次部署请按 DEPLOYMENT.md 执行，不要直接运行本脚本。
EOF
}

die() {
  echo "部署失败：$*" >&2
  exit 1
}

note() {
  echo "==> $*"
}

run_as_service() {
  runuser -u "$RUN_USER" -- bash -c 'umask 077; exec "$@"' _ "$@"
}

switch_current() {
  local target="$1"
  ln -sfn "$target" "${APP_ROOT}/.current-next"
  mv -Tf "${APP_ROOT}/.current-next" "$CURRENT_LINK"
}

wait_for_health() {
  local attempt
  for attempt in {1..20}; do
    if curl -fsS --max-time 3 "$HEALTH_URL" >/dev/null 2>&1; then
      return 0
    fi
    sleep 1
  done
  return 1
}

if [[ "${1:-}" == "-h" || "${1:-}" == "--help" ]]; then
  usage
  exit 0
fi
if [[ $# -ne 1 ]]; then
  usage
  exit 2
fi

REF="$1"
if [[ ! "$REF" =~ ^[A-Za-z0-9][A-Za-z0-9._+-]*$ ]]; then
  die "版本标签格式无效。建议使用类似 v1.2.0 的 Git 标签，不接受空格或路径字符。"
fi

for required in git curl systemctl runuser readlink date sed tail mktemp make g++; do
  command -v "$required" >/dev/null 2>&1 || die "缺少命令：$required"
done
[[ -n "$NODE_BIN" && -x "$NODE_BIN" ]] || die "找不到可执行的 node"
[[ -n "$NPM_BIN" && -x "$NPM_BIN" ]] || die "找不到可执行的 npm"
[[ -x "$NODE_GYP_BIN" ]] || die "找不到 node-gyp：${NODE_GYP_BIN}。请执行 sudo /usr/bin/npm install -g node-gyp@11.4.1，或设置 NODE_GYP_BIN。"
[[ -x "$PYTHON_BIN" ]] || die "找不到 Python：${PYTHON_BIN}。请执行 sudo dnf install -y gcc-c++ make python38，或设置 PYTHON_BIN。"
[[ "$(id -u)" -eq 0 ]] || die "请使用 root 权限运行（例如 sudo bash deploy/scripts/deploy.sh $REF）"
[[ -d "$RELEASES_DIR" ]] || die "发布目录不存在：$RELEASES_DIR"
[[ -f "$ENV_FILE" ]] || die "环境文件不存在：$ENV_FILE"
[[ -L "$CURRENT_LINK" && -d "$CURRENT_LINK" ]] || die "尚未完成首次部署（current 不存在）。请先按 DEPLOYMENT.md 初始化。"

PREVIOUS_RELEASE="$(readlink -f "$CURRENT_LINK")"
[[ -d "$PREVIOUS_RELEASE" ]] || die "无法解析上一版本目录：$CURRENT_LINK"

SERVICE_WAS_ACTIVE=0
if systemctl is-active --quiet "$SERVICE_NAME"; then
  SERVICE_WAS_ACTIVE=1
  if ! curl -fsS --max-time 5 "$HEALTH_URL" >/dev/null 2>&1; then
    die "部署前当前服务已无法通过健康检查（$HEALTH_URL）。请先排查问题；若修改过端口，请设置 SANZENCHO_HEALTH_URL。"
  fi
fi

STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
SAFE_REF="${REF//[^A-Za-z0-9._-]/-}"
RELEASE_DIR="${RELEASES_DIR}/${STAMP}-${SAFE_REF}"
suffix=2
while [[ -e "$RELEASE_DIR" ]]; do
  RELEASE_DIR="${RELEASES_DIR}/${STAMP}-${SAFE_REF}-${suffix}"
  suffix=$((suffix + 1))
done

note "拉取 ${REF} 到 ${RELEASE_DIR}"
git clone --quiet --depth 1 --branch "$REF" "$REPO_URL" "$RELEASE_DIR"
COMMIT="$(git -C "$RELEASE_DIR" rev-parse --short=12 HEAD || true)"

note "安装生产依赖"
chown -R "${RUN_USER}:${RUN_USER}" "$RELEASE_DIR"
NPM_CACHE_DIR="$(mktemp -d /tmp/sanzencho-npm-cache.XXXXXX)"
chown "${RUN_USER}:${RUN_USER}" "$NPM_CACHE_DIR"
chmod 700 "$NPM_CACHE_DIR"
if ! (cd "$RELEASE_DIR" && runuser -u "$RUN_USER" -- env HOME="$NPM_CACHE_DIR" PATH=/usr/bin:/bin npm_config_cache="$NPM_CACHE_DIR" npm_config_ignore_scripts=true "$NPM_BIN" ci --omit=dev); then
  rm -rf "$NPM_CACHE_DIR"
  chown -R root:root "$RELEASE_DIR"
  die "npm ci 失败；当前服务、current 与数据库均未改动。失败目录保留在 ${RELEASE_DIR}"
fi
rm -rf "$NPM_CACHE_DIR"
chown -R root:root "$RELEASE_DIR"

note "用当前系统工具链编译 better-sqlite3"
if ! NODE_BIN="$NODE_BIN" NODE_GYP_BIN="$NODE_GYP_BIN" PYTHON_BIN="$PYTHON_BIN" \
  bash "$RELEASE_DIR/deploy/scripts/build-native.sh" "$RELEASE_DIR"; then
  die "better-sqlite3 原生模块编译失败；当前服务、current 与数据库均未改动。失败目录保留在 ${RELEASE_DIR}"
fi

note "停止服务 ${SERVICE_NAME}"
systemctl stop "$SERVICE_NAME"

mkdir -p "$BACKUP_DIR"
chown "${RUN_USER}:${RUN_USER}" "$BACKUP_DIR"
chmod 700 "$BACKUP_DIR"

note "执行部署前在线备份"
backup_output=""
set +e
backup_output="$(run_as_service "$NODE_BIN" --env-file="$ENV_FILE" "$RELEASE_DIR/scripts/backup.mjs" --label pre-deploy --output-dir "$BACKUP_DIR" 2>&1)"
backup_status=$?
set -e
printf '%s\n' "$backup_output"
if [[ $backup_status -ne 0 ]]; then
  if [[ $SERVICE_WAS_ACTIVE -eq 1 ]]; then
    systemctl start "$SERVICE_NAME" || true
  fi
  die "部署前备份失败，当前版本尚未切换。"
fi
BACKUP_FILE="$(printf '%s\n' "$backup_output" | sed -n 's/^  备份文件：//p' | tail -n 1)"
SCHEMA_BEFORE="$(printf '%s\n' "$backup_output" | sed -n 's/^  结构版本：//p' | tail -n 1)"
if [[ -z "$BACKUP_FILE" || -z "$SCHEMA_BEFORE" ]]; then
  if [[ $SERVICE_WAS_ACTIVE -eq 1 ]]; then
    systemctl start "$SERVICE_NAME" || true
  fi
  die "无法从备份输出解析备份文件或结构版本；当前版本尚未切换。"
fi

note "应用数据库迁移"
migration_output=""
set +e
migration_output="$(run_as_service "$NODE_BIN" --env-file="$ENV_FILE" "$RELEASE_DIR/scripts/migrate.mjs" 2>&1)"
migration_status=$?
set -e
printf '%s\n' "$migration_output"
if [[ $migration_status -ne 0 ]]; then
  if [[ $SERVICE_WAS_ACTIVE -eq 1 ]]; then
    systemctl start "$SERVICE_NAME" || true
  fi
  die "数据库迁移失败（本次迁移已由事务回滚），current 尚未切换。部署前备份：${BACKUP_FILE}"
fi
SCHEMA_AFTER="$(printf '%s\n' "$migration_output" | sed -n 's/^数据库迁移完成，当前结构版本：//p' | tail -n 1)"
[[ -n "$SCHEMA_AFTER" ]] || SCHEMA_AFTER="$SCHEMA_BEFORE"

note "切换到新版本 ${RELEASE_DIR}"
switch_current "$RELEASE_DIR"

service_started=0
if systemctl start "$SERVICE_NAME"; then
  service_started=1
fi
if [[ $service_started -eq 1 ]] && wait_for_health; then
  echo
  echo "部署完成"
  echo "  版本标签：${REF}"
  if [[ -n "$COMMIT" ]]; then
    echo "  Git 提交：${COMMIT}"
  fi
  echo "  当前版本目录：${RELEASE_DIR}"
  echo "  上一版本目录：${PREVIOUS_RELEASE}"
  echo "  部署前备份：${BACKUP_FILE}"
  echo "  数据库结构版本：${SCHEMA_BEFORE} -> ${SCHEMA_AFTER}"
  echo "  健康检查：${HEALTH_URL}"
  exit 0
fi

# 启动或健康检查失败：服务已经处于停止/异常状态，先停止以阻止继续写入。
systemctl stop "$SERVICE_NAME" || true

if [[ "$SCHEMA_BEFORE" == "$SCHEMA_AFTER" ]]; then
  echo "新版本未通过启动/健康检查，且本次未改变数据库结构，尝试恢复上一版本。" >&2
  switch_current "$PREVIOUS_RELEASE"
  if systemctl start "$SERVICE_NAME" && wait_for_health; then
    echo "已恢复上一版本并通过健康检查；新版本目录保留在 ${RELEASE_DIR} 供排查。" >&2
  else
    echo "上一版本也未能通过健康检查，服务可能处于停止状态，请立即人工排查。" >&2
  fi
  exit 1
fi

cat >&2 <<EOF
新版本未通过启动/健康检查，数据库结构已从 ${SCHEMA_BEFORE} 升级到 ${SCHEMA_AFTER}。
旧版本不能直接读取已升级的数据库，当前服务已停止，未自动恢复数据库。
请按 DEPLOYMENT.md 的「回滚」恢复部署前备份：
  备份文件：${BACKUP_FILE}
  回滚代码：${PREVIOUS_RELEASE}
在恢复前请确认没有客户端正在写入新版本数据。
EOF
exit 1
