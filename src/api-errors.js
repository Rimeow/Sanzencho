/**
 * 参禅町 Sanzencho · API 错误码与 HTTP 状态映射（前后端共享）
 * 服务端用 sendApiError 生成统一错误响应，前端用 API_ERROR_CODES 判断错误类型。
 */
export const API_ERROR_STATUS = Object.freeze({
  ACCOUNT_DISABLED: 403,
  AVATAR_NOT_FOUND: 404,
  BAD_ORIGIN: 403,
  BAD_REQUEST: 400,
  EMAIL_DELIVERY_FAILED: 503,
  EMAIL_NOT_VERIFIED: 403,
  EMAIL_TAKEN: 409,
  FORBIDDEN: 403,
  INTERNAL_ERROR: 500,
  INVALID_AVATAR: 400,
  INVALID_CREDENTIALS: 401,
  INVALID_CURRENT_PASSWORD: 400,
  INVALID_DATA: 400,
  INVALID_JSON: 400,
  INVALID_PASSWORD: 400,
  INVALID_TOKEN: 400,
  NOT_FOUND: 404,
  PAYLOAD_TOO_LARGE: 413,
  RATE_LIMITED: 429,
  SESSION_NOT_FOUND: 404,
  SYNC_CONFLICT: 409,
  UNAUTHENTICATED: 401,
  UNSUPPORTED_MEDIA_TYPE: 415,
  VALIDATION_ERROR: 400,
});

export const API_ERROR_CODES = Object.freeze(
  Object.fromEntries(Object.keys(API_ERROR_STATUS).map((code) => [code, code]))
);

export function getApiErrorStatus(code) {
  const status = API_ERROR_STATUS[code];
  if (!Number.isInteger(status)) {
    throw new Error(`未登记的 API 错误码：${String(code)}`);
  }
  return status;
}
