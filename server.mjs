#!/usr/bin/env node
/**
 * 参禅町 Sanzencho 本地服务（静态前端 + 账号/云数据 API）
 * 默认监听 127.0.0.1:5173，可通过 PORT / HOST 环境变量覆盖。
 * 端口校验与优雅退出沿用原静态服务器行为。
 */
import fs from 'node:fs';
import path from 'node:path';
import { createApp } from './server/app.mjs';
import { normalizeBaseUrl, ROOT_DIR } from './server/config.mjs';

const DEFAULT_PORT = 5173;

// 读取项目根目录下的 .env（若存在）。Node 22 内置，无需 dotenv；已存在的环境变量优先。
const envFile = path.join(ROOT_DIR, '.env');
if (fs.existsSync(envFile)) {
  try {
    process.loadEnvFile(envFile);
  } catch (err) {
    console.warn('[参禅町 Sanzencho] 读取 .env 失败，已忽略：', err && err.message ? err.message : err);
  }
}

function resolvePort() {
  const raw = process.env.PORT;
  if (raw === undefined || raw === '') return DEFAULT_PORT;
  if (!/^\d+$/.test(raw.trim())) {
    console.error(`[参禅町 Sanzencho] PORT 环境变量无效：“${raw}”。请提供一个 0–65535 之间的整数端口，例如：PORT=5174 npm start`);
    process.exit(1);
  }
  const port = Number(raw.trim());
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    console.error(`[参禅町 Sanzencho] PORT 环境变量超出范围：“${raw}”。请提供一个 0–65535 之间的整数端口。`);
    process.exit(1);
  }
  return port;
}

const PORT = resolvePort();
const HOST = process.env.HOST && process.env.HOST.trim() ? process.env.HOST.trim() : '127.0.0.1';

let app;
try {
  app = createApp({ host: HOST, port: PORT });
} catch (err) {
  console.error('[参禅町 Sanzencho] 服务初始化失败：', err && err.message ? err.message : err);
  process.exit(1);
}

const server = app.listen(PORT, HOST, () => {
  const address = server.address();
  const actualPort = address && typeof address === 'object' ? address.port : PORT;

  // 未显式配置对外地址时，用实际监听端口推导邮件链接的基础地址
  const appOriginFirst = String(process.env.APP_ORIGIN || '')
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean)[0];
  const hasExplicitBase = Boolean(normalizeBaseUrl(process.env.APP_BASE_URL) || normalizeBaseUrl(appOriginFirst || ''));
  if (!hasExplicitBase) {
    const hostForUrl = HOST.includes(':') ? `[${HOST}]` : HOST;
    app.locals.setBaseUrl(`http://${hostForUrl}:${actualPort}`);
  }

  const config = app.locals.config;
  const mailMode = config.mail.smtpEnabled
    ? `SMTP（${config.mail.smtp.host}:${config.mail.smtp.port}）`
    : config.isProduction
      ? '未配置 SMTP（生产环境不会输出验证/重置链接）'
      : '开发模式（控制台输出 + email_outbox 开发发件箱）';

  console.log('');
  console.log('  参禅町 Sanzencho · 个人日程工作台');
  console.log(`  本地地址：http://${HOST}:${actualPort}/`);
  console.log(`  账号服务：已启用（${config.dbPath === ':memory:' ? '内存数据库' : `SQLite：${config.dbPath}`}）`);
  console.log(`  邮件发送：${mailMode}`);
  console.log('  按 Ctrl+C 停止服务器。');
  console.log('');
});

server.on('error', (err) => {
  if (err && err.code === 'EADDRINUSE') {
    console.error(`\n[参禅町 Sanzencho] 端口 ${PORT} 已被占用，服务器无法启动。`);
    console.error('请关闭占用该端口的程序后重试，或改用其他端口：');
    console.error('  macOS / Linux / Git Bash：PORT=5174 npm start');
    console.error('  Windows CMD：set PORT=5174 && npm start');
    console.error('  Windows PowerShell：$env:PORT=5174; npm start\n');
  } else if (err && err.code === 'EACCES') {
    console.error(`\n[参禅町 Sanzencho] 没有权限监听端口 ${PORT}，请换一个大于 1024 的端口。\n`);
  } else {
    console.error('[参禅町 Sanzencho] 服务器启动失败：', err && err.message ? err.message : err);
  }
  try {
    app.locals.close();
  } catch {
    /* 忽略关闭时的异常 */
  }
  process.exitCode = 1;
});

let shuttingDown = false;
function shutdown() {
  if (shuttingDown) return;
  shuttingDown = true;
  server.close(() => {
    try {
      app.locals.close();
    } catch {
      /* 忽略关闭时的异常 */
    }
    process.exit(0);
  });
  // 兜底：避免长连接阻止进程退出。
  setTimeout(() => {
    try {
      app.locals.close();
    } catch {
      /* 忽略关闭时的异常 */
    }
    process.exit(0);
  }, 1000).unref();
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
