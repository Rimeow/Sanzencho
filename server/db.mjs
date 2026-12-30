/**
 * 参禅町 Sanzencho · SQLite 数据层
 * 打开数据库、设置 PRAGMA，并应用尚未执行的结构迁移。
 */
import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import { runMigrations } from './migrations.mjs';

/**
 * 打开（必要时创建）SQLite 数据库。
 * @param {string} dbPath 文件路径或 ':memory:'
 */
export function openDatabase(dbPath) {
  if (dbPath !== ':memory:') {
    const dir = path.dirname(dbPath);
    fs.mkdirSync(dir, { recursive: true });
    // 更名兼容：默认数据库从 dayflow.db 改为 sanzencho.db。
    // 仅当新文件尚不存在时，连同 WAL / SHM 一起改名，保留现有账号与云数据；需先停止旧服务。
    if (path.basename(dbPath) === 'sanzencho.db') {
      const legacyDb = path.join(dir, 'dayflow.db');
      if (!fs.existsSync(dbPath) && fs.existsSync(legacyDb)) {
        for (const suffix of ['', '-wal', '-shm']) {
          const from = legacyDb + suffix;
          const to = dbPath + suffix;
          if (fs.existsSync(from)) fs.renameSync(from, to);
        }
      }
    }
  }
  const db = new Database(dbPath);
  db.pragma('foreign_keys = ON');
  db.pragma('busy_timeout = 5000');
  if (dbPath !== ':memory:') {
    // :memory: 不支持 WAL，跳过
    db.pragma('journal_mode = WAL');
    db.pragma('synchronous = NORMAL');
  }
  try {
    runMigrations(db);
  } catch (err) {
    // 失败的迁移已在事务内回滚；关闭连接，避免调用方继续使用结构不完整的数据库。
    db.close();
    throw err;
  }
  return db;
}
