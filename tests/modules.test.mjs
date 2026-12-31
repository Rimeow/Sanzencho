import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { createApp } from '../server/app.mjs';
import {
  MODULE_CATALOG,
  canDisableModule,
  getDefaultModuleIds,
  getModuleById,
  getVisibleModules,
  isModulePermitted,
  normalizeModuleIds,
  requiredModulePermission,
} from '../src/module-catalog.js';
import {
  MODULE_PREFERENCES_KEY,
  loadModulePreferences,
  normalizeModulePreferences,
  reorderModules,
  saveModulePreferences,
  setModuleEnabled,
} from '../src/module-preferences.js';

const RESTRICTED_MODULE = Object.freeze({
  id: 'insights',
  label: '洞察',
  icon: 'search',
  description: '需要管理员授权的测试模块',
  defaultEnabled: false,
  requiresApproval: true,
});
const TEST_CATALOG = Object.freeze([...MODULE_CATALOG, RESTRICTED_MODULE]);

test('模块注册表：内置模块顺序、受限模块权限名、启停过滤与至少保留一个可用模块', () => {
  assert.deepEqual(MODULE_CATALOG.map((module) => module.id), [
    'home', 'today', 'calendar', 'tasks', 'notes', 'admin',
  ]);
  assert.equal(getModuleById('home')?.label, '主页');
  assert.equal(getModuleById('admin')?.label, '管理工具');
  assert.equal(requiredModulePermission('home'), null);
  assert.equal(requiredModulePermission('admin'), 'admin.access');
  assert.equal(requiredModulePermission(RESTRICTED_MODULE, TEST_CATALOG), 'module:insights');
  assert.equal(isModulePermitted(RESTRICTED_MODULE, [], TEST_CATALOG), false);
  assert.equal(isModulePermitted(RESTRICTED_MODULE, ['module:insights'], TEST_CATALOG), true);

  assert.deepEqual(normalizeModuleIds(['notes', 'missing', 'home', 'notes'], TEST_CATALOG), ['notes', 'home']);
  assert.deepEqual(getVisibleModules(['home', 'notes'], [], TEST_CATALOG), [
    getModuleById('home', TEST_CATALOG),
    getModuleById('notes', TEST_CATALOG),
  ]);
  assert.deepEqual(getVisibleModules(['home', 'notes'], [], TEST_CATALOG).map((module) => module.id), ['home', 'notes']);
  assert.deepEqual(
    getVisibleModules(['notes', 'home'], [], TEST_CATALOG).map((module) => module.id),
    ['notes', 'home'],
    '可见模块应保留已保存的顺序，而不是回到注册表顺序'
  );
  assert.deepEqual(
    getVisibleModules(['home', 'admin'], [], TEST_CATALOG).map((module) => module.id),
    ['home'],
    '普通用户看不到管理员模块'
  );
  assert.deepEqual(
    getVisibleModules(['home', 'admin'], ['admin.access'], TEST_CATALOG).map((module) => module.id),
    ['home', 'admin'],
    '管理员可以启用管理员模块'
  );

  // 已启用列表只剩下没有权限的受限模块时，回退到默认可用模块。
  assert.deepEqual(getVisibleModules(['insights'], [], TEST_CATALOG).map((module) => module.id), [
    'home', 'today', 'calendar', 'tasks', 'notes',
  ]);
  assert.deepEqual(getVisibleModules(['insights'], ['module:insights'], TEST_CATALOG).map((module) => module.id), ['insights']);
  assert.deepEqual(getDefaultModuleIds(TEST_CATALOG), [
    'home', 'today', 'calendar', 'tasks', 'notes', 'admin',
  ]);

  assert.equal(canDisableModule('insights', ['insights'], ['module:insights'], TEST_CATALOG), false);
  assert.equal(canDisableModule('home', ['home', 'today'], [], TEST_CATALOG), true);
});

