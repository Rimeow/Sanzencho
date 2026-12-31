#!/usr/bin/env node
/**
 * 参禅町 Sanzencho · 首个超级管理员初始化命令
 * 仅用于空数据库。密码只能通过隐藏终端输入或 --password-stdin 提供，不能作为命令行参数传入。
 */
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { resolveConfig, ROOT_DIR } from '../server/config.mjs';
import { openDatabase } from '../server/db.mjs';
import { displayNameSchema, emailSchema } from '../server/validation.mjs';
import {
  assertBootstrapTargetEmpty,
  bootstrapFirstSuperAdmin,
  BootstrapError,
  BOOTSTRAP_ERROR_CODES,
} from '../server/services/bootstrap-service.mjs';

const USAGE = `用法：npm run admin:bootstrap -- --email <邮箱> [--name <显示名称>] [--password-stdin]

在空数据库中创建首个超级管理员（邮箱直接标记为已验证）。

选项：
  --email <邮箱>        超级管理员登录邮箱，必填
  --name <显示名称>     显示名称，默认「超级管理员」
  --password-stdin      从标准输入读取一行密码（适合自动化）；终端交互时默认隐藏输入
  -h, --help            显示本帮助

安全约束：
  - 不接受 --password 参数，避免密码进入 shell 历史或进程列表
  - 密码长度 8–72，需同时包含字母和数字
  - 数据库已有任何账号时拒绝执行
  - 生产数据库请通过 DATABASE_PATH 或 --env-file 指向正式数据库
`;

function loadProjectEnv() {
  const envFile = path.join(ROOT_DIR, '.env');
  if (!fs.existsSync(envFile)) return;
  try {
    process.loadEnvFile(envFile);
  } catch (err) {
    throw new Error(`读取 .env 失败：${err && err.message ? err.message : err}`);
  }
}

async function readPasswordFromStdin() {
  const chunks = [];
  for await (const chunk of process.stdin) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  let value = Buffer.concat(chunks).toString('utf8');
  if (value.endsWith('\r\n')) value = value.slice(0, -2);
  else if (value.endsWith('\n')) value = value.slice(0, -1);
  if (/[\r\n]/.test(value)) {
    throw new BootstrapError(
      BOOTSTRAP_ERROR_CODES.INVALID_INPUT,
      '标准输入只能包含一行密码，不能包含额外内容'
    );
  }
  return value;
}

function promptHidden(text) {
  return new Promise((resolve, reject) => {
    const stdin = process.stdin;
    const stdout = process.stdout;
    if (!stdin.isTTY) {
      reject(new Error('当前标准输入不是终端，无法隐藏输入密码'));
      return;
    }

    let value = '';
    let active = true;
    let escapeRemaining = 0;
    stdout.write(text);
    stdin.setRawMode(true);
    stdin.setEncoding('utf8');
    stdin.resume();

    function cleanup() {
      active = false;
      stdin.removeListener('data', onData);
      stdin.removeListener('end', onEnd);
      try {
        stdin.setRawMode(false);
      } catch {
        /* 终端可能已关闭 */
      }
      stdin.pause();
    }

    function finish(err) {
      if (!active) return;
      cleanup();
      stdout.write('\n');
      if (err) reject(err);
      else resolve(value);
    }

    function onData(chunk) {
      if (!active) return;
      for (const char of chunk) {
        if (escapeRemaining > 0) {
          escapeRemaining -= 1;
          continue;
        }
        if (char === '\u001b') {
          escapeRemaining = 2;
          continue;
        }
        if (char === '\r' || char === '\n') {
          finish();
          return;
        }
        if (char === '\u0003') {
          const err = new Error('已取消输入');
          err.code = 'PROMPT_ABORTED';
          finish(err);
          return;
        }
        if (char === '\u0004') {
          if (!value) {
            const err = new Error('未输入密码');
            err.code = 'PROMPT_ABORTED';
            finish(err);
          }
          continue;
        }
        if (char === '\u007f' || char === '\b') {
          value = Array.from(value).slice(0, -1).join('');
          continue;
        }
        if (char < ' ') continue;
        value += char;
      }
    }

    function onEnd() {
      if (!active) return;
      if (!value) {
        const err = new Error('未输入密码');
        err.code = 'PROMPT_ABORTED';
        finish(err);
      } else {
        finish();
      }
    }

    stdin.on('data', onData);
    stdin.on('end', onEnd);
  });
}

