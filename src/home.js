/**
 * 参禅町 Sanzencho · 主页与网页搜索
 * 纯原生 ESM：负责大型品牌标识、搜索框、搜索引擎偏好与常用网址扩展位。
 */

const SVG_NS = 'http://www.w3.org/2000/svg';
export const HOME_ENGINE_STORAGE_KEY = 'sanzencho.home.engine.v1';
export const DEFAULT_SEARCH_ENGINE_ID = 'bing';
export const DEFAULT_HOME_SHORTCUTS = Object.freeze([]);

export const SEARCH_ENGINES = Object.freeze([
  Object.freeze({
    id: 'bing',
    label: '必应',
    endpoint: 'https://www.bing.com/search',
    queryParam: 'q',
  }),
  Object.freeze({
    id: 'baidu',
    label: '百度',
    endpoint: 'https://www.baidu.com/s',
    queryParam: 'wd',
  }),
  Object.freeze({
    id: 'google',
    label: 'Google',
    endpoint: 'https://www.google.com/search',
    queryParam: 'q',
  }),
]);

let draftQuery = '';

function icon(iconId, className = 'icon') {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('class', className);
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('focusable', 'false');
  const use = document.createElementNS(SVG_NS, 'use');
  use.setAttribute('href', iconId);
  svg.appendChild(use);
  return svg;
}

function element(tag, className, text) {
  const el = document.createElement(tag);
  if (className) el.className = className;
  if (text !== undefined) el.textContent = text;
  return el;
}

export function normalizeSearchEngineId(value) {
  return SEARCH_ENGINES.some((engine) => engine.id === value)
    ? value
    : DEFAULT_SEARCH_ENGINE_ID;
}

export function loadSearchEngineId(storage = window.localStorage) {
  try {
    return normalizeSearchEngineId(storage.getItem(HOME_ENGINE_STORAGE_KEY));
  } catch {
    return DEFAULT_SEARCH_ENGINE_ID;
  }
}

export function saveSearchEngineId(engineId, storage = window.localStorage) {
  const normalized = normalizeSearchEngineId(engineId);
  try {
    storage.setItem(HOME_ENGINE_STORAGE_KEY, normalized);
  } catch {
    // 本地存储不可用时仅放弃记忆偏好，不影响本次搜索。
  }
  return normalized;
}

/** 根据搜索词与搜索引擎生成外部搜索地址；空搜索返回 null。 */
export function buildSearchUrl(query, engineId = DEFAULT_SEARCH_ENGINE_ID) {
  const text = String(query ?? '').trim();
  if (!text) return null;
  const normalized = normalizeSearchEngineId(engineId);
  const engine = SEARCH_ENGINES.find((item) => item.id === normalized);
  const url = new URL(engine.endpoint);
  url.searchParams.set(engine.queryParam, text);
  return url.href;
}

function safeExternalUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.href : null;
  } catch {
    return null;
  }
}

function renderShortcuts(shortcuts) {
  const items = [];
  for (const shortcut of Array.isArray(shortcuts) ? shortcuts : []) {
    if (!shortcut || typeof shortcut !== 'object') continue;
    const href = safeExternalUrl(shortcut.url);
    const label = typeof shortcut.label === 'string' ? shortcut.label.trim() : '';
    if (!href || !label) continue;
    const link = element('a', 'home-shortcut');
    link.href = href;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    const labelEl = element('span', 'home-shortcut-label', label);
    link.appendChild(labelEl);
    if (typeof shortcut.description === 'string' && shortcut.description.trim()) {
      link.appendChild(element('span', 'home-shortcut-desc', shortcut.description.trim()));
    }
    items.push(link);
  }
  if (items.length === 0) return null;
  const nav = element('nav', 'home-shortcuts');
  nav.setAttribute('aria-label', '常用网址');
  nav.append(...items);
  return nav;
}

/**
 * 创建主页视图。后续可在 shortcuts 中传入 [{ label, url, description? }] 增加常用网址。
 */
export function renderHomeView(options = {}) {
  const { shortcuts = DEFAULT_HOME_SHORTCUTS } = options;
  const view = element('section', 'view home-view');
  view.dataset.homeView = '';
  view.setAttribute('aria-labelledby', 'home-title');

  const content = element('div', 'home-content');

  const brand = element('div', 'home-brand');
  const mark = element('div', 'home-mark');
  mark.setAttribute('aria-hidden', 'true');
  mark.appendChild(icon('#i-logo', 'home-mark-svg'));
  const copy = element('div', 'home-brand-copy');
  const kicker = element('p', 'home-kicker');
  kicker.setAttribute('aria-hidden', 'true');
  for (const letter of 'SANZENCHO') {
    kicker.appendChild(element('span', 'home-kicker-letter', letter));
  }
  const title = element('h1', 'home-title serif', '参禅町');
  title.id = 'home-title';
  const tagline = element('p', 'home-tagline', '静心搜索，安放今天。');
  copy.append(kicker, title, tagline);
  brand.append(mark, copy);

  const form = element('form', 'home-search');
  form.id = 'home-search-form';
  form.setAttribute('role', 'search');
  form.setAttribute('aria-label', '网页搜索');
  const shell = element('div', 'home-search-shell');
  shell.appendChild(icon('#i-search', 'icon home-search-icon'));

  const input = element('input', 'home-search-input');
  input.id = 'home-search-input';
  input.type = 'search';
  input.name = 'q';
  input.maxLength = 500;
  input.placeholder = '搜索网页…';
  input.autocomplete = 'off';
  input.autocapitalize = 'off';
  input.spellcheck = false;
  input.setAttribute('enterkeyhint', 'search');
  input.setAttribute('aria-label', '搜索网页');
  input.setAttribute('aria-describedby', 'home-search-hint');
  input.value = draftQuery;

  const engineWrap = element('div', 'home-engine-wrap');
  const engineSelect = element('select', 'home-engine');
  engineSelect.id = 'home-search-engine';
  engineSelect.setAttribute('aria-label', '搜索引擎');
  for (const engine of SEARCH_ENGINES) {
    const option = element('option', '', engine.label);
    option.value = engine.id;
    engineSelect.appendChild(option);
  }
  engineSelect.value = loadSearchEngineId();
  engineWrap.append(engineSelect, icon('#i-chevron-down', 'icon home-engine-caret'));

  const submit = element('button', 'home-search-button');
  submit.type = 'submit';
  submit.setAttribute('aria-label', '搜索');
  submit.appendChild(icon('#i-arrow-right', 'icon'));
  submit.appendChild(element('span', '', '搜索'));
  shell.append(input, engineWrap, submit);

  const hint = element('p', 'home-search-hint');
  hint.id = 'home-search-hint';
  hint.append(element('span', '', 'Enter 搜索'), element('span', 'home-hint-dot', '·'), element('span', '', '在新标签页打开'));
  form.append(shell, hint);

  input.addEventListener('input', () => {
    draftQuery = input.value;
  });
  engineSelect.addEventListener('change', () => {
    saveSearchEngineId(engineSelect.value);
  });
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const url = buildSearchUrl(input.value, engineSelect.value);
    if (!url) {
      input.focus();
      return;
    }
    draftQuery = input.value;
    saveSearchEngineId(engineSelect.value);
    const link = document.createElement('a');
    link.href = url;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    link.hidden = true;
    document.body.appendChild(link);
    link.click();
    link.remove();
  });

  const shortcutsNav = renderShortcuts(shortcuts);
  content.append(brand, form);
  if (shortcutsNav) content.appendChild(shortcutsNav);
  view.appendChild(content);
  return view;
}
