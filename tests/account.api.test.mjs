/**
 * 参禅町 Sanzencho · 账号 / 云数据 API 集成测试
 * 使用 node:test + fetch 对真实监听在临时端口上的 app 做端到端测试；
 * 每个用例使用独立的临时 SQLite 数据库，不接触真实 data/sanzencho.db。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import {
  createApp,
  isLoopbackAddress,
  resolvePublicPath,
  resolveStaticCacheControl,
} from '../server/app.mjs';
import { resolveConfig } from '../server/config.mjs';
import { openDatabase } from '../server/db.mjs';
import { createEmptyState, normalizeSettings } from '../src/core.js';

// 保证“默认关闭开发发件箱”的用例不受外部环境变量影响
delete process.env.DEV_MAILBOX;
delete process.env.EXPOSE_DEV_MAILBOX;

/* ------------------------------------------------------------------ */
/* 测试工具                                                             */
/* ------------------------------------------------------------------ */

function sha256(value) {
  return crypto.createHash('sha256').update(value).digest('hex');
}

/** 启动一个使用临时数据库与临时端口的 app（默认不开启开发发件箱 HTTP 接口）。 */
async function startApp(overrides = {}) {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sanzencho-api-'));
  const dbPath = path.join(tmpDir, 'sanzencho-test.db');
  const app = createApp({
    nodeEnv: 'test',
    dbPath,
    rateLimits: false,
    // 显式关闭 SMTP，避免测试机环境里的 SMTP_HOST 影响结果
    smtp: { host: '' },
    ...overrides,
  });
  const server = await new Promise((resolve, reject) => {
    const instance = app.listen(0, '127.0.0.1', () => resolve(instance));
    instance.once('error', reject);
  });
  const port = server.address().port;
  const baseUrl = `http://127.0.0.1:${port}`;

  const close = async () => {
    await new Promise((resolve) => {
      server.close(() => resolve());
      if (typeof server.closeIdleConnections === 'function') server.closeIdleConnections();
    });
    try {
      app.locals.close();
    } catch {
      /* 忽略重复关闭 */
    }
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
    } catch {
      /* Windows 上偶发文件占用：临时目录会由系统清理 */
    }
  };

  return { app, server, baseUrl, port, dbPath, tmpDir, db: app.locals.db, close };
}

/** 启动显式开启开发发件箱的 app（startApp({ devMailbox: true }) 的简写）。 */
async function startMailboxApp(overrides = {}) {
  return startApp({ devMailbox: true, ...overrides });
}

/** 向真实监听端口发送原始 HTTP 请求（不经过 fetch/URL 对 ".." 的规范化），用于路径绕过回归测试。 */
function rawHttpRequest(baseUrl, rawPath, method = 'GET', headers = {}) {
  const url = new URL(baseUrl);
  return new Promise((resolve, reject) => {
    const req = http.request(
      { host: url.hostname, port: Number(url.port), method, path: rawPath, headers },
      (res) => {
        let text = '';
        res.setEncoding('utf8');
        res.on('data', (chunk) => {
          text += chunk;
        });
        res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: text }));
      }
    );
    req.on('error', reject);
    req.end();
  });
}

/** 带手动 Cookie 罐的 fetch 客户端。 */
function createClient(baseUrl) {
  let cookie = '';
  let setCookies = [];

  async function request(method, urlPath, options = {}) {
    const { body, headers = {}, origin } = options;
    const finalHeaders = {};
    for (const [key, value] of Object.entries(headers)) finalHeaders[key.toLowerCase()] = value;
    if (body !== undefined && !finalHeaders['content-type']) finalHeaders['content-type'] = 'application/json';
    if (cookie && !finalHeaders.cookie) finalHeaders.cookie = cookie;
    if (origin !== undefined) finalHeaders.origin = origin;

    const res = await fetch(baseUrl + urlPath, {
      method,
      headers: finalHeaders,
      body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
      redirect: 'manual',
    });

    setCookies = typeof res.headers.getSetCookie === 'function' ? res.headers.getSetCookie() : [];
    for (const sc of setCookies) {
      const first = sc.split(';')[0];
      const idx = first.indexOf('=');
      if (idx < 0) continue;
      const name = first.slice(0, idx).trim();
      if (name !== 'sanzencho_sid') continue;
      const value = first.slice(idx + 1).trim();
      const attrs = sc.split(';').slice(1).map((part) => part.trim().toLowerCase());
      const expired =
        value === '' ||
        attrs.includes('max-age=0') ||
        attrs.some((a) => a.startsWith('expires=thu, 01 jan 1970'));
      cookie = expired ? '' : first;
    }

    const text = await res.text();
    let parsed = null;
    if (text) {
      try {
        parsed = JSON.parse(text);
      } catch {
        parsed = text;
      }
    }
    return { status: res.status, headers: res.headers, body: parsed, setCookies };
  }

  return {
    get cookie() {
      return cookie;
    },
    get lastSetCookies() {
      return setCookies;
    },
    get: (urlPath, options) => request('GET', urlPath, options),
    post: (urlPath, body, options = {}) => request('POST', urlPath, { ...options, body }),
    put: (urlPath, body, options = {}) => request('PUT', urlPath, { ...options, body }),
    patch: (urlPath, body, options = {}) => request('PATCH', urlPath, { ...options, body }),
    del: (urlPath, options) => request('DELETE', urlPath, options),
    request,
  };
}

/** 从开发发件箱（需 devMailbox:true）按 to / kind 取最新一封邮件；断言响应结构仍为 { ok, emails }。 */
async function latestMail(client, to, kind) {
  const query = new URLSearchParams({ to: String(to).toLowerCase(), kind }).toString();
  const res = await client.get(`/api/dev/outbox?${query}`);
  assert.equal(res.status, 200, `开发发件箱应可用：${JSON.stringify(res.body)}`);
  assert.equal(res.body.ok, true);
  assert.ok(Array.isArray(res.body.emails), 'outbox 返回结构应保持 emails 数组');
  const mail = res.body.emails.find((item) => item.to === String(to).toLowerCase() && item.kind === kind);
  assert.ok(mail, `outbox 中应存在发给 ${to} 的 ${kind} 邮件`);
  return mail;
}

async function latestMailToken(client, to, kind) {
  return (await latestMail(client, to, kind)).token;
}

async function registerAndVerify(client, email, password, displayName) {
  const reg = await client.post('/api/auth/register', { email, password, displayName });
  assert.equal(reg.status, 201, `注册应返回 201：${JSON.stringify(reg.body)}`);
  // 认证响应永远不返回任何原始令牌字段
  assert.deepEqual(reg.body, { ok: true, requiresVerification: true, email: email.trim().toLowerCase() });
  const token = await latestMailToken(client, email, 'email_verify');
  const verify = await client.post('/api/auth/verify-email', { token });
  assert.equal(verify.status, 200, `验证应成功：${JSON.stringify(verify.body)}`);
  return reg;
}

/** 可注入 createApp 的假 SMTP 通道：记录每次尝试，并可控制失败次数与错误码。 */
function createFakeMailTransport() {
  const messages = [];
  let failuresRemaining = 0;
  let failureCode = 'ECONNECTION';
  return {
    messages,
    failNext(count = Infinity, code = 'ECONNECTION') {
      failuresRemaining = count;
      failureCode = code;
    },
    recover() {
      failuresRemaining = 0;
    },
    async sendMail(message) {
      messages.push({ ...message });
      if (failuresRemaining > 0) {
        failuresRemaining -= 1;
        const err = new Error(`模拟 SMTP 发送失败（${failureCode}）`);
        err.code = failureCode;
        throw err;
      }
      return { accepted: [message.to], rejected: [] };
    },
    close() {},
  };
}

function tokenFromFakeMail(message, param) {
  const match = new RegExp(`[?&]${param}=([A-Za-z0-9_-]+)`).exec(message && message.text ? message.text : '');
  assert.ok(match, `模拟邮件中应包含 ${param} 链接`);
  return match[1];
}

async function newLoggedInUser(baseUrl, email, password, displayName) {
  const client = createClient(baseUrl);
  await registerAndVerify(client, email, password, displayName);
  const login = await client.post('/api/auth/login', { email, password });
  assert.equal(login.status, 200, `登录应成功：${JSON.stringify(login.body)}`);
  return { client, user: login.body.user };
}

/** 通过 Cookie 明文找到对应的会话 id（数据库中只存哈希）。 */
function sessionIdForCookie(h, client) {
  const raw = client.cookie.slice(client.cookie.indexOf('=') + 1);
  const row = h.db.prepare('SELECT id FROM sessions WHERE token_hash = ?').get(sha256(raw));
  assert.ok(row, '应能在数据库中找到当前会话');
  return row.id;
}

/** 一份合法的 state 快照（与 src/core.js 的结构一致）。 */
function sampleState() {
  return {
    version: 1,
    settings: normalizeSettings({
      theme: 'dark',
      focusDuration: 45,
      searchEngine: 'baidu',
      background: { auto: false, light: 'KURO_e012a', dark: 'KURO_e101b2' },
      modules: { enabled: ['notes', 'home', 'today', 'calendar', 'tasks'] },
    }),
    events: [
      {
        id: 'evt-1',
        title: '晨间站会',
        date: '2026-12-30',
        start: '09:00',
        end: '09:30',
        category: 'work',
        location: '会议室',
        note: '同步进度',
      },
      {
        id: 'evt-2',
        title: '午间散步',
        date: '2026-12-30',
        start: '12:30',
        end: '13:00',
        category: 'health',
        location: '',
        note: '',
      },
    ],
    tasks: [
      {
        id: 'task-1',
        title: '写周报',
        dueDate: '2026-12-30',
        priority: 'high',
        done: false,
        createdAt: '2026-12-29T08:00:00.000Z',
      },
      {
        id: 'task-2',
        title: '整理书桌',
        dueDate: '',
        priority: 'low',
        done: true,
        createdAt: '2026-12-29T09:00:00.000Z',
      },
    ],
    notes: { '2026-12-30': '今天状态不错' },
    focus: { '2026-12-30': { minutes: 45, sessions: 1 } },
  };
}

/* ------------------------------------------------------------------ */
/* 1. 注册 / 验证 / 登录 / 会话 Cookie / 登出                            */
/* ------------------------------------------------------------------ */