test('模块偏好：默认全部内置模块，存储损坏回退，禁止通过禁用最后一个可用模块清空栏位', () => {
  const memory = new Map();
  const storage = {
    getItem(key) {
      return memory.has(key) ? memory.get(key) : null;
    },
    setItem(key, value) {
      memory.set(key, String(value));
    },
  };
  const defaults = normalizeModulePreferences(null);
  assert.deepEqual(defaults.enabled, ['home', 'today', 'calendar', 'tasks', 'notes', 'admin']);
  assert.deepEqual(loadModulePreferences(storage).enabled, defaults.enabled);

  const saved = saveModulePreferences({ enabled: ['notes', 'missing', 'home'] }, storage);
  assert.deepEqual(saved.enabled, ['notes', 'home']);
  assert.deepEqual(loadModulePreferences(storage).enabled, ['notes', 'home']);
  assert.equal(JSON.parse(memory.get(MODULE_PREFERENCES_KEY)).enabled.length, 2);

  memory.set(MODULE_PREFERENCES_KEY, '{broken');
  assert.deepEqual(loadModulePreferences(storage).enabled, defaults.enabled);
  memory.set(MODULE_PREFERENCES_KEY, JSON.stringify({ enabled: [] }));
  assert.deepEqual(loadModulePreferences(storage).enabled, defaults.enabled);

  const onlyHome = { enabled: ['home'] };
  assert.deepEqual(setModuleEnabled(onlyHome, 'home', false).enabled, ['home']);
  assert.deepEqual(setModuleEnabled({ enabled: ['home', 'today'] }, 'home', false).enabled, ['today']);
  assert.deepEqual(setModuleEnabled({ enabled: ['home', 'today'] }, 'unknown', true).enabled, ['home', 'today']);
  assert.deepEqual(setModuleEnabled({ enabled: ['home'] }, 'notes', true).enabled, ['home', 'notes']);
});

test('模块排序：重排已启用模块保留其余相对顺序，不启用、不删除，新启用模块追加到末尾', () => {
  const all = ['home', 'today', 'calendar', 'tasks', 'notes'];
  assert.deepEqual(
    reorderModules({ enabled: all }, ['calendar', 'home']).enabled,
    ['calendar', 'home', 'today', 'tasks', 'notes'],
    '指定的模块按给定顺序排在前面，未指定的已启用模块保持相对顺序'
  );
  assert.deepEqual(
    reorderModules({ enabled: all }, ['tasks', 'missing', 'tasks', 'home']).enabled,
    ['tasks', 'home', 'today', 'calendar', 'notes'],
    '未知模块与重复 ID 被忽略，不会产生重复项'
  );
  assert.deepEqual(
    reorderModules({ enabled: ['home', 'today'] }, ['home']).enabled,
    ['home', 'today'],
    '只提交部分顺序时不会删除其他已启用模块'
  );
  assert.deepEqual(
    reorderModules({ enabled: ['home', 'notes'] }, ['insights', 'notes', 'home'], TEST_CATALOG).enabled,
    ['notes', 'home'],
    '排序不会启用原本隐藏或没有权限的模块'
  );
  assert.deepEqual(
    reorderModules({ enabled: ['home', 'insights', 'today'] }, ['today', 'home'], TEST_CATALOG).enabled,
    ['today', 'home', 'insights'],
    '未出现在排序请求中的模块（如权限失效的模块）保留在末尾'
  );
  assert.deepEqual(reorderModules({ enabled: all }, []).enabled, all);

  assert.deepEqual(
    setModuleEnabled({ enabled: ['notes', 'home'] }, 'today', true).enabled,
    ['notes', 'home', 'today'],
    '重新启用的模块追加到已有顺序末尾'
  );
  assert.deepEqual(
    setModuleEnabled({ enabled: ['notes', 'home', 'today'] }, 'home', false).enabled,
    ['notes', 'today'],
    '禁用模块不改变其余模块的顺序'
  );
});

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
  };
}

