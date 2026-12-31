import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import { openDatabase } from '../server/db.mjs';
import { verifyPassword } from '../server/security.mjs';
import {
  assertBootstrapTargetEmpty,
  bootstrapFirstSuperAdmin,
  BootstrapError,
  BOOTSTRAP_ERROR_CODES,
} from '../server/services/bootstrap-service.mjs';
import { createApp } from '../server/app.mjs';
import { getAuditActionLabel } from '../src/admin-catalog.js';

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SCRIPT = path.join(ROOT_DIR, 'scripts', 'bootstrap-admin.mjs');

function makeTempDir() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sanzencho-bootstrap-'));
  return dir;
}

function createTempDir(t) {
  const dir = makeTempDir();
  t.after(() =>
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 })
  );
  return dir;
}

function runCli(dbPath, args, { input = '', env = {} } = {}) {
  const childEnv = {
    ...process.env,
    NODE_ENV: 'test',
    DATABASE_PATH: dbPath,
    SMTP_HOST: '',
    ...env,
  };
  return spawnSync(process.execPath, [SCRIPT, ...args], {
    cwd: ROOT_DIR,
    input,
    encoding: 'utf8',
    env: childEnv,
    windowsHide: true,
  });
}

function readSnapshot(dbPath) {
  const db = openDatabase(dbPath);
  try {
    return {
      users: db
        .prepare(
          'SELECT id, email, password_hash, display_name, role, email_verified_at, disabled_at FROM users ORDER BY created_at'
        )
        .all(),
      audits: db
        .prepare('SELECT action, actor_id, target_user_id, detail FROM admin_audit_logs ORDER BY created_at')
        .all(),
      sessions: db.prepare('SELECT COUNT(*) AS count FROM sessions').get().count,
      tokens: db.prepare('SELECT COUNT(*) AS count FROM one_time_tokens').get().count,
    };
  } finally {
    db.close();
  }
}

