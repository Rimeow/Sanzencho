/**
 * 参禅町 Sanzencho · 浏览器 API 客户端
 * 集中维护认证与账号接口路径、请求方法、超时、错误归一化和认证失效回调。
 */
import { API_ERROR_CODES } from './api-errors.js';

export const CLIENT_ERROR_CODES = Object.freeze({
  TIMEOUT: 'TIMEOUT',
  NETWORK: 'NETWORK',
});

export class ApiError extends Error {
  constructor(message, options = {}) {
    super(message, options.cause ? { cause: options.cause } : undefined);
    this.name = 'ApiError';
    this.status = options.status ?? 0;
    this.code = options.code || CLIENT_ERROR_CODES.NETWORK;
    this.payload = options.payload ?? null;
  }
}

const fallbackMessage = (status) => {
  if (status === 404 || status === 405) {
    return '账号服务尚未启用，请重启最新版本的参禅町服务后重试。';
  }
  if (status === 429) return '操作过于频繁，请稍后再试。';
  if (status === 403) return '没有权限执行该操作。';
  return '请求失败，请稍后重试。';
};

export function createApiClient(options = {}) {
  const {
    fetchImpl = (...args) => fetch(...args),
    timeoutMs = 15_000,
    getContext = null,
    isContextCurrent = null,
    onUnauthenticated = null,
    setTimeoutImpl = (...args) => setTimeout(...args),
    clearTimeoutImpl = (...args) => clearTimeout(...args),
  } = options;

  async function request(path, requestOptions = {}) {
    const { method = 'GET', body, keepalive = false } = requestOptions;
    const context = typeof getContext === 'function' ? getContext() : null;
    const controller = keepalive ? null : new AbortController();
    const timer = controller
      ? setTimeoutImpl(() => controller.abort(), timeoutMs)
      : null;

    let response;
    try {
      response = await fetchImpl(path, {
        method,
        credentials: 'same-origin',
        headers: {
          Accept: 'application/json',
          ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        },
        body: body !== undefined ? JSON.stringify(body) : undefined,
        signal: controller ? controller.signal : undefined,
        keepalive,
      });
    } catch (error) {
      const timedOut = Boolean(error && error.name === 'AbortError');
      throw new ApiError(
        timedOut
          ? '请求超时，请稍后重试。'
          : '账号服务暂时不可用，请确认本地服务已更新并重启后重试。',
        {
          status: 0,
          code: timedOut ? CLIENT_ERROR_CODES.TIMEOUT : CLIENT_ERROR_CODES.NETWORK,
          cause: error,
        }
      );
    } finally {
      if (timer !== null) clearTimeoutImpl(timer);
    }

    let payload = null;
    try {
      payload = await response.json();
    } catch {
      payload = null;
    }

    if (!response.ok) {
      const code =
        payload && payload.error && payload.error.code
          ? payload.error.code
          : `HTTP_${response.status}`;
      if (
        code === API_ERROR_CODES.UNAUTHENTICATED &&
        typeof onUnauthenticated === 'function' &&
        (typeof isContextCurrent !== 'function' || isContextCurrent(context))
      ) {
        onUnauthenticated();
      }
      throw new ApiError(
        payload && payload.error && payload.error.message
          ? payload.error.message
          : fallbackMessage(response.status),
        { status: response.status, code, payload }
      );
    }

    return payload || { ok: true };
  }

  const auth = {
    verifyEmail: (token) =>
      request('/api/auth/verify-email', { method: 'POST', body: { token } }),
    login: (email, password) =>
      request('/api/auth/login', { method: 'POST', body: { email, password } }),
    register: (payload) =>
      request('/api/auth/register', { method: 'POST', body: payload }),
    forgotPassword: (email) =>
      request('/api/auth/password/forgot', { method: 'POST', body: { email } }),
    resetPassword: (token, newPassword) =>
      request('/api/auth/password/reset', {
        method: 'POST',
        body: { token, newPassword },
      }),
    resendVerification: (email) =>
      request('/api/auth/verify-email/resend', { method: 'POST', body: { email } }),
    logout: () => request('/api/auth/logout', { method: 'POST' }),
    me: () => request('/api/auth/me'),
  };

  const account = {
    uploadAvatar: (dataUrl) =>
      request('/api/account/avatar', { method: 'POST', body: { dataUrl } }),
    updateProfile: (payload) =>
      request('/api/account/profile', { method: 'PATCH', body: payload }),
    changePassword: (currentPassword, newPassword) =>
      request('/api/account/password', {
        method: 'POST',
        body: { currentPassword, newPassword },
      }),
    getSessions: () => request('/api/account/sessions'),
    revokeSession: (sessionId) =>
      request(`/api/account/sessions/${encodeURIComponent(sessionId)}`, {
        method: 'DELETE',
      }),
    revokeOtherSessions: () =>
      request('/api/account/sessions/revoke-others', { method: 'POST' }),
    exportAccountData: () => request('/api/account/export'),
    getData: () => request('/api/account/data'),
    putData: (data, baseVersion, putOptions = {}) =>
      request('/api/account/data', {
        method: 'PUT',
        body: { data, baseVersion },
        keepalive: putOptions.keepalive === true,
      }),
    deleteAccount: (password) =>
      request('/api/account/delete', { method: 'POST', body: { password } }),
  };

  const modules = {
    getAccess: () => request('/api/modules/access'),
    requestAccess: (moduleId, message = '') =>
      request(`/api/modules/${encodeURIComponent(moduleId)}/access-request`, {
        method: 'POST',
        body: { message },
      }),
    listRequests: (status = 'pending') =>
      request(`/api/admin/module-access/requests?status=${encodeURIComponent(status)}`),
    approveRequest: (requestId, note = '') =>
      request(`/api/admin/module-access/requests/${encodeURIComponent(requestId)}/approve`, {
        method: 'POST',
        body: { note },
      }),
    rejectRequest: (requestId, note = '') =>
      request(`/api/admin/module-access/requests/${encodeURIComponent(requestId)}/reject`, {
        method: 'POST',
        body: { note },
      }),
  };

  const admin = {
    getOverview: () => request('/api/admin/overview'),
    listUsers: () => request('/api/admin/users'),
    listAuditLogs: (limit = 50) =>
      request(`/api/admin/audit-logs?limit=${encodeURIComponent(limit)}`),
    updateUserRole: (userId, role) =>
      request(`/api/admin/users/${encodeURIComponent(userId)}/role`, {
        method: 'PATCH',
        body: { role },
      }),
    setUserDisabled: (userId, disabled) =>
      request(`/api/admin/users/${encodeURIComponent(userId)}/status`, {
        method: 'PATCH',
        body: { disabled },
      }),
    setModulePermission: (userId, moduleId, granted) =>
      request(
        `/api/admin/users/${encodeURIComponent(userId)}/module-permissions/${encodeURIComponent(moduleId)}`,
        {
          method: 'PATCH',
          body: { granted },
        }
      ),
  };

  return { request, auth, account, modules, admin };
}