async function startModuleApp() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sanzencho-modules-'));
  const app = createApp({
    nodeEnv: 'test',
    dbPath: path.join(dir, 'modules.db'),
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
  const password = 'ModulePassw0rd!';
  const reg = await client.post('/api/auth/register', { email, password, displayName });
  assert.equal(reg.status, 201);
  const outbox = await client.get(
    `/api/dev/outbox?to=${encodeURIComponent(email)}&kind=email_verify`
  );
  assert.equal(outbox.status, 200);
  const token = outbox.body.emails[0].token;
  assert.equal((await client.post('/api/auth/verify-email', { token })).status, 200);
  const login = await client.post('/api/auth/login', { email, password });
  assert.equal(login.status, 200);
  return login.body.user;
}

test('模块权限 HTTP 流程：登录后申请、重复申请幂等、管理员审批/拒绝、权限即时反映且普通用户不能管理', async (t) => {
  const h = await startModuleApp();
  t.after(() => h.close());

  const alice = createClient(h.baseUrl);
  const bob = createClient(h.baseUrl);
  const charlie = createClient(h.baseUrl);
  assert.equal((await alice.get('/api/modules/access')).status, 401);

  const aliceUser = await registerAndLogin(alice, 'alice-module@example.com', 'Alice Module');
  const bobUser = await registerAndLogin(bob, 'bob-admin@example.com', 'Bob Admin');
  const charlieUser = await registerAndLogin(charlie, 'charlie-module@example.com', 'Charlie Module');

  const before = await alice.get('/api/modules/access');
  assert.equal(before.status, 200);
  assert.equal(before.body.role, 'user');
  assert.deepEqual(before.body.permissions, []);
  assert.equal(before.body.modules.length, 1);
  assert.equal(before.body.modules[0].id, 'insights');
  assert.equal(before.body.modules[0].requiredPermission, 'module:insights');
  assert.equal(before.body.modules[0].granted, false);
  assert.equal(before.body.modules[0].request, null);
  assert.equal(h.app.locals.moduleAccessService.hasPermission(aliceUser.id, 'insights'), false);
  assert.equal(h.app.locals.moduleAccessService.hasPermission(aliceUser.id, 'today'), true);
  assert.equal(h.app.locals.moduleAccessService.hasPermission(aliceUser.id, 'missing'), false);

  assert.equal((await alice.post('/api/modules/today/access-request', {})).status, 400);
  assert.equal((await alice.post('/api/modules/missing/access-request', {})).status, 404);

  const applied = await alice.post('/api/modules/insights/access-request', { message: '希望使用洞察模块' });
  assert.equal(applied.status, 201);
  assert.equal(applied.body.created, true);
  assert.equal(applied.body.request.status, 'pending');
  assert.equal(applied.body.request.email, 'alice-module@example.com');
  assert.equal(applied.body.request.message, '希望使用洞察模块');
  const requestId = applied.body.request.id;

  const repeated = await alice.post('/api/modules/insights/access-request', {});
  assert.equal(repeated.status, 200);
  assert.equal(repeated.body.alreadyPending, true);
  assert.equal(repeated.body.request.id, requestId);
  assert.equal(h.db.prepare('SELECT COUNT(*) AS c FROM module_access_requests').get().c, 1);

  assert.equal((await alice.get('/api/admin/module-access/requests')).status, 403);
  assert.equal((await bob.get('/api/admin/module-access/requests')).status, 403);
  h.db.prepare('UPDATE users SET role = ? WHERE id = ?').run('admin', bobUser.id);

  const adminSnapshot = await bob.get('/api/modules/access');
  assert.equal(adminSnapshot.status, 200);
  assert.equal(adminSnapshot.body.role, 'admin');
  assert.deepEqual(adminSnapshot.body.permissions, ['admin.access', 'module:insights']);
  assert.equal(adminSnapshot.body.modules[0].granted, true);

  const pending = await bob.get('/api/admin/module-access/requests?status=pending');
  assert.equal(pending.status, 200);
  assert.equal(pending.body.requests.length, 1);
  assert.equal(pending.body.requests[0].id, requestId);
  assert.equal(pending.body.requests[0].displayName, 'Alice Module');

  const approved = await bob.post(`/api/admin/module-access/requests/${requestId}/approve`, {
    note: '审核通过',
  });
  assert.equal(approved.status, 200);
  assert.equal(approved.body.request.status, 'approved');
  assert.equal(approved.body.request.reviewNote, '审核通过');
  assert.equal(h.app.locals.moduleAccessService.hasPermission(aliceUser.id, 'insights'), true);

  const afterApproval = await alice.get('/api/modules/access');
  assert.deepEqual(afterApproval.body.permissions, ['module:insights']);
  assert.equal(afterApproval.body.modules[0].granted, true);
  assert.equal(afterApproval.body.modules[0].request.status, 'approved');
  const again = await alice.post('/api/modules/insights/access-request', {});
  assert.equal(again.status, 200);
  assert.equal(again.body.alreadyGranted, true);
  assert.equal((await bob.post(`/api/admin/module-access/requests/${requestId}/approve`, {})).status, 400);

  const charlieRequest = await charlie.post('/api/modules/insights/access-request', {});
  assert.equal(charlieRequest.status, 201);
  const rejected = await bob.post(
    `/api/admin/module-access/requests/${charlieRequest.body.request.id}/reject`,
    { note: '资料不足' }
  );
  assert.equal(rejected.status, 200);
  assert.equal(rejected.body.request.status, 'rejected');
  assert.equal(rejected.body.request.reviewNote, '资料不足');
  const afterReject = await charlie.get('/api/modules/access');
  assert.equal(afterReject.body.modules[0].granted, false);
  assert.equal(afterReject.body.modules[0].request.status, 'rejected');
  const reapply = await charlie.post('/api/modules/insights/access-request', {});
  assert.equal(reapply.status, 201);
  assert.notEqual(reapply.body.request.id, charlieRequest.body.request.id);

  const all = await bob.get('/api/admin/module-access/requests?status=all');
  assert.equal(all.status, 200);
  assert.equal(all.body.requests.length, 3);
  assert.equal((await bob.get('/api/admin/module-access/requests?status=bad')).status, 400);
  assert.ok(aliceUser.id !== charlieUser.id);
});
