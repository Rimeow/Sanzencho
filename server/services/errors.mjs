/**
 * 服务层领域错误：携带共享 API 错误码与可选响应信息，不直接依赖 Express。
 */
export class ServiceError extends Error {
  constructor(code, message, options = {}) {
    super(message);
    this.name = 'ServiceError';
    this.code = code;
    this.extra = options.extra && typeof options.extra === 'object' ? options.extra : {};
    this.retryAfter = options.retryAfter;
  }
}
