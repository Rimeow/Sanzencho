import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { createApp } from '../server/app.mjs';
import { MODULE_CATALOG } from '../src/module-catalog.js';

const RESTRICTED_MODULE = Object.freeze({
  id: 'insights',
  label: '洞察',
  icon: 'search',
  description: '需要管理员授权的测试模块',
  defaultEnabled: false,
  requiresApproval: true,
});
const TEST_CATALOG = Object.freeze([...MODULE_CATALOG, RESTRICTED_MODULE]);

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
    const setCookies = typeof res.headers.getSetCookie === 'function' ? res.headers.getSetCookie() : [];
    for (const value of setCookies) {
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
    patch: (urlPath, body) => request('PATCH', urlPath, body),
  };
}

async function startAdminApp() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sanzencho-admin-'));
  const app = createApp({
    nodeEnv: 'test',
    dbPath: path.join(dir, 'admin.db'),
    rateLimits: false,
    smtp: { host: '' },
    devMailbox: true,
    moduleCatalog: TEST_CATALOG,
  });
  const server = await new Promise((resolve, reject) => {
    const instance = app.listen(0, '127.0.0.1', () => resolve(instance));
    instance.once('error', reject);
  });
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  return {
    app,
    db: app.locals.db,
    baseUrl,
    async close() {
      await new Promise((resolve) => server.close(resolve));
      app.locals.close();
      fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
    },
  };
}

async function registerAndLogin(client, email, displayName) {
  const password = 'AdminPassw0rd!';
  const reg = await client.post('/api/auth/register', { email, password, displayName });
  assert.equal(reg.status, 201, JSON.stringify(reg.body));
  const outbox = await client.get(
    `/api/dev/outbox?to=${encodeURIComponent(email)}&kind=email_verify`
  );
  assert.equal(outbox.status, 200);
  const token = outbox.body.emails[0].token;
  assert.equal((await client.post('/api/auth/verify-email', { token })).status, 200);
  const login = await client.post('/api/auth/login', { email, password });
  assert.equal(login.status, 200);
  return { user: login.body.user, password };
}

test('管理员工具：角色目录、用户总览与普通账号访问边界', async (t) => {
  const h = await startAdminApp();
  t.after(() => h.close());

  const superClient = createClient(h.baseUrl);
  const adminClient = createClient(h.baseUrl);
  const userClient = createClient(h.baseUrl);
  const superAccount = await registerAndLogin(superClient, 'super@example.com', '超级管理员');
  const adminAccount = await registerAndLogin(adminClient, 'admin@example.com', '管理员');
  const userAccount = await registerAndLogin(userClient, 'user@example.com', '普通用户');

  h.db.prepare('UPDATE users SET role = ? WHERE id = ?').run('super_admin', superAccount.user.id);
  h.db.prepare('UPDATE users SET role = ? WHERE id = ?').run('admin', adminAccount.user.id);

  assert.equal((await userClient.get('/api/admin/overview')).status, 403);
  assert.equal((await superClient.get('/api/admin/overview')).status, 200);
  assert.equal((await superClient.get('/api/admin/overview')).body.actor.role, 'super_admin');
  assert.equal((await createClient(h.baseUrl).get('/api/admin/overview')).status, 401);

  const overview = (await superClient.get('/api/admin/overview')).body;
  assert.equal(overview.ok, true);
  assert.equal(overview.users.length, 3);
  assert.deepEqual(overview.roles.map((role) => role.id), ['user', 'admin', 'super_admin']);
  assert.equal(overview.capabilities.length, 7);
  assert.deepEqual(overview.modulePermissions, [
    {
      moduleId: 'insights',
      label: '洞察',
      description: '需要管理员授权的测试模块',
      permission: 'module:insights',
    },
  ]);
  assert.deepEqual(overview.accessRequests, []);
  assert.ok(overview.actor.capabilities.includes('admin.roles.manage'));
  assert.ok(overview.actor.capabilities.includes('admin.users.manage_admins'));
  addOverviewUserAssertions(overview, superAccount.user.id, userAccount.user.id);

  const adminOverview = (await adminClient.get('/api/admin/overview')).body;
  assert.equal(adminOverview.actor.role, 'admin');
  assert.ok(adminOverview.actor.capabilities.includes('admin.users.view'));
  assert.ok(!adminOverview.actor.capabilities.includes('admin.roles.manage'));
  assert.ok(!adminOverview.actor.capabilities.includes('admin.users.manage_admins'));
  assert.equal(adminOverview.users.length, 3);

  const superAccess = (await superClient.get('/api/modules/access')).body;
  assert.equal(superAccess.role, 'super_admin');
  assert.deepEqual(superAccess.permissions, ['admin.access', 'module:insights']);
  assert.deepEqual(superAccess.modules.map((item) => item.id), ['insights']);
  const userAccess = (await userClient.get('/api/modules/access')).body;
  assert.deepEqual(userAccess.permissions, []);
  assert.deepEqual(userAccess.modules.map((item) => item.id), ['insights']);
  assert.equal(
    h.app.locals.moduleAccessService.hasPermission(userAccount.user.id, 'admin'),
    false
  );
  assert.equal(
    h.app.locals.moduleAccessService.hasPermission(superAccount.user.id, 'admin'),
    true
  );
  assert.equal(
    h.app.locals.moduleAccessService.hasPermission(adminAccount.user.id, 'admin'),
    true
  );
});

