#!/usr/bin/env bash
# 参禅町 Sanzencho · 在目标 Linux 系统上编译 better-sqlite3 原生模块
# better-sqlite3 13 的预编译文件要求 GLIBC 2.33/2.34；Alibaba Cloud Linux 3 为 GLIBC 2.32，
# 因此生产部署必须使用系统工具链本地编译。请在源码 release 目录完成 npm ci 后执行。
set -Eeuo pipefail
umask 022

NODE_BIN="${NODE_BIN:-/usr/bin/node}"
NODE_GYP_BIN="${NODE_GYP_BIN:-/usr/bin/node-gyp}"
PYTHON_BIN="${PYTHON_BIN:-/usr/bin/python3.8}"

usage() {
  cat <<'EOF'
用法：sudo bash deploy/scripts/build-native.sh <release目录>

在已执行 npm ci 的 release 目录中，用当前系统工具链从源码编译 better-sqlite3，
将结果写入 node_modules/better-sqlite3/build/Release/better_sqlite3.node，并做加载验证。

可使用环境变量覆盖工具路径：
  NODE_BIN       默认 /usr/bin/node
  NODE_GYP_BIN   默认 /usr/bin/node-gyp
  PYTHON_BIN     默认 /usr/bin/python3.8
EOF
}

die() {
  echo "原生模块编译失败：$*" >&2
  exit 1
}

if [[ "${1:-}" == "-h" || "${1:-}" == "--help" ]]; then
  usage
  exit 0
fi
if [[ $# -ne 1 ]]; then
  usage
  exit 2
fi

RELEASE_DIR="$1"
[[ -d "$RELEASE_DIR" ]] || die "release 目录不存在：$RELEASE_DIR"
RELEASE_DIR="$(readlink -f "$RELEASE_DIR")"
MODULE_DIR="${RELEASE_DIR}/node_modules/better-sqlite3"
[[ -f "${MODULE_DIR}/binding.gyp" ]] || die "未找到 better-sqlite3 源码：${MODULE_DIR}"
[[ -x "$NODE_BIN" ]] || die "找不到 node：${NODE_BIN}"
[[ -x "$NODE_GYP_BIN" ]] || die "找不到 node-gyp：${NODE_GYP_BIN}。请安装 node-gyp@11.4.1，或设置 NODE_GYP_BIN。"
[[ -x "$PYTHON_BIN" ]] || die "找不到 Python：${PYTHON_BIN}。请执行 sudo dnf install -y gcc-c++ make python38，或设置 PYTHON_BIN。"
command -v make >/dev/null 2>&1 || die "缺少 make，请执行 sudo dnf install -y gcc-c++ make python38"
command -v g++ >/dev/null 2>&1 || die "缺少 g++，请执行 sudo dnf install -y gcc-c++ make python38"

echo "==> 编译 better-sqlite3 原生模块"
echo "  Node：$("$NODE_BIN" --version)（${NODE_BIN}）"
echo "  node-gyp：$("$NODE_BIN" "$NODE_GYP_BIN" --version)（${NODE_GYP_BIN}）"
echo "  Python：$("$PYTHON_BIN" --version 2>&1)（${PYTHON_BIN}）"
echo "  模块目录：${MODULE_DIR}"

CACHE_DIR="$(mktemp -d /tmp/sanzencho-node-gyp.XXXXXX)"
NODE_DIR="$(dirname "$NODE_BIN")"
NODE_GYP_DIR="$(dirname "$NODE_GYP_BIN")"
BUILD_PATH="${NODE_DIR}:${NODE_GYP_DIR}:/usr/bin:/bin"
cleanup() {
  rm -rf "$CACHE_DIR"
}
trap cleanup EXIT

if ! (
  cd "$MODULE_DIR"
  env HOME="$CACHE_DIR" XDG_CACHE_HOME="$CACHE_DIR" PATH="$BUILD_PATH" \
    "$NODE_BIN" "$NODE_GYP_BIN" rebuild --release --force_build=1 --python="$PYTHON_BIN"
); then
  die "node-gyp 未完成编译。请检查 GCC/G++、Python、make 与 Node 头文件下载网络是否正常。"
fi

BINARY="${MODULE_DIR}/build/Release/better_sqlite3.node"
[[ -f "$BINARY" ]] || die "编译命令已结束，但未生成 ${BINARY}"

if ! MODULE_DIR="$MODULE_DIR" "$NODE_BIN" -e "
  const Database = require(process.env.MODULE_DIR);
  const db = new Database(':memory:');
  db.exec('CREATE TABLE verify_native_build (id INTEGER)');
  db.close();
"; then
  die "生成的二进制文件无法被当前 Node 加载：${BINARY}"
fi

echo "原生模块编译并加载成功：${BINARY}"
