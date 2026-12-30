/**
 * 参禅町 Sanzencho · 邮件发送
 * - 配置 SMTP_HOST：通过 nodemailer 发送
 * - 否则：开发/测试环境写入 email_outbox 并输出到控制台；生产环境不落库、不打印令牌
 * - 生产环境未配置 SMTP 时拒绝启动；SMTP 发送失败会有限重试并抛出 MailDeliveryError，绝不静默成功
 */
import crypto from 'node:crypto';
import nodemailer from 'nodemailer';
import { nowIso } from './security.mjs';

const DEFAULT_RETRY_DELAYS_MS = [250, 750];
const PERMANENT_MAIL_ERROR_CODES = new Set([
  'EAUTH',
  'EENVELOPE',
  'EINVALIDFROMPATH',
  'EINVAL',
  'EMESSAGE',
  'ETLS',
]);

export class MailDeliveryError extends Error {
  constructor(kind, attempts, cause) {
    super('邮件服务暂时不可用，请稍后重试', { cause });
    this.name = 'MailDeliveryError';
    this.code = 'EMAIL_DELIVERY_FAILED';
    this.kind = kind;
    this.attempts = attempts;
  }
}

/** 生产环境必须明确配置 SMTP；在打开数据库和监听端口之前调用，配置错误时直接拒绝启动。 */
export function assertMailConfig(config) {
  if (config.isProduction && !config.mail.smtpEnabled) {
    throw new Error('生产环境必须配置 SMTP_HOST，服务拒绝在邮件无法发送的情况下启动');
  }
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function safeErrorCode(err) {
  if (err && err.code !== undefined && err.code !== null && String(err.code).length > 0) {
    return String(err.code).replace(/[^A-Za-z0-9_.-]/g, '').slice(0, 64) || 'UNKNOWN';
  }
  if (err && Number.isInteger(err.responseCode)) return `SMTP_${err.responseCode}`;
  return 'UNKNOWN';
}

function safeErrorMessage(err) {
  return String(err && err.message ? err.message : '未知错误')
    .replace(/https?:\/\/\S+/gi, '[链接已隐藏]')
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, '[邮箱已隐藏]')
    .replace(/[A-Za-z0-9_-]{32,}/g, '[长字符串已隐藏]')
    .replace(/\s+/g, ' ')
    .slice(0, 300);
}

function isRetryableMailError(err) {
  if (!err) return false;
  if (PERMANENT_MAIL_ERROR_CODES.has(err.code)) return false;
  if (Number.isInteger(err.responseCode) && err.responseCode >= 500 && err.responseCode < 600) {
    return false;
  }
  return true;
}

function buildLink(baseUrl, param, token) {
  return `${baseUrl}/?${param}=${token}`;
}

function verificationContent({ link, token }) {
  const subject = '验证你的参禅町 Sanzencho 邮箱';
  const text = [
    '你好：',
    '',
    '感谢注册参禅町 Sanzencho。请在 24 小时内打开下面的链接验证你的邮箱：',
    '',
    link,
    '',
    '此链接仅可使用一次。如果这不是你本人的操作，请忽略这封邮件。',
    '',
    '—— 参禅町 Sanzencho',
  ].join('\n');
  const html = [
    '<div style="font-family: -apple-system, \'Segoe UI\', \'Microsoft YaHei\', sans-serif; line-height: 1.7; color: #2b2a26;">',
    '<p>你好：</p>',
    '<p>感谢注册参禅町 Sanzencho。请在 <strong>24 小时</strong>内点击下面的链接验证你的邮箱：</p>',
    `<p><a href="${link}">${link}</a></p>`,
    '<p>此链接仅可使用一次。如果这不是你本人的操作，请忽略这封邮件。</p>',
    '<p>—— 参禅町 Sanzencho</p>',
    '</div>',
  ].join('');
  return { subject, text, html };
}

function resetContent({ link }) {
  const subject = '重置你的参禅町 Sanzencho 密码';
  const text = [
    '你好：',
    '',
    '我们收到了重置参禅町 Sanzencho 账号密码的请求。请在 30 分钟内打开下面的链接设置新密码：',
    '',
    link,
    '',
    '此链接仅可使用一次。如果这不是你本人的操作，请忽略这封邮件，你的密码不会发生变化。',
    '',
    '—— 参禅町 Sanzencho',
  ].join('\n');
  const html = [
    '<div style="font-family: -apple-system, \'Segoe UI\', \'Microsoft YaHei\', sans-serif; line-height: 1.7; color: #2b2a26;">',
    '<p>你好：</p>',
    '<p>我们收到了重置参禅町 Sanzencho 账号密码的请求。请在 <strong>30 分钟</strong>内点击下面的链接设置新密码：</p>',
    `<p><a href="${link}">${link}</a></p>`,
    '<p>此链接仅可使用一次。如果这不是你本人的操作，请忽略这封邮件，你的密码不会发生变化。</p>',
    '<p>—— 参禅町 Sanzencho</p>',
    '</div>',
  ].join('');
  return { subject, text, html };
}