async function acquirePassword(passwordStdin) {
  if (passwordStdin) return readPasswordFromStdin();
  if (!process.stdin.isTTY) {
    throw new BootstrapError(
      BOOTSTRAP_ERROR_CODES.INVALID_INPUT,
      '当前不是交互式终端，请使用 --password-stdin 从标准输入提供密码'
    );
  }
  const first = await promptHidden('请输入超级管理员密码（输入不会显示）：');
  const second = await promptHidden('请再次输入密码：');
  if (first !== second) {
    throw new BootstrapError(BOOTSTRAP_ERROR_CODES.INVALID_INPUT, '两次输入的密码不一致');
  }
  return first;
}

function fail(message, code = 1) {
  console.error(`\n[参禅町 Sanzencho] ${message}\n`);
  process.exitCode = code;
}

async function main() {
  loadProjectEnv();

  let values;
  try {
    ({ values } = parseArgs({
      args: process.argv.slice(2),
      options: {
        email: { type: 'string' },
        name: { type: 'string' },
        'password-stdin': { type: 'boolean', default: false },
        help: { type: 'boolean', short: 'h', default: false },
      },
      allowPositionals: false,
      strict: true,
    }));
  } catch {
    fail('命令行参数无效。密码不能作为参数传入，请使用 --help 查看用法。');
    return;
  }

  if (values.help) {
    process.stdout.write(USAGE);
    return;
  }

  const emailResult = emailSchema.safeParse(values.email ?? '');
  if (!emailResult.success) {
    fail(emailResult.error.issues[0]?.message || '请输入有效的邮箱');
    return;
  }
  const displayNameResult = displayNameSchema.safeParse(values.name ?? '超级管理员');
  if (!displayNameResult.success) {
    fail(displayNameResult.error.issues[0]?.message || '请输入有效的显示名称');
    return;
  }
  const email = emailResult.data.toLowerCase();
  const displayName = displayNameResult.data;

  const config = resolveConfig({}, process.env);
  if (config.dbPath === ':memory:') {
    fail('初始化命令不支持 :memory: 数据库。');
    return;
  }

  let db;
  try {
    db = openDatabase(config.dbPath);
    assertBootstrapTargetEmpty(db);
    console.log(`数据库：${config.dbPath}`);
    console.log(`登录邮箱：${email}`);
    console.log(`显示名称：${displayName}`);

    const password = await acquirePassword(values['password-stdin']);
    const account = await bootstrapFirstSuperAdmin({
      db,
      email,
      displayName,
      password,
    });

    console.log('');
    console.log('首个超级管理员已创建：');
    console.log(`  用户 ID：${account.id}`);
    console.log(`  邮箱：${account.email}`);
    console.log(`  显示名称：${account.displayName}`);
    console.log('  角色：super_admin（邮箱已标记为已验证）');
    console.log('');
    console.log('请妥善保存密码。该命令不会再次修改此账号；以后请使用管理工具管理角色。');
  } catch (err) {
    if (err && err.code === 'PROMPT_ABORTED') {
      fail('已取消，未创建任何账号。', 130);
    } else if (err instanceof BootstrapError) {
      fail(err.message);
    } else {
      fail(`初始化失败：${err && err.message ? err.message : err}`);
    }
  } finally {
    if (db && db.open) db.close();
  }
}

await main().catch((err) => {
  fail(`初始化失败：${err && err.message ? err.message : err}`);
});
