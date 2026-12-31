import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';

import { openDatabase } from '../server/db.mjs';
import { runMigrations } from '../server/migrations.mjs';

const initialMigrationPath = new URL(
  '../server/migrations/0001_initial.sql',
  import.meta.url
);

function createTempDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sanzencho-db-migration-'));
  t.after(() =>
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 })
  );
  return dir;
}

function createMigrationsDir(base, name = 'migrations') {
  const dir = path.join(base, name);
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function writeSql(dir, name, sql) {
  fs.writeFileSync(path.join(dir, name), sql.replace(/\r\n/g, '\n'), 'utf8');
}

function openMemoryDb() {
  const db = new Database(':memory:');
  db.pragma('foreign_keys = ON');
  return db;
}

test('全新数据库自动应用全部迁移并登记版本，第二次打开不会重复执行', (t) => {
  const dir = createTempDir(t);
  const dbPath = path.join(dir, 'fresh.db');

  let db = openDatabase(dbPath);
  let firstAppliedAt;
  try {
    const tables = db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
      .all()
      .map((row) => row.name);
    for (const name of [
      'users',
      'sessions',
      'user_avatars',
      'one_time_tokens',
      'user_data',
      'email_outbox',
      'schema_migrations',
      'module_permissions',
      'module_access_requests',
      'admin_audit_logs',
    ]) {
      assert.ok(tables.includes(name), `新数据库应包含表 ${name}`);
    }

    const applied = db
      .prepare('SELECT version, name, checksum, applied_at FROM schema_migrations')
      .all();
    assert.equal(applied.length, 3);
    assert.equal(applied[0].version, 1);
    assert.equal(applied[0].name, '0001_initial.sql');
    assert.equal(applied[1].version, 2);
    assert.equal(applied[1].name, '0002_module_permissions.sql');
    assert.equal(applied[2].version, 3);
    assert.equal(applied[2].name, '0003_admin_audit_logs.sql');
    assert.match(applied[0].checksum, /^[a-f0-9]{64}$/);
    assert.match(applied[1].checksum, /^[a-f0-9]{64}$/);
    assert.match(applied[2].checksum, /^[a-f0-9]{64}$/);
    assert.ok(!Number.isNaN(Date.parse(applied[0].applied_at)));
    assert.ok(!Number.isNaN(Date.parse(applied[1].applied_at)));
    assert.ok(!Number.isNaN(Date.parse(applied[2].applied_at)));
    firstAppliedAt = applied.map((row) => row.applied_at);
    assert.equal(db.pragma('integrity_check', { simple: true }), 'ok');
  } finally {
    db.close();
  }

  db = openDatabase(dbPath);
  try {
    const applied = db
      .prepare('SELECT applied_at FROM schema_migrations ORDER BY version')
      .all()
      .map((row) => row.applied_at);
    assert.deepEqual(applied, firstAppliedAt, '重复打开不应重新应用迁移');
    assert.equal(db.pragma('integrity_check', { simple: true }), 'ok');
  } finally {
    db.close();
  }
});

test('已有的当前结构数据库没有迁移记录时，采用基线后保留用户、云数据和头像', (t) => {
  const dir = createTempDir(t);
  const dbPath = path.join(dir, 'existing.db');
  const legacy = new Database(dbPath);
  try {
    legacy.pragma('foreign_keys = ON');
    legacy.exec(fs.readFileSync(initialMigrationPath, 'utf8'));
    assert.equal(
      legacy
        .prepare("SELECT COUNT(*) AS c FROM sqlite_master WHERE type = 'table' AND name = 'schema_migrations'")
        .get().c,
      0
    );

    legacy
      .prepare(
        'INSERT INTO users (id, email, password_hash, display_name, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)'
      )
      .run(
        'legacy-user',
        'legacy@example.com',
        'scrypt$legacy',
        '旧用户',
        '2026-12-30T00:00:00.000Z',
        '2026-12-30T00:00:00.000Z'
      );
    legacy
      .prepare('INSERT INTO user_data (user_id, data, version, updated_at) VALUES (?, ?, ?, ?)')
      .run('legacy-user', '{"events":[],"tasks":[]}', 7, '2026-12-30T00:00:00.000Z');
    legacy
      .prepare('INSERT INTO user_avatars (user_id, mime, data, updated_at) VALUES (?, ?, ?, ?)')
      .run(
        'legacy-user',
        'image/png',
        Buffer.from([0x89, 0x50, 0x4e, 0x47]),
        '2026-12-30T00:00:00.000Z'
      );
  } finally {
    legacy.close();
  }

  const db = openDatabase(dbPath);
  try {
    const applied = db.prepare('SELECT version, name FROM schema_migrations').all();
    assert.deepEqual(applied, [
      { version: 1, name: '0001_initial.sql' },
      { version: 2, name: '0002_module_permissions.sql' },
      { version: 3, name: '0003_admin_audit_logs.sql' },
    ]);
    assert.equal(
      db.prepare("SELECT COUNT(*) AS c FROM sqlite_master WHERE type = 'table' AND name = 'module_permissions'").get().c,
      1
    );
    assert.equal(
      db.prepare("SELECT COUNT(*) AS c FROM sqlite_master WHERE type = 'table' AND name = 'admin_audit_logs'").get().c,
      1
    );
    assert.equal(db.prepare('SELECT COUNT(*) AS c FROM users').get().c, 1);
    assert.equal(
      db.prepare('SELECT display_name FROM users WHERE id = ?').get('legacy-user').display_name,
      '旧用户'
    );
    assert.equal(
      db.prepare('SELECT version FROM user_data WHERE user_id = ?').get('legacy-user').version,
      7
    );
    assert.deepEqual(
      db.prepare('SELECT data FROM user_avatars WHERE user_id = ?').get('legacy-user').data,
      Buffer.from([0x89, 0x50, 0x4e, 0x47])
    );
    assert.equal(db.pragma('integrity_check', { simple: true }), 'ok');
  } finally {
    db.close();
  }
});

test('多个待应用迁移按编号顺序执行，重复运行保持幂等', (t) => {
  const base = createTempDir(t);
  const dir = createMigrationsDir(base);
  writeSql(dir, '0001_create_items.sql', 'CREATE TABLE items (id INTEGER PRIMARY KEY, name TEXT NOT NULL);');
  writeSql(
    dir,
    '0002_seed_items.sql',
    "INSERT INTO items (id, name) VALUES (1, 'first');\nINSERT INTO items (id, name) VALUES (2, 'second');"
  );

  const db = openMemoryDb();
  try {
    assert.equal(runMigrations(db, dir), 2);
    assert.deepEqual(
      db.prepare('SELECT version FROM schema_migrations ORDER BY version').all(),
      [{ version: 1 }, { version: 2 }]
    );
    assert.deepEqual(db.prepare('SELECT id, name FROM items ORDER BY id').all(), [
      { id: 1, name: 'first' },
      { id: 2, name: 'second' },
    ]);

    const before = db
      .prepare('SELECT version, name, checksum, applied_at FROM schema_migrations ORDER BY version')
      .all();
    assert.equal(runMigrations(db, dir), 2);
    const after = db
      .prepare('SELECT version, name, checksum, applied_at FROM schema_migrations ORDER BY version')
      .all();
    assert.deepEqual(after, before);
    assert.equal(db.prepare('SELECT COUNT(*) AS c FROM items').get().c, 2);
  } finally {
    db.close();
  }
});

test('迁移中途失败时整体回滚，之前的成功版本保留', (t) => {
  const base = createTempDir(t);
  const dir = createMigrationsDir(base);
  writeSql(dir, '0001_create_items.sql', 'CREATE TABLE items (id INTEGER PRIMARY KEY, name TEXT NOT NULL);');
  writeSql(
    dir,
    '0002_broken.sql',
    [
      'CREATE TABLE should_be_rolled_back (id INTEGER PRIMARY KEY);',
      "INSERT INTO items (id, name) VALUES (99, 'must-rollback');",
      'INSERT INTO table_that_does_not_exist (id) VALUES (1);',
    ].join('\n')
  );

  const db = openMemoryDb();
  try {
    assert.throws(() => runMigrations(db, dir), /no such table/i);
    assert.deepEqual(
      db.prepare('SELECT version FROM schema_migrations ORDER BY version').all(),
      [{ version: 1 }]
    );
    assert.equal(db.prepare('SELECT COUNT(*) AS c FROM items').get().c, 0);
    assert.equal(
      db
        .prepare("SELECT COUNT(*) AS c FROM sqlite_master WHERE type = 'table' AND name = 'should_be_rolled_back'")
        .get().c,
      0
    );
  } finally {
    db.close();
  }
});

test('换行差异不改变已应用迁移的校验和，但修改已应用 SQL 会导致启动失败', (t) => {
  const base = createTempDir(t);
  const dir = createMigrationsDir(base);
  const file = path.join(dir, '0001_create_items.sql');
  const original = 'CREATE TABLE items (id INTEGER PRIMARY KEY, name TEXT NOT NULL);\n';
  fs.writeFileSync(file, original, 'utf8');

  const db = openMemoryDb();
  try {
    runMigrations(db, dir);
    const checksum = db.prepare('SELECT checksum FROM schema_migrations').get().checksum;

    fs.writeFileSync(file, original.replace(/\n/g, '\r\n'), 'utf8');
    assert.doesNotThrow(() => runMigrations(db, dir), '仅换行变化不应触发校验和错误');
    assert.equal(db.prepare('SELECT checksum FROM schema_migrations').get().checksum, checksum);

    fs.writeFileSync(file, `${original}-- 修改已应用的迁移\n`, 'utf8');
    assert.throws(() => runMigrations(db, dir), /不一致/);
  } finally {
    db.close();
  }
});

test('数据库已有更高版本或缺失对应迁移记录时拒绝按旧代码继续启动', (t) => {
  const base = createTempDir(t);
  const newerDir = createMigrationsDir(base, 'newer');
  const olderDir = createMigrationsDir(base, 'older');
  writeSql(newerDir, '0001_create_items.sql', 'CREATE TABLE items (id INTEGER PRIMARY KEY);');
  writeSql(newerDir, '0002_extra.sql', 'CREATE TABLE extra (id INTEGER PRIMARY KEY);');
  writeSql(olderDir, '0001_create_items.sql', 'CREATE TABLE items (id INTEGER PRIMARY KEY);');

  const db = openMemoryDb();
  try {
    assert.equal(runMigrations(db, newerDir), 2);
    assert.throws(() => runMigrations(db, olderDir), /不一致/);
    assert.equal(
      db.prepare('SELECT COUNT(*) AS c FROM schema_migrations').get().c,
      2,
      '拒绝启动时不应改动已有迁移记录'
    );
  } finally {
    db.close();
  }
});

test('迁移文件名不合法或版本编号不连续时拒绝执行', (t) => {
  const base = createTempDir(t);
  const gapDir = createMigrationsDir(base, 'gap');
  writeSql(gapDir, '0001_create_items.sql', 'CREATE TABLE items (id INTEGER PRIMARY KEY);');
  writeSql(gapDir, '0003_skip.sql', 'CREATE TABLE skipped (id INTEGER PRIMARY KEY);');

  let db = openMemoryDb();
  try {
    assert.throws(() => runMigrations(db, gapDir), /连续编号/);
    assert.equal(
      db.prepare("SELECT COUNT(*) AS c FROM sqlite_master WHERE type = 'table' AND name = 'items'").get().c,
      0
    );
  } finally {
    db.close();
  }

  const badDir = createMigrationsDir(base, 'bad');
  writeSql(badDir, '0001_bad-name.sql', 'CREATE TABLE items (id INTEGER PRIMARY KEY);');
  db = openMemoryDb();
  try {
    assert.throws(() => runMigrations(db, badDir), /文件名不合法/);
  } finally {
    db.close();
  }
});
