/**
 * 参禅町 Sanzencho · 账号前端模块
 * 负责认证弹窗、账号中心、服务端会话恢复与本地/云端数据同步。
 * 所有用户输入通过 textContent / DOM API 渲染，不拼接 innerHTML。
 */
import { createEmptyState, validateBackup } from './core.js';
import {
  countStateData,
  formatDataCounts,
  hasMeaningfulData,
  mergeAccountStates,
} from './account-core.js';

const META_KEY = 'sanzencho.account.v1';
const OWNER_KEY = 'sanzencho.account.owner.v1';
const BASE_KEY = 'sanzencho.account.base.v1';
const REQUEST_TIMEOUT_MS = 15_000;
const SYNC_DEBOUNCE_MS = 1_800;
const SYNC_RETRY_MS = 15_000;
const AUTH_TITLES = Object.freeze({
  login: '登录参禅町',
  register: '创建账号',
  forgot: '找回密码',
  verify: '验证邮箱',
  reset: '重置密码',
});
const AVATAR_ICONS = Object.freeze({
  leaf: '#i-leaf',
  sun: '#i-sun',
  moon: '#i-moon',
  shield: '#i-shield',
});
const SVG_NS = 'http://www.w3.org/2000/svg';

let hooks = null;
let currentUser = null;
let meta = null;
let initialized = false;
let accountGeneration = 0;

let authPendingEmail = '';
let pendingResetToken = '';
let resendTimer = null;

let syncTimer = null;
let retryTimer = null;
let syncing = false;
let syncPaused = false;
let suppressSync = false;
let localRevision = 0;
let syncState = 'idle';
let pendingSyncChoice = null;
let syncChoiceBusy = false;
let sessionsRequestId = 0;

const $ = (selector) => document.querySelector(selector);
const $all = (selector) => [...document.querySelectorAll(selector)];

function setText(el, text) {
  if (el) el.textContent = text;
}

function createIcon(iconId) {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('class', 'icon');
  svg.setAttribute('aria-hidden', 'true');
  const use = document.createElementNS(SVG_NS, 'use');
  use.setAttribute('href', iconId);
  svg.appendChild(use);
  return svg;
}

function createElement(tag, className, text) {
  const el = document.createElement(tag);
  if (className) el.className = className;
  if (text !== undefined) el.textContent = text;
  return el;
}

function initialFor(displayName) {
  const chars = [...String(displayName || '').trim()];
  return (chars[0] || '日').toUpperCase();
}

function paintAvatar(el, user) {
  if (!el) return;
  const avatarKey = user
    ? `${user.id}|${user.avatar}|${user.avatarUpdatedAt || ''}|${user.avatar === 'custom' ? '' : user.displayName}`
    : 'guest';
  if (el.dataset.avatarKey === avatarKey) return;
  el.dataset.avatarKey = avatarKey;
  el.replaceChildren();
  if (user && user.avatar === 'custom' && user.avatarUpdatedAt) {
    const img = document.createElement('img');
    img.src = `/api/account/avatar?v=${encodeURIComponent(user.avatarUpdatedAt)}`;
    img.alt = '';
    img.decoding = 'async';
    img.draggable = false;
    img.addEventListener(
      'error',
      () => {
        if (!el.isConnected) return;
        el.replaceChildren();
        el.textContent = initialFor(user.displayName);
      },
      { once: true }
    );
    el.appendChild(img);
    return;
  }
  if (user && AVATAR_ICONS[user.avatar]) {
    el.appendChild(createIcon(AVATAR_ICONS[user.avatar]));
    return;
  }
  if (user) {
    el.textContent = initialFor(user.displayName);
    return;
  }
  el.appendChild(createIcon('#i-user'));
}