test('注册响应不含任何原始令牌（令牌只经邮件/开发发件箱）；密码以 scrypt 存储；未验证不可登录；验证后可登录并拿到 HttpOnly SameSite=Lax Cookie；登出后失效', async (t) => {
  const h = await startMailboxApp();
  t.after(() => h.close());
  const client = createClient(h.baseUrl);
  const password = 'Passw0rd!';

  // 未登录：/me 返回 200 authenticated:false；其他账号接口 401 UNAUTHENTICATED
  const anonMe = await client.get('/api/auth/me');
  assert.equal(anonMe.status, 200);
  assert.deepEqual(anonMe.body, { ok: true, authenticated: false, user: null });
  const protectedRoutes = [
    ['GET', '/api/account/sessions'],
    ['GET', '/api/account/data'],
    ['PUT', '/api/account/data'],
    ['GET', '/api/account/export'],
    ['PATCH', '/api/account/profile'],
    ['POST', '/api/account/sessions/revoke-others'],
    ['DELETE', '/api/account/sessions/some-session'],
    ['POST', '/api/account/password'],
    ['POST', '/api/account/delete'],
  ];
  for (const [method, route] of protectedRoutes) {
    const r = await client.request(method, route, { body: method === 'GET' ? undefined : {} });
    assert.equal(r.status, 401, `${method} ${route} 未登录应返回 401`);
    assert.equal(r.body.error.code, 'UNAUTHENTICATED', `${method} ${route}`);
  }

  // 注册：邮箱 trim + 小写；显示名 trim
  const reg = await client.post('/api/auth/register', {
    email: '  Alice@Example.COM ',
    password,
    displayName: '  爱丽丝  ',
  });
  assert.equal(reg.status, 201);
  assert.equal(reg.body.ok, true);
  assert.equal(reg.body.requiresVerification, true);
  assert.equal(reg.body.email, 'alice@example.com');
  // 响应体只有这三个字段，永远不包含 devVerificationToken / devResetToken 等原始令牌
  assert.deepEqual(reg.body, { ok: true, requiresVerification: true, email: 'alice@example.com' });
  assert.equal(JSON.stringify(reg.body).includes('Token'), false);
  // 从显式开启（仅测试/本地）的开发发件箱按收件人 + 类型取最新令牌
  const verifyToken = await latestMailToken(client, 'alice@example.com', 'email_verify');
  assert.match(verifyToken, /^[A-Za-z0-9_-]{43}$/);

  // DB：密码不是明文、是 scrypt 格式；账号初始状态正确
  const row = h.db.prepare('SELECT * FROM users WHERE email = ?').get('alice@example.com');
  assert.ok(row, '应已创建待验证账号');
  assert.notEqual(row.password_hash, password);
  assert.ok(!row.password_hash.includes(password), '哈希中不应出现明文密码');
  assert.match(row.password_hash, /^scrypt\$\d+\$\d+\$\d+\$[A-Za-z0-9_-]+\$[A-Za-z0-9_-]+$/);
  assert.equal(row.email_verified_at, null);
  assert.equal(row.display_name, '爱丽丝');
  assert.equal(row.avatar, 'initial');
  assert.equal(row.role, 'user');

  // 验证令牌只存 SHA-256 哈希
  const tokenRow = h.db.prepare("SELECT * FROM one_time_tokens WHERE user_id = ? AND type = 'email_verify'").get(row.id);
  assert.ok(tokenRow);
  assert.notEqual(tokenRow.token_hash, verifyToken);
  assert.equal(tokenRow.token_hash, sha256(verifyToken));
  assert.ok(Date.parse(tokenRow.expires_at) - Date.parse(tokenRow.created_at) === 24 * 60 * 60 * 1000, '验证令牌有效期为 24 小时');

  // 未验证不能登录
  const early = await client.post('/api/auth/login', { email: 'alice@example.com', password });
  assert.equal(early.status, 403);
  assert.equal(early.body.error.code, 'EMAIL_NOT_VERIFIED');

  // 验证成功；令牌一次性
  const verify = await client.post('/api/auth/verify-email', { token: verifyToken });
  assert.equal(verify.status, 200);
  assert.deepEqual(verify.body, { ok: true });
  assert.ok(h.db.prepare('SELECT email_verified_at FROM users WHERE id = ?').get(row.id).email_verified_at);
  assert.ok(h.db.prepare('SELECT used_at FROM one_time_tokens WHERE id = ?').get(tokenRow.id).used_at);
  const reuse = await client.post('/api/auth/verify-email', { token: verifyToken });
  assert.equal(reuse.status, 400);
  assert.equal(reuse.body.error.code, 'INVALID_TOKEN');
  const unknownToken = await client.post('/api/auth/verify-email', { token: 'x'.repeat(43) });
  assert.equal(unknownToken.status, 400);
  assert.equal(unknownToken.body.error.code, 'INVALID_TOKEN');

  // 登录成功：公开用户对象 + 安全 Cookie
  const login = await client.post('/api/auth/login', { email: 'ALICE@example.com', password });
  assert.equal(login.status, 200);
  assert.equal(login.body.ok, true);
  const u = login.body.user;
  assert.equal(u.email, 'alice@example.com');
  assert.equal(u.displayName, '爱丽丝');
  assert.equal(u.emailVerified, true);
  assert.equal(u.avatar, 'initial');
  assert.equal(u.role, 'user');
  assert.match(u.id, /^[0-9a-f-]{36}$/);
  assert.ok(!Number.isNaN(Date.parse(u.createdAt)));
  assert.equal(u.password_hash, undefined);
  assert.equal(u.passwordHash, undefined);
  assert.deepEqual(Object.keys(u).sort(), ['avatar', 'avatarUpdatedAt', 'createdAt', 'displayName', 'email', 'emailVerified', 'id', 'role']);

  const setCookie = login.setCookies.find((c) => c.startsWith('sanzencho_sid='));
  assert.ok(setCookie, '登录应设置 sanzencho_sid Cookie');
  assert.match(setCookie, /HttpOnly/i);
  assert.match(setCookie, /SameSite=Lax/i);
  assert.match(setCookie, /Path=\//i);
  assert.match(setCookie, /Max-Age=2592000/);
  assert.doesNotMatch(setCookie, /;\s*Secure/i, '测试环境（非 production）不应带 Secure');

  // 会话表只存令牌哈希，并记录设备 / IP / UA / 时间
  const rawToken = setCookie.split(';')[0].slice('sanzencho_sid='.length);
  const sessionRow = h.db.prepare('SELECT * FROM sessions').get();
  assert.ok(sessionRow);
  assert.notEqual(sessionRow.token_hash, rawToken);
  assert.equal(sessionRow.token_hash, sha256(rawToken));
  assert.equal(sessionRow.user_id, row.id);
  assert.equal(typeof sessionRow.device, 'string');
  assert.ok(sessionRow.device.length > 0);
  assert.ok(sessionRow.ip.length > 0);
  assert.equal(typeof sessionRow.user_agent, 'string');
  assert.ok(sessionRow.user_agent.length > 0);
  assert.ok(sessionRow.created_at && sessionRow.last_seen_at && sessionRow.expires_at, '应记录时间字段');
  assert.equal(sessionRow.revoked_at, null);
  assert.equal(Date.parse(sessionRow.expires_at) - Date.parse(sessionRow.created_at), 30 * 24 * 60 * 60 * 1000, '会话有效期 30 天');

  // /me 正确
  const me = await client.get('/api/auth/me');
  assert.equal(me.status, 200);
  assert.equal(me.body.authenticated, true);
  assert.deepEqual(me.body.user, u);

  // 登出：撤销当前会话并清除 Cookie；未登录调用也成功
  const oldCookie = client.cookie;
  const logout = await client.post('/api/auth/logout', {});
  assert.equal(logout.status, 200);
  assert.deepEqual(logout.body, { ok: true });
  assert.equal(client.cookie, '');
  const logoutAgain = await client.post('/api/auth/logout', {});
  assert.equal(logoutAgain.status, 200);
  assert.deepEqual(logoutAgain.body, { ok: true });

  const meAfter = await client.get('/api/auth/me');
  assert.equal(meAfter.status, 200);
  assert.deepEqual(meAfter.body, { ok: true, authenticated: false, user: null });
  // 旧 Cookie 对应会话已失效
  const withOldCookie = await client.get('/api/auth/me', { headers: { cookie: oldCookie } });
  assert.equal(withOldCookie.status, 200);
  assert.equal(withOldCookie.body.authenticated, false);
  const accountWithOldCookie = await client.get('/api/account/sessions', { headers: { cookie: oldCookie } });
  assert.equal(accountWithOldCookie.status, 401);
  assert.equal(accountWithOldCookie.body.error.code, 'UNAUTHENTICATED');
  assert.ok(h.db.prepare('SELECT revoked_at FROM sessions WHERE id = ?').get(sessionRow.id).revoked_at, '登出应写入 revoked_at');
});

/* ------------------------------------------------------------------ */
/* 2. 重复注册 / 未验证复用 / resend 不泄露                              */
/* ------------------------------------------------------------------ */

test('重复注册：已验证 409 EMAIL_TAKEN；未验证邮箱重复注册只重发验证邮件，不覆盖原密码/昵称（防接管）；resend 不泄露邮箱是否存在', async (t) => {
  const h = await startMailboxApp();
  t.after(() => h.close());
  const c = createClient(h.baseUrl);

  // 新邮箱 / 不存在邮箱的 resend 与 forgot：202 {ok:true} 且不返回任何令牌、不发信
  const r0 = await c.post('/api/auth/verify-email/resend', { email: 'nobody@example.com' });
  assert.equal(r0.status, 202);
  assert.deepEqual(r0.body, { ok: true });
  const f0 = await c.post('/api/auth/password/forgot', { email: 'nobody@example.com' });
  assert.equal(f0.status, 202);
  assert.deepEqual(f0.body, { ok: true });
  assert.equal((await c.get('/api/dev/outbox')).body.emails.length, 0);

  // 第一次注册（未验证）：初始密码 / 昵称属于原注册者
  const reg1 = await c.post('/api/auth/register', { email: 'bob@example.com', password: 'Passw0rd1', displayName: 'Bob' });
  assert.equal(reg1.status, 201);
  assert.deepEqual(reg1.body, { ok: true, requiresVerification: true, email: 'bob@example.com' });
  assert.equal('devVerificationToken' in reg1.body, false);
  const token1 = await latestMailToken(c, 'bob@example.com', 'email_verify');
  assert.equal(typeof token1, 'string');

  // 攻击者用同一未验证邮箱 + 自己的密码 / 昵称再次注册：
  // 必须返回与全新注册相同的 201 响应，只重发验证邮件；绝不覆盖原 password_hash / display_name / avatar
  const reg2 = await c.post('/api/auth/register', { email: 'BOB@example.com', password: 'AttackerPassw0rd2', displayName: 'Attacker' });
  assert.equal(reg2.status, 201);
  assert.deepEqual(reg2.body, { ok: true, requiresVerification: true, email: 'bob@example.com' });
  assert.equal(JSON.stringify(reg2.body).includes('Token'), false);
  const token2 = await latestMailToken(c, 'bob@example.com', 'email_verify');
  assert.equal(typeof token2, 'string');
  assert.notEqual(token2, token1);
  assert.equal(h.db.prepare('SELECT COUNT(*) AS c FROM users WHERE email = ?').get('bob@example.com').c, 1, '未验证重复注册不应新建账号');
  const bobRow = h.db.prepare('SELECT * FROM users WHERE email = ?').get('bob@example.com');
  assert.equal(bobRow.display_name, 'Bob', 'displayName 必须保持最初注册值');
  assert.equal(bobRow.avatar, 'initial', 'avatar 必须保持最初值');
  assert.equal(bobRow.email_verified_at, null);
  // 旧验证令牌作废；新令牌（邮件发给原注册邮箱）生效
  const oldTokenAttempt = await c.post('/api/auth/verify-email', { token: token1 });
  assert.equal(oldTokenAttempt.status, 400, '旧验证令牌应已作废');
  assert.equal(oldTokenAttempt.body.error.code, 'INVALID_TOKEN');
  // 验证前：初始密码 → 403 EMAIL_NOT_VERIFIED；攻击者密码 → 401 INVALID_CREDENTIALS（密码未被覆盖）
  const beforeVerifyInitial = await c.post('/api/auth/login', { email: 'bob@example.com', password: 'Passw0rd1' });
  assert.equal(beforeVerifyInitial.status, 403);
  assert.equal(beforeVerifyInitial.body.error.code, 'EMAIL_NOT_VERIFIED');
  const beforeVerifyAttacker = await c.post('/api/auth/login', { email: 'bob@example.com', password: 'AttackerPassw0rd2' });
  assert.equal(beforeVerifyAttacker.status, 401);
  assert.equal(beforeVerifyAttacker.body.error.code, 'INVALID_CREDENTIALS');
  // 新令牌验证成功
  assert.equal((await c.post('/api/auth/verify-email', { token: token2 })).status, 200);
  // 只能用最初密码登录；攻击者的新密码不能登录；displayName 仍是最初值
  const attackerLogin = await c.post('/api/auth/login', { email: 'bob@example.com', password: 'AttackerPassw0rd2' });
  assert.equal(attackerLogin.status, 401);
  assert.equal(attackerLogin.body.error.code, 'INVALID_CREDENTIALS');
  const initialLogin = await c.post('/api/auth/login', { email: 'bob@example.com', password: 'Passw0rd1' });
  assert.equal(initialLogin.status, 200);
  assert.equal(initialLogin.body.user.displayName, 'Bob');
  assert.equal(initialLogin.body.user.emailVerified, true);

  // 已验证邮箱重复注册：409 EMAIL_TAKEN，不改变账号
  const dup = await c.post('/api/auth/register', { email: 'BOB@example.com', password: 'Another0ne3', displayName: 'Bob3' });
  assert.equal(dup.status, 409);
  assert.equal(dup.body.error.code, 'EMAIL_TAKEN');
  assert.equal(h.db.prepare('SELECT COUNT(*) AS c FROM users WHERE email = ?').get('bob@example.com').c, 1);
  assert.equal(h.db.prepare('SELECT display_name FROM users WHERE email = ?').get('bob@example.com').display_name, 'Bob');
  // 已验证后攻击者密码仍无效，原密码仍有效
  assert.equal((await c.post('/api/auth/login', { email: 'bob@example.com', password: 'AttackerPassw0rd2' })).status, 401);
  assert.equal((await c.post('/api/auth/login', { email: 'bob@example.com', password: 'Passw0rd1' })).status, 200);

  // resend：已验证账号 → 202 {ok:true}、不发信
  const mailCountBefore = (await c.get('/api/dev/outbox')).body.emails.length;
  const rVerified = await c.post('/api/auth/verify-email/resend', { email: 'bob@example.com' });
  assert.equal(rVerified.status, 202);
  assert.deepEqual(rVerified.body, { ok: true });
  // resend：不存在账号 → 202 {ok:true}、不发信
  const rMissing = await c.post('/api/auth/verify-email/resend', { email: 'missing@example.com' });
  assert.equal(rMissing.status, 202);
  assert.deepEqual(rMissing.body, { ok: true });
  // resend：格式非法 → 同样 202 {ok:true}
  const rBad = await c.post('/api/auth/verify-email/resend', { email: 'not-an-email' });
  assert.equal(rBad.status, 202);
  assert.deepEqual(rBad.body, { ok: true });
  // 缺少 email 字段 → 400 VALIDATION_ERROR
  const rEmpty = await c.post('/api/auth/verify-email/resend', {});
  assert.equal(rEmpty.status, 400);
  assert.equal(rEmpty.body.error.code, 'VALIDATION_ERROR');
  assert.equal((await c.get('/api/dev/outbox')).body.emails.length, mailCountBefore, '已验证 / 不存在 / 非法邮箱不应发信');

  // resend：存在未验证账号 → 202 {ok:true}（不含令牌），新令牌经发件箱获取后生效、旧令牌作废
  const reg3 = await c.post('/api/auth/register', { email: 'carol@example.com', password: 'Passw0rd3', displayName: 'Carol' });
  assert.equal(reg3.status, 201);
  const t3 = await latestMailToken(c, 'carol@example.com', 'email_verify');
  const mailCountCarol = (await c.get('/api/dev/outbox')).body.emails.length;
  const rResend = await c.post('/api/auth/verify-email/resend', { email: 'CAROL@example.com' });
  assert.equal(rResend.status, 202);
  assert.deepEqual(rResend.body, { ok: true });
  assert.equal('devVerificationToken' in rResend.body, false);
  const tResend = await latestMailToken(c, 'carol@example.com', 'email_verify');
  assert.notEqual(tResend, t3);
  assert.equal((await c.get('/api/dev/outbox')).body.emails.length, mailCountCarol + 1, 'resend 应只新增一封验证邮件');
  assert.equal((await c.post('/api/auth/verify-email', { token: t3 })).status, 400);
  assert.equal((await c.post('/api/auth/verify-email', { token: tResend })).status, 200);

  // 开发发件箱：最新在前，字段齐全（含收件人 / 类型 / 主题 / 令牌 / 时间）；支持 to/kind 过滤
  const outbox = await c.get('/api/dev/outbox');
  assert.equal(outbox.status, 200);
  assert.equal(outbox.body.ok, true);
  assert.ok(outbox.body.emails.length >= 4);
  const latest = outbox.body.emails[0];
  assert.equal(latest.to, 'carol@example.com');
  assert.equal(latest.kind, 'email_verify');
  assert.equal(latest.token, tResend);
  assert.ok(latest.id && latest.subject && latest.createdAt && latest.expiresAt);
  for (let i = 1; i < outbox.body.emails.length; i += 1) {
    assert.ok(Date.parse(outbox.body.emails[i - 1].createdAt) >= Date.parse(outbox.body.emails[i].createdAt), 'outbox 应按时间倒序');
  }
  const filteredCarol = await c.get('/api/dev/outbox?to=carol@example.com&kind=email_verify');
  assert.equal(filteredCarol.status, 200);
  assert.ok(filteredCarol.body.emails.length >= 1);
  assert.ok(filteredCarol.body.emails.every((e) => e.to === 'carol@example.com' && e.kind === 'email_verify'));
  assert.equal(filteredCarol.body.emails[0].token, tResend);
  const filteredNone = await c.get('/api/dev/outbox?to=nobody@example.com');
  assert.deepEqual(filteredNone.body, { ok: true, emails: [] });

  // 过期的验证令牌 → 400 INVALID_TOKEN
  const reg4 = await c.post('/api/auth/register', { email: 'dave@example.com', password: 'Passw0rd4', displayName: 'Dave' });
  assert.equal(reg4.status, 201);
  const t4 = await latestMailToken(c, 'dave@example.com', 'email_verify');
  h.db
    .prepare("UPDATE one_time_tokens SET expires_at = ? WHERE type = 'email_verify' AND used_at IS NULL AND user_id = (SELECT id FROM users WHERE email = ?)")
    .run(new Date(Date.now() - 1000).toISOString(), 'dave@example.com');
  const expired = await c.post('/api/auth/verify-email', { token: t4 });
  assert.equal(expired.status, 400);
  assert.equal(expired.body.error.code, 'INVALID_TOKEN');
});

/* ------------------------------------------------------------------ */
/* 3. 登录错误统一 / Cookie / me / logout                               */
/* ------------------------------------------------------------------ */

test('错误密码与不存在账号统一 401 INVALID_CREDENTIALS；会话 Cookie 为 HttpOnly；/me 正确；logout 后会话失效', async (t) => {
  const h = await startMailboxApp();
  t.after(() => h.close());
  const c = createClient(h.baseUrl);
  await registerAndVerify(c, 'erin@example.com', 'Passw0rd!', 'Erin');

  const wrongPw = await c.post('/api/auth/login', { email: 'erin@example.com', password: 'WrongPass1' });
  assert.equal(wrongPw.status, 401);
  assert.equal(wrongPw.body.error.code, 'INVALID_CREDENTIALS');
  assert.deepEqual(Object.keys(wrongPw.body.error).sort(), ['code', 'message']);

  const noUser = await c.post('/api/auth/login', { email: 'ghost@example.com', password: 'Passw0rd!' });
  assert.equal(noUser.status, 401);
  assert.equal(noUser.body.error.code, 'INVALID_CREDENTIALS');
  assert.equal(noUser.body.error.message, wrongPw.body.error.message, '两种失败的响应体应一致（不泄露账号是否存在）');

  // 缺少字段同样统一 401
  const missing = await c.post('/api/auth/login', { email: 'erin@example.com' });
  assert.equal(missing.status, 401);
  assert.equal(missing.body.error.code, 'INVALID_CREDENTIALS');

  const login = await c.post('/api/auth/login', { email: 'erin@example.com', password: 'Passw0rd!' });
  assert.equal(login.status, 200);
  assert.equal(login.body.ok, true);
  const sc = login.setCookies.find((x) => x.startsWith('sanzencho_sid='));
  assert.ok(sc);
  assert.match(sc, /HttpOnly/i);
  assert.match(sc, /SameSite=Lax/i);

  const me = await c.get('/api/auth/me');
  assert.equal(me.status, 200);
  assert.equal(me.body.ok, true);
  assert.equal(me.body.authenticated, true);
  assert.equal(me.body.user.id, login.body.user.id);
  assert.equal(me.body.user.email, 'erin@example.com');

  const oldCookie = c.cookie;
  const logout = await c.post('/api/auth/logout', {});
  assert.equal(logout.status, 200);
  assert.deepEqual(logout.body, { ok: true });
  assert.equal(c.cookie, '');

  const stale = await c.get('/api/account/sessions', { headers: { cookie: oldCookie } });
  assert.equal(stale.status, 401);
  assert.equal(stale.body.error.code, 'UNAUTHENTICATED');
  const staleMe = await c.get('/api/auth/me', { headers: { cookie: oldCookie } });
  assert.equal(staleMe.body.authenticated, false);
});

test('禁用账号：登录返回 403 ACCOUNT_DISABLED；已有会话失效；密码错误时仍统一 401', async (t) => {
  const h = await startMailboxApp();
  t.after(() => h.close());
  const { client, user } = await newLoggedInUser(h.baseUrl, 'disabled@example.com', 'Passw0rd!', 'Disabled');
  const cookie = client.cookie;

  h.db.prepare('UPDATE users SET disabled_at = ? WHERE id = ?').run(new Date().toISOString(), user.id);

  const login = await createClient(h.baseUrl).post('/api/auth/login', { email: 'disabled@example.com', password: 'Passw0rd!' });
  assert.equal(login.status, 403);
  assert.equal(login.body.error.code, 'ACCOUNT_DISABLED');

  // 已有会话立即失效
  const withCookie = await client.get('/api/account/sessions', { headers: { cookie } });
  assert.equal(withCookie.status, 401);
  assert.equal(withCookie.body.error.code, 'UNAUTHENTICATED');

  // 密码错误时不泄露禁用状态
  const wrong = await createClient(h.baseUrl).post('/api/auth/login', { email: 'disabled@example.com', password: 'WrongPass1' });
  assert.equal(wrong.status, 401);
  assert.equal(wrong.body.error.code, 'INVALID_CREDENTIALS');
});

/* ------------------------------------------------------------------ */
/* 4. 忘记密码 / 重置密码                                               */
/* ------------------------------------------------------------------ */

test('忘记密码：不存在邮箱也 202；重置令牌一次性且新请求令旧令牌失效；重置后旧会话失效、旧密码不能登录、新密码可登录', async (t) => {
  const h = await startMailboxApp();
  t.after(() => h.close());
  const c = createClient(h.baseUrl);

  // 不存在邮箱：202 {ok:true}、无任何 dev 令牌字段、不发信
  const f0 = await c.post('/api/auth/password/forgot', { email: 'ghost@example.com' });
  assert.equal(f0.status, 202);
  assert.deepEqual(f0.body, { ok: true });
  const fBad = await c.post('/api/auth/password/forgot', { email: '###' });
  assert.equal(fBad.status, 202);
  assert.deepEqual(fBad.body, { ok: true });
  const fEmpty = await c.post('/api/auth/password/forgot', {});
  assert.equal(fEmpty.status, 400);
  assert.equal(fEmpty.body.error.code, 'VALIDATION_ERROR');
  assert.equal((await c.get('/api/dev/outbox')).body.emails.length, 0);

  const { client, user } = await newLoggedInUser(h.baseUrl, 'frank@example.com', 'OldPassw0rd!', 'Frank');

  // 第一次忘记密码
  const forgot1 = await client.post('/api/auth/password/forgot', { email: 'frank@example.com' });
  assert.equal(forgot1.status, 202);
  assert.deepEqual(forgot1.body, { ok: true });
  assert.equal(JSON.stringify(forgot1.body).includes('Token'), false);
  const reset1 = await latestMailToken(client, 'frank@example.com', 'password_reset');
  assert.equal(typeof reset1, 'string');
  // 令牌只存哈希
  const resetRow = h.db.prepare("SELECT * FROM one_time_tokens WHERE type = 'password_reset' AND used_at IS NULL").get();
  assert.ok(resetRow);
  assert.equal(resetRow.token_hash, sha256(reset1));
  assert.equal(Date.parse(resetRow.expires_at) - Date.parse(resetRow.created_at), 30 * 60 * 1000, '重置令牌有效期 30 分钟');

  // 第二次忘记密码：旧重置令牌失效
  const forgot2 = await client.post('/api/auth/password/forgot', { email: 'FRANK@example.com' });
  assert.equal(forgot2.status, 202);
  assert.deepEqual(forgot2.body, { ok: true });
  const reset2 = await latestMailToken(client, 'frank@example.com', 'password_reset');
  assert.equal(typeof reset2, 'string');
  assert.notEqual(reset1, reset2);
  const oldToken = await client.post('/api/auth/password/reset', { token: reset1, newPassword: 'NewPassw0rd!' });
  assert.equal(oldToken.status, 400);
  assert.equal(oldToken.body.error.code, 'INVALID_TOKEN');

  // 无效令牌 → 400 INVALID_TOKEN
  const bogus = await client.post('/api/auth/password/reset', { token: 'not-a-real-token', newPassword: 'NewPassw0rd!' });
  assert.equal(bogus.status, 400);
  assert.equal(bogus.body.error.code, 'INVALID_TOKEN');

  // 重置成功
  const reset = await client.post('/api/auth/password/reset', { token: reset2, newPassword: 'NewPassw0rd!' });
  assert.equal(reset.status, 200);
  assert.deepEqual(reset.body, { ok: true });

  // 令牌一次性：不能复用
  const reuse = await client.post('/api/auth/password/reset', { token: reset2, newPassword: 'AnotherPassw0rd!' });
  assert.equal(reuse.status, 400);
  assert.equal(reuse.body.error.code, 'INVALID_TOKEN');

  // 旧会话全部失效
  assert.equal((await client.get('/api/auth/me')).body.authenticated, false);
  const oldSessionApi = await client.get('/api/account/sessions');
  assert.equal(oldSessionApi.status, 401);
  assert.ok(h.db.prepare('SELECT COUNT(*) AS c FROM sessions WHERE user_id = ? AND revoked_at IS NULL').get(user.id).c === 0, '重置后不应有活动会话');

  // 旧密码不能登录，新密码可以
  const oldLogin = await client.post('/api/auth/login', { email: 'frank@example.com', password: 'OldPassw0rd!' });
  assert.equal(oldLogin.status, 401);
  assert.equal(oldLogin.body.error.code, 'INVALID_CREDENTIALS');
  const newLogin = await client.post('/api/auth/login', { email: 'frank@example.com', password: 'NewPassw0rd!' });
  assert.equal(newLogin.status, 200);
  assert.equal(newLogin.body.user.id, user.id);

  // 过期的重置令牌 → 400 INVALID_TOKEN
  const forgot3 = await client.post('/api/auth/password/forgot', { email: 'frank@example.com' });
  assert.deepEqual(forgot3.body, { ok: true });
  const reset3 = await latestMailToken(client, 'frank@example.com', 'password_reset');
  h.db
    .prepare("UPDATE one_time_tokens SET expires_at = ? WHERE type = 'password_reset' AND token_hash = ?")
    .run(new Date(Date.now() - 1000).toISOString(), sha256(reset3));
  const expired = await client.post('/api/auth/password/reset', { token: reset3, newPassword: 'Xpassw0rd!9' });
  assert.equal(expired.status, 400);
  assert.equal(expired.body.error.code, 'INVALID_TOKEN');

  // 新密码不合规 → 400 VALIDATION_ERROR
  const weak = await client.post('/api/auth/password/reset', { token: 'whatever', newPassword: 'short' });
  assert.equal(weak.status, 400);
  assert.equal(weak.body.error.code, 'VALIDATION_ERROR');

  // 开发发件箱包含重置邮件
  const outbox = await client.get('/api/dev/outbox');
  assert.ok(outbox.body.emails.some((e) => e.kind === 'password_reset' && e.to === 'frank@example.com'));
  // 按 to/kind 过滤只返回匹配邮件
  const resetMails = await client.get('/api/dev/outbox?to=frank@example.com&kind=password_reset');
  assert.equal(resetMails.status, 200);
  assert.ok(resetMails.body.emails.length >= 3);
  assert.ok(resetMails.body.emails.every((e) => e.kind === 'password_reset' && e.to === 'frank@example.com'));
});

/* ------------------------------------------------------------------ */
/* 5. 多设备会话管理                                                    */
/* ------------------------------------------------------------------ */

test('多设备会话：sessions 列表 current 正确；revoke-others 后旧设备 401；删除指定会话生效', async (t) => {
  const h = await startMailboxApp();
  t.after(() => h.close());
  const a = createClient(h.baseUrl);
  await registerAndVerify(a, 'grace@example.com', 'Passw0rd!', 'Grace');

  // 设备 A（registerAndVerify 未登录；这里登录 A、B 两台“设备”）
  const loginA = await a.post(
    '/api/auth/login',
    { email: 'grace@example.com', password: 'Passw0rd!' },
    { headers: { 'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120.0.0.0 Safari/537.36 DeviceA' } }
  );
  assert.equal(loginA.status, 200);

  const b = createClient(h.baseUrl);
  const loginB = await b.post(
    '/api/auth/login',
    { email: 'grace@example.com', password: 'Passw0rd!' },
    { headers: { 'user-agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Firefox/121.0 DeviceB' } }
  );
  assert.equal(loginB.status, 200);

  const idA = sessionIdForCookie(h, a);
  const idB = sessionIdForCookie(h, b);
  assert.notEqual(idA, idB);

  const listA = await a.get('/api/account/sessions');
  assert.equal(listA.status, 200);
  assert.equal(listA.body.ok, true);
  assert.equal(listA.body.sessions.length, 2);
  for (const s of listA.body.sessions) {
    assert.deepEqual(Object.keys(s).sort(), ['createdAt', 'current', 'device', 'expiresAt', 'id', 'ip', 'lastSeenAt']);
    assert.equal(typeof s.current, 'boolean');
    assert.ok(s.id && s.device && s.ip && s.createdAt && s.lastSeenAt && s.expiresAt);
  }
  // current 标记正确：各自列表里只有自己的会话 current
  assert.deepEqual(listA.body.sessions.filter((s) => s.current).map((s) => s.id), [idA]);
  assert.equal(listA.body.sessions.find((s) => s.id === idB).current, false);
  const listB = await b.get('/api/account/sessions');
  assert.deepEqual(listB.body.sessions.filter((s) => s.current).map((s) => s.id), [idB]);
  // 设备标签由 UA 推导
  const devices = listA.body.sessions.map((s) => s.device).sort();
  assert.deepEqual(devices, ['Chrome · Windows', 'Firefox · macOS']);
  // 按 lastSeenAt 降序
  for (let i = 1; i < listA.body.sessions.length; i += 1) {
    assert.ok(Date.parse(listA.body.sessions[i - 1].lastSeenAt) >= Date.parse(listA.body.sessions[i].lastSeenAt));
  }

  // 只显示未撤销且未过期：手动插入一条已撤销 / 已过期会话
  const past = new Date(Date.now() - 60_000).toISOString();
  h.db
    .prepare(
      "INSERT INTO sessions (id, user_id, token_hash, device, ip, user_agent, created_at, last_seen_at, expires_at, revoked_at) VALUES (?, ?, ?, 'old', '127.0.0.1', 'x', ?, ?, ?, ?)"
    )
    .run('expired-session', loginA.body.user.id, sha256('expired-token'), past, past, past, null);
  h.db
    .prepare(
      "INSERT INTO sessions (id, user_id, token_hash, device, ip, user_agent, created_at, last_seen_at, expires_at, revoked_at) VALUES (?, ?, ?, 'revoked', '127.0.0.1', 'x', ?, ?, ?, ?)"
    )
    .run('revoked-session', loginA.body.user.id, sha256('revoked-token'), past, past, new Date(Date.now() + 60_000).toISOString(), past);
  const filtered = await a.get('/api/account/sessions');
  assert.equal(filtered.body.sessions.length, 2, '已撤销 / 已过期的会话不应出现在列表中');
  assert.ok(!filtered.body.sessions.some((s) => s.id === 'expired-session' || s.id === 'revoked-session'));

  // revoke-others：旧设备 B 失效，当前设备 A 仍有效
  const revoke = await a.post('/api/account/sessions/revoke-others', {});
  assert.equal(revoke.status, 200);
  assert.equal(revoke.body.ok, true);
  assert.equal(revoke.body.revoked, 1);
  assert.equal((await b.get('/api/account/sessions')).status, 401);
  assert.equal((await b.get('/api/auth/me')).body.authenticated, false);
  assert.equal((await a.get('/api/auth/me')).body.authenticated, true);
  const listA2 = await a.get('/api/account/sessions');
  assert.equal(listA2.body.sessions.length, 1);
  assert.equal(listA2.body.sessions[0].id, idA);
  assert.equal(listA2.body.sessions[0].current, true);
  // 再次 revoke-others：没有可撤销的会话
  const revokeAgain = await a.post('/api/account/sessions/revoke-others', {});
  assert.equal(revokeAgain.body.revoked, 0);
  // 已撤销的会话再删除 → 404
  const delRevoked = await a.del(`/api/account/sessions/${idB}`);
  assert.equal(delRevoked.status, 404);
  assert.equal(delRevoked.body.error.code, 'SESSION_NOT_FOUND');

  // 登录第三台设备 C，从 A 删除 C 的指定会话
  const c = createClient(h.baseUrl);
  const loginC = await c.post(
    '/api/auth/login',
    { email: 'grace@example.com', password: 'Passw0rd!' },
    { headers: { 'user-agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Version/17.0 Mobile/15E148 Safari/604.1' } }
  );
  assert.equal(loginC.status, 200);
  const idC = sessionIdForCookie(h, c);
  const listA3 = await a.get('/api/account/sessions');
  assert.equal(listA3.body.sessions.length, 2);
  const sessionC = listA3.body.sessions.find((s) => s.id === idC);
  assert.ok(sessionC);
  assert.equal(sessionC.current, false);
  assert.equal(sessionC.device, 'Safari · iOS');

  const delC = await a.del(`/api/account/sessions/${idC}`);
  assert.equal(delC.status, 200);
  assert.deepEqual(delC.body, { ok: true });
  assert.equal((await c.get('/api/account/sessions')).status, 401, '被删除的会话应立即失效');
  assert.equal((await a.get('/api/account/sessions')).body.sessions.length, 1);

  // 删除不存在 / 非法的会话 id → 404
  assert.equal((await a.del('/api/account/sessions/not-a-session')).status, 404);
  assert.equal((await a.del(`/api/account/sessions/${'x'.repeat(200)}`)).status, 404);

  // 删除当前会话：Cookie 清除、后续请求 401
  const delSelf = await a.del(`/api/account/sessions/${idA}`);
  assert.equal(delSelf.status, 200);
  assert.equal(a.cookie, '', '撤销当前会话应清除 Cookie');
  assert.equal((await a.get('/api/account/sessions')).status, 401);
});

/* ------------------------------------------------------------------ */
/* 6. 资料 / 修改密码 / 删除账号                                         */
/* ------------------------------------------------------------------ */

test('profile 更新 displayName/avatar 且拒绝非法值；修改密码错误 current 被拒、成功后撤销其他会话；账号删除为硬删除并级联清理', async (t) => {
  const h = await startMailboxApp();
  t.after(() => h.close());
  const { client: a, user } = await newLoggedInUser(h.baseUrl, 'heidi@example.com', 'Passw0rd!', 'Heidi');
  const b = createClient(h.baseUrl);
  assert.equal((await b.post('/api/auth/login', { email: 'heidi@example.com', password: 'Passw0rd!' })).status, 200);

  // profile：更新 displayName（trim）
  const p1 = await a.patch('/api/account/profile', { displayName: '  Heidi W.  ' });
  assert.equal(p1.status, 200);
  assert.equal(p1.body.ok, true);
  assert.equal(p1.body.user.displayName, 'Heidi W.');
  assert.equal(p1.body.user.avatar, 'initial');
  // profile：更新 avatar，不影响 displayName
  const p2 = await a.patch('/api/account/profile', { avatar: 'leaf' });
  assert.equal(p2.status, 200);
  assert.equal(p2.body.user.avatar, 'leaf');
  assert.equal(p2.body.user.displayName, 'Heidi W.');
  // 同时更新
  const p3 = await a.patch('/api/account/profile', { displayName: 'Heidi2', avatar: 'moon' });
  assert.equal(p3.status, 200);
  assert.equal(p3.body.user.displayName, 'Heidi2');
  assert.equal(p3.body.user.avatar, 'moon');
  // /me 反映最新资料
  const me = await a.get('/api/auth/me');
  assert.equal(me.body.user.displayName, 'Heidi2');
  assert.equal(me.body.user.avatar, 'moon');

  // 非法头像 / 空显示名 / 超长显示名 / 未知字段 / 空 body → 400 VALIDATION_ERROR
  for (const body of [
    { avatar: 'dragon' },
    { avatar: 'INITIAL' },
    { avatar: 3 },
    { displayName: '   ' },
    { displayName: 'x'.repeat(33) },
    { displayName: 'ok', hacker: true },
    {},
  ]) {
    const r = await a.patch('/api/account/profile', body);
    assert.equal(r.status, 400, JSON.stringify(body));
    assert.equal(r.body.error.code, 'VALIDATION_ERROR');
  }
  // 五个合法头像均可用
  for (const avatar of ['initial', 'leaf', 'sun', 'moon', 'shield']) {
    const r = await a.patch('/api/account/profile', { avatar });
    assert.equal(r.status, 200);
    assert.equal(r.body.user.avatar, avatar);
  }

  // 修改密码：当前密码错误 → 400 INVALID_CURRENT_PASSWORD，中文消息
  const wrong = await a.post('/api/account/password', { currentPassword: 'WrongPass1', newPassword: 'NewPassw0rd!' });
  assert.equal(wrong.status, 400);
  assert.equal(wrong.body.error.code, 'INVALID_CURRENT_PASSWORD');
  assert.equal(wrong.body.error.message, '当前密码不正确');

  // 新密码不合规 → 400 VALIDATION_ERROR
  const weakNew = await a.post('/api/account/password', { currentPassword: 'Passw0rd!', newPassword: 'short' });
  assert.equal(weakNew.status, 400);
  assert.equal(weakNew.body.error.code, 'VALIDATION_ERROR');

  // 修改密码成功：保留当前会话，撤销其他会话
  const ch = await a.post('/api/account/password', { currentPassword: 'Passw0rd!', newPassword: 'NewPassw0rd!' });
  assert.equal(ch.status, 200);
  assert.deepEqual(ch.body, { ok: true });
  assert.equal((await a.get('/api/auth/me')).body.authenticated, true, '当前会话应保留');
  assert.equal((await a.get('/api/account/sessions')).status, 200);
  assert.equal((await b.get('/api/account/sessions')).status, 401, '其他会话应被撤销');

  // 旧密码不能登录，新密码可以
  const oldPwLogin = await b.post('/api/auth/login', { email: 'heidi@example.com', password: 'Passw0rd!' });
  assert.equal(oldPwLogin.status, 401);
  assert.equal(oldPwLogin.body.error.code, 'INVALID_CREDENTIALS');
  const newPwLogin = await b.post('/api/auth/login', { email: 'heidi@example.com', password: 'NewPassw0rd!' });
  assert.equal(newPwLogin.status, 200);
  // 现在 a、b 各有一个活动会话
  assert.equal((await a.get('/api/account/sessions')).body.sessions.length, 2);

  // 写入云数据，随后验证删除账号时 user_data 一并清理
  const put = await a.put('/api/account/data', { data: sampleState(), baseVersion: 0 });
  assert.equal(put.status, 200);
  assert.equal(h.db.prepare('SELECT COUNT(*) AS c FROM user_data WHERE user_id = ?').get(user.id).c, 1);
  assert.ok(h.db.prepare('SELECT COUNT(*) AS c FROM one_time_tokens WHERE user_id = ?').get(user.id).c >= 1, '应存在一次性令牌记录');
  // 再触发一封重置邮件，确保注销前 email_outbox 中有该邮箱的原始令牌记录
  const forgotBeforeDelete = await a.post('/api/auth/password/forgot', { email: 'heidi@example.com' });
  assert.equal(forgotBeforeDelete.status, 202);
  assert.deepEqual(forgotBeforeDelete.body, { ok: true });
  const outboxBeforeDelete = h.db.prepare('SELECT COUNT(*) AS c FROM email_outbox WHERE to_email = ?').get('heidi@example.com').c;
  assert.ok(outboxBeforeDelete >= 2, '注销前应存在验证 / 重置邮件的 outbox 记录');

  // 删除账号：密码错误 → 400 INVALID_PASSWORD
  const delWrong = await a.post('/api/account/delete', { password: 'WrongPass1' });
  assert.equal(delWrong.status, 400);
  assert.equal(delWrong.body.error.code, 'INVALID_PASSWORD');
  assert.equal(h.db.prepare('SELECT COUNT(*) AS c FROM users WHERE id = ?').get(user.id).c, 1, '密码错误不应删除账号');

  // 删除成功
  const del = await a.post('/api/account/delete', { password: 'NewPassw0rd!' });
  assert.equal(del.status, 200);
  assert.deepEqual(del.body, { ok: true });
  assert.equal(a.cookie, '', '删除账号应清除 Cookie');

  // 会话失效、登录失败
  assert.equal((await a.get('/api/auth/me')).body.authenticated, false);
  assert.equal((await b.get('/api/account/sessions')).status, 401);
  const after = await createClient(h.baseUrl).post('/api/auth/login', { email: 'heidi@example.com', password: 'NewPassw0rd!' });
  assert.equal(after.status, 401);
  assert.equal(after.body.error.code, 'INVALID_CREDENTIALS');

  // 硬删除：users / sessions / one_time_tokens / user_data 中均无残留
  assert.equal(h.db.prepare('SELECT COUNT(*) AS c FROM users WHERE id = ?').get(user.id).c, 0);
  assert.equal(h.db.prepare('SELECT COUNT(*) AS c FROM sessions WHERE user_id = ?').get(user.id).c, 0);
  assert.equal(h.db.prepare('SELECT COUNT(*) AS c FROM one_time_tokens WHERE user_id = ?').get(user.id).c, 0);
  assert.equal(h.db.prepare('SELECT COUNT(*) AS c FROM user_data WHERE user_id = ?').get(user.id).c, 0);
  assert.equal(
    h.db.prepare('SELECT COUNT(*) AS c FROM email_outbox WHERE to_email = ?').get('heidi@example.com').c,
    0,
    '注销后应清除该邮箱的 email_outbox 记录（含原始令牌）'
  );
});

/* ------------------------------------------------------------------ */
/* 7. 云数据同步 / 导出 / 跨用户隔离                                     */
/* ------------------------------------------------------------------ */

test('数据同步：初始 version=0；PUT 递增版本；旧 baseVersion 409 SYNC_CONFLICT；无效 data 400；清洗；导出包含账号与数据；跨用户隔离', async (t) => {
  const h = await startMailboxApp();
  t.after(() => h.close());
  const { client: a, user: userA } = await newLoggedInUser(h.baseUrl, 'ivan@example.com', 'Passw0rd!', 'Ivan');

  // 初始状态
  const d0 = await a.get('/api/account/data');
  assert.equal(d0.status, 200);
  assert.deepEqual(d0.body, { ok: true, data: null, version: 0, updatedAt: null });

  // 无数据时导出：包含账号信息与空状态
  const ex0 = await a.get('/api/account/export');
  assert.equal(ex0.status, 200);
  assert.match(ex0.headers.get('content-disposition'), /^attachment; filename="sanzencho-account-export\.json"$/);
  assert.match(ex0.headers.get('content-type'), /^application\/json/);
  assert.equal(ex0.body.app, 'sanzencho');
  assert.equal(ex0.body.version, 1);
  assert.ok(!Number.isNaN(Date.parse(ex0.body.exportedAt)));
  assert.deepEqual(ex0.body.account, { id: userA.id, email: 'ivan@example.com', displayName: 'Ivan', avatar: 'initial' });
  assert.deepEqual(ex0.body.data, createEmptyState());
  assert.deepEqual(ex0.body.sync, { version: 0, updatedAt: null });

  // PUT 成功 → version 1
  const state1 = sampleState();
  const put1 = await a.put('/api/account/data', { data: state1, baseVersion: 0 });
  assert.equal(put1.status, 200);
  assert.equal(put1.body.ok, true);
  assert.equal(put1.body.version, 1);
  assert.ok(!Number.isNaN(Date.parse(put1.body.updatedAt)));
  const d1 = await a.get('/api/account/data');
  assert.equal(d1.body.version, 1);
  assert.deepEqual(d1.body.data, state1);
  assert.equal(d1.body.updatedAt, put1.body.updatedAt);
  // 数据库 user_data：JSON 快照 + 整数 version，一行保存
  const storedRow = h.db.prepare('SELECT * FROM user_data WHERE user_id = ?').get(userA.id);
  assert.ok(storedRow);
  assert.equal(storedRow.version, 1);
  assert.equal(typeof storedRow.version, 'number');
  assert.deepEqual(JSON.parse(storedRow.data), state1);

  // 用旧 baseVersion 再 PUT → 409 SYNC_CONFLICT，带 currentVersion / updatedAt；不写入
  const conflict = await a.put('/api/account/data', { data: sampleState(), baseVersion: 0 });
  assert.equal(conflict.status, 409);
  assert.equal(conflict.body.error.code, 'SYNC_CONFLICT');
  assert.equal(conflict.body.error.message, '云端数据已在其他设备更新');
  assert.equal(conflict.body.currentVersion, 1);
  assert.equal(conflict.body.updatedAt, put1.body.updatedAt);
  assert.equal((await a.get('/api/account/data')).body.version, 1, '冲突不应改变云端版本');

  // 用 baseVersion=当前版本可保存 → version 2
  const state2 = sampleState();
  state2.settings.theme = 'light';
  state2.notes['2026-12-31'] = '明天继续';
  state2.events.push({
    id: 'evt-3',
    title: '跨年准备',
    date: '2026-12-31',
    start: '18:00',
    end: '19:00',
    category: 'life',
    location: '',
    note: '',
  });
  const put2 = await a.put('/api/account/data', { data: state2, baseVersion: 1 });
  assert.equal(put2.status, 200);
  assert.equal(put2.body.version, 2);
  assert.ok(Date.parse(put2.body.updatedAt) >= Date.parse(put1.body.updatedAt));
  assert.deepEqual((await a.get('/api/account/data')).body.data, state2);

  // 客户端试图指定 version / 其他字段：被忽略，版本只由服务端计算
  const state3 = sampleState();
  state3.tasks[0].done = true;
  const put3 = await a.put('/api/account/data', { data: state3, baseVersion: 2, version: 999, userId: 'attacker' });
  assert.equal(put3.status, 200);
  assert.equal(put3.body.version, 3, '客户端指定的 version 不应生效');
  const d3 = await a.get('/api/account/data');
  assert.equal(d3.body.version, 3);
  assert.equal(d3.body.updatedAt, put3.body.updatedAt);
  assert.equal(h.db.prepare('SELECT version FROM user_data WHERE user_id = ?').get(userA.id).version, 3);

  // 无效 data → 400 INVALID_DATA，不改变版本
  const invalidSamples = [
    null,
    'nope',
    42,
    [],
    { foo: 'bar' },
    { version: 99, settings: {}, events: [], tasks: [], notes: {}, focus: {} },
    { version: 1, settings: {}, events: 'not-an-array', tasks: [], notes: {}, focus: {} },
    { version: 1, settings: {}, events: [], tasks: [], notes: [], focus: {} },
  ];
  for (const bad of invalidSamples) {
    const r = await a.put('/api/account/data', { data: bad, baseVersion: 3 });
    assert.equal(r.status, 400, `无效 data 应返回 400：${JSON.stringify(bad)}`);
    assert.equal(r.body.error.code, 'INVALID_DATA');
  }
  assert.equal((await a.get('/api/account/data')).body.version, 3, '无效数据不应改变版本');

  // baseVersion 非法 → 400 VALIDATION_ERROR
  for (const baseVersion of [-1, 1.5, '3', null, undefined, Number.MAX_SAFE_INTEGER + 10]) {
    const body = { data: state3 };
    if (baseVersion !== undefined) body.baseVersion = baseVersion;
    else body.baseVersion = undefined;
    const r = await a.put('/api/account/data', body);
    assert.equal(r.status, 400, `baseVersion=${String(baseVersion)} 应返回 400`);
    assert.equal(r.body.error.code, 'VALIDATION_ERROR');
  }
  assert.equal((await a.get('/api/account/data')).body.version, 3);

  // 脏数据清洗：无效日程被丢弃、未知字段被剥离、设置/待办被规范化
  const dirty = sampleState();
  dirty.events.push({ id: 'bad', title: '坏日程', date: '2026-02-30', start: '10:00', end: '11:00', category: 'work' });
  dirty.events[0].evil = 'x';
  dirty.extra = 'unknown';
  dirty.settings.bogus = true;
  dirty.settings.theme = 'neon';
  const putClean = await a.put('/api/account/data', { data: dirty, baseVersion: 3 });
  assert.equal(putClean.status, 200);
  assert.equal(putClean.body.version, 4);
  const cleaned = (await a.get('/api/account/data')).body.data;
  assert.equal(cleaned.version, 1);
  assert.equal(cleaned.events.length, 2, '无效日期的日程应被丢弃');
  assert.equal(cleaned.events[0].evil, undefined);
  assert.equal(cleaned.extra, undefined);
  assert.equal(cleaned.settings.bogus, undefined);
  assert.equal(cleaned.settings.theme, 'light', '非法主题应回退为 light');
  assert.equal(cleaned.tasks.length, 2);

  // 导出包含当前账号与数据
  const ex1 = await a.get('/api/account/export');
  assert.equal(ex1.status, 200);
  assert.equal(ex1.body.app, 'sanzencho');
  assert.equal(ex1.body.version, 1);
  assert.deepEqual(ex1.body.account, { id: userA.id, email: 'ivan@example.com', displayName: 'Ivan', avatar: 'initial' });
  assert.equal(ex1.body.sync.version, 4);
  assert.equal(ex1.body.sync.updatedAt, putClean.body.updatedAt);
  assert.deepEqual(ex1.body.data, cleaned);

  // ---------------- 跨用户隔离 ----------------
  const b = createClient(h.baseUrl);
  await registerAndVerify(b, 'judy@example.com', 'Passw0rd!', 'Judy');
  assert.equal((await b.post('/api/auth/login', { email: 'judy@example.com', password: 'Passw0rd!' })).status, 200);

  // B 读不到 A 的数据
  const bData = await b.get('/api/account/data');
  assert.deepEqual(bData.body, { ok: true, data: null, version: 0, updatedAt: null });
  // B 的会话列表只有自己的会话；看不到 A 的会话
  const aSessions = await a.get('/api/account/sessions');
  const aSessionId = aSessions.body.sessions.find((s) => s.current).id;
  const bSessions = await b.get('/api/account/sessions');
  assert.equal(bSessions.body.sessions.length, 1);
  assert.ok(!bSessions.body.sessions.some((s) => s.id === aSessionId));
  // B 尝试删除 A 的会话 → 404，A 的会话仍有效
  const crossDel = await b.del(`/api/account/sessions/${aSessionId}`);
  assert.equal(crossDel.status, 404);
  assert.equal(crossDel.body.error.code, 'SESSION_NOT_FOUND');
  assert.equal((await a.get('/api/auth/me')).body.authenticated, true);
  // B 的导出不包含 A 的账号与数据
  const exB = await b.get('/api/account/export');
  assert.notEqual(exB.body.account.id, userA.id);
  assert.equal(exB.body.account.email, 'judy@example.com');
  assert.deepEqual(exB.body.data, createEmptyState());
  assert.equal(exB.body.sync.version, 0);
  // B 以 baseVersion=0 保存自己的数据，不受 A 的版本影响；A 的数据保持不变
  const bState = sampleState();
  bState.events = [];
  bState.tasks = [];
  bState.notes = {};
  bState.focus = {};
  bState.settings.theme = 'light';
  const bPut = await b.put('/api/account/data', { data: bState, baseVersion: 0 });
  assert.equal(bPut.status, 200);
  assert.equal(bPut.body.version, 1);
  assert.equal((await a.get('/api/account/data')).body.version, 4);
  assert.deepEqual((await a.get('/api/account/data')).body.data, cleaned);
  // A 以 (仍然有效的) baseVersion=0 提交 → 409（A 自己的版本是 4）
  const aConflict = await a.put('/api/account/data', { data: sampleState(), baseVersion: 0 });
  assert.equal(aConflict.status, 409);
  assert.equal(aConflict.body.currentVersion, 4);
});

/* ------------------------------------------------------------------ */
/* 8. 基本安全                                                          */
/* ------------------------------------------------------------------ */

test('基本安全：密码规则、错误 Origin 403 BAD_ORIGIN、JSON 错误统一、3MB 限制、安全头、静态资源与路径防护', async (t) => {
  const h = await startMailboxApp();
  t.after(() => h.close());
  const c = createClient(h.baseUrl);

  // 密码过短 / 缺数字 / 缺字母 / 超长；非法邮箱；显示名非法 / 缺失 → 400 VALIDATION_ERROR
  const invalidRegistrations = [
    { email: 'a@example.com', password: 'Abcdef1', displayName: 'A' },
    { email: 'a@example.com', password: 'abcdefghij', displayName: 'A' },
    { email: 'a@example.com', password: '12345678', displayName: 'A' },
    { email: 'a@example.com', password: 'A1'.repeat(40), displayName: 'A' },
    { email: 'not-an-email', password: 'Passw0rd!', displayName: 'A' },
    { email: '', password: 'Passw0rd!', displayName: 'A' },
    { email: 'a@example.com', password: 'Passw0rd!', displayName: '   ' },
    { email: 'a@example.com', password: 'Passw0rd!', displayName: 'x'.repeat(33) },
    { email: 'a@example.com', password: 'Passw0rd!' },
    { email: 'a@example.com', password: 'Passw0rd!', displayName: 'A', role: 'admin' },
  ];
  for (const body of invalidRegistrations) {
    const r = await c.post('/api/auth/register', body);
    assert.equal(r.status, 400, `应拒绝：${JSON.stringify(body)}`);
    assert.equal(r.body.error.code, 'VALIDATION_ERROR');
    assert.equal(typeof r.body.error.message, 'string');
  }
  assert.equal(h.db.prepare('SELECT COUNT(*) AS c FROM users').get().c, 0, '非法注册不应创建账号');

  // 合法边界：8 字符密码、32 字符显示名、72 字符密码
  const boundary8 = await c.post('/api/auth/register', { email: 'boundary@example.com', password: 'Abcdef12', displayName: '名'.repeat(32) });
  assert.equal(boundary8.status, 201);
  const boundary72 = await c.post('/api/auth/register', { email: 'boundary72@example.com', password: `${'a'.repeat(71)}1`, displayName: 'B' });
  assert.equal(boundary72.status, 201);

  // 错误 Origin：修改类请求 403 BAD_ORIGIN，且不创建账号
  const badOrigin = await c.post(
    '/api/auth/register',
    { email: 'evil@example.com', password: 'Passw0rd!', displayName: 'Evil' },
    { origin: 'https://evil.example' }
  );
  assert.equal(badOrigin.status, 403);
  assert.equal(badOrigin.body.error.code, 'BAD_ORIGIN');
  assert.equal(h.db.prepare('SELECT COUNT(*) AS c FROM users WHERE email = ?').get('evil@example.com').c, 0);
  // Origin: null 同样拒绝
  const nullOrigin = await c.post(
    '/api/auth/register',
    { email: 'evil@example.com', password: 'Passw0rd!', displayName: 'Evil' },
    { origin: 'null' }
  );
  assert.equal(nullOrigin.status, 403);
  assert.equal(nullOrigin.body.error.code, 'BAD_ORIGIN');
  // 同源 Origin 允许
  const sameOrigin = await c.post(
    '/api/auth/register',
    { email: 'same@example.com', password: 'Passw0rd!', displayName: 'Same' },
    { origin: h.baseUrl }
  );
  assert.equal(sameOrigin.status, 201);
  // 无 Origin 允许（fetch 测试 / curl）
  const noOrigin = await c.post('/api/auth/register', { email: 'noorigin@example.com', password: 'Passw0rd!', displayName: 'NoOrigin' });
  assert.equal(noOrigin.status, 201);
  // GET 请求不受 Origin 限制
  assert.equal((await c.get('/api/health', { origin: 'https://evil.example' })).status, 200);

  // 已登录用户携带错误 Origin 修改资料 → 403 且未生效
  const { client: u } = await newLoggedInUser(h.baseUrl, 'originuser@example.com', 'Passw0rd!', 'OriginUser');
  const patchBad = await u.patch('/api/account/profile', { displayName: 'Hacked' }, { origin: 'https://evil.example' });
  assert.equal(patchBad.status, 403);
  assert.equal(patchBad.body.error.code, 'BAD_ORIGIN');
  assert.equal((await u.get('/api/auth/me')).body.user.displayName, 'OriginUser');

  // 无效 JSON → 400 INVALID_JSON（统一 JSON 错误，而非 HTML 栈）
  const badJson = await c.request('POST', '/api/auth/login', {
    body: '{not valid json',
    headers: { 'content-type': 'application/json' },
  });
  assert.equal(badJson.status, 400);
  assert.equal(badJson.body.error.code, 'INVALID_JSON');
  assert.match(badJson.headers.get('content-type'), /application\/json/);

  // 请求体超过 3mb → 413 PAYLOAD_TOO_LARGE
  const huge = JSON.stringify({ data: { pad: 'x'.repeat(3 * 1024 * 1024 + 1024) }, baseVersion: 0 });
  const tooLarge = await c.request('PUT', '/api/account/data', { body: huge });
  assert.equal(tooLarge.status, 413);
  assert.equal(tooLarge.body.error.code, 'PAYLOAD_TOO_LARGE');
  assert.match(tooLarge.headers.get('content-type'), /application\/json/);

  // 未知 API 路径 → JSON 404，不落入静态资源
  const unknownApi = await c.get('/api/does-not-exist');
  assert.equal(unknownApi.status, 404);
  assert.equal(unknownApi.body.error.code, 'NOT_FOUND');
  assert.match(unknownApi.headers.get('content-type'), /application\/json/);
  // /api 根路径同样 404 JSON
  assert.equal((await c.get('/api')).status, 404);

  // 健康检查
  const health = await c.get('/api/health');
  assert.equal(health.status, 200);
  assert.deepEqual(health.body, { ok: true });

  // 静态资源 + 安全头 + 分级缓存
  const home = await c.get('/');
  assert.equal(home.status, 200);
  assert.match(home.headers.get('content-type'), /text\/html/);
  assert.equal(home.headers.get('cache-control'), resolveStaticCacheControl('index.html'));
  assert.equal(home.headers.get('cache-control'), 'no-cache');
  assert.ok(home.headers.get('etag'));
  assert.ok(home.headers.get('last-modified'));
  assert.equal(home.headers.get('x-content-type-options'), 'nosniff');
  assert.ok(home.headers.get('referrer-policy'));
  assert.ok(home.headers.get('x-frame-options'));
  assert.equal(home.headers.get('x-powered-by'), null);
  // 未开启 CSP（允许现有页面的内联脚本与样式）
  assert.equal(home.headers.get('content-security-policy'), null);

  const core = await c.get('/src/core.js');
  assert.equal(core.status, 200);
  assert.match(core.headers.get('content-type'), /javascript/);
  assert.equal(core.headers.get('cache-control'), 'public, max-age=0, must-revalidate');
  assert.ok(core.headers.get('etag'));
  assert.ok(core.headers.get('last-modified'));
  const coreNotModified = await rawHttpRequest(h.baseUrl, '/src/core.js', 'GET', {
    'If-None-Match': core.headers.get('etag'),
  });
  assert.equal(coreNotModified.status, 304);
  assert.equal(coreNotModified.body, '');
  const coreNotModifiedSince = await rawHttpRequest(h.baseUrl, '/src/core.js', 'GET', {
    'If-Modified-Since': core.headers.get('last-modified'),
  });
  assert.equal(coreNotModifiedSince.status, 304);

  // 公开白名单中的其他合法静态文件（与 E: 项目中的实际文件一致）
  for (const [p, typePattern] of [
    ['/index.html', /text\/html/],
    ['/legal.html', /text\/html/],
    ['/styles.css', /text\/css/],
    ['/README.md', /text\/markdown|text\/plain/],
    ['/src/account.js', /javascript/],
    ['/resource/BG/ready/bright/KURO_e012a.webp', /image\/webp/],
    ['/preview-desktop.png', /image\/png/],
  ]) {
    const r = await c.get(p);
    assert.equal(r.status, 200, `${p} 应返回 200，实际 ${r.status}`);
    assert.match(r.headers.get('content-type'), typePattern, `${p} content-type`);
    const relativePath = p === '/' ? 'index.html' : p.replace(/^\//, '');
    assert.equal(
      r.headers.get('cache-control'),
      resolveStaticCacheControl(relativePath),
      `${p} cache-control`
    );
    assert.ok(r.headers.get('etag'), `${p} 应有 ETag`);
  }
  assert.equal(resolveStaticCacheControl('src/core.js'), 'public, max-age=0, must-revalidate');
  assert.equal(resolveStaticCacheControl('styles.css'), 'public, max-age=0, must-revalidate');
  assert.equal(
    resolveStaticCacheControl('resource/BG/ready/bright/KURO_e012a.webp'),
    'public, max-age=604800, stale-while-revalidate=86400'
  );
  assert.equal(resolveStaticCacheControl('preview-desktop.png'), 'public, max-age=604800, stale-while-revalidate=86400');
  // 带查询串的合法静态路径仍可访问
  const coreWithQuery = await c.get('/src/core.js?v=1');
  assert.equal(coreWithQuery.status, 200);

  const apiHeaders = await c.get('/api/health');
  assert.match(apiHeaders.headers.get('cache-control'), /no-store/);
  assert.equal(apiHeaders.headers.get('x-content-type-options'), 'nosniff');
  assert.ok(apiHeaders.headers.get('referrer-policy'));

  // 数据目录 / 服务端源码 / 测试 / 包文件 / 隐藏文件 / node_modules 不可通过静态访问
  for (const p of [
    '/data/sanzencho-test.db',
    '/data/',
    '/server/app.mjs',
    '/server/config.mjs',
    '/server.mjs',
    '/package.json',
    '/package-lock.json',
    '/tests/account.api.test.mjs',
    '/node_modules/express/package.json',
    '/.env',
    '/.env.example',
    '/.gitignore',
    '/src',
    '/resource',
  ]) {
    const r = await c.get(p);
    assert.equal(r.status, 404, `${p} 应返回 404，实际 ${r.status}`);
  }
  // 非 API 的未知路径：404 纯文本
  const missing = await c.get('/does-not-exist.html');
  assert.equal(missing.status, 404);
  assert.match(missing.headers.get('content-type'), /text\/plain/);
  // 真实的路径绕过回归（.. / 编码穿越 / 反斜杠 / 服务端与数据路径）见下方「静态资源 allowlist」专项测试

  // 未带 Cookie 修改类请求（无 Origin）走正常鉴权：PUT /api/account/data → 401，不是 403
  const noCookiePut = await c.put('/api/account/data', { data: sampleState(), baseVersion: 0 });
  assert.equal(noCookiePut.status, 401);
  assert.equal(noCookiePut.body.error.code, 'UNAUTHENTICATED');
});

/* ------------------------------------------------------------------ */
/* 9. 生产模式与开发令牌暴露策略                                         */
/* ------------------------------------------------------------------ */

test('production 模式：任何响应都不含原始令牌；/api/dev/outbox 404（即使 devMailbox:true 也硬关闭）；不写 email_outbox；Cookie 带 Secure', async (t) => {
  const transport = createFakeMailTransport();
  const h = await startApp({
    nodeEnv: 'production',
    rateLimits: false,
    devMailbox: true,
    smtp: { host: 'smtp.example.test' },
    mailTransport: transport,
  });
  t.after(() => h.close());
  const c = createClient(h.baseUrl);

  // production 下即使传入 devMailbox:true 也硬关闭
  assert.equal(h.app.locals.config.devMailbox, false);
  assert.equal(h.app.locals.config.outboxEnabled, false);

  const reg = await c.post('/api/auth/register', { email: 'prod@example.com', password: 'Passw0rd!', displayName: 'Prod' });
  assert.equal(reg.status, 201);
  assert.deepEqual(reg.body, { ok: true, requiresVerification: true, email: 'prod@example.com' });
  assert.equal('devVerificationToken' in reg.body, false);

  const forgot = await c.post('/api/auth/password/forgot', { email: 'prod@example.com' });
  assert.equal(forgot.status, 202);
  assert.deepEqual(forgot.body, { ok: true });
  assert.equal('devResetToken' in forgot.body, false);

  const resend = await c.post('/api/auth/verify-email/resend', { email: 'prod@example.com' });
  assert.equal(resend.status, 202);
  assert.deepEqual(resend.body, { ok: true });
  assert.equal('devVerificationToken' in resend.body, false);

  // outbox 硬关闭：普通访问、带过滤参数、带任意查询都 404 JSON
  for (const p of ['/api/dev/outbox', '/api/dev/outbox?to=prod@example.com&kind=email_verify', '/api/dev/outbox?kind=password_reset']) {
    const r = await c.get(p);
    assert.equal(r.status, 404, `${p} 应返回 404`);
    assert.equal(r.body.error.code, 'NOT_FOUND');
  }

  // 生产环境不把明文令牌记录到数据库发件箱；验证/重置令牌均只以哈希存在
  assert.equal(h.db.prepare('SELECT COUNT(*) AS c FROM email_outbox').get().c, 0);
  const verifyTokens = h.db.prepare("SELECT token_hash FROM one_time_tokens WHERE type = 'email_verify'").all();
  const resetTokens = h.db.prepare("SELECT token_hash FROM one_time_tokens WHERE type = 'password_reset'").all();
  assert.ok(verifyTokens.length >= 1);
  assert.ok(resetTokens.length >= 1);
  for (const tok of [...verifyTokens, ...resetTokens]) assert.match(tok.token_hash, /^[0-9a-f]{64}$/);
  // 响应体中不包含任何 43 位原始令牌形态的字符串
  for (const body of [reg.body, forgot.body, resend.body]) {
    for (const value of Object.values(body)) {
      assert.ok(typeof value !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(value), 'production 响应不应包含原始令牌');
    }
  }

  // 将账号标记为已验证（无法从生产响应拿到验证令牌），登录成功；生产 Cookie 带 Secure + HttpOnly + SameSite=Lax
  h.db.prepare('UPDATE users SET email_verified_at = ? WHERE email = ?').run(new Date().toISOString(), 'prod@example.com');
  const login = await c.post('/api/auth/login', { email: 'prod@example.com', password: 'Passw0rd!' });
  assert.equal(login.status, 200);
  assert.equal('devVerificationToken' in login.body, false);
  assert.equal('devResetToken' in login.body, false);
  assert.deepEqual(Object.keys(login.body).sort(), ['ok', 'user']);
  const sc = login.setCookies.find((x) => x.startsWith('sanzencho_sid='));
  assert.ok(sc);
  assert.match(sc, /HttpOnly/i);
  assert.match(sc, /SameSite=Lax/i);
  assert.match(sc, /;\s*Secure/i);
  assert.match(sc, /Path=\//i);
  assert.equal((await c.get('/api/auth/me')).body.authenticated, true);
  assert.equal(transport.messages.length, 3, '注册、忘记密码、重发验证应各成功发送一封邮件');
});

test('production 缺少 SMTP 配置时在打开数据库前拒绝启动', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sanzencho-no-smtp-'));
  const dbPath = path.join(dir, 'should-not-be-created.db');
  try {
    assert.throws(
      () => createApp({ nodeEnv: 'production', dbPath, rateLimits: false, smtp: { host: '' } }),
      /SMTP_HOST/
    );
    assert.equal(fs.existsSync(dbPath), false, '缺少生产邮件配置时不应先创建数据库');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
});

test('SMTP 临时失败会在单次请求内有界重试，重试成功后注册正常完成', async (t) => {
  const transport = createFakeMailTransport();
  const h = await startApp({
    smtp: { host: 'smtp.example.test' },
    mailTransport: transport,
    mailRetryDelaysMs: [0, 0],
  });
  t.after(() => h.close());
  assert.equal(h.app.locals.config.mail.smtpEnabled, true);
  assert.equal(h.app.locals.config.outboxEnabled, false);

  transport.failNext(1, 'ECONNECTION');
  const c = createClient(h.baseUrl);
  const reg = await c.post('/api/auth/register', {
    email: 'retry@example.com',
    password: 'Passw0rd!',
    displayName: 'Retry',
  });
  assert.equal(reg.status, 201);
  assert.deepEqual(reg.body, { ok: true, requiresVerification: true, email: 'retry@example.com' });
  assert.equal(transport.messages.length, 2, '失败一次后应重试一次并成功');
  const token = tokenFromFakeMail(transport.messages[0], 'verify_token');
  assert.equal(tokenFromFakeMail(transport.messages[1], 'verify_token'), token, '重试应复用同一封邮件和令牌');

  const verify = await c.post('/api/auth/verify-email', { token });
  assert.equal(verify.status, 200);
  assert.equal(h.db.prepare('SELECT email_verified_at FROM users WHERE email = ?').get('retry@example.com').email_verified_at !== null, true);
});

test('注册邮件持续失败：返回 503 EMAIL_DELIVERY_FAILED、不泄露令牌、保留账号；恢复后可重发并验证', async (t) => {
  const transport = createFakeMailTransport();
  const h = await startApp({
    smtp: { host: 'smtp.example.test' },
    mailTransport: transport,
    mailRetryDelaysMs: [0, 0],
  });
  t.after(() => h.close());
  const c = createClient(h.baseUrl);
  const email = 'register-fail@example.com';
  const password = 'RegisterFail1!';
  transport.failNext(Infinity, 'ECONNECTION');

  const reg = await c.post('/api/auth/register', { email, password, displayName: 'Register Fail' });
  assert.equal(reg.status, 503);
  assert.equal(reg.body.error.code, 'EMAIL_DELIVERY_FAILED');
  assert.match(reg.body.error.message, /重新发送验证邮件/);
  assert.equal(reg.headers.get('retry-after'), '30');
  assert.equal(transport.messages.length, 3, '临时失败应尝试三次后放弃');
  const failedToken = tokenFromFakeMail(transport.messages[0], 'verify_token');
  for (const message of transport.messages) {
    assert.equal(tokenFromFakeMail(message, 'verify_token'), failedToken);
  }
  assert.equal(JSON.stringify(reg.body).includes(failedToken), false, '503 响应不得泄露原始令牌');
  assert.equal(reg.body.verify_token, undefined);
  assert.equal(reg.body.token, undefined);

  const user = h.db.prepare('SELECT id, email_verified_at FROM users WHERE email = ?').get(email);
  assert.ok(user, '邮件失败后账号应保留，供重新发送验证');
  assert.equal(user.email_verified_at, null);
  assert.equal(h.db.prepare("SELECT COUNT(*) AS c FROM one_time_tokens WHERE user_id = ? AND type = 'email_verify' AND used_at IS NULL").get(user.id).c, 1);
  const loginBeforeVerify = await c.post('/api/auth/login', { email, password });
  assert.equal(loginBeforeVerify.status, 403);
  assert.equal(loginBeforeVerify.body.error.code, 'EMAIL_NOT_VERIFIED');

  transport.recover();
  const resend = await c.post('/api/auth/verify-email/resend', { email });
  assert.equal(resend.status, 202);
  assert.deepEqual(resend.body, { ok: true });
  assert.equal(transport.messages.length, 4);
  const newToken = tokenFromFakeMail(transport.messages.at(-1), 'verify_token');
  assert.notEqual(newToken, failedToken);

  const oldVerify = await c.post('/api/auth/verify-email', { token: failedToken });
  assert.equal(oldVerify.status, 400, '重发成功后才作废此前未送达的旧令牌');
  assert.equal(oldVerify.body.error.code, 'INVALID_TOKEN');
  const verify = await c.post('/api/auth/verify-email', { token: newToken });
  assert.equal(verify.status, 200);
});

test('重发验证邮件失败返回 503 并保留旧链接；不存在或已验证邮箱仍保持 202 且不尝试发送', async (t) => {
  const transport = createFakeMailTransport();
  const h = await startApp({
    smtp: { host: 'smtp.example.test' },
    mailTransport: transport,
    mailRetryDelaysMs: [0, 0],
  });
  t.after(() => h.close());
  const c = createClient(h.baseUrl);
  const email = 'resend-fail@example.com';
  const reg = await c.post('/api/auth/register', { email, password: 'Passw0rd!', displayName: 'Resend Fail' });
  assert.equal(reg.status, 201);
  const firstToken = tokenFromFakeMail(transport.messages[0], 'verify_token');
  assert.equal(transport.messages.length, 1);

  transport.failNext(Infinity, 'ETIMEDOUT');
  const failed = await c.post('/api/auth/verify-email/resend', { email });
  assert.equal(failed.status, 503);
  assert.equal(failed.body.error.code, 'EMAIL_DELIVERY_FAILED');
  assert.match(failed.body.error.message, /此前已发送的验证邮件.*仍然有效/);
  assert.equal(transport.messages.length, 4, '重发失败应尝试三次');
  const failedNewToken = tokenFromFakeMail(transport.messages.at(-1), 'verify_token');
  assert.notEqual(failedNewToken, firstToken);

  const unknown = await c.post('/api/auth/verify-email/resend', { email: 'nobody@example.com' });
  assert.equal(unknown.status, 202);
  assert.equal(transport.messages.length, 4, '不存在的邮箱不应调用 SMTP');

  // 发送失败不能作废此前已经送达、仍在有效期内的旧链接。
  const oldVerify = await c.post('/api/auth/verify-email', { token: firstToken });
  assert.equal(oldVerify.status, 200);

  const verifiedResend = await c.post('/api/auth/verify-email/resend', { email });
  assert.equal(verifiedResend.status, 202);
  assert.equal(transport.messages.length, 4, '已验证邮箱的重发请求应保持静默且不发信');
});

test('忘记密码邮件失败返回 503 并保留旧的重置链接，成功后用户仍可用旧链接重置密码', async (t) => {
  const transport = createFakeMailTransport();
  const h = await startApp({
    smtp: { host: 'smtp.example.test' },
    mailTransport: transport,
    mailRetryDelaysMs: [0, 0],
  });
  t.after(() => h.close());
  const c = createClient(h.baseUrl);
  const email = 'forgot-fail@example.com';
  const oldPassword = 'OldPassw0rd!';
  const newPassword = 'NewPassw0rd!';
  const reg = await c.post('/api/auth/register', { email, password: oldPassword, displayName: 'Forgot Fail' });
  assert.equal(reg.status, 201);
  const verify = await c.post('/api/auth/verify-email', {
    token: tokenFromFakeMail(transport.messages.at(-1), 'verify_token'),
  });
  assert.equal(verify.status, 200);

  const forgot1 = await c.post('/api/auth/password/forgot', { email });
  assert.equal(forgot1.status, 202);
  assert.equal(transport.messages.length, 2);
  const oldResetToken = tokenFromFakeMail(transport.messages.at(-1), 'reset_token');

  transport.failNext(Infinity, 'ECONNECTION');
  const forgot2 = await c.post('/api/auth/password/forgot', { email });
  assert.equal(forgot2.status, 503);
  assert.equal(forgot2.body.error.code, 'EMAIL_DELIVERY_FAILED');
  assert.match(forgot2.body.error.message, /此前已发送的重置链接.*仍然有效/);
  assert.equal(transport.messages.length, 5, '重置邮件失败应尝试三次');

  const unknown = await c.post('/api/auth/password/forgot', { email: 'nobody@example.com' });
  assert.equal(unknown.status, 202);
  assert.equal(transport.messages.length, 5, '不存在的邮箱不应调用 SMTP');

  // 新邮件失败后，之前已送达的重置链接必须仍然有效。
  const reset = await c.post('/api/auth/password/reset', { token: oldResetToken, newPassword });
  assert.equal(reset.status, 200);
  const oldLogin = await c.post('/api/auth/login', { email, password: oldPassword });
  assert.equal(oldLogin.status, 401);
  const newLogin = await c.post('/api/auth/login', { email, password: newPassword });
  assert.equal(newLogin.status, 200);
});

test('SMTP 明确的认证失败不重试，但仍返回 503 而非静默成功', async (t) => {
  const transport = createFakeMailTransport();
  const h = await startApp({
    smtp: { host: 'smtp.example.test' },
    mailTransport: transport,
    mailRetryDelaysMs: [0, 0],
  });
  t.after(() => h.close());
  const c = createClient(h.baseUrl);
  transport.failNext(Infinity, 'EAUTH');
  const reg = await c.post('/api/auth/register', {
    email: 'auth-fail@example.com',
    password: 'Passw0rd!',
    displayName: 'Auth Fail',
  });
  assert.equal(reg.status, 503);
  assert.equal(reg.body.error.code, 'EMAIL_DELIVERY_FAILED');
  assert.equal(transport.messages.length, 1, 'EAUTH 是永久错误，不应重复尝试');
});

test('默认非 production（未显式开启 DEV_MAILBOX）：认证响应不含任何 dev*Token，/api/dev/outbox 404；本地仍写 email_outbox 供开发者查看', async (t) => {
  const h = await startApp(); // 不传 devMailbox；测试文件顶部已清除 DEV_MAILBOX 环境变量
  t.after(() => h.close());
  assert.equal(h.app.locals.config.devMailbox, false);
  assert.equal(h.app.locals.config.outboxEnabled, true, '非 production 未配 SMTP 仍应写本地 email_outbox');
  assert.equal('exposeDevTokens' in h.app.locals.config, false, '旧的 exposeDevTokens 开关必须已移除');

  const c = createClient(h.baseUrl);
  const reg = await c.post('/api/auth/register', { email: 'local@example.com', password: 'Passw0rd!', displayName: 'Local' });
  assert.equal(reg.status, 201);
  assert.deepEqual(reg.body, { ok: true, requiresVerification: true, email: 'local@example.com' });
  assert.equal('devVerificationToken' in reg.body, false);

  const forgot = await c.post('/api/auth/password/forgot', { email: 'local@example.com' });
  assert.equal(forgot.status, 202);
  assert.deepEqual(forgot.body, { ok: true });
  assert.equal('devResetToken' in forgot.body, false);

  const resend = await c.post('/api/auth/verify-email/resend', { email: 'local@example.com' });
  assert.equal(resend.status, 202);
  assert.deepEqual(resend.body, { ok: true });
  assert.equal('devVerificationToken' in resend.body, false);

  // 默认不通过 HTTP 暴露发件箱（带查询参数也 404）
  for (const p of ['/api/dev/outbox', '/api/dev/outbox?to=local@example.com&kind=email_verify', '/api/dev/outbox?kind=password_reset']) {
    const r = await c.get(p);
    assert.equal(r.status, 404, `${p} 应返回 404`);
    assert.equal(r.body.error.code, 'NOT_FOUND');
  }

  // 本地 email_outbox 仍记录了开发邮件（验证、重置、重发各一封），但任何认证响应都不包含其中的原始令牌
  const rows = h.db.prepare('SELECT to_email, kind, token FROM email_outbox ORDER BY created_at ASC, rowid ASC').all();
  assert.ok(rows.length >= 3, '非 production 未配 SMTP 时应写入 email_outbox');
  assert.ok(rows.some((r) => r.to_email === 'local@example.com' && r.kind === 'email_verify'));
  assert.ok(rows.some((r) => r.to_email === 'local@example.com' && r.kind === 'password_reset'));
  assert.ok(rows.every((r) => r.to_email === 'local@example.com'));
  const responseText = JSON.stringify([reg.body, forgot.body, resend.body]);
  for (const row of rows) {
    assert.match(row.token, /^[A-Za-z0-9_-]{43}$/);
    assert.equal(responseText.includes(row.token), false, '认证响应不得泄露发件箱中的原始令牌');
  }
});

test('显式 devMailbox:true（非 production）+ 回环地址：/api/dev/outbox 可用且只返回邮件列表，支持 to/kind 过滤；认证响应仍不含令牌', async (t) => {
  const h = await startMailboxApp();
  t.after(() => h.close());
  assert.equal(h.app.locals.config.devMailbox, true);
  const c = createClient(h.baseUrl);

  const reg = await c.post('/api/auth/register', { email: 'exposed@example.com', password: 'Passw0rd!', displayName: 'Exposed' });
  assert.equal(reg.status, 201);
  assert.deepEqual(reg.body, { ok: true, requiresVerification: true, email: 'exposed@example.com' });
  assert.equal('devVerificationToken' in reg.body, false);

  const forgot = await c.post('/api/auth/password/forgot', { email: 'exposed@example.com' });
  assert.equal(forgot.status, 202);
  assert.deepEqual(forgot.body, { ok: true });
  assert.equal('devResetToken' in forgot.body, false);

  // outbox 返回结构保持 { ok:true, emails:[...] }，最新在前，字段齐全
  const outbox = await c.get('/api/dev/outbox');
  assert.equal(outbox.status, 200);
  assert.equal(outbox.body.ok, true);
  assert.deepEqual(Object.keys(outbox.body).sort(), ['emails', 'ok'], 'outbox 只返回 ok 与 emails，不附带其他令牌字段');
  assert.equal(outbox.body.emails.length, 2);
  for (const mail of outbox.body.emails) {
    assert.deepEqual(Object.keys(mail).sort(), ['createdAt', 'expiresAt', 'id', 'kind', 'subject', 'to', 'token']);
  }
  assert.equal(outbox.body.emails[0].kind, 'password_reset');
  assert.equal(outbox.body.emails[0].to, 'exposed@example.com');
  assert.equal(outbox.body.emails[1].kind, 'email_verify');
  assert.equal(outbox.body.emails[1].to, 'exposed@example.com');
  assert.match(outbox.body.emails[1].token, /^[A-Za-z0-9_-]{43}$/);

  // 按 to / kind 过滤（结构不变）
  const verifyOnly = await c.get('/api/dev/outbox?to=exposed@example.com&kind=email_verify');
  assert.equal(verifyOnly.status, 200);
  assert.equal(verifyOnly.body.ok, true);
  assert.equal(verifyOnly.body.emails.length, 1);
  assert.equal(verifyOnly.body.emails[0].kind, 'email_verify');
  const resetOnly = await c.get('/api/dev/outbox?kind=password_reset');
  assert.equal(resetOnly.body.emails.length, 1);
  assert.equal(resetOnly.body.emails[0].kind, 'password_reset');
  const otherTo = await c.get('/api/dev/outbox?to=someone-else@example.com');
  assert.deepEqual(otherTo.body, { ok: true, emails: [] });
  const upperTo = await c.get('/api/dev/outbox?to=EXPOSED@example.com&kind=email_verify');
  assert.equal(upperTo.body.emails.length, 1, 'to 过滤应忽略大小写');

  // 开发发件箱中的验证令牌可用于验证（仅在显式开启后）
  assert.equal((await c.post('/api/auth/verify-email', { token: verifyOnly.body.emails[0].token })).status, 200);

  // 环境变量 DEV_MAILBOX=true 也可显式开启（等价于 options.devMailbox:true）
  const previous = process.env.DEV_MAILBOX;
  process.env.DEV_MAILBOX = 'true';
  let h2;
  try {
    h2 = await startApp(); // 不传 options.devMailbox，读取 env
  } finally {
    if (previous === undefined) delete process.env.DEV_MAILBOX;
    else process.env.DEV_MAILBOX = previous;
  }
  t.after(() => h2.close());
  assert.equal(h2.app.locals.config.devMailbox, true);
  const h2Client = createClient(h2.baseUrl);
  assert.equal((await h2Client.get('/api/dev/outbox')).status, 200);
  const h2Reg = await h2Client.post('/api/auth/register', { email: 'envmailbox@example.com', password: 'Passw0rd!', displayName: 'Env' });
  assert.equal(h2Reg.status, 201);
  assert.deepEqual(h2Reg.body, { ok: true, requiresVerification: true, email: 'envmailbox@example.com' });
  const h2Outbox = await h2Client.get('/api/dev/outbox?to=envmailbox@example.com&kind=email_verify');
  assert.equal(h2Outbox.body.emails.length, 1);
});

test('开发发件箱回环校验：只有 127.0.0.1 / ::1 / ::ffff:127.0.0.1 被识别为回环地址', () => {
  for (const address of ['127.0.0.1', '::1', '::ffff:127.0.0.1']) {
    assert.equal(isLoopbackAddress(address), true, `${address} 应识别为回环地址`);
  }
  for (const address of ['192.168.1.20', '10.0.0.5', '::ffff:192.168.1.20', '127.0.0.2', '0.0.0.0', 'example.com', '', null, undefined]) {
    assert.equal(isLoopbackAddress(address), false, `${String(address)} 不应识别为回环地址`);
  }
});

test('配置解析：生产默认启用独立限流；DEV_MAILBOX 仅非 production 且显式开启才生效；SMTP 配置后关闭开发发件箱', () => {
  // 生产默认：各认证动作均有独立限流规则
  const prod = resolveConfig({}, { NODE_ENV: 'production' });
  assert.equal(prod.isProduction, true);
  assert.ok(prod.rateLimits && typeof prod.rateLimits === 'object');
  for (const key of ['login', 'register', 'forgot', 'resend', 'reset']) {
    assert.ok(prod.rateLimits[key].limit > 0, `${key} 默认上限应大于 0`);
    assert.ok(prod.rateLimits[key].windowMs > 0, `${key} 默认窗口应大于 0`);
  }
  assert.equal(prod.rateLimits.login.limit, 10);
  assert.equal(prod.rateLimits.forgot.limit, 5);
  assert.equal(prod.rateLimits.resend.limit, 5);
  assert.notEqual(prod.rateLimits.login, prod.rateLimits.forgot);
  assert.equal(prod.devMailbox, false);
  assert.equal(prod.outboxEnabled, false);
  assert.equal(prod.secureCookies, true);
  // 旧的 dev 令牌 / 发件箱配置项必须已移除
  for (const legacy of ['exposeDevTokens', 'exposeDevMailbox', 'devOutboxRouteEnabled']) {
    assert.equal(legacy in prod, false, `${legacy} 应已移除`);
  }

  // production + DEV_MAILBOX=true：硬关闭；options.devMailbox 也无效
  const prodMailbox = resolveConfig({}, { NODE_ENV: 'production', DEV_MAILBOX: 'true' });
  assert.equal(prodMailbox.devMailbox, false);
  assert.equal(prodMailbox.outboxEnabled, false);
  assert.equal(resolveConfig({ nodeEnv: 'production', devMailbox: true }, {}).devMailbox, false);
  // 旧的 EXPOSE_DEV_MAILBOX 不再作为别名生效
  assert.equal(resolveConfig({}, { NODE_ENV: 'development', EXPOSE_DEV_MAILBOX: 'true' }).devMailbox, false);

  // development 默认：不开启 HTTP 发件箱，但仍写本地 email_outbox / 控制台输出链接
  const dev = resolveConfig({}, { NODE_ENV: 'development' });
  assert.equal(dev.mail.smtpEnabled, false);
  assert.equal(dev.devMailbox, false);
  assert.equal(dev.outboxEnabled, true);
  assert.equal(dev.secureCookies, false);
  // development + DEV_MAILBOX=true：开启
  const devMailbox = resolveConfig({}, { NODE_ENV: 'development', DEV_MAILBOX: 'true' });
  assert.equal(devMailbox.devMailbox, true);
  assert.equal(devMailbox.outboxEnabled, true);
  // test + DEV_MAILBOX=1（parseBool）
  assert.equal(resolveConfig({}, { NODE_ENV: 'test', DEV_MAILBOX: '1' }).devMailbox, true);
  // options.devMailbox 优先于环境变量
  assert.equal(resolveConfig({ devMailbox: true }, { NODE_ENV: 'development' }).devMailbox, true);
  assert.equal(resolveConfig({ devMailbox: false }, { NODE_ENV: 'development', DEV_MAILBOX: 'true' }).devMailbox, false);

  // development + SMTP：不写 outbox、不开放开发发件箱（即使 DEV_MAILBOX=true）
  const devSmtp = resolveConfig(
    {},
    { NODE_ENV: 'development', SMTP_HOST: 'smtp.example.com', SMTP_PORT: '587', SMTP_USER: 'u', SMTP_PASS: 'p', DEV_MAILBOX: 'true' }
  );
  assert.equal(devSmtp.mail.smtpEnabled, true);
  assert.equal(devSmtp.outboxEnabled, false);
  assert.equal(devSmtp.devMailbox, false);
  assert.equal(devSmtp.secureCookies, false);

  // 测试选项可关闭 / 放宽限流
  const relaxed = resolveConfig({ nodeEnv: 'test', rateLimits: { login: { limit: 2, windowMs: 1000 } } }, {});
  assert.equal(relaxed.rateLimits.login.limit, 2);
  assert.equal(relaxed.rateLimits.login.windowMs, 1000);
  assert.equal(relaxed.rateLimits.register.limit, 10);
  assert.equal(resolveConfig({ rateLimits: false }, {}).rateLimits, false);
  assert.equal(resolveConfig({}, { AUTH_RATE_LIMIT_DISABLED: 'true' }).rateLimits, false);

  // 非法 APP_BASE_URL 不生效；APP_BASE_URL 与 APP_ORIGIN 共同进入允许来源
  const urls = resolveConfig({ nodeEnv: 'test' }, { APP_BASE_URL: 'https://sanzencho.example.com/', APP_ORIGIN: 'https://alt.example.com, http://localhost:5173' });
  assert.equal(urls.baseUrl, 'https://sanzencho.example.com');
  assert.ok(urls.allowedOrigins.has('https://sanzencho.example.com'));
  assert.ok(urls.allowedOrigins.has('https://alt.example.com'));
  assert.ok(urls.allowedOrigins.has('http://localhost:5173'));
});

/* ------------------------------------------------------------------ */
/* 10. 限流                                                            */
/* ------------------------------------------------------------------ */

test('限流：超过阈值返回 JSON 429 RATE_LIMITED；不同认证动作的限流器互不影响', async (t) => {
  const h = await startApp({ rateLimits: { login: { windowMs: 60_000, limit: 2 } } });
  t.after(() => h.close());
  const c = createClient(h.baseUrl);

  const attempt = () => c.post('/api/auth/login', { email: 'ratelimit@example.com', password: 'WrongPass1' });
  const r1 = await attempt();
  assert.equal(r1.status, 401);
  const r2 = await attempt();
  assert.equal(r2.status, 401);
  const r3 = await attempt();
  assert.equal(r3.status, 429);
  assert.equal(r3.body.error.code, 'RATE_LIMITED');
  assert.equal(typeof r3.body.error.message, 'string');
  assert.match(r3.headers.get('content-type'), /application\/json/);
  const r4 = await attempt();
  assert.equal(r4.status, 429);

  // 登录限流不影响健康检查、注册与其他认证动作
  assert.equal((await c.get('/api/health')).status, 200);
  const reg = await c.post('/api/auth/register', { email: 'ratelimit2@example.com', password: 'Passw0rd!', displayName: 'RL' });
  assert.equal(reg.status, 201);
  // forgot 使用自己的默认规则（5 次 / 小时），前 5 次正常，第 6 次 429
  for (let i = 0; i < 5; i += 1) {
    const r = await c.post('/api/auth/password/forgot', { email: `nobody${i}@example.com` });
    assert.equal(r.status, 202, `第 ${i + 1} 次 forgot 应返回 202`);
  }
  const limitedForgot = await c.post('/api/auth/password/forgot', { email: 'nobody9@example.com' });
  assert.equal(limitedForgot.status, 429);
  assert.equal(limitedForgot.body.error.code, 'RATE_LIMITED');
  // 注册限流器独立，仍可注册
  const reg2 = await c.post('/api/auth/register', { email: 'ratelimit3@example.com', password: 'Passw0rd!', displayName: 'RL2' });
  assert.equal(reg2.status, 201);
});

/* ------------------------------------------------------------------ */
/* 11. 静态资源 allowlist 回归（原始 HTTP，避免 fetch 规范化 ".."）        */
/* ------------------------------------------------------------------ */

test('静态资源 allowlist 回归：拒绝 .. / 编码穿越 / 反斜杠 / 服务端·数据·测试路径；合法公开文件 200；API 不受影响', async (t) => {
  const h = await startApp();
  t.after(() => h.close());
  const base = h.baseUrl;

  // 1) 原始 HTTP 路径（不经 fetch/URL 对 ".." 的规范化），模拟真实绕过尝试
  const blockedRawPaths = [
    '/src/../server/app.mjs',
    '/src/../server/auth.mjs',
    '/src/../server.mjs',
    '/src/../tests/account.api.test.mjs',
    '/src/../package.json',
    '/src/%2e%2e/server/app.mjs',
    '/src/%2e%2e/tests/account.api.test.mjs',
    '/src/%2e%2e/../package.json',
    '/src/..%2fserver%2fapp.mjs',
    '/src/..%2ftests%2faccount.api.test.mjs',
    '/src/..%2f..%2fpackage.json',
    '/src/%2e%2e%2fserver%2fapp.mjs',
    '/src/..%5cserver%5capp.mjs',
    '/src/%2e%2e%5cserver%5capp.mjs',
    '/%2e%2e/package.json',
    '/%2e%2e%2fserver%2fapp.mjs',
    '//server.mjs',
    '/server.mjs',
    '/server/',
    '/server/app.mjs',
    '/package.json',
    '/package-lock.json',
    '/data/sanzencho-test.db',
    '/data/sanzencho.db',
    '/data/',
    '/node_modules/express/package.json',
    '/tests/account.api.test.mjs',
    '/.env',
    '/.env.example',
    '/.gitignore',
    '/src/.hidden.js',
    '/src/%2eenv',
    '/src/%00core.js',
    '/src/%252e%252e/server/app.mjs',
  ];
  for (const rawPath of blockedRawPaths) {
    const r = await rawHttpRequest(base, rawPath);
    assert.equal(r.status, 404, `${rawPath} 应返回 404，实际 ${r.status}`);
    assert.ok(String(r.headers['content-type']).startsWith('text/plain'), `${rawPath} 应为纯文本 404`);
    assert.equal(r.body.includes('import '), false, `${rawPath} 不应泄露源码`);
    assert.equal(r.body.includes('"dependencies"'), false, `${rawPath} 不应泄露 package.json`);
    assert.equal(r.body.includes('SQLite format 3'), false, `${rawPath} 不应泄露 SQLite 数据库`);
  }
  // 非法百分号编码 → 400（decodeURIComponent 失败）
  for (const rawPath of ['/%E0%A4%A', '/src/%zz', '/src/%E0%A4%A/..%2fserver']) {
    const r = await rawHttpRequest(base, rawPath);
    assert.equal(r.status, 400, `${rawPath} 应返回 400，实际 ${r.status}`);
  }
  // 白名单目录内但文件不存在 / 目录本身 / 非白名单根级文件 → 404
  for (const rawPath of ['/src/nope.js', '/resource/nope.png', '/preview-nope.png', '/src/', '/resource/', '/src', '/start.bat', '/legal.js']) {
    const r = await rawHttpRequest(base, rawPath);
    assert.equal(r.status, 404, `${rawPath} 应返回 404，实际 ${r.status}`);
  }

  // 2) 合法公开路径（原始 HTTP）→ 200
  const allowedRawPaths = [
    '/',
    '/index.html',
    '/legal.html',
    '/styles.css',
    '/README.md',
    '/src/core.js',
    '/src/account.js',
    '/src/account-core.js',
    '/src/api-errors.js',
    '/src/api-client.js',
    '/src/account-storage.js',
    '/src/account-view.js',
    '/src/home.js',
    '/resource/BG/ready/bright/KURO_e012a.webp',
    '/preview-desktop.png',
    '/preview-account.png',
    '/src/core.js?v=1',
  ];
  for (const rawPath of allowedRawPaths) {
    const r = await rawHttpRequest(base, rawPath);
    assert.equal(r.status, 200, `${rawPath} 应返回 200，实际 ${r.status}`);
    const resolvedPath = resolvePublicPath(rawPath);
    assert.equal(resolvedPath.ok, true);
    assert.equal(
      r.headers['cache-control'],
      resolveStaticCacheControl(resolvedPath.relativePath),
      `${rawPath} 应使用对应的静态资源缓存策略`
    );
    assert.ok(r.headers.etag, `${rawPath} 应返回 ETag`);
  }
  // 合法内容确实是对应文件（不是被 404 文本顶替）
  const home = await rawHttpRequest(base, '/');
  assert.match(home.body, /<!doctype html>|<html/i);
  const accountJs = await rawHttpRequest(base, '/src/account.js');
  assert.match(accountJs.body, /from '\.\/api-client\.js'/);
  const apiClientJs = await rawHttpRequest(base, '/src/api-client.js');
  assert.match(apiClientJs.body, /api\/auth\/me/);
  const homeJs = await rawHttpRequest(base, '/src/home.js');
  assert.match(homeJs.body, /renderHomeView/);
  const coreJs = await rawHttpRequest(base, '/src/core.js');
  assert.match(coreJs.body, /validateBackup/);
  assert.equal(coreJs.body.includes('SQLite format 3'), false);

  // HEAD 请求同样遵守白名单（HEAD 不返回响应体）
  const headBlocked = await rawHttpRequest(base, '/server/app.mjs', 'HEAD');
  assert.equal(headBlocked.status, 404);
  const headAllowed = await rawHttpRequest(base, '/styles.css', 'HEAD');
  assert.equal(headAllowed.status, 200);
  // 非 GET/HEAD 不会落到静态资源（无 Origin 时走正常 404，而不是返回文件）
  for (const method of ['POST', 'PUT', 'DELETE']) {
    const r = await rawHttpRequest(base, '/styles.css', method);
    assert.equal(r.status, 404, `${method} /styles.css 应返回 404`);
  }

  // 3) /api 仍在静态之前处理：合法 API 正常、未知 API 仍为 JSON 404（不会被静态 404 文本顶替）
  const health = await rawHttpRequest(base, '/api/health');
  assert.equal(health.status, 200);
  assert.deepEqual(JSON.parse(health.body), { ok: true });
  const unknownApi = await rawHttpRequest(base, '/api/not-a-real-endpoint');
  assert.equal(unknownApi.status, 404);
  assert.match(String(unknownApi.headers['content-type']), /application\/json/);
  assert.equal(JSON.parse(unknownApi.body).error.code, 'NOT_FOUND');
  // API 路径后接 .. 试图跳到 server 源码：仍被拒绝且不泄露源码
  const apiTraversal = await rawHttpRequest(base, '/api/../server/app.mjs');
  assert.equal(apiTraversal.status, 404);
  assert.equal(apiTraversal.body.includes('import '), false);

  // 4) 单元级断言：resolvePublicPath 的边界行为
  assert.deepEqual(resolvePublicPath('/'), { ok: true, relativePath: 'index.html' });
  assert.deepEqual(resolvePublicPath('/src/core.js?x=1'), { ok: true, relativePath: 'src/core.js' });
  assert.deepEqual(resolvePublicPath('/preview-desktop.png'), { ok: true, relativePath: 'preview-desktop.png' });
  assert.equal(resolvePublicPath('/src/..%2fserver/app.mjs').ok, false);
  assert.equal(resolvePublicPath('/src/../server/app.mjs').ok, false);
  assert.equal(resolvePublicPath('//server.mjs').ok, false);
  assert.equal(resolvePublicPath('/resource/BG/x.webp').ok, true);
  assert.equal(resolvePublicPath('/resource/../server/app.mjs').ok, false);
  assert.equal(resolvePublicPath('/README.md').ok, true);
  assert.equal(resolvePublicPath('/server.mjs').ok, false);
  assert.equal(resolvePublicPath('/data/sanzencho.db').ok, false);
  assert.equal(resolvePublicPath('/%E0%A4%A').status, 400);
});

/* ------------------------------------------------------------------ */
/* 12. 注销账号清理 email_outbox                                         */
/* ------------------------------------------------------------------ */

test('注销账号清理 email_outbox：同一事务内按小写邮箱删除验证/重置邮件；其他邮箱不受影响；users/sessions/one_time_tokens/user_data 均无残留', async (t) => {
  const h = await startMailboxApp();
  t.after(() => h.close());
  const c = createClient(h.baseUrl);
  const other = createClient(h.baseUrl);
  // 对照账号：它的 outbox 记录不应被误删
  await registerAndVerify(other, 'neighbor@example.com', 'Passw0rd!', 'Neighbor');

  const email = 'cleanup@example.com';
  const password = 'CleanupPassw0rd1';
  await registerAndVerify(c, email, password, 'Cleanup');
  const login = await c.post('/api/auth/login', { email, password });
  assert.equal(login.status, 200);
  const userId = login.body.user.id;

  // 写云数据 + 产生重置邮件，确保注销前各表都有记录
  assert.equal((await c.put('/api/account/data', { data: sampleState(), baseVersion: 0 })).status, 200);
  const forgot = await c.post('/api/auth/password/forgot', { email: 'CLEANUP@example.com' });
  assert.equal(forgot.status, 202);
  assert.deepEqual(forgot.body, { ok: true });

  const before = h.db.prepare('SELECT kind, to_email FROM email_outbox WHERE to_email = ? ORDER BY created_at ASC, rowid ASC').all(email);
  assert.ok(before.some((r) => r.kind === 'email_verify'), '注销前应存在该邮箱的验证邮件记录');
  assert.ok(before.some((r) => r.kind === 'password_reset'), '注销前应存在该邮箱的重置邮件记录');
  const neighborBefore = h.db.prepare('SELECT COUNT(*) AS c FROM email_outbox WHERE to_email = ?').get('neighbor@example.com').c;
  assert.ok(neighborBefore >= 1, '对照账号应有 outbox 记录');
  assert.equal(h.db.prepare('SELECT COUNT(*) AS c FROM users WHERE id = ?').get(userId).c, 1);
  assert.ok(h.db.prepare('SELECT COUNT(*) AS c FROM sessions WHERE user_id = ?').get(userId).c >= 1);
  assert.ok(h.db.prepare('SELECT COUNT(*) AS c FROM one_time_tokens WHERE user_id = ?').get(userId).c >= 1);
  assert.equal(h.db.prepare('SELECT COUNT(*) AS c FROM user_data WHERE user_id = ?').get(userId).c, 1);

  // 密码错误不应删除任何内容
  const wrong = await c.post('/api/account/delete', { password: 'WrongPassw0rd1' });
  assert.equal(wrong.status, 400);
  assert.equal(wrong.body.error.code, 'INVALID_PASSWORD');
  assert.equal(h.db.prepare('SELECT COUNT(*) AS c FROM email_outbox WHERE to_email = ?').get(email).c, before.length);
  assert.equal(h.db.prepare('SELECT COUNT(*) AS c FROM users WHERE id = ?').get(userId).c, 1);

  const del = await c.post('/api/account/delete', { password });
  assert.equal(del.status, 200);
  assert.deepEqual(del.body, { ok: true });
  assert.equal(c.cookie, '');

  // email_outbox 中该邮箱（小写存储）的行数为 0
  assert.equal(
    h.db.prepare('SELECT COUNT(*) AS c FROM email_outbox WHERE to_email = ?').get(email).c,
    0,
    '注销后 email_outbox 不应残留该邮箱的任何邮件/原始令牌'
  );
  assert.equal(h.db.prepare('SELECT COUNT(*) AS c FROM email_outbox WHERE lower(to_email) = ?').get(email).c, 0);
  // users / sessions / one_time_tokens / user_data 均无残留
  assert.equal(h.db.prepare('SELECT COUNT(*) AS c FROM users WHERE id = ?').get(userId).c, 0);
  assert.equal(h.db.prepare('SELECT COUNT(*) AS c FROM sessions WHERE user_id = ?').get(userId).c, 0);
  assert.equal(h.db.prepare('SELECT COUNT(*) AS c FROM one_time_tokens WHERE user_id = ?').get(userId).c, 0);
  assert.equal(h.db.prepare('SELECT COUNT(*) AS c FROM user_data WHERE user_id = ?').get(userId).c, 0);
  // 其他邮箱的 outbox 记录不受影响
  const neighborAfter = h.db.prepare('SELECT COUNT(*) AS c FROM email_outbox WHERE to_email = ?').get('neighbor@example.com').c;
  assert.equal(neighborAfter, neighborBefore, '不应误删其他邮箱的 outbox 记录');
});

test('自定义头像：上传、鉴权读取、更换、仅改昵称保留自定义头像、注销清理', async (t) => {
  const h = await startMailboxApp();
  t.after(() => h.close());
  const email = 'avatar@example.com';
  const password = 'AvatarPass123';
  const { client, user } = await newLoggedInUser(h.baseUrl, email, password, '头像用户');
  assert.equal(user.avatar, 'initial');
  assert.equal(user.avatarUpdatedAt, null);

  let res = await client.get('/api/account/avatar');
  assert.equal(res.status, 404, '未上传时头像接口应返回 404');

  // 1x1 透明 PNG（含合法 PNG 文件头）
  const pngBase64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
  const dataUrl = `data:image/png;base64,${pngBase64}`;
  const upload = await client.post('/api/account/avatar', { dataUrl });
  assert.equal(upload.status, 200, JSON.stringify(upload.body));
  assert.equal(upload.body.user.avatar, 'custom');
  assert.equal(typeof upload.body.user.avatarUpdatedAt, 'string');
  const firstUpdatedAt = upload.body.user.avatarUpdatedAt;

  const me = await client.get('/api/auth/me');
  assert.equal(me.body.user.avatar, 'custom');
  assert.equal(me.body.user.avatarUpdatedAt, firstUpdatedAt);

  const raw = await fetch(`${h.baseUrl}/api/account/avatar`, { headers: { Cookie: client.cookie } });
  assert.equal(raw.status, 200);
  assert.equal(raw.headers.get('content-type'), 'image/png');
  assert.equal(raw.headers.get('cache-control'), 'private, no-store');
  const bytes = Buffer.from(await raw.arrayBuffer());
  const expectedBytes = Buffer.from(pngBase64, 'base64');
  assert.equal(bytes.length, expectedBytes.length);
  assert.deepEqual(bytes, expectedBytes);

  // 另一个用户只能读取自己的头像，读到的是 404 而不是别人的头像
  const other = await newLoggedInUser(h.baseUrl, 'avatar-other@example.com', password, '另一位用户');
  const otherAvatar = await other.client.get('/api/account/avatar');
  assert.equal(otherAvatar.status, 404);

  // 上传新头像会替换旧数据与更新时间
  const upload2 = await client.post('/api/account/avatar', { dataUrl });
  assert.equal(upload2.status, 200);
  await new Promise((resolve) => setTimeout(resolve, 5));
  const upload3 = await client.post('/api/account/avatar', { dataUrl });
  assert.equal(upload3.status, 200);
  assert.notEqual(upload3.body.user.avatarUpdatedAt, firstUpdatedAt);

  // 只改昵称不会把 custom 头像重置掉
  const rename = await client.patch('/api/account/profile', { displayName: '改名后' });
  assert.equal(rename.status, 200);
  assert.equal(rename.body.user.displayName, '改名后');
  assert.equal(rename.body.user.avatar, 'custom');
  assert.equal(typeof rename.body.user.avatarUpdatedAt, 'string');

  // 选择预设头像会切换显示，但不会破坏读取接口
  const preset = await client.patch('/api/account/profile', { avatar: 'leaf' });
  assert.equal(preset.status, 200);
  assert.equal(preset.body.user.avatar, 'leaf');

  // 再次上传自定义头像后注销：头像行应随账号删除
  await client.post('/api/account/avatar', { dataUrl });
  const del = await client.post('/api/account/delete', { password });
  assert.equal(del.status, 200);
  assert.equal(h.db.prepare('SELECT COUNT(*) AS c FROM user_avatars WHERE user_id = ?').get(user.id).c, 0);
  const cleared = await client.get('/api/auth/me');
  assert.equal(cleared.body.authenticated, false);
  assert.equal(other.user.avatar, 'initial');
});

test('头像上传拒绝非图片类型、缺失数据、伪造文件头与 MIME 不符', async (t) => {
  const h = await startMailboxApp();
  t.after(() => h.close());
  const password = 'AvatarPass123';
  const { client } = await newLoggedInUser(h.baseUrl, 'avatar-invalid@example.com', password, '头像校验');
  const pngBase64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';

  const cases = [
    { name: 'SVG data URL', body: { dataUrl: 'data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=' } },
    { name: 'HTML data URL', body: { dataUrl: 'data:text/html;base64,PHNjcmlwdD48L3NjcmlwdD4=' } },
    { name: 'missing dataUrl', body: {} },
    { name: 'PNG 文件头但内容过短', body: { dataUrl: 'data:image/png;base64,AAAA' } },
    { name: 'JPEG MIME 配 PNG 字节', body: { dataUrl: `data:image/jpeg;base64,${pngBase64}` } },
    { name: '未知字段', body: { dataUrl: 'data:image/png;base64,AAAA', extra: true } },
  ];
  for (const item of cases) {
    const res = await client.post('/api/account/avatar', item.body);
    assert.ok(res.status === 400 || res.status === 413, `${item.name} 应被拒绝，实际 ${res.status}`);
    assert.ok(res.body && res.body.error && res.body.error.code, `${item.name} 应返回统一错误 JSON`);
  }
  const me = await client.get('/api/auth/me');
  assert.equal(me.body.user.avatar, 'initial');
  assert.equal(me.body.user.avatarUpdatedAt, null);
  assert.equal(h.db.prepare('SELECT COUNT(*) AS c FROM user_avatars').get().c, 0);
});

test('更名兼容：默认数据库首次启动时将旧 dayflow.db 连同账号数据迁移为 sanzencho.db', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sanzencho-migration-'));
  const legacyPath = path.join(tmpDir, 'dayflow.db');
  const targetPath = path.join(tmpDir, 'sanzencho.db');
  try {
    const oldDb = openDatabase(legacyPath);
    oldDb
      .prepare(
        'INSERT INTO users (id, email, password_hash, display_name, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)'
      )
      .run(
        'legacy-user',
        'legacy@example.com',
        'scrypt$legacy',
        '旧账号',
        '2026-12-30T00:00:00.000Z',
        '2026-12-30T00:00:00.000Z'
      );
    oldDb.close();
    assert.equal(fs.existsSync(legacyPath), true);

    const migrated = openDatabase(targetPath);
    assert.equal(fs.existsSync(legacyPath), false, '旧数据库文件应被改名迁移');
    assert.equal(fs.existsSync(targetPath), true);
    assert.equal(migrated.prepare('SELECT COUNT(*) AS c FROM users WHERE id = ?').get('legacy-user').c, 1);
    migrated.close();
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
});
