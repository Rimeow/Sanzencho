import test from 'node:test';
import assert from 'node:assert/strict';

import {
  API_ERROR_CODES,
  API_ERROR_STATUS,
  getApiErrorStatus,
} from '../src/api-errors.js';
import { ApiError, CLIENT_ERROR_CODES, createApiClient } from '../src/api-client.js';
import { sendApiError } from '../server/http.mjs';

function fakeResponse() {
  return {
    headers: {},
    statusCode: null,
    body: null,
    setHeader(name, value) {
      this.headers[name] = value;
    },
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(body) {
      this.body = body;
      return this;
    },
  };
}

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

test('共享错误码目录完整、状态映射唯一，统一错误响应使用目录中的状态码', () => {
  assert.equal(Object.isFrozen(API_ERROR_CODES), true);
  assert.equal(Object.isFrozen(API_ERROR_STATUS), true);
  for (const [code, status] of Object.entries(API_ERROR_STATUS)) {
    assert.equal(API_ERROR_CODES[code], code);
    assert.match(code, /^[A-Z][A-Z0-9_]+$/);
    assert.ok(Number.isInteger(status) && status >= 400 && status < 600);
    assert.equal(getApiErrorStatus(code), status);
  }
  assert.equal(API_ERROR_CODES.EMAIL_DELIVERY_FAILED, 'EMAIL_DELIVERY_FAILED');
  assert.equal(API_ERROR_STATUS.EMAIL_DELIVERY_FAILED, 503);
  assert.equal(API_ERROR_STATUS.SYNC_CONFLICT, 409);
  assert.throws(() => getApiErrorStatus('NOT_REGISTERED'), /未登记/);

  const res = fakeResponse();
  sendApiError(res, API_ERROR_CODES.SYNC_CONFLICT, '云端数据已更新', {
    extra: { currentVersion: 4 },
    headers: { 'Retry-After': '30' },
  });
  assert.equal(res.statusCode, 409);
  assert.deepEqual(res.body, {
    error: { code: 'SYNC_CONFLICT', message: '云端数据已更新' },
    currentVersion: 4,
  });
  assert.equal(res.headers['Retry-After'], '30');

  // 仅 HTTP 通用兜底允许覆盖具体状态码，业务错误码不应在路由中另写状态。
  const bad = fakeResponse();
  sendApiError(bad, API_ERROR_CODES.BAD_REQUEST, '请求无法处理', { status: 418 });
  assert.equal(bad.statusCode, 418);
});

test('浏览器 API 客户端集中封装认证与账号接口的路径、方法、请求体和 keepalive', async () => {
  const calls = [];
  const client = createApiClient({
    timeoutMs: 1000,
    fetchImpl: async (path, init) => {
      calls.push({ path, init });
      return jsonResponse({ ok: true, path });
    },
  });
  const state = { version: 1, settings: {}, events: [], tasks: [], notes: {}, focus: {} };
  await client.auth.verifyEmail('verify-token');
  await client.auth.login('user@example.com', 'Passw0rd!');
  await client.auth.register({ displayName: '用户', email: 'user@example.com', password: 'Passw0rd!' });
  await client.auth.forgotPassword('user@example.com');
  await client.auth.resetPassword('reset-token', 'NewPassw0rd!');
  await client.auth.resendVerification('user@example.com');
  await client.auth.logout();
  await client.auth.me();
  await client.account.uploadAvatar('data:image/png;base64,AA==');
  await client.account.updateProfile({ displayName: '新名称' });
  await client.account.changePassword('OldPassw0rd!', 'NewPassw0rd!');
  await client.account.getSessions();
  await client.account.revokeSession('session/with space');
  await client.account.revokeOtherSessions();
  await client.account.exportAccountData();
  await client.account.getData();
  await client.account.putData(state, 3, { keepalive: true });
  await client.account.deleteAccount('Passw0rd!');
  await client.modules.getAccess();
  await client.modules.requestAccess('insights', '申请说明');
  await client.modules.listRequests('pending');
  await client.modules.approveRequest('request/1', '同意');
  await client.modules.rejectRequest('request/2', '资料不足');
  await client.admin.getOverview();
  await client.admin.listUsers();
  await client.admin.listAuditLogs(25);
  await client.admin.updateUserRole('user/1', 'admin');
  await client.admin.setUserDisabled('user/1', true);
  await client.admin.setModulePermission('user/1', 'insights', true);

  assert.deepEqual(
    calls.map(({ path, init }) => `${init.method} ${path}`),
    [
      'POST /api/auth/verify-email',
      'POST /api/auth/login',
      'POST /api/auth/register',
      'POST /api/auth/password/forgot',
      'POST /api/auth/password/reset',
      'POST /api/auth/verify-email/resend',
      'POST /api/auth/logout',
      'GET /api/auth/me',
      'POST /api/account/avatar',
      'PATCH /api/account/profile',
      'POST /api/account/password',
      'GET /api/account/sessions',
      'DELETE /api/account/sessions/session%2Fwith%20space',
      'POST /api/account/sessions/revoke-others',
      'GET /api/account/export',
      'GET /api/account/data',
      'PUT /api/account/data',
      'POST /api/account/delete',
      'GET /api/modules/access',
      'POST /api/modules/insights/access-request',
      'GET /api/admin/module-access/requests?status=pending',
      'POST /api/admin/module-access/requests/request%2F1/approve',
      'POST /api/admin/module-access/requests/request%2F2/reject',
      'GET /api/admin/overview',
      'GET /api/admin/users',
      'GET /api/admin/audit-logs?limit=25',
      'PATCH /api/admin/users/user%2F1/role',
      'PATCH /api/admin/users/user%2F1/status',
      'PATCH /api/admin/users/user%2F1/module-permissions/insights',
    ]
  );
  assert.deepEqual(JSON.parse(calls[0].init.body), { token: 'verify-token' });
  assert.deepEqual(JSON.parse(calls[1].init.body), {
    email: 'user@example.com',
    password: 'Passw0rd!',
  });
  assert.equal(calls[6].init.body, undefined, '无请求体的接口不应发送 Content-Type');
  assert.equal(calls[6].init.headers['Content-Type'], undefined);
  assert.equal(calls[16].init.keepalive, true);
  assert.equal(calls[16].init.headers['Content-Type'], 'application/json');
  assert.deepEqual(JSON.parse(calls[16].init.body), { data: state, baseVersion: 3 });
  assert.deepEqual(JSON.parse(calls[19].init.body), { message: '申请说明' });
  assert.deepEqual(JSON.parse(calls[21].init.body), { note: '同意' });
  assert.deepEqual(JSON.parse(calls[22].init.body), { note: '资料不足' });
  assert.deepEqual(JSON.parse(calls[26].init.body), { role: 'admin' });
  assert.deepEqual(JSON.parse(calls[27].init.body), { disabled: true });
  assert.deepEqual(JSON.parse(calls[28].init.body), { granted: true });
});