export function createMailer(config, db, options = {}) {
  assertMailConfig(config);
  let transport = options.transport ?? null;
  if (!transport && config.mail.smtpEnabled) {
    transport = nodemailer.createTransport({
      host: config.mail.smtp.host,
      port: config.mail.smtp.port,
      secure: config.mail.smtp.secure,
      auth: config.mail.smtp.user ? { user: config.mail.smtp.user, pass: config.mail.smtp.pass } : undefined,
      connectionTimeout: 10000,
      greetingTimeout: 10000,
      socketTimeout: 20000,
    });
  }
  const retryDelays = Array.isArray(options.retryDelaysMs)
    ? options.retryDelaysMs.filter((ms) => Number.isFinite(ms) && ms >= 0)
    : DEFAULT_RETRY_DELAYS_MS;

  const insertOutbox = db.prepare(
    'INSERT INTO email_outbox (id, to_email, kind, subject, token, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
  );
  const pruneOutbox = db.prepare(
    'DELETE FROM email_outbox WHERE id NOT IN (SELECT id FROM email_outbox ORDER BY created_at DESC, rowid DESC LIMIT 200)'
  );

  async function sendViaSmtp(message, kind) {
    const totalAttempts = retryDelays.length + 1;
    let attempts = 0;
    let lastError;

    // 只在当前请求内做有界重试；最终失败必须抛给认证路由，由路由返回可重试的 503。
    while (attempts < totalAttempts) {
      attempts += 1;
      try {
        await transport.sendMail(message);
        if (attempts > 1) {
          console.warn(
            `[参禅町 Sanzencho] 邮件重试后发送成功：kind=${kind} attempt=${attempts}/${totalAttempts}`
          );
        }
        return;
      } catch (err) {
        lastError = err;
        const retryable = isRetryableMailError(err);
        const willRetry = retryable && attempts < totalAttempts;
        // 只记录错误类型、次数和截断后的错误消息，不记录收件人、令牌、链接或邮件正文。
        console.error(
          `[参禅町 Sanzencho] 邮件发送失败：kind=${kind} attempt=${attempts}/${totalAttempts} retryable=${retryable} willRetry=${willRetry} code=${safeErrorCode(err)} message=${safeErrorMessage(err)}`
        );
        if (!willRetry) break;
        await sleep(retryDelays[attempts - 1]);
      }
    }

    throw new MailDeliveryError(kind, attempts, lastError);
  }

  async function send({ to, kind, token, expiresAt, link, subject, text, html }) {
    if (config.mail.smtpEnabled) {
      await sendViaSmtp({ from: config.mail.from, to, subject, text, html }, kind);
      return;
    }

    if (config.outboxEnabled) {
      insertOutbox.run(crypto.randomUUID(), String(to).slice(0, 254), kind, subject, token, nowIso(), expiresAt);
      pruneOutbox.run();
    }

    if (!config.isProduction) {
      // 开发/测试：已写入 email_outbox，并在控制台输出链接，方便本地开发者直接从终端打开
      // （认证接口的响应体永远不返回原始令牌；HTTP 读取发件箱还需显式开启 DEV_MAILBOX）
      console.log(`[参禅町 Sanzencho][开发邮件] 收件人：${to}｜类型：${kind}｜主题：${subject}`);
      console.log(`  ${link}`);
      return;
    }

    // 正常情况下生产环境已在启动时被 assertMailConfig 拦截；这里保留防御性异常，绝不静默返回成功。
    throw new MailDeliveryError(kind, 0, new Error('生产环境未配置 SMTP'));
  }

  return {
    async sendVerificationEmail({ to, token, expiresAt, baseUrl }) {
      const link = buildLink(baseUrl, 'verify_token', token);
      const content = verificationContent({ link, token });
      await send({ to, kind: 'email_verify', token, expiresAt, link, ...content });
    },
    async sendPasswordResetEmail({ to, token, expiresAt, baseUrl }) {
      const link = buildLink(baseUrl, 'reset_token', token);
      const content = resetContent({ link });
      await send({ to, kind: 'password_reset', token, expiresAt, link, ...content });
    },
    close() {
      if (transport && typeof transport.close === 'function') transport.close();
    },
  };
}