function createClient(baseUrl) {
  let cookie = '';
  async function request(method, urlPath, body) {
    const headers = { Accept: 'application/json' };
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    if (cookie) headers.Cookie = cookie;
    const res = await fetch(baseUrl + urlPath, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    for (const value of res.headers.getSetCookie()) {
      if (!value.startsWith('sanzencho_sid=')) continue;
      const first = value.split(';')[0];
      cookie = first.endsWith('=') ? '' : first;
    }
    const text = await res.text();
    return { status: res.status, body: text ? JSON.parse(text) : null };
  }
  return {
    get: (urlPath) => request('GET', urlPath),
    post: (urlPath, body) => request('POST', urlPath, body),
  };
}

test('初始化服务：空库创建已验证的超级管理员并写入审计，重复执行被拒绝', async (t) => {
  const dir = makeTempDir();
  const dbPath = path.join(dir, 'fresh.db');
  const db = openDatabase(dbPath);
  t.after(() => {
    if (db.open) db.close();
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  });

  await assert.rejects(
    () => bootstrapFirstSuperAdmin({ db, email: 'bad', displayName: '', password: 'short' }),
    (err) => err instanceof BootstrapError && err.code === BOOTSTRAP_ERROR_CODES.INVALID_INPUT
  );
  assert.equal(db.prepare('SELECT COUNT(*) AS count FROM users').get().count, 0);

  const password = 'FirstAdmin#2026';
  const created = await bootstrapFirstSuperAdmin({
    db,
    email: 'FIRST.Admin@Example.com',
    displayName: '初始管理员',
    password,
  });
  assert.deepEqual(created, {
    id: created.id,
    email: 'first.admin@example.com',
    displayName: '初始管理员',
    role: 'super_admin',
    emailVerified: true,
    createdAt: created.createdAt,
  });
  assert.equal(db.prepare('SELECT COUNT(*) AS count FROM sessions').get().count, 0);
  assert.equal(db.prepare('SELECT COUNT(*) AS count FROM one_time_tokens').get().count, 0);
  assert.equal(db.prepare('SELECT COUNT(*) AS count FROM email_outbox').get().count, 0);

  const snapshot = readSnapshot(dbPath);
  assert.equal(snapshot.users.length, 1);
  assert.equal(snapshot.users[0].email_verified_at === null, false);
  assert.equal(snapshot.users[0].disabled_at, null);
  assert.equal(snapshot.users[0].password_hash.startsWith('scrypt$'), true);
  assert.equal(snapshot.users[0].password_hash.includes(password), false);
  assert.equal(await verifyPassword(password, snapshot.users[0].password_hash), true);
  assert.equal(snapshot.audits.length, 1);
  assert.equal(snapshot.audits[0].action, 'bootstrap.super_admin');
  assert.equal(snapshot.audits[0].actor_id, null);
  assert.equal(snapshot.audits[0].target_user_id, created.id);
  assert.deepEqual(JSON.parse(snapshot.audits[0].detail), { source: 'admin:bootstrap' });
  assert.equal(getAuditActionLabel('bootstrap.super_admin'), '初始化超级管理员');

  const before = JSON.stringify(readSnapshot(dbPath));
  await assert.rejects(
    () =>
      bootstrapFirstSuperAdmin({
        db,
        email: 'second@example.com',
        displayName: '另一个管理员',
        password: 'SecondAdmin#2026',
      }),
    (err) =>
      err instanceof BootstrapError && err.code === BOOTSTRAP_ERROR_CODES.DATABASE_NOT_EMPTY
  );
  assert.equal(JSON.stringify(readSnapshot(dbPath)), before);
  assert.throws(
    () => assertBootstrapTargetEmpty(db),
    (err) => err.code === BOOTSTRAP_ERROR_CODES.DATABASE_NOT_EMPTY
  );
});

test('初始化命令：从标准输入读取密码，创建后可用 HTTP 登录并访问管理工具', async (t) => {
  const dir = makeTempDir();
  const dbPath = path.join(dir, 'cli.db');
  const password = 'Bootstrap#Pass2026';
  const cli = runCli(
    dbPath,
    ['--email', 'Root@Example.com', '--name', '站点管理员', '--password-stdin'],
    { input: `${password}\n` }
  );
  assert.equal(cli.status, 0, cli.stderr);
  assert.equal(cli.stdout.includes(password), false);
  assert.equal(cli.stderr.includes(password), false);
  assert.match(cli.stdout, /首个超级管理员已创建/);
  assert.match(cli.stdout, /super_admin/);

  const app = createApp({
    nodeEnv: 'test',
    dbPath,
    rateLimits: false,
    smtp: { host: '' },
  });
  const server = await new Promise((resolve, reject) => {
    const instance = app.listen(0, '127.0.0.1', () => resolve(instance));
    instance.once('error', reject);
  });
  t.after(async () => {
    await new Promise((resolve) => server.close(resolve));
    try {
      app.locals.close();
    } catch {
      /* 已关闭 */
    }
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  });

  const client = createClient(`http://127.0.0.1:${server.address().port}`);
  const login = await client.post('/api/auth/login', {
    email: 'root@example.com',
    password,
  });
  assert.equal(login.status, 200, JSON.stringify(login.body));
  assert.equal(login.body.user.role, 'super_admin');
  assert.equal(login.body.user.emailVerified, true);
  assert.equal(login.body.user.email, 'root@example.com');

  const overview = await client.get('/api/admin/overview');
  assert.equal(overview.status, 200);
  assert.equal(overview.body.users.length, 1);
  assert.equal(overview.body.users[0].role, 'super_admin');
  const bootstrapLog = overview.body.auditLogs.find(
    (log) => log.action === 'bootstrap.super_admin'
  );
  assert.ok(bootstrapLog);
  assert.equal(bootstrapLog.actionLabel, '初始化超级管理员');

  const again = runCli(dbPath, ['--email', 'other@example.com', '--password-stdin'], {
    input: 'OtherAdmin#2026\n',
  });
  assert.equal(again.status, 1);
  assert.match(again.stderr, /拒绝执行首次初始化/);
  const snapshot = readSnapshot(dbPath);
  assert.equal(snapshot.users.length, 1);
  assert.equal(snapshot.audits.length, 1);
});

test('初始化命令：非空库、弱密码、缺失隐藏输入和密码参数都不会修改数据库', (t) => {
  const dir = createTempDir(t);
  const dbPath = path.join(dir, 'guarded.db');
  const existing = runCli(dbPath, ['--email', 'first@example.com', '--password-stdin'], {
    input: 'FirstAdmin#2026\n',
  });
  assert.equal(existing.status, 0, existing.stderr);
  const before = JSON.stringify(readSnapshot(dbPath));

  const nonEmpty = runCli(dbPath, ['--email', 'second@example.com', '--password-stdin'], {
    input: 'SecondAdmin#2026\n',
  });
  assert.equal(nonEmpty.status, 1);
  assert.match(nonEmpty.stderr, /数据库已有 1 个账号/);
  assert.equal(nonEmpty.stdout.includes('SecondAdmin#2026'), false);

  const emptyPath = path.join(dir, 'weak.db');
  const weak = runCli(emptyPath, ['--email', 'weak@example.com', '--password-stdin'], {
    input: 'onlyletters\n',
  });
  assert.equal(weak.status, 1);
  assert.match(weak.stderr, /字母和数字/);

  const noTty = runCli(emptyPath, ['--email', 'notty@example.com'], { input: '' });
  assert.equal(noTty.status, 1);
  assert.match(noTty.stderr, /--password-stdin/);

  const secretArg = runCli(emptyPath, [
    '--email',
    'arg@example.com',
    '--password',
    'ArgPassword#2026',
  ]);
  assert.equal(secretArg.status, 1);
  assert.match(secretArg.stderr, /密码不能作为参数传入/);
  assert.equal(secretArg.stderr.includes('ArgPassword#2026'), false);

  assert.equal(JSON.stringify(readSnapshot(dbPath)), before);
  const emptySnapshot = readSnapshot(emptyPath);
  assert.equal(emptySnapshot.users.length, 0);
  assert.equal(emptySnapshot.audits.length, 0);
});

test('初始化命令：帮助文本说明安全用法，不提供明文密码参数', (t) => {
  const dir = createTempDir(t);
  const help = runCli(path.join(dir, 'help.db'), ['--help']);
  assert.equal(help.status, 0, help.stderr);
  assert.match(help.stdout, /admin:bootstrap/);
  assert.match(help.stdout, /--password-stdin/);
  assert.match(help.stdout, /不接受 --password 参数/);
  assert.equal(fs.existsSync(path.join(dir, 'help.db')), false);
});
