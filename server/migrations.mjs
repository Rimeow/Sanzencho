/**
 * 参禅町 Sanzencho · SQLite 版本化迁移运行器
 * 迁移文件按四位数字编号，只向前执行；已应用迁移的内容不得修改。
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const DEFAULT_MIGRATIONS_DIR = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  'migrations'
);
const MIGRATION_FILE_RE = /^(\d{4})_([a-z0-9_]+)\.sql$/;

function loadMigrations(directory) {
  const migrations = fs
    .readdirSync(directory)
    .filter((name) => name.endsWith('.sql'))
    .sort()
    .map((name) => {
      const match = MIGRATION_FILE_RE.exec(name);
      if (!match) throw new Error(`迁移文件名不合法：${name}`);

      // 统一换行后再计算校验和，避免 Windows 与 Linux 检出的换行不同导致误报。
      const sql = fs
        .readFileSync(path.join(directory, name), 'utf8')
        .replace(/\r\n/g, '\n');

      return {
        version: Number(match[1]),
        name,
        sql,
        checksum: crypto.createHash('sha256').update(sql, 'utf8').digest('hex'),
      };
    });

  if (migrations.length === 0) throw new Error('未找到任何数据库迁移文件');
  migrations.forEach((migration, index) => {
    if (migration.version !== index + 1) {
      throw new Error(
        `迁移版本必须从 1 开始连续编号：期望 ${index + 1}，实际 ${migration.version}`
      );
    }
  });
  return migrations;
}

/**
 * 按版本顺序应用尚未执行的迁移。
 * @param {import('better-sqlite3').Database} db 已打开的数据库连接
 * @param {string} [directory] 迁移目录，主要供测试注入临时迁移
 * @returns {number} 应用完成后的数据库结构版本
 */
export function runMigrations(db, directory = DEFAULT_MIGRATIONS_DIR) {
  const migrations = loadMigrations(directory);

  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      checksum TEXT NOT NULL,
      applied_at TEXT NOT NULL
    );
  `);

  const applied = db
    .prepare('SELECT version, name, checksum FROM schema_migrations ORDER BY version')
    .all();

  // 已应用记录必须精确对应迁移列表的前缀；这同时阻止旧代码打开更新版本的数据库。
  applied.forEach((row, index) => {
    const migration = migrations[index];
    if (
      !migration ||
      row.version !== migration.version ||
      row.name !== migration.name ||
      row.checksum !== migration.checksum
    ) {
      throw new Error(
        `数据库迁移记录与当前代码不一致（版本 ${row.version}），已停止继续迁移`
      );
    }
  });

  const insert = db.prepare(
    'INSERT INTO schema_migrations (version, name, checksum, applied_at) VALUES (?, ?, ?, ?)'
  );

  for (const migration of migrations.slice(applied.length)) {
    db.transaction(() => {
      db.exec(migration.sql);
      insert.run(
        migration.version,
        migration.name,
        migration.checksum,
        new Date().toISOString()
      );
    })();
  }

  return db
    .prepare('SELECT COALESCE(MAX(version), 0) AS version FROM schema_migrations')
    .get().version;
}
