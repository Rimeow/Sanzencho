/**
 * 参禅町 Sanzencho · 账号模块的 DOM 基础工具
 * 仅包含无业务状态的元素创建、头像绘制与时间格式化函数。
 */
const SVG_NS = 'http://www.w3.org/2000/svg';
const AVATAR_ICONS = Object.freeze({
  leaf: '#i-leaf',
  sun: '#i-sun',
  moon: '#i-moon',
  shield: '#i-shield',
});

export function setText(el, text) {
  if (el) el.textContent = text;
}

export function createIcon(iconId) {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('class', 'icon');
  svg.setAttribute('aria-hidden', 'true');
  const use = document.createElementNS(SVG_NS, 'use');
  use.setAttribute('href', iconId);
  svg.appendChild(use);
  return svg;
}

export function createElement(tag, className, text) {
  const el = document.createElement(tag);
  if (className) el.className = className;
  if (text !== undefined) el.textContent = text;
  return el;
}

export function initialFor(displayName) {
  const chars = [...String(displayName || '').trim()];
  return (chars[0] || '日').toUpperCase();
}

export function paintAvatar(el, user) {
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

export function formatDateTime(iso) {
  const date = iso ? new Date(iso) : null;
  if (!date || Number.isNaN(date.getTime())) return '未知时间';
  const pad = (value) => String(value).padStart(2, '0');
  return `${date.getMonth() + 1}月${date.getDate()}日 ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}
