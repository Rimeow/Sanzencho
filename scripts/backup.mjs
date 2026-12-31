#!/usr/bin/env node
/**
 * 参禅町 Sanzencho · SQLite 在线备份
 * 直接使用 better-sqlite3 的在线 backup API，不运行数据库迁移、不要求安装 sqlite3 命令行。
 */
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import Database from 'better-sqlite3';
import { resolveConfig, ROOT_DIR } from '../server/config.mjs';

const USAGE = `用法：npm run db:backup -- [--output-dir <目录>] [--label <标签>]

在服务运行或停止时对当前数据库执行一致性在线备份，并校验备份的完整性。

选项：
  --output-dir <目录>   备份目录；优先于 BACKUP_DIR，默认 <DATA_DIR>/backups
  --label <标签>        写入文件名的标签（字母、数字、下划线、连字符），默认 manual
  -h, --help            显示本帮助

文件名：sanzencho-<UTC 时间>-<标签>.db
备份文件仅创建于指定目录，且不会覆盖已有文件。`;

function loadProjectEnv() {
  const envFile = path.join(ROOT_DIR, '.env');
  if (!fs.existsSync(envFile)) return;
  try {
    process.loadEnvFile(envFile);
  } catch (err) {
    throw new Error(`读取 .env 失败：${err && err.message ? err.message : err}`);
  }
}

function fail(message, code = 1) {
  console.error(`\n[参禅町 Sanzencho] ${message}\n`);
  process.exitCode = code;
}

function formatTimestamp(date = new Date()) {
  return date.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
}

function reserveDestination(directory, label) {
  const stamp = formatTimestamp();
  for (let attempt = 1; attempt < 1000; attempt += 1) {
    const suffix = attempt === 1 ? '' : `-${attempt}`;
    const destination = path.join(directory, `sanzencho-${stamp}-${label}${suffix}.db`);
    try {
      const fd = fs.openSync(destination, 'wx', 0o600);
      fs.closeSync(fd);
      return destination;
    } catch (err) {
      if (err && err.code === 'EEXIST') continue;
      throw err;
    }
  }
  throw new Error('无法在同一秒内生成唯一的备份文件名');
}

async function verifyBackup(destination) {
  const backup = new Database(destination, { readonly: true, fileMustExist: true });
  try {
    const integrity = backup.pragma('integrity_check', { simple: true });
    if (integrity !== 'ok') throw new Error(`完整性检查失败：${integrity}`);
    const hasMigrations = backup
      .prepare("SELECT 1 AS found FROM sqlite_master WHERE type = 'table' AND name = 'schema_migrations'")
      .get();
    const version = hasMigrations
      ? backup.prepare('SELECT COALESCE(MAX(version), 0) AS version FROM schema_migrations').get()
          .version
      : 0;
    const foreignKeyViolations = backup.pragma('foreign_key_check').length;
    if (foreignKeyViolations !== 0) {
      throw new Error(`外键检查失败：发现 ${foreignKeyViolations} 条异常`);
    }
    return { version };
  } finally {
    backup.close();
  }
}

async function main() {
  loadProjectEnv();

  let values;
  try {
    ({ values } = parseArgs({
      args: process.argv.slice(2),
      options: {
        'output-dir': { type: 'string' },
        label: { type: 'string' },
        help: { type: 'boolean', short: 'h', default: false },
      },
      allowPositionals: false,
      strict: true,
    }));
  } catch {
    fail('命令行参数无效，请使用 --help 查看用法。');
    return;
  }

  if (values.help) {
    process.stdout.write(USAGE);
    return;
  }

  const config = resolveConfig({}, process.env);
  if (config.dbPath === ':memory:') {
    fail('备份命令不支持 :memory: 数据库。');
    return;
  }
  if (!fs.existsSync(config.dbPath)) {
    fail(`数据库文件不存在：${config.dbPath}`);
    return;
  }

  const label = String(values.label ?? 'manual').trim();
  if (!/^[A-Za-z0-9][A-Za-z0-9_-]{0,31}$/.test(label)) {
    fail('备份标签无效：仅允许 1–32 位字母、数字、下划线和连字符，且必须以字母或数字开头。');
    return;
  }

  const outputDirectory = path.resolve(
    ROOT_DIR,
    values['output-dir'] ?? process.env.BACKUP_DIR ?? path.join(config.dataDir, 'backups')
  );
  fs.mkdirSync(outputDirectory, { recursive: true, mode: 0o700 });

  let source;
  let destination;
  try {
    destination = reserveDestination(outputDirectory, label);
    // 只读打开，不运行迁移、不修改源数据库；SQLite 在线备份会读取 WAL 中已提交的数据。
    source = new Database(config.dbPath, { readonly: true, fileMustExist: true });
    source.pragma('busy_timeout = 5000');
    await source.backup(destination);
    source.close();
    source = null;

    const { version } = await verifyBackup(destination);
    fs.chmodSync(destination, 0o600);
    const stat = fs.statSync(destination);
    console.log('备份完成');
    console.log(`  源数据库：${config.dbPath}`);
    console.log(`  备份文件：${destination}`);
    console.log(`  文件大小：${(stat.size / 1024 / 1024).toFixed(2)} MiB`);
    console.log(`  结构版本：${version}`);
    console.log('  完整性检查：ok');
    console.log('  外键检查：ok');
  } catch (err) {
    if (source && source.open) source.close();
    if (destination && fs.existsSync(destination)) {
      try {
        fs.rmSync(destination, { force: true });
      } catch {
        /* 删除失败时保留文件，但命令仍以失败退出 */
      }
    }
    fail(`备份失败：${err && err.message ? err.message : err}`);
  }
}

await main().catch((err) => {
  fail(`备份失败：${err && err.message ? err.message : err}`);
});
