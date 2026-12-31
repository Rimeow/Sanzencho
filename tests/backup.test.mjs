import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import Database from 'better-sqlite3';

import { openDatabase } from '../server/db.mjs';

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SCRIPT = path.join(ROOT_DIR, 'scripts', 'backup.mjs');

function createTempDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sanzencho-backup-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }));
  return dir;
}

function runBackup(dbPath, args = []) {
  return spawnSync(process.execPath, [SCRIPT, ...args], {
    cwd: ROOT_DIR,
    encoding: 'utf8',
    env: {
      ...process.env,
      NODE_ENV: 'test',
      DATABASE_PATH: dbPath,
      BACKUP_DIR: '',
    },
    windowsHide: true,
  });
}

function insertUser(db, email, createdAt) {
  db.prepare(
    `INSERT INTO users
       (id, email, password_hash, display_name, avatar, role, email_verified_at, disabled_at, created_at, updated_at)
     VALUES (?, ?, 'scrypt$placeholder', ?, 'initial', 'user', ?, NULL, ?, ?)`
  ).run(`id-${email}`, email, email, createdAt, createdAt, createdAt);
}

function backupFiles(dir) {
  return fs.readdirSync(dir).filter((name) => /^sanzencho-.*\.db$/.test(name));
}

test('在线备份：服务保持数据库连接并存在 WAL 数据时生成可独立恢复的一致副本', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sanzencho-backup-'));
  const dbPath = path.join(dir, 'live.db');
  const backupDir = path.join(dir, 'backups');
  const db = openDatabase(dbPath);
  t.after(() => {
    if (db.open) db.close();
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  });

  insertUser(db, 'one@example.com', '2026-12-31T00:00:00.000Z');
  insertUser(db, 'two@example.com', '2026-12-31T00:00:01.000Z');
  // 保持连接打开：此时数据位于 WAL，直接复制主文件无法保证包含最新提交。
  assert.equal(db.pragma('journal_mode', { simple: true }), 'wal');
  assert.equal(db.prepare('SELECT COUNT(*) AS count FROM users').get().count, 2);

  const result = runBackup(dbPath, ['--output-dir', backupDir, '--label', 'pre-deploy']);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /完整性检查：ok/);
  assert.match(result.stdout, /外键检查：ok/);
  assert.match(result.stdout, /结构版本：3/);
  assert.equal(result.stdout.includes('scrypt$placeholder'), false);

  const files = backupFiles(backupDir);
  assert.equal(files.length, 1);
  assert.match(files[0], /^sanzencho-\d{8}T\d{6}Z-pre-deploy\.db$/);
  assert.equal(backupFiles(dir).length, 0, '备份不会写入数据库所在目录之外的位置');

  const backup = new Database(path.join(backupDir, files[0]), {
    readonly: true,
    fileMustExist: true,
  });
  try {
    assert.equal(backup.pragma('integrity_check', { simple: true }), 'ok');
    assert.equal(backup.prepare('SELECT COUNT(*) AS count FROM users').get().count, 2);
    assert.equal(
      backup.prepare("SELECT email FROM users WHERE email = 'two@example.com'").get().email,
      'two@example.com'
    );
    assert.equal(backup.prepare('SELECT COALESCE(MAX(version), 0) AS version FROM schema_migrations').get().version, 3);
  } finally {
    backup.close();
  }
  assert.equal(db.prepare('SELECT COUNT(*) AS count FROM users').get().count, 2);
});

test('备份命令：连续执行不覆盖已有备份，非法标签被拒绝', (t) => {
  const dir = createTempDir(t);
  const dbPath = path.join(dir, 'source.db');
  const backupDir = path.join(dir, 'backups');
  const db = openDatabase(dbPath);
  insertUser(db, 'one@example.com', '2026-12-31T00:00:00.000Z');
  db.close();

  const first = runBackup(dbPath, ['--output-dir', backupDir, '--label', 'daily']);
  assert.equal(first.status, 0, first.stderr);
  const second = runBackup(dbPath, ['--output-dir', backupDir, '--label', 'daily']);
  assert.equal(second.status, 0, second.stderr);
  const files = backupFiles(backupDir).sort();
  assert.equal(files.length, 2);
  for (const file of files) {
    const backup = new Database(path.join(backupDir, file), { readonly: true });
    try {
      assert.equal(backup.prepare('SELECT COUNT(*) AS count FROM users').get().count, 1);
    } finally {
      backup.close();
    }
  }

  const badLabel = runBackup(dbPath, ['--output-dir', backupDir, '--label', '../escape']);
  assert.equal(badLabel.status, 1);
  assert.match(badLabel.stderr, /备份标签无效/);
  assert.equal(backupFiles(backupDir).length, 2);
});

test('备份命令：数据库不存在时报错退出，不生成空备份', (t) => {
  const dir = createTempDir(t);
  const missing = path.join(dir, 'missing.db');
  const backupDir = path.join(dir, 'backups');
  const result = runBackup(missing, ['--output-dir', backupDir, '--label', 'manual']);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /数据库文件不存在/);
  assert.equal(fs.existsSync(backupDir), false);
});