function addOverviewUserAssertions(overview, superId, userId) {
  const entries = overview.users;
  for (const user of entries) {
    assert.equal('password_hash' in user, false);
    assert.equal('passwordHash' in user, false);
    assert.equal(typeof user.email, 'string');
    assert.equal(typeof user.displayName, 'string');
    assert.equal(Array.isArray(user.modulePermissions), true);
    assert.equal(typeof user.dataCounts.events, 'number');
    assert.equal(typeof user.dataCounts.tasks, 'number');
    assert.equal(typeof user.dataCounts.notes, 'number');
    assert.equal(typeof user.dataCounts.focusDays, 'number');
    assert.equal(typeof user.activeSessions, 'number');
  }
  assert.equal(entries.find((user) => user.id === superId).role, 'super_admin');
  assert.equal(entries.find((user) => user.id === userId).role, 'user');
}

test('管理员管理操作：角色边界、启停与会话撤销、模块授权和审计日志', async (t) => {
  const h = await startAdminApp();
  t.after(() => h.close());

  const superClient = createClient(h.baseUrl);
  const adminClient = createClient(h.baseUrl);
  const userClient = createClient(h.baseUrl);
  const otherClient = createClient(h.baseUrl);
  const superAccount = await registerAndLogin(superClient, 'super2@example.com', '超管');
  const adminAccount = await registerAndLogin(adminClient, 'admin2@example.com', '管理员甲');
  const userAccount = await registerAndLogin(userClient, 'user2@example.com', '用户甲');
  const otherAccount = await registerAndLogin(otherClient, 'user3@example.com', '用户乙');

  h.db.prepare('UPDATE users SET role = ? WHERE id = ?').run('super_admin', superAccount.user.id);
  h.db.prepare('UPDATE users SET role = ? WHERE id = ?').run('admin', adminAccount.user.id);

  // 普通管理员不能调整角色，也不能管理管理员/超级管理员账号。
  assert.equal(
    (
      await adminClient.patch(`/api/admin/users/${userAccount.user.id}/role`, {
        role: 'admin',
      })
    ).status,
    403
  );
  assert.equal(
    (
      await adminClient.patch(`/api/admin/users/${adminAccount.user.id}/status`, {
        disabled: true,
      })
    ).status,
    403
  );
  assert.equal(
    (
      await adminClient.patch(`/api/admin/users/${superAccount.user.id}/status`, {
        disabled: true,
      })
    ).status,
    403
  );
  assert.equal(
    (
      await adminClient.patch(`/api/admin/users/${userAccount.user.id}/module-permissions/insights`, {
        granted: true,
      })
    ).status,
    200
  );
  assert.equal(h.app.locals.moduleAccessService.hasPermission(userAccount.user.id, 'insights'), true);
  assert.equal(
    (
      await adminClient.patch(`/api/admin/users/${userAccount.user.id}/module-permissions/insights`, {
        granted: false,
      })
    ).status,
    200
  );
  assert.equal(h.app.locals.moduleAccessService.hasPermission(userAccount.user.id, 'insights'), false);

  // 授权联动待审核申请；重复授予幂等；普通模块不能单独授权。
  const applied = await userClient.post('/api/modules/insights/access-request', {
    message: '申请洞察模块',
  });
  assert.equal(applied.status, 201);
  const requestId = applied.body.request.id;
  const overviewWithRequest = (
    await superClient.get('/api/admin/overview')
  ).body;
  assert.equal(
    overviewWithRequest.accessRequests.some((request) => request.id === requestId),
    true
  );
  const grantPending = await adminClient.patch(
    `/api/admin/users/${userAccount.user.id}/module-permissions/insights`,
    { granted: true }
  );
  assert.equal(grantPending.status, 200);
  assert.equal(grantPending.body.changed, true);
  const requestRow = h.db.prepare('SELECT status, reviewed_by FROM module_access_requests WHERE id = ?').get(requestId);
  assert.equal(requestRow.status, 'approved');
  assert.equal(requestRow.reviewed_by, adminAccount.user.id);
  assert.equal(
    (
      await adminClient.patch(`/api/admin/users/${userAccount.user.id}/module-permissions/insights`, {
        granted: true,
      })
    ).body.changed,
    false
  );
  assert.equal(
    (
      await adminClient.patch(`/api/admin/users/${userAccount.user.id}/module-permissions/today`, {
        granted: true,
      })
    ).status,
    400
  );
  assert.equal(
    (
      await adminClient.patch(`/api/admin/users/${adminAccount.user.id}/module-permissions/insights`, {
        granted: true,
      })
    ).status,
    403
  );

  // 管理员可以启停普通用户，禁用后已有会话立即失效，重新启用后可再次登录。
  const disabled = await adminClient.patch(`/api/admin/users/${userAccount.user.id}/status`, {
    disabled: true,
  });
  assert.equal(disabled.status, 200);
  assert.equal(disabled.body.changed, true);
  assert.equal((await userClient.get('/api/account/data')).status, 401);
  assert.equal(
    (await createClient(h.baseUrl).post('/api/auth/login', {
      email: 'user2@example.com',
      password: userAccount.password,
    })).status,
    403
  );
  assert.equal(
    (await adminClient.patch(`/api/admin/users/${userAccount.user.id}/status`, { disabled: false })).status,
    200
  );
  assert.equal(
    (
      await createClient(h.baseUrl).post('/api/auth/login', {
        email: 'user2@example.com',
        password: userAccount.password,
      })
    ).status,
    200
  );

  // 超级管理员可调整角色，但不能修改自己；管理员不能修改他人角色。
  assert.equal(
    (
      await superClient.patch(`/api/admin/users/${userAccount.user.id}/role`, {
        role: 'admin',
      })
    ).status,
    200
  );
  assert.equal(
    h.db.prepare('SELECT role FROM users WHERE id = ?').get(userAccount.user.id).role,
    'admin'
  );
  assert.equal(
    (
      await superClient.patch(`/api/admin/users/${superAccount.user.id}/role`, {
        role: 'user',
      })
    ).status,
    403
  );
  assert.equal(
    (
      await adminClient.patch(`/api/admin/users/${otherAccount.user.id}/role`, {
        role: 'admin',
      })
    ).status,
    403
  );
  assert.equal(
    (
      await superClient.patch(`/api/admin/users/${userAccount.user.id}/role`, {
        role: 'owner',
      })
    ).status,
    400
  );
  assert.equal(
    (
      await superClient.patch('/api/admin/users/missing/role', {
        role: 'user',
      })
    ).status,
    404
  );

  // 超级管理员可以禁用另一名管理员账号。
  assert.equal(
    (
      await superClient.patch(`/api/admin/users/${adminAccount.user.id}/status`, {
        disabled: true,
      })
    ).status,
    200
  );
  assert.equal((await adminClient.get('/api/admin/overview')).status, 401);
  assert.equal(
    (await superClient.patch(`/api/admin/users/${adminAccount.user.id}/status`, { disabled: false })).status,
    200
  );
  const adminClientAfterReenable = createClient(h.baseUrl);
  assert.equal(
    (
      await adminClientAfterReenable.post('/api/auth/login', {
        email: 'admin2@example.com',
        password: adminAccount.password,
      })
    ).status,
    200
  );

  // 至少保留一个可用超级管理员：不能禁用自己，也不能删除最后一个超管账号。
  assert.equal(
    (
      await superClient.patch(`/api/admin/users/${superAccount.user.id}/status`, {
        disabled: true,
      })
    ).status,
    403
  );
  assert.equal(
    (
      await superClient.post('/api/account/delete', {
        password: superAccount.password,
      })
    ).status,
    403
  );

  const logsResponse = await superClient.get('/api/admin/audit-logs?limit=100');
  assert.equal(logsResponse.status, 200);
  const actions = logsResponse.body.logs.map((log) => log.action);
  for (const action of [
    'module_permission.grant',
    'module_permission.revoke',
    'user.status.disable',
    'user.status.enable',
    'user.role.update',
  ]) {
    assert.ok(actions.includes(action), `审计日志应包含 ${action}`);
  }
  const roleLog = logsResponse.body.logs.find((log) => log.action === 'user.role.update');
  assert.equal(roleLog.actor.id, superAccount.user.id);
  assert.equal(roleLog.target.id, userAccount.user.id);
  assert.equal(roleLog.actionLabel, '调整账号角色');
  assert.equal(roleLog.detail.from, 'user');
  assert.equal(roleLog.detail.to, 'admin');
  assert.ok(!JSON.stringify(logsResponse.body).includes('AdminPassw0rd!'));
  assert.equal((await adminClientAfterReenable.get('/api/admin/overview')).status, 200);
});
