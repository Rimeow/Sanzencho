#!/usr/bin/env node
/**
 * 参禅町 Sanzencho · 显式数据库迁移命令
 * 复用服务端配置与 openDatabase，应用全部尚未执行的迁移后退出。
 */
import fs from 'node:fs';
import path from 'node:path';
import { resolveConfig, ROOT_DIR } from '../server/config.mjs';
import { openDatabase } from '../server/db.mjs';

const envFile = path.join(ROOT_DIR, '.env');
if (fs.existsSync(envFile)) {
  try {
    // 与 server.mjs 一致：由 Node 22 读取 .env，已存在的环境变量优先。
    process.loadEnvFile(envFile);
  } catch (err) {
    console.error(
      '[参禅町 Sanzencho] 读取 .env 失败，已停止迁移：',
      err && err.message ? err.message : err
    );
    process.exit(1);
  }
}

const config = resolveConfig({}, process.env);
if (config.dbPath === ':memory:') {
  console.error('[参禅町 Sanzencho] db:migrate 不支持 :memory: 数据库。');
  process.exit(1);
}

let db;
try {
  db = openDatabase(config.dbPath);
  const version = db
    .prepare('SELECT COALESCE(MAX(version), 0) AS version FROM schema_migrations')
    .get().version;
  console.log(`数据库迁移完成，当前结构版本：${version}`);
  console.log(`数据库文件：${config.dbPath}`);
} catch (err) {
  console.error(
    '[参禅町 Sanzencho] 数据库迁移失败：',
    err && err.message ? err.message : err
  );
  process.exitCode = 1;
} finally {
  if (db && db.open) db.close();
}