function formatDateTime(iso) {
  const date = iso ? new Date(iso) : null;
  if (!date || Number.isNaN(date.getTime())) return '未知时间';
  const pad = (value) => String(value).padStart(2, '0');
  return `${date.getMonth() + 1}月${date.getDate()}日 ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/* ------------------------------------------------------------------ */
/* 账号偏好和 API                                                      */
/* ------------------------------------------------------------------ */

function loadMeta() {
  try {
    const raw = window.localStorage.getItem(META_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return null;
    if (typeof parsed.userId !== 'string' || !parsed.userId) return null;
    const version = Number(parsed.version);
    return {
      userId: parsed.userId,
      version: Number.isInteger(version) && version >= 0 ? version : 0,
      lastSyncAt: typeof parsed.lastSyncAt === 'string' ? parsed.lastSyncAt : null,
      dirty: parsed.dirty === true,
    };
  } catch {
    return null;
  }
}

function saveMeta() {
  try {
    if (meta) window.localStorage.setItem(META_KEY, JSON.stringify(meta));
    else window.localStorage.removeItem(META_KEY);
  } catch {
    // 本地偏好写入失败时仍然可以继续使用当前会话。
  }
}

function loadLocalOwner() {
  try {
    return window.localStorage.getItem(OWNER_KEY) || '';
  } catch {
    return '';
  }
}

function setLocalOwner(userId) {
  try {
    if (userId) window.localStorage.setItem(OWNER_KEY, String(userId));
    else window.localStorage.removeItem(OWNER_KEY);
  } catch {
    // 本地归属写入失败时，下次登录会按“未知归属”处理，仍不会静默上传。
  }
}

function loadBase() {
  try {
    const raw = window.localStorage.getItem(BASE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    const result = validateBackup(parsed, { now: new Date() });
    return result.ok ? result.data : null;
  } catch {
    return null;
  }
}

function saveBase(state) {
  if (!state) return;
  const result = validateBackup(state, { now: new Date() });
  if (!result.ok) return;
  try {
    window.localStorage.setItem(BASE_KEY, JSON.stringify(result.data));
  } catch {
    // 配额不足时放弃保存共同基线；冲突界面会自动隐藏无法保证安全的“合并”选项。
  }
}

function clearBase() {
  try {
    window.localStorage.removeItem(BASE_KEY);
  } catch {
    // 忽略本地配额或禁用存储导致的异常。
  }
}

function stillCurrent(generation, userId) {
  return generation === accountGeneration && Boolean(currentUser) && currentUser.id === userId;
}

function isMetaForCurrentUser() {
  return Boolean(currentUser && meta && meta.userId === currentUser.id);
}

function updateMeta(next) {
  meta = next;
  saveMeta();
  if (currentUser && next && next.userId === currentUser.id) setLocalOwner(currentUser.id);
  updateAccountUI();
}

function clearMeta() {
  meta = null;
  saveMeta();
}

async function apiRequest(path, options = {}) {
  const { method = 'GET', body, keepalive = false } = options;
  const requestGeneration = accountGeneration;
  const requestUserId = currentUser ? currentUser.id : null;
  const controller = keepalive ? null : new AbortController();
  const timer = controller ? window.setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS) : null;
  let response;
  try {
    response = await fetch(path, {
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
    const err = new Error(
      error && error.name === 'AbortError'
        ? '请求超时，请稍后重试。'
        : '账号服务暂时不可用，请确认本地服务已更新并重启后重试。'
    );
    err.code = error && error.name === 'AbortError' ? 'TIMEOUT' : 'NETWORK';
    throw err;
  } finally {
    if (timer) window.clearTimeout(timer);
  }

  let payload = null;
  try {
    payload = await response.json();
  } catch {
    payload = null;
  }

  if (!response.ok) {
    if (
      payload &&
      payload.error &&
      payload.error.code === 'UNAUTHENTICATED' &&
      requestGeneration === accountGeneration &&
      (!currentUser || currentUser.id === requestUserId)
    ) {
      handleAuthExpired();
    }
    const fallback =
      response.status === 404 || response.status === 405
        ? '账号服务尚未启用，请重启最新版本的参禅町服务后重试。'
        : response.status === 429
        ? '操作过于频繁，请稍后再试。'
        : response.status === 403
          ? '没有权限执行该操作。'
          : '请求失败，请稍后重试。';
    const err = new Error(payload && payload.error && payload.error.message ? payload.error.message : fallback);
    err.status = response.status;
    err.code = payload && payload.error && payload.error.code ? payload.error.code : `HTTP_${response.status}`;
    err.payload = payload;
    throw err;
  }
  return payload || { ok: true };
}

/* ------------------------------------------------------------------ */
/* 界面状态同步                                                        */
/* ------------------------------------------------------------------ */

function syncPresentation() {
  if (!currentUser) return { state: 'local', text: '仅本机' };
  if (syncing) return { state: 'syncing', text: '正在同步…' };
  if (pendingSyncChoice) return { state: 'conflict', text: '等待处理数据冲突' };
  if (!isMetaForCurrentUser()) return { state: 'dirty', text: '尚未完成同步' };
  if (syncState === 'error') return { state: 'error', text: '同步失败，稍后重试' };
  if (meta.dirty) {
    return { state: syncPaused ? 'conflict' : 'dirty', text: syncPaused ? '已暂缓同步' : '有修改等待同步' };
  }
  return {
    state: 'synced',
    text: meta.lastSyncAt ? `已同步 · ${formatDateTime(meta.lastSyncAt)}` : '已与云端同步',
  };
}

function updateAccountButton() {
  const toggle = $('#account-toggle');
  const topAvatar = $('#account-avatar');
  if (toggle) {
    paintAvatar(topAvatar, currentUser);
    toggle.classList.toggle('is-authed', Boolean(currentUser));
    const pending = Boolean(
      currentUser &&
        ((isMetaForCurrentUser() && meta.dirty) || syncState === 'error' || pendingSyncChoice)
    );
    toggle.classList.toggle('has-pending-sync', pending);
    toggle.classList.toggle('has-sync-error', Boolean(currentUser && (syncState === 'error' || pendingSyncChoice)));
    const label = currentUser ? `账号中心：${currentUser.displayName}` : '登录或注册';
    toggle.setAttribute('aria-label', label);
    toggle.setAttribute('title', label);
  }
  const largeAvatar = $('#account-avatar-large');
  if (largeAvatar) paintAvatar(largeAvatar, currentUser);

  const settingsButton = $('#settings-account-open');
  if (settingsButton) settingsButton.textContent = currentUser ? '账号中心' : '登录 / 注册';
  const settingsDesc = $('#settings-account-desc');
  if (settingsDesc) {
    settingsDesc.textContent = currentUser
      ? `已登录 ${currentUser.email}；资料与云端数据会在修改后自动同步。`
      : '登录后可跨设备同步日程、待办、随记与专注记录；未登录时仍只保存在本机。';
  }
  const restoreDesc = $('#settings-restore-desc');
  if (restoreDesc) {
    restoreDesc.textContent = currentUser
      ? '用一份相对今天生成的全新示例内容，覆盖当前所有日程、待办、随记与专注记录；登录后也会同步覆盖云端数据。'
      : '用一份相对今天生成的全新示例内容，覆盖当前所有日程、待办、随记与专注记录。';
  }
  const clearDesc = $('#settings-clear-desc');
  if (clearDesc) {
    clearDesc.textContent = currentUser
      ? '删除全部内容并将偏好重置为默认；登录后也会清空云端同步数据。操作前建议先导出备份。'
      : '删除全部内容并将偏好重置为默认。操作前建议先导出备份。';
  }
}

function updateAccountHeader() {
  if ($('#account-name')) setText($('#account-name'), currentUser ? currentUser.displayName : '参禅町用户');
  if ($('#account-email')) setText($('#account-email'), currentUser ? currentUser.email : '');
}

function updateAccountDataPanel() {
  const presentation = syncPresentation();
  const badge = $('#account-sync-badge');
  if (badge) {
    badge.dataset.state = presentation.state;
    badge.textContent = presentation.text;
  }
  const summary = $('#sync-summary');
  const counts = $('#sync-counts');
  const localEl = $('#local-counts');
  if (!summary || !localEl) return;
  const localCounts = countStateData(hooks ? hooks.getLocalState() : null);
  const localLabel = formatDataCounts(localCounts);
  summary.textContent = isMetaForCurrentUser()
    ? `${presentation.text} · 云端版本 v${meta.version}`
    : presentation.text;
  if (counts) counts.textContent = `本机：${localLabel}`;
  localEl.textContent = localLabel;
}

function updateAccountUI() {
  updateAccountButton();
  updateAccountHeader();
  updateAccountDataPanel();
}

/* ------------------------------------------------------------------ */
/* 认证弹窗                                                            */
/* ------------------------------------------------------------------ */

function showAuthMessage(kind, text) {
  const el = $('#auth-message');
  if (!el) return;
  if (!text) {
    el.hidden = true;
    el.textContent = '';
    delete el.dataset.kind;
    return;
  }
  el.hidden = false;
  el.dataset.kind = kind || 'info';
  el.textContent = text;
}

function showAccountMessage(kind, text) {
  const el = $('#account-message');
  if (!el) return;
  if (!text) {
    el.hidden = true;
    el.textContent = '';
    delete el.dataset.kind;
    return;
  }
  el.hidden = false;
  el.dataset.kind = kind || 'info';
  el.textContent = text;
}

function clearResendTimer() {
  if (resendTimer) {
    window.clearInterval(resendTimer);
    resendTimer = null;
  }
}

function openAuth(mode = 'login', options = {}) {
  const dialog = $('#auth-dialog');
  if (!dialog) return;
  const viewMode = Object.prototype.hasOwnProperty.call(AUTH_TITLES, mode) ? mode : 'login';
  setText($('#auth-title'), AUTH_TITLES[viewMode]);
  $all('#auth-dialog [data-auth-view]').forEach((section) => {
    section.hidden = section.dataset.authView !== viewMode;
  });
  if (viewMode !== 'verify') {
    clearResendTimer();
    const resend = $('#resend-verification');
    if (resend) {
      resend.disabled = false;
      resend.textContent = '重新发送验证邮件';
    }
  }
  if (viewMode === 'verify') {
    setText($('#verify-email'), options.email || authPendingEmail || '你的邮箱');
  }
  showAuthMessage(options.kind || '', options.message || '');
  if (!dialog.open) {
    if (typeof dialog.showModal === 'function') dialog.showModal();
    else dialog.setAttribute('open', '');
  }
  window.requestAnimationFrame(() => {
    const section = $all('#auth-dialog [data-auth-view]').find((item) => item.dataset.authView === viewMode);
    const target = section
      ? section.querySelector('input:not([type="hidden"]):not([type="checkbox"]), button')
      : null;
    if (target && typeof target.focus === 'function') target.focus({ preventScroll: true });
  });
}

function closeDialog(dialog) {
  if (dialog && dialog.open) dialog.close();
}

function clearAuthSensitiveState() {
  $all('#auth-dialog input[type="password"]').forEach((input) => {
    input.value = '';
  });
  showAuthMessage('', '');
  authPendingEmail = '';
  pendingResetToken = '';
  clearResendTimer();
}

function setButtonBusy(button, busy, busyText) {
  if (!button) return;
  if (busy) {
    if (!button.dataset.idleText) button.dataset.idleText = button.textContent;
    button.disabled = true;
    button.setAttribute('aria-busy', 'true');
    if (busyText) button.textContent = busyText;
  } else {
    button.disabled = false;
    button.removeAttribute('aria-busy');
    if (button.dataset.idleText) {
      button.textContent = button.dataset.idleText;
      delete button.dataset.idleText;
    }
  }
}

function setAuthBusy(button, busy, busyText) {
  setButtonBusy(button, busy, busyText);
}

function startResendCooldown(seconds = 30) {
  const button = $('#resend-verification');
  if (!button) return;
  clearResendTimer();
  let remaining = seconds;
  button.disabled = true;
  button.textContent = `重新发送（${remaining}s）`;
  resendTimer = window.setInterval(() => {
    remaining -= 1;
    if (remaining <= 0) {
      clearResendTimer();
      button.disabled = false;
      button.textContent = '重新发送验证邮件';
      return;
    }
    button.textContent = `重新发送（${remaining}s）`;
  }, 1000);
}

async function verifyEmailToken(token) {
  if (!token) {
    openAuth('login', { kind: 'error', message: '缺少邮箱验证令牌，请重新发送验证邮件。' });
    return;
  }
  openAuth('login', { kind: 'info', message: '正在验证邮箱，请稍候…' });
  try {
    await apiRequest('/api/auth/verify-email', { method: 'POST', body: { token } });
    const email = authPendingEmail;
    openAuth('login', { kind: 'success', message: '邮箱验证成功，请登录。' });
    if (email) {
      const input = $('#login-email');
      if (input) input.value = email;
    }
    hooks.toast('邮箱验证成功', 'success');
  } catch (error) {
    openAuth('login', {
      kind: 'error',
      message:
        error.code === 'INVALID_TOKEN'
          ? '验证链接无效或已过期，请登录后重新发送验证邮件。'
          : error.message || '邮箱验证失败，请稍后重试。',
    });
  }
}

async function handleIncomingUrlTokens() {
  const url = new URL(window.location.href);
  const verifyToken = url.searchParams.get('verify_token');
  const resetToken = url.searchParams.get('reset_token');
  if (!verifyToken && !resetToken) return;
  url.searchParams.delete('verify_token');
  url.searchParams.delete('reset_token');
  const next = `${url.pathname}${url.search}${url.hash}`;
  window.history.replaceState({}, document.title, next);
  if (verifyToken) {
    await verifyEmailToken(verifyToken);
    return;
  }
  pendingResetToken = resetToken;
  openAuth('reset', { kind: 'info', message: '请输入新密码完成重置。' });
}

/* ------------------------------------------------------------------ */
/* 表单事件                                                            */
/* ------------------------------------------------------------------ */

async function onSubmitLogin(event) {
  event.preventDefault();
  const email = ($('#login-email')?.value || '').trim();
  const password = $('#login-password')?.value || '';
  if (!email || !password) {
    showAuthMessage('error', '请输入邮箱和密码。');
    return;
  }
  const button = $('#login-submit');
  setAuthBusy(button, true, '正在登录…');
  try {
    const result = await apiRequest('/api/auth/login', { method: 'POST', body: { email, password } });
    accountGeneration += 1;
    currentUser = result.user;
    syncState = 'idle';
    localRevision = 0;
    if ($('#login-password')) $('#login-password').value = '';
    closeDialog($('#auth-dialog'));
    updateAccountUI();
    hooks.toast('登录成功', 'success');
    await resolveAfterLogin();
  } catch (error) {
    if (error.code === 'EMAIL_NOT_VERIFIED') {
      authPendingEmail = email.toLowerCase();
      openAuth('verify', {
        email: authPendingEmail,
        kind: 'info',
        message: '该邮箱尚未完成验证，请查收验证邮件或重新发送。',
      });
    } else if (error.code === 'RATE_LIMITED') {
      showAuthMessage('error', error.message || '操作过于频繁，请稍后再试。');
    } else {
      showAuthMessage('error', error.message || '登录失败，请稍后重试。');
    }
  } finally {
    setAuthBusy(button, false);
  }
}

async function onSubmitRegister(event) {
  event.preventDefault();
  const displayName = ($('#register-name')?.value || '').trim();
  const email = ($('#register-email')?.value || '').trim();
  const password = $('#register-password')?.value || '';
  const confirmPassword = $('#register-confirm')?.value || '';
  if (!displayName || !email || !password || !confirmPassword) {
    showAuthMessage('error', '请完整填写显示名称、邮箱和密码。');
    return;
  }
  if (password !== confirmPassword) {
    showAuthMessage('error', '两次输入的密码不一致，请重新确认。');
    return;
  }
  const button = $('#register-submit');
  setAuthBusy(button, true, '正在创建账号…');
  try {
    const result = await apiRequest('/api/auth/register', {
      method: 'POST',
      body: { displayName, email, password },
    });
    authPendingEmail = (result.email || email).toLowerCase();
    $('#register-form')?.reset();
    openAuth('verify', {
      email: authPendingEmail,
      kind: 'success',
      message: '账号已创建，验证邮件已发送。完成验证后即可登录。',
    });
  } catch (error) {
    if (error.code === 'EMAIL_DELIVERY_FAILED') {
      // 账号已保存但验证邮件未送达：直接切到验证视图，保留重新发送入口。
      authPendingEmail = email.toLowerCase();
      $('#register-form')?.reset();
      openAuth('verify', {
        email: authPendingEmail,
        kind: 'error',
        message: error.message || '账号已保存，但验证邮件暂时无法发送。请稍后重新发送验证邮件。',
      });
    } else {
      showAuthMessage(
        'error',
        error.code === 'EMAIL_TAKEN'
          ? '该邮箱已注册，请直接登录；如果忘记密码可以点击「忘记密码？」。'
          : error.message || '注册失败，请稍后重试。'
      );
    }
  } finally {
    setAuthBusy(button, false);
  }
}

async function onSubmitForgot(event) {
  event.preventDefault();
  const email = ($('#forgot-email')?.value || '').trim();
  if (!email) {
    showAuthMessage('error', '请输入注册邮箱。');
    return;
  }
  const button = $('#forgot-submit');
  setAuthBusy(button, true, '正在发送…');
  try {
    await apiRequest('/api/auth/password/forgot', { method: 'POST', body: { email } });
    authPendingEmail = email.toLowerCase();
    showAuthMessage(
      'success',
      '如果该邮箱已注册，我们已发送重置链接。请检查收件箱与垃圾邮件。本地开发环境的链接会输出在服务端终端。'
    );
  } catch (error) {
    showAuthMessage('error', error.message || '发送失败，请稍后重试。');
  } finally {
    setAuthBusy(button, false);
  }
}

async function onSubmitReset(event) {
  event.preventDefault();
  const newPassword = $('#reset-password')?.value || '';
  const confirmPassword = $('#reset-confirm')?.value || '';
  if (!pendingResetToken) {
    showAuthMessage('error', '缺少重置令牌，请重新发起找回密码。');
    return;
  }
  if (newPassword !== confirmPassword) {
    showAuthMessage('error', '两次输入的新密码不一致，请重新确认。');
    return;
  }
  const button = $('#reset-submit');
  setAuthBusy(button, true, '正在保存…');
  try {
    await apiRequest('/api/auth/password/reset', {
      method: 'POST',
      body: { token: pendingResetToken, newPassword },
    });
    pendingResetToken = '';
    $('#reset-form')?.reset();
    openAuth('login', { kind: 'success', message: '密码已重置，请使用新密码登录。' });
    if (authPendingEmail && $('#login-email')) $('#login-email').value = authPendingEmail;
    hooks.toast('密码已重置', 'success');
  } catch (error) {
    showAuthMessage(
      'error',
      error.code === 'INVALID_TOKEN'
        ? '重置链接无效或已过期，请重新发起找回密码。'
        : error.message || '重置失败，请稍后重试。'
    );
  } finally {
    setAuthBusy(button, false);
  }
}

async function onResendVerification() {
  if (!authPendingEmail) {
    showAuthMessage('error', '请先返回登录并输入要验证的邮箱。');
    return;
  }
  const button = $('#resend-verification');
  setAuthBusy(button, true, '正在发送…');
  try {
    await apiRequest('/api/auth/verify-email/resend', {
      method: 'POST',
      body: { email: authPendingEmail },
    });
    button.disabled = false;
    button.textContent = '重新发送验证邮件';
    showAuthMessage(
      'success',
      '如果该邮箱仍在等待验证，新的验证邮件已经发送。本地开发环境的链接会输出在服务端终端。'
    );
    startResendCooldown(30);
  } catch (error) {
    setButtonBusy(button, false);
    showAuthMessage('error', error.message || '发送失败，请稍后重试。');
  }
}

/* ------------------------------------------------------------------ */
/* 账号中心                                                            */
/* ------------------------------------------------------------------ */

function fillAccountProfile() {
  if (!currentUser) return;
  const nameInput = $('#profile-display-name');
  if (nameInput) nameInput.value = currentUser.displayName;
  const email = $('#profile-email');
  if (email) email.textContent = currentUser.email;
  $all('#profile-form input[name="avatar"]').forEach((input) => {
    input.checked = input.value === (currentUser.avatar || 'initial');
  });
  const resetButton = $('#avatar-reset-btn');
  if (resetButton) resetButton.hidden = currentUser.avatar !== 'custom';
  const uploadHint = $('#avatar-upload-hint');
  if (uploadHint) {
    uploadHint.textContent =
      currentUser.avatar === 'custom'
        ? '当前使用自定义头像；重新上传会替换旧图片，选择上方预设并保存可切回预设头像。'
        : '支持 JPG、PNG、WebP；将居中裁成方形并压缩为 512×512 后保存。';
  }
  updateAccountHeader();
  updateAccountUI();
}

function setAccountTab(name) {
  const tabs = $all('#account-dialog [data-account-tab]');
  if (!tabs.length) return;
  const valid = tabs.some((tab) => tab.dataset.accountTab === name);
  const next = valid ? name : 'profile';
  tabs.forEach((tab) => {
    const selected = tab.dataset.accountTab === next;
    tab.setAttribute('aria-selected', selected ? 'true' : 'false');
    tab.tabIndex = selected ? 0 : -1;
  });
  $all('#account-dialog [data-account-panel]').forEach((panel) => {
    panel.hidden = panel.dataset.accountPanel !== next;
  });
  showAccountMessage('', '');
  if (next === 'sessions') loadSessions();
  if (next === 'data') updateAccountDataPanel();
  updateAccountUI();
}

function openAccountCenter(tab = 'profile') {
  if (!currentUser) {
    openAuth('login');
    return;
  }
  fillAccountProfile();
  setAccountTab(tab);
  const dialog = $('#account-dialog');
  if (!dialog) return;
  if (!dialog.open) {
    if (typeof dialog.showModal === 'function') dialog.showModal();
    else dialog.setAttribute('open', '');
  }
}

function loadImageFile(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const image = new Image();
    image.decoding = 'async';
    image.onload = () => {
      URL.revokeObjectURL(url);
      resolve(image);
    };
    image.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('无法读取这张图片，请更换文件后重试。'));
    };
    image.src = url;
  });
}

function canvasToBlob(canvas, type, quality) {
  return new Promise((resolve) => {
    canvas.toBlob(resolve, type, quality);
  });
}

function blobToDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('图片处理失败，请重试。'));
    reader.readAsDataURL(blob);
  });
}

async function handleAvatarFile(file) {
  if (!file || !currentUser) return;
  const generation = accountGeneration;
  const userId = currentUser.id;
  const allowedTypes = ['image/jpeg', 'image/png', 'image/webp'];
  if (!allowedTypes.includes(file.type)) {
    showAccountMessage('error', '仅支持 JPG、PNG、WebP 格式的图片。');
    return;
  }
  if (file.size > 8 * 1024 * 1024) {
    showAccountMessage('error', '图片不能超过 8 MB，请压缩或更换图片。');
    return;
  }

  const button = $('#avatar-upload-btn');
  const label = $('#avatar-upload-label');
  if (button) button.disabled = true;
  if (label) label.textContent = '处理中…';
  showAccountMessage('info', '正在裁切并压缩头像…');
  try {
    const image = await loadImageFile(file);
    const width = image.naturalWidth || image.width;
    const height = image.naturalHeight || image.height;
    const side = Math.min(width, height);
    if (!side) throw new Error('图片尺寸无效，请更换图片。');

    const canvas = document.createElement('canvas');
    canvas.width = 512;
    canvas.height = 512;
    const context = canvas.getContext('2d');
    if (!context) throw new Error('当前浏览器无法处理图片，请更换浏览器。');
    context.imageSmoothingEnabled = true;
    context.imageSmoothingQuality = 'high';
    context.drawImage(image, (width - side) / 2, (height - side) / 2, side, side, 0, 0, 512, 512);

    let blob = await canvasToBlob(canvas, 'image/webp', 0.9);
    if (!blob) blob = await canvasToBlob(canvas, 'image/jpeg', 0.9);
    if (!blob) throw new Error('浏览器无法压缩这张图片，请更换图片。');
    const dataUrl = await blobToDataUrl(blob);
    if (!stillCurrent(generation, userId)) return;

    showAccountMessage('info', '正在保存头像…');
    const result = await apiRequest('/api/account/avatar', { method: 'POST', body: { dataUrl } });
    if (!stillCurrent(generation, userId)) return;
    currentUser = result.user;
    fillAccountProfile();
    showAccountMessage('success', '自定义头像已保存。');
    hooks.toast('头像已更新', 'success');
  } catch (error) {
    if (stillCurrent(generation, userId)) {
      showAccountMessage('error', error.message || '头像上传失败，请稍后重试。');
    }
  } finally {
    if (button) button.disabled = false;
    if (label) label.textContent = '上传图片';
    const fileInput = $('#avatar-file');
    if (fileInput) fileInput.value = '';
  }
}

async function onResetCustomAvatar() {
  if (!currentUser) return;
  const generation = accountGeneration;
  const userId = currentUser.id;
  const button = $('#avatar-reset-btn');
  if (button) button.disabled = true;
  try {
    const result = await apiRequest('/api/account/profile', {
      method: 'PATCH',
      body: { avatar: 'initial' },
    });
    if (!stillCurrent(generation, userId)) return;
    currentUser = result.user;
    fillAccountProfile();
    showAccountMessage('success', '已恢复为首字母头像。');
    hooks.toast('头像已更新', 'success');
  } catch (error) {
    if (stillCurrent(generation, userId)) {
      showAccountMessage('error', error.message || '恢复头像失败，请稍后重试。');
    }
  } finally {
    if (button) button.disabled = false;
  }
}

async function onSubmitProfile(event) {
  event.preventDefault();
  if (!currentUser) return;
  const generation = accountGeneration;
  const userId = currentUser.id;
  const displayName = ($('#profile-display-name')?.value || '').trim();
  const avatarInput = $('#profile-form input[name="avatar"]:checked');
  if (!displayName) {
    showAccountMessage('error', '显示名称不能为空。');
    return;
  }
  const button = $('#profile-submit');
  setButtonBusy(button, true, '正在保存…');
  try {
    const patch = { displayName };
    // 自定义头像没有选中的预设单选项；只保存昵称时不能把它意外重置为首字母。
    if (avatarInput) patch.avatar = avatarInput.value;
    else if (currentUser.avatar !== 'custom') patch.avatar = 'initial';
    const result = await apiRequest('/api/account/profile', {
      method: 'PATCH',
      body: patch,
    });
    if (!stillCurrent(generation, userId)) return;
    currentUser = result.user;
    fillAccountProfile();
    showAccountMessage('success', '资料已保存。');
    hooks.toast('资料已更新', 'success');
  } catch (error) {
    showAccountMessage('error', error.message || '保存失败，请稍后重试。');
  } finally {
    setButtonBusy(button, false);
  }
}

async function onChangePassword(event) {
  event.preventDefault();
  if (!currentUser) return;
  const currentPassword = $('#current-password')?.value || '';
  const newPassword = $('#new-password')?.value || '';
  const confirmPassword = $('#confirm-new-password')?.value || '';
  if (newPassword !== confirmPassword) {
    showAccountMessage('error', '两次输入的新密码不一致，请重新确认。');
    return;
  }
  const button = $('#change-password-submit');
  setButtonBusy(button, true, '正在更新…');
  try {
    await apiRequest('/api/account/password', {
      method: 'POST',
      body: { currentPassword, newPassword },
    });
    $('#change-password-form')?.reset();
    showAccountMessage('success', '密码已更新，其他设备已退出登录。');
    hooks.toast('密码已更新', 'success');
    loadSessions();
    updateAccountUI();
  } catch (error) {
    showAccountMessage(
      'error',
      error.code === 'INVALID_CURRENT_PASSWORD' ? '当前密码不正确，请重新输入。' : error.message || '修改失败，请稍后重试。'
    );
  } finally {
    setButtonBusy(button, false);
  }
}

async function loadSessions() {
  const list = $('#sessions-list');
  if (!list) return;
  const generation = accountGeneration;
  const userId = currentUser ? currentUser.id : null;
  const requestId = ++sessionsRequestId;
  list.replaceChildren(createElement('p', 'field-hint', '正在读取登录设备…'));
  try {
    const result = await apiRequest('/api/account/sessions');
    if (requestId !== sessionsRequestId || !userId || !stillCurrent(generation, userId)) return;
    renderSessions(Array.isArray(result.sessions) ? result.sessions : []);
  } catch (error) {
    if (requestId !== sessionsRequestId || !userId || !stillCurrent(generation, userId)) return;
    list.replaceChildren();
    if (error.code !== 'UNAUTHENTICATED') {
      list.appendChild(createElement('p', 'field-hint', error.message || '读取登录设备失败。'));
    }
  }
}

function renderSessions(sessions) {
  const list = $('#sessions-list');
  if (!list) return;
  list.replaceChildren();
  if (!sessions.length) {
    list.appendChild(createElement('p', 'field-hint', '暂时没有可显示的活动会话。'));
    return;
  }
  sessions.forEach((session) => {
    const item = createElement('div', 'session-item');
    const iconBox = createElement('span', 'session-icon');
    iconBox.setAttribute('aria-hidden', 'true');
    iconBox.appendChild(createIcon('#i-monitor'));
    const body = createElement('div', 'session-body');
    const title = createElement('div', 'session-title');
    title.appendChild(createElement('strong', 'session-device-name', session.device || '未知设备'));
    if (session.current) title.appendChild(createElement('span', 'session-badge', '当前设备'));
    body.appendChild(title);
    const details = [];
    if (session.ip) details.push(`IP ${session.ip}`);
    details.push(`最近活动 ${formatDateTime(session.lastSeenAt)}`);
    body.appendChild(createElement('span', 'session-meta', details.join(' · ')));
    body.appendChild(createElement('span', 'session-meta', `登录时间 ${formatDateTime(session.createdAt)}`));
    item.appendChild(iconBox);
    item.appendChild(body);
    if (!session.current) {
      const revoke = createElement('button', 'btn btn-ghost btn-sm session-revoke', '退出');
      revoke.type = 'button';
      revoke.dataset.sessionRevoke = session.id;
      revoke.setAttribute('aria-label', `退出设备 ${session.device || ''}`);
      item.appendChild(revoke);
    }
    list.appendChild(item);
  });
}

async function onRevokeSession(sessionId, button) {
  if (!sessionId) return;
  setButtonBusy(button, true, '退出中…');
  try {
    await apiRequest(`/api/account/sessions/${encodeURIComponent(sessionId)}`, { method: 'DELETE' });
    showAccountMessage('success', '该设备已退出登录。');
    hooks.toast('已退出该设备', 'success');
    await loadSessions();
  } catch (error) {
    setButtonBusy(button, false);
    showAccountMessage('error', error.message || '退出设备失败，请稍后重试。');
  }
}

async function onRevokeOthers(button) {
  if (!button) return;
  setButtonBusy(button, true, '正在退出…');
  try {
    const result = await apiRequest('/api/account/sessions/revoke-others', { method: 'POST' });
    showAccountMessage(
      'success',
      result.revoked > 0 ? `已退出 ${result.revoked} 台其他设备。` : '没有其他需要退出的设备。'
    );
    hooks.toast('其他设备已退出登录', 'success');
    await loadSessions();
  } catch (error) {
    showAccountMessage('error', error.message || '操作失败，请稍后重试。');
  } finally {
    setButtonBusy(button, false);
  }
}

async function onExportAccountData(button) {
  if (!currentUser) return;
  if (button) {
    button.disabled = true;
    button.setAttribute('aria-busy', 'true');
  }
  try {
    const payload = await apiRequest('/api/account/export');
    const json = JSON.stringify(payload, null, 2);
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `sanzencho-account-${new Date().toISOString().slice(0, 10)}.json`;
    link.rel = 'noopener';
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1500);
    hooks.toast('账号数据已导出', 'success');
  } catch (error) {
    showAccountMessage('error', error.message || '导出失败，请稍后重试。');
  } finally {
    if (button) {
      button.disabled = false;
      button.removeAttribute('aria-busy');
    }
  }
}

async function onDeleteAccount(event) {
  event.preventDefault();
  if (!currentUser) return;
  const password = $('#delete-password')?.value || '';
  const ack = $('#delete-account-ack');
  if (!password) {
    showAccountMessage('error', '请输入当前密码以确认注销。');
    return;
  }
  if (!ack || !ack.checked) {
    showAccountMessage('error', '请先勾选确认永久注销账号。');
    return;
  }
  const button = $('#delete-account-submit');
  setButtonBusy(button, true, '正在注销…');
  try {
    await apiRequest('/api/account/delete', { method: 'POST', body: { password } });
    $('#delete-account-form')?.reset();
    clearSessionState();
    clearBase();
    closeDialog($('#sync-choice-dialog'));
    updateAccountUI();
    hooks.toast('账号已注销，本机数据已保留为游客数据。', 'success');
  } catch (error) {
    showAccountMessage(
      'error',
      error.code === 'INVALID_PASSWORD' ? '当前密码不正确，无法注销账号。' : error.message || '注销失败，请稍后重试。'
    );
  } finally {
    setButtonBusy(button, false);
  }
}

async function logoutFromServer() {
  try {
    await apiRequest('/api/auth/logout', { method: 'POST' });
    return { ok: true };
  } catch (error) {
    if (error.code === 'UNAUTHENTICATED') return { ok: true, expired: true };
    return { ok: false, error };
  }
}

async function onLogout() {
  if (!currentUser) return;
  const generation = accountGeneration;
  const button = $('#account-logout');
  if (button) button.disabled = true;
  const result = await logoutFromServer();
  if (generation !== accountGeneration) return;
  if (button) button.disabled = false;
  if (!result.ok) {
    hooks.toast(`退出登录失败：${result.error.message || '请稍后重试。'}`, 'error');
    return;
  }
  clearSessionState();
  closeDialog($('#sync-choice-dialog'));
  updateAccountUI();
  hooks.toast('已退出登录', 'success');
}

async function performLogoutWithMessage(message, type) {
  const generation = accountGeneration;
  const result = await logoutFromServer();
  if (generation !== accountGeneration) return;
  if (!result.ok) {
    hooks.toast(`退出登录失败：${result.error.message || '请稍后重试。'}`, 'error');
    return;
  }
  clearSessionState();
  closeDialog($('#sync-choice-dialog'));
  updateAccountUI();
  hooks.toast(message, type || 'info');
}

function clearSessionState() {
  clearSyncTimers();
  clearResendTimer();
  accountGeneration += 1;
  currentUser = null;
  clearMeta();
  syncing = false;
  syncChoiceBusy = false;
  syncPaused = false;
  pendingSyncChoice = null;
  syncState = 'idle';
  localRevision = 0;
  closeDialog($('#account-dialog'));
  closeDialog($('#sync-choice-dialog'));
  updateAccountUI();
}

function handleAuthExpired() {
  if (!currentUser) return;
  clearSessionState();
  updateAccountUI();
  if (hooks) hooks.toast('登录已过期，请重新登录。', 'error');
}

/* ------------------------------------------------------------------ */
/* 云同步                                                              */
/* ------------------------------------------------------------------ */

function clearSyncTimers() {
  if (syncTimer) {
    window.clearTimeout(syncTimer);
    syncTimer = null;
  }
  if (retryTimer) {
    window.clearTimeout(retryTimer);
    retryTimer = null;
  }
}

function schedulePush(delay = SYNC_DEBOUNCE_MS) {
  if (!currentUser || syncPaused || pendingSyncChoice || !isMetaForCurrentUser()) return;
  if (syncTimer) window.clearTimeout(syncTimer);
  syncTimer = window.setTimeout(() => {
    syncTimer = null;
    if (currentUser && meta && meta.userId === currentUser.id && meta.dirty && !syncPaused && !pendingSyncChoice) {
      pushLocalData({ manual: false });
    }
  }, delay);
}

function scheduleRetry() {
  if (!currentUser || syncPaused || pendingSyncChoice) return;
  if (retryTimer) window.clearTimeout(retryTimer);
  retryTimer = window.setTimeout(() => {
    retryTimer = null;
    if (currentUser && meta && meta.dirty && !syncPaused && !pendingSyncChoice) {
      syncState = 'dirty';
      pushLocalData({ manual: false });
    }
  }, SYNC_RETRY_MS);
}

function notifyLocalChange() {
  if (!initialized || suppressSync || !currentUser) return;
  localRevision += 1;
  if (!isMetaForCurrentUser()) return;
  if (!meta.dirty) {
    meta = { ...meta, dirty: true };
    saveMeta();
  }
  if (syncState === 'synced' || syncState === 'idle') syncState = 'dirty';
  updateAccountUI();
  if (!syncPaused && !pendingSyncChoice && !syncing) schedulePush();
}

async function uploadSnapshot(data, baseVersion, keepalive = false) {
  return apiRequest('/api/account/data', {
    method: 'PUT',
    body: { data, baseVersion },
    keepalive,
  });
}

function applyCloudSnapshot(cloud, options = {}) {
  const result = validateBackup(cloud && cloud.data, { now: new Date() });
  if (!result.ok) throw new Error(result.error || '云端数据格式无效。');
  suppressSync = true;
  try {
    hooks.replaceLocalState(result.data);
  } finally {
    suppressSync = false;
  }
  saveBase(result.data);
  localRevision = 0;
  pendingSyncChoice = null;
  syncPaused = false;
  syncState = 'synced';
  updateMeta({
    userId: currentUser.id,
    version: Number.isInteger(cloud.version) ? cloud.version : 0,
    lastSyncAt: cloud.updatedAt || new Date().toISOString(),
    dirty: false,
  });
  if (options.closeChoice) closeDialog($('#sync-choice-dialog'));
  if (options.successMessage) hooks.toast(options.successMessage, 'success');
}

async function handleSyncConflict(error) {
  if (!currentUser) return;
  const generation = accountGeneration;
  const userId = currentUser.id;
  const active = () => stillCurrent(generation, userId);
  syncState = 'conflict';
  updateAccountUI();
  try {
    const cloud = await apiRequest('/api/account/data');
    if (!active()) return;
    const localValid = validateBackup(hooks.getLocalState(), { now: new Date() });
    const cloudValid = validateBackup(cloud.data, { now: new Date() });
    if (
      localValid.ok &&
      cloudValid.ok &&
      JSON.stringify(localValid.data) === JSON.stringify(cloudValid.data)
    ) {
      // 例如页面关闭时的 keepalive 上传已经成功，但本地元数据没来得及写入：
      // 内容已经完全一致时直接确认版本，不再打扰用户处理“假冲突”。
      pendingSyncChoice = null;
      syncPaused = false;
      syncState = 'synced';
      saveBase(cloudValid.data);
      closeDialog($('#sync-choice-dialog'));
      updateMeta({
        userId: currentUser.id,
        version: Number.isInteger(cloud.version) ? cloud.version : meta ? meta.version : 0,
        lastSyncAt: cloud.updatedAt || new Date().toISOString(),
        dirty: false,
      });
      updateAccountUI();
      return;
    }
    if (Number.isInteger(cloud.version) && meta && cloud.version === meta.version && meta.dirty) {
      // 服务端版本没有变化但 baseVersion 被判冲突，仍展示选择界面让用户确认。
    }
    openSyncChoice({ kind: 'conflict', cloud, base: loadBase() });
  } catch (err) {
    if (!active()) return;
    if (err.code === 'UNAUTHENTICATED') return;
    syncState = 'error';
    updateAccountUI();
    if (hooks) hooks.toast(`读取云端数据失败：${err.message || '请稍后重试'}`, 'error');
  }
}

async function pushLocalData(options = {}) {
  const { manual = false, keepalive = false } = options;
  if (!currentUser) return false;
  const generation = accountGeneration;
  const userId = currentUser.id;
  const active = () => stillCurrent(generation, userId);
  if (syncing) {
    if (manual) hooks.toast('正在同步中，请稍候…', 'info');
    return false;
  }
  if (!isMetaForCurrentUser()) {
    await resolveAfterLogin();
    return false;
  }
  if (!meta.dirty && !manual) {
    syncState = 'synced';
    updateAccountUI();
    return true;
  }
  syncing = true;
  clearSyncTimers();
  syncState = 'syncing';
  updateAccountUI();
  let uploaded = false;
  try {
    hooks.flushLocalChanges?.();
    const revisionAtStart = localRevision;
    const uploadedSnapshot = hooks.getLocalState();
    const result = await uploadSnapshot(uploadedSnapshot, meta.version, keepalive);
    if (!active()) return false;
    hooks.flushLocalChanges?.();
    const moreChanges = localRevision !== revisionAtStart;
    meta = {
      userId: currentUser.id,
      version: Number.isInteger(result.version) ? result.version : meta.version + 1,
      lastSyncAt: result.updatedAt || new Date().toISOString(),
      dirty: moreChanges || meta.dirty && localRevision !== revisionAtStart,
    };
    saveMeta();
    saveBase(uploadedSnapshot);
    syncState = 'synced';
    uploaded = true;
  } catch (error) {
    if (!active()) return false;
    if (error.code === 'SYNC_CONFLICT') {
      await handleSyncConflict(error);
    } else if (error.code === 'UNAUTHENTICATED') {
      // apiRequest 已负责清理会话。
    } else {
      syncState = 'error';
      if (manual) hooks.toast(`同步失败：${error.message || '请稍后重试'}`, 'error');
      scheduleRetry();
    }
  } finally {
    if (active()) {
      syncing = false;
      updateAccountUI();
      if (
        uploaded &&
        isMetaForCurrentUser() &&
        meta.dirty &&
        !syncPaused &&
        !pendingSyncChoice
      ) {
        schedulePush(400);
      }
    }
  }
  return uploaded;
}

async function resolveAfterLogin() {
  if (!currentUser) return;
  const generation = accountGeneration;
  const userId = currentUser.id;
  const active = () => stillCurrent(generation, userId);
  hooks.flushLocalChanges?.();
  try {
    if (isMetaForCurrentUser()) {
      setLocalOwner(userId);
      if (meta.dirty) {
        syncPaused = false;
        await pushLocalData({ manual: true });
        return;
      }
      const revisionAtStart = localRevision;
      const cloud = await apiRequest('/api/account/data');
      if (!active()) return;
      hooks.flushLocalChanges?.();
      if (localRevision !== revisionAtStart) {
        updateMeta({ ...meta, dirty: true });
        await pushLocalData({ manual: true });
        return;
      }
      if (cloud.version > meta.version) {
        applyCloudSnapshot(cloud, { successMessage: '已获取云端最新数据。' });
      } else if (cloud.version < meta.version) {
        updateMeta({ ...meta, dirty: true });
        await pushLocalData({ manual: true });
      } else {
        saveBase(cloud.data || createEmptyState());
        syncState = 'synced';
        updateAccountUI();
      }
      return;
    }

    const cloud = await apiRequest('/api/account/data');
    if (!active()) return;
    hooks.flushLocalChanges?.();
    const local = hooks.getLocalState();
    const owner = loadLocalOwner();
    if (owner && owner !== userId) {
      clearBase();
      if (hasMeaningfulData(local)) {
        openSyncChoice({ kind: 'foreign', cloud });
        return;
      }
      setLocalOwner(userId);
    }
    const baseSnapshot = loadBase();
    if (!cloud.data || cloud.version === 0) {
      if (hasMeaningfulData(local)) {
        const revisionAtStart = localRevision;
        const result = await uploadSnapshot(local, 0);
        if (!active()) return;
        const changedDuringUpload = localRevision !== revisionAtStart;
        updateMeta({
          userId: currentUser.id,
          version: Number.isInteger(result.version) ? result.version : 1,
          lastSyncAt: result.updatedAt || new Date().toISOString(),
          dirty: changedDuringUpload,
        });
        saveBase(local);
        syncState = 'synced';
        updateAccountUI();
        if (changedDuringUpload) schedulePush(400);
      } else {
        const changedDuringInit = localRevision > 0;
        updateMeta({
          userId: currentUser.id,
          version: 0,
          lastSyncAt: new Date().toISOString(),
          dirty: changedDuringInit,
        });
        saveBase(createEmptyState());
        syncState = 'synced';
        updateAccountUI();
        if (changedDuringInit) schedulePush(400);
      }
      return;
    }
    if (!hasMeaningfulData(local)) {
      applyCloudSnapshot(cloud, { successMessage: '已加载云端数据。' });
      return;
    }
    openSyncChoice({ kind: 'login', cloud, base: baseSnapshot });
  } catch (error) {
    if (!active()) return;
    if (error.code === 'SYNC_CONFLICT') {
      await handleSyncConflict(error);
    } else if (error.code !== 'UNAUTHENTICATED') {
      syncState = 'error';
      updateAccountUI();
      hooks.toast(`同步失败：${error.message || '请稍后重试'}`, 'error');
    }
  }
}

function openSyncChoice(choice) {
  const dialog = $('#sync-choice-dialog');
  if (!dialog || !choice || !choice.cloud) return;
  pendingSyncChoice = choice;
  syncChoiceBusy = false;
  const isConflict = choice.kind === 'conflict';
  const isForeign = choice.kind === 'foreign';
  const cloudEmpty = !choice.cloud.data || choice.cloud.version === 0;
  const hasBase = !isForeign && Boolean(choice.base);
  const canMerge = !isForeign && (!isConflict || hasBase);
  setText(
    $('#sync-choice-title'),
    isForeign ? '本机数据属于其他账号' : isConflict ? '云端数据已更新' : '选择数据同步方式'
  );
  setText(
    $('#sync-choice-desc'),
    isForeign
      ? '本机保留的是另一个账号同步过的数据。为避免把上一账号的日程、随记混入当前账号，已暂停自动上传。请选择使用当前账号的云端数据（推荐），或明确将本机遗留数据导入当前账号。'
      : isConflict
      ? hasBase
        ? '另一台设备先保存了更新。合并会保留双方未冲突的修改；同一条目两边都改且内容不同时以云端为准。'
        : '另一台设备先保存了更新，且本机缺少共同同步基线。为避免覆盖较新的云端数据，请直接选择使用云端数据或使用本机数据。'
      : '检测到本机与云端都有数据。请选择如何处理，系统不会自动覆盖任何一方。'
  );
  const localCounts = countStateData(hooks.getLocalState());
  const cloudCounts = countStateData(choice.cloud.data);
  setText($('#sync-local-counts'), formatDataCounts(localCounts));
  setText($('#sync-cloud-counts'), formatDataCounts(cloudCounts));
  const mergeButton = $('#sync-merge');
  if (mergeButton) mergeButton.hidden = !canMerge;
  if (isForeign) {
    setText($('#sync-use-cloud strong'), cloudEmpty ? '新建空白账号数据' : '使用本账号的云端数据');
    setText(
      $('#sync-use-cloud span'),
      cloudEmpty
        ? '当前账号云端还没有数据；确认后将清空本机遗留数据并使用空白数据。'
        : '用当前账号的云端快照替换本机遗留数据。'
    );
    setText($('#sync-use-local strong'), '导入本机遗留数据（不推荐）');
    setText($('#sync-use-local span'), '明确把上一账号留在本机的数据上传到当前账号。');
  } else {
    if (canMerge) {
      setText($('#sync-merge strong'), '合并数据（推荐）');
      setText(
        $('#sync-merge span'),
        hasBase
          ? '保留双方修改；同一条目两边都改且内容不同时以云端为准，合并后立即同步。'
          : '保留双方独有记录；同一日期或编号以本机为准，合并后立即同步。'
      );
    }
    setText($('#sync-use-cloud strong'), '使用云端数据');
    setText($('#sync-use-cloud span'), '用云端快照替换本机当前数据。');
    setText($('#sync-use-local strong'), '使用本机数据');
    setText($('#sync-use-local span'), '用本机数据覆盖云端快照。');
  }
  $all('#sync-choice-dialog .sync-choice-btn').forEach((button) => {
    button.disabled = false;
  });
  closeDialog($('#auth-dialog'));
  updateAccountUI();
  if (!dialog.open) {
    if (typeof dialog.showModal === 'function') dialog.showModal();
    else dialog.setAttribute('open', '');
  }
  window.requestAnimationFrame(() =>
    (canMerge ? $('#sync-merge') : $('#sync-use-cloud'))?.focus({ preventScroll: true })
  );
}

function setSyncChoiceBusy(busy) {
  syncChoiceBusy = busy;
  $all('#sync-choice-dialog .sync-choice-btn').forEach((button) => {
    button.disabled = busy;
  });
  const dialog = $('#sync-choice-dialog');
  if (dialog) {
    if (busy) dialog.setAttribute('aria-busy', 'true');
    else dialog.removeAttribute('aria-busy');
  }
}

async function resolveSyncChoice(action) {
  if (!pendingSyncChoice || !currentUser || syncChoiceBusy) return;
  const choice = pendingSyncChoice;
  if (
    action === 'merge' &&
    (choice.kind === 'foreign' || (choice.kind === 'conflict' && !choice.base))
  ) {
    return;
  }
  const cloud = choice.cloud;
  const generation = accountGeneration;
  const userId = currentUser.id;
  const active = () => stillCurrent(generation, userId);
  setSyncChoiceBusy(true);
  let finished = false;
  try {
    if (action === 'cloud') {
      if (choice.kind === 'foreign' && (!cloud.data || cloud.version === 0)) {
        const empty = validateBackup(createEmptyState(), { now: new Date() });
        if (!empty.ok) throw new Error(empty.error || '无法创建空白账号数据。');
        suppressSync = true;
        try {
          hooks.replaceLocalState(empty.data);
        } finally {
          suppressSync = false;
        }
        localRevision = 0;
        pendingSyncChoice = null;
        syncPaused = false;
        syncState = 'synced';
        updateMeta({
          userId,
          version: 0,
          lastSyncAt: new Date().toISOString(),
          dirty: false,
        });
        saveBase(empty.data);
        closeDialog($('#sync-choice-dialog'));
        finished = true;
        hooks.toast('已使用当前账号的空白数据，本机遗留数据已清除。', 'success');
      } else {
        applyCloudSnapshot(cloud, { closeChoice: true });
        finished = true;
        pendingSyncChoice = null;
        hooks.toast('已使用云端数据，并同步到本机。', 'success');
      }
    } else {
      const local = hooks.getLocalState();
      const merged = action === 'merge' ? mergeAccountStates(local, cloud.data, choice.base || null) : local;
      if (action === 'merge') {
        const validated = validateBackup(merged, { now: new Date() });
        if (!validated.ok) throw new Error(validated.error || '合并后的数据格式无效。');
        suppressSync = true;
        try {
          hooks.replaceLocalState(validated.data);
        } finally {
          suppressSync = false;
        }
        localRevision = 0;
        updateMeta({
          userId: currentUser.id,
          version: Number.isInteger(cloud.version) ? cloud.version : 0,
          lastSyncAt: meta && meta.lastSyncAt ? meta.lastSyncAt : null,
          dirty: true,
        });
      }
      const result = await uploadSnapshot(merged, Number.isInteger(cloud.version) ? cloud.version : 0);
      if (!active()) return;
      saveBase(merged);
      pendingSyncChoice = null;
      syncPaused = false;
      syncState = 'synced';
      localRevision = 0;
      updateMeta({
        userId: currentUser.id,
        version: Number.isInteger(result.version) ? result.version : (cloud.version || 0) + 1,
        lastSyncAt: result.updatedAt || new Date().toISOString(),
        dirty: false,
      });
      closeDialog($('#sync-choice-dialog'));
      finished = true;
      hooks.toast(action === 'merge' ? '已合并双方数据并同步到云端。' : '已使用本机数据并同步到云端。', 'success');
    }
  } catch (error) {
    if (!active()) return;
    if (error.code === 'SYNC_CONFLICT') {
      pendingSyncChoice = null;
      setSyncChoiceBusy(false);
      syncChoiceBusy = false;
      await handleSyncConflict(error);
      return;
    }
    if (error.code === 'UNAUTHENTICATED') {
      pendingSyncChoice = null;
      return;
    }
    hooks.toast(`同步失败：${error.message || '请稍后重试'}`, 'error');
    if (action === 'merge') {
      syncState = 'error';
      syncPaused = true;
      updateAccountUI();
    }
  } finally {
    if (active()) {
      setSyncChoiceBusy(false);
      if (finished) updateAccountUI();
      else if (pendingSyncChoice) setSyncChoiceBusy(false);
    }
  }
}

async function cancelSyncChoice() {
  if (syncChoiceBusy || !pendingSyncChoice) return;
  const choice = pendingSyncChoice;
  pendingSyncChoice = null;
  closeDialog($('#sync-choice-dialog'));
  if (choice.kind === 'login' || choice.kind === 'restore' || choice.kind === 'foreign') {
    await performLogoutWithMessage('已取消数据同步并退出登录。', 'info');
    return;
  }
  syncPaused = true;
  syncState = 'conflict';
  updateAccountUI();
  hooks.toast('已暂缓同步。本地修改会保留，可在账号中心点击「立即同步」重新处理。', 'info');
}

async function onSyncNow() {
  if (!currentUser) return;
  const generation = accountGeneration;
  const userId = currentUser.id;
  const active = () => stillCurrent(generation, userId);
  if (syncing) {
    hooks.toast('正在同步中，请稍候…', 'info');
    return;
  }
  hooks.flushLocalChanges?.();
  syncPaused = false;
  if (!isMetaForCurrentUser()) {
    await resolveAfterLogin();
    return;
  }
  if (meta.dirty) {
    const ok = await pushLocalData({ manual: true });
    if (ok) hooks.toast('已同步最新修改。', 'success');
    return;
  }
  syncing = true;
  syncState = 'syncing';
  updateAccountUI();
  try {
    const revisionAtStart = localRevision;
    const cloud = await apiRequest('/api/account/data');
    if (!active() || !isMetaForCurrentUser()) return;
    hooks.flushLocalChanges?.();
    if (localRevision !== revisionAtStart) {
      updateMeta({ ...meta, dirty: true });
      syncing = false;
      await pushLocalData({ manual: true });
      return;
    }
    if (cloud.version > meta.version) {
      applyCloudSnapshot(cloud, { successMessage: '已获取云端最新数据。' });
      return;
    }
    if (cloud.version === 0 && meta.version > 0) {
      updateMeta({ ...meta, dirty: true });
      syncing = false;
      await pushLocalData({ manual: true });
      return;
    }
    if (cloud.version < meta.version) {
      updateMeta({ ...meta, dirty: true });
      syncing = false;
      await pushLocalData({ manual: true });
      return;
    }
    syncState = 'synced';
    hooks.toast('当前已是最新数据。', 'info');
  } catch (error) {
    if (!active()) return;
    if (error.code !== 'UNAUTHENTICATED') {
      syncState = 'error';
      hooks.toast(`同步失败：${error.message || '请稍后重试'}`, 'error');
    }
  } finally {
    if (active()) {
      syncing = false;
      updateAccountUI();
    }
  }
}

function flushPendingSync() {
  if (!currentUser || !isMetaForCurrentUser() || !meta.dirty || syncPaused || syncing || pendingSyncChoice) return;
  hooks.flushLocalChanges?.();
  const revision = localRevision;
  const generation = accountGeneration;
  const userId = currentUser.id;
  uploadSnapshot(hooks.getLocalState(), meta.version, true)
    .then((result) => {
      if (!stillCurrent(generation, userId) || localRevision !== revision) return;
      meta = {
        userId: currentUser.id,
        version: Number.isInteger(result.version) ? result.version : meta.version + 1,
        lastSyncAt: result.updatedAt || new Date().toISOString(),
        dirty: false,
      };
      saveMeta();
    })
    .catch(() => {
      // 页面关闭时的最后一次同步失败会保留 dirty 标记，下次打开会重试。
    });
}

/* ------------------------------------------------------------------ */
/* 事件绑定与入口                                                      */
/* ------------------------------------------------------------------ */

function bindEvents() {
  $('#account-toggle')?.addEventListener('click', () => {
    if (currentUser) openAccountCenter();
    else openAuth('login');
  });

  $('#settings-account-open')?.addEventListener('click', () => {
    closeDialog($('#settings-dialog'));
    if (currentUser) openAccountCenter();
    else openAuth('login');
  });

  $all('[data-account-close]').forEach((button) => {
    button.addEventListener('click', () => closeDialog(button.closest('dialog')));
  });

  $all('[data-auth-switch]').forEach((button) => {
    button.addEventListener('click', () => {
      const target = button.dataset.authSwitch;
      if (target === 'forgot') {
        const loginEmail = $('#login-email')?.value.trim();
        if (loginEmail && $('#forgot-email')) $('#forgot-email').value = loginEmail;
      }
      if (target === 'login') {
        const fromEmail = $('#forgot-email')?.value.trim() || authPendingEmail;
        if (fromEmail && $('#login-email')) $('#login-email').value = fromEmail;
      }
      openAuth(target, { message: '', kind: '' });
    });
  });

  $all('[data-password-toggle]').forEach((button) => {
    button.addEventListener('click', () => {
      const input = document.getElementById(button.dataset.passwordToggle);
      if (!input) return;
      const show = input.type === 'password';
      input.type = show ? 'text' : 'password';
      button.textContent = show ? '隐藏' : '显示';
      button.setAttribute('aria-label', show ? '隐藏密码' : '显示密码');
    });
  });

  $('#login-form')?.addEventListener('submit', onSubmitLogin);
  $('#register-form')?.addEventListener('submit', onSubmitRegister);
  $('#forgot-form')?.addEventListener('submit', onSubmitForgot);
  $('#reset-form')?.addEventListener('submit', onSubmitReset);
  $('#profile-form')?.addEventListener('submit', onSubmitProfile);
  $('#change-password-form')?.addEventListener('submit', onChangePassword);
  $('#delete-account-form')?.addEventListener('submit', onDeleteAccount);
  $('#avatar-upload-btn')?.addEventListener('click', () => $('#avatar-file')?.click());
  $('#avatar-file')?.addEventListener('change', (event) => {
    const file = event.target.files && event.target.files[0];
    if (file) handleAvatarFile(file);
  });
  $('#avatar-reset-btn')?.addEventListener('click', onResetCustomAvatar);

  $('#resend-verification')?.addEventListener('click', onResendVerification);

  $('#account-logout')?.addEventListener('click', onLogout);
  $('#revoke-others')?.addEventListener('click', () => onRevokeOthers($('#revoke-others')));
  $('#export-account-data')?.addEventListener('click', () => onExportAccountData($('#export-account-data')));
  $('#sync-now')?.addEventListener('click', onSyncNow);
  $('#sessions-list')?.addEventListener('click', (event) => {
    const button = event.target.closest('[data-session-revoke]');
    if (button) onRevokeSession(button.dataset.sessionRevoke, button);
  });

  $('#sync-merge')?.addEventListener('click', () => resolveSyncChoice('merge'));
  $('#sync-use-cloud')?.addEventListener('click', () => resolveSyncChoice('cloud'));
  $('#sync-use-local')?.addEventListener('click', () => resolveSyncChoice('local'));
  $('#sync-cancel')?.addEventListener('click', cancelSyncChoice);

  const authDialog = $('#auth-dialog');
  if (authDialog) {
    authDialog.addEventListener('close', () => {
      clearAuthSensitiveState();
    });
  }
  const accountDialog = $('#account-dialog');
  if (accountDialog) {
    accountDialog.addEventListener('close', () => {
      showAccountMessage('', '');
      $('#delete-account-form')?.reset();
    });
  }
  const syncDialog = $('#sync-choice-dialog');
  if (syncDialog) {
    syncDialog.addEventListener('cancel', (event) => {
      event.preventDefault();
    });
    syncDialog.addEventListener('click', (event) => {
      if (event.target === syncDialog) event.preventDefault();
    });
  }

  $all('#account-dialog [data-account-tab]').forEach((tab) => {
    tab.addEventListener('click', () => setAccountTab(tab.dataset.accountTab));
    tab.addEventListener('keydown', (event) => {
      const keys = ['ArrowLeft', 'ArrowRight', 'Home', 'End'];
      if (!keys.includes(event.key)) return;
      event.preventDefault();
      const tabs = $all('#account-dialog [data-account-tab]');
      const currentIndex = tabs.indexOf(tab);
      let nextIndex = currentIndex;
      if (event.key === 'ArrowLeft') nextIndex = (currentIndex - 1 + tabs.length) % tabs.length;
      if (event.key === 'ArrowRight') nextIndex = (currentIndex + 1) % tabs.length;
      if (event.key === 'Home') nextIndex = 0;
      if (event.key === 'End') nextIndex = tabs.length - 1;
      tabs[nextIndex].focus();
      setAccountTab(tabs[nextIndex].dataset.accountTab);
    });
  });

  window.addEventListener('pagehide', flushPendingSync);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') flushPendingSync();
  });
}

async function restoreSession() {
  try {
    const result = await apiRequest('/api/auth/me');
    if (result.authenticated && result.user) {
      accountGeneration += 1;
      currentUser = result.user;
      updateAccountUI();
      await resolveAfterLogin();
    } else {
      currentUser = null;
      updateAccountUI();
    }
  } catch {
    // 账号服务不可用或离线时不阻断本地使用；顶部仍保留登录入口。
    updateAccountUI();
  }
}

export function initAccount(accountHooks) {
  hooks = accountHooks;
  meta = loadMeta();
  bindEvents();
  updateAccountUI();
  initialized = true;
  handleIncomingUrlTokens();
  restoreSession();
  return {
    notifyLocalChange,
    flushPendingSync,
    openAuth,
    openAccountCenter,
    getCurrentUser: () => currentUser,
  };
}
