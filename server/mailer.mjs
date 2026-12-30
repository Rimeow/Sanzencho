/**
 * 参禅町 Sanzencho · 邮件发送
 * - 配置 SMTP_HOST：通过 nodemailer 发送
 * - 否则：开发/测试环境写入 email_outbox 并输出到控制台；生产环境不落库、不打印令牌
 */
import crypto from 'node:crypto';
import nodemailer from 'nodemailer';
import { nowIso } from './security.mjs';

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

export function createMailer(config, db) {
  let transport = null;
  if (config.mail.smtpEnabled) {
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

  const insertOutbox = db.prepare(
    'INSERT INTO email_outbox (id, to_email, kind, subject, token, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
  );
  const pruneOutbox = db.prepare(
    'DELETE FROM email_outbox WHERE id NOT IN (SELECT id FROM email_outbox ORDER BY created_at DESC, rowid DESC LIMIT 200)'
  );

  async function send({ to, kind, token, expiresAt, link, subject, text, html }) {
    if (config.mail.smtpEnabled) {
      try {
        await transport.sendMail({ from: config.mail.from, to, subject, text, html });
      } catch (err) {
        // 不打印令牌或链接，只记录失败原因
        console.error('[参禅町 Sanzencho] 邮件发送失败：', err && err.message ? err.message : err);
      }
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
    } else {
      // production 未配置 SMTP：不写 email_outbox、不打印令牌/链接（仅在控制台给出配置提醒）
      console.warn('[参禅町 Sanzencho] 未配置 SMTP_HOST，邮件未发送（生产环境不输出令牌与链接）。');
    }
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
      if (transport) transport.close();
    },
  };
}