test('API 错误归一化为 ApiError；只有当前会话的 401 才触发认证失效回调', async () => {
  let contextCurrent = false;
  let expiredCount = 0;
  const client = createApiClient({
    fetchImpl: async () =>
      jsonResponse(
        { error: { code: API_ERROR_CODES.UNAUTHENTICATED, message: '请先登录' } },
        401
      ),
    getContext: () => ({ generation: 1 }),
    isContextCurrent: () => contextCurrent,
    onUnauthenticated: () => {
      expiredCount += 1;
    },
  });

  await assert.rejects(
    () => client.auth.me(),
    (err) =>
      err instanceof ApiError &&
      err.name === 'ApiError' &&
      err.status === 401 &&
      err.code === API_ERROR_CODES.UNAUTHENTICATED &&
      err.message === '请先登录' &&
      err.payload.error.code === API_ERROR_CODES.UNAUTHENTICATED
  );
  assert.equal(expiredCount, 0, '旧会话的迟到响应不应清除当前账号');

  contextCurrent = true;
  await assert.rejects(() => client.auth.me(), (err) => err.status === 401);
  assert.equal(expiredCount, 1);
});

test('API 客户端将网络失败、超时与非 JSON 错误归一化为可识别错误', async () => {
  const offline = createApiClient({
    fetchImpl: async () => {
      throw new TypeError('fetch failed');
    },
  });
  await assert.rejects(
    () => offline.auth.me(),
    (err) =>
      err instanceof ApiError &&
      err.status === 0 &&
      err.code === CLIENT_ERROR_CODES.NETWORK &&
      /账号服务暂时不可用/.test(err.message)
  );

  const timedOut = createApiClient({
    timeoutMs: 1,
    setTimeoutImpl: (callback) => {
      queueMicrotask(callback);
      return 1;
    },
    clearTimeoutImpl: () => {},
    fetchImpl: (_path, init) =>
      new Promise((_resolve, reject) => {
        init.signal.addEventListener('abort', () => {
          const err = new Error('aborted');
          err.name = 'AbortError';
          reject(err);
        });
      }),
  });
  await assert.rejects(
    () => timedOut.auth.me(),
    (err) =>
      err instanceof ApiError &&
      err.code === CLIENT_ERROR_CODES.TIMEOUT &&
      /请求超时/.test(err.message)
  );

  const nonJson = createApiClient({
    fetchImpl: async () => new Response('gateway error', { status: 502 }),
  });
  await assert.rejects(
    () => nonJson.auth.me(),
    (err) => err instanceof ApiError && err.status === 502 && err.code === 'HTTP_502'
  );
});
