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
    domain: 'bing.com',
    mark: 'B',
    endpoint: 'https://www.bing.com/search',
    queryParam: 'q',
  }),
  Object.freeze({
    id: 'baidu',
    label: '百度',
    domain: 'baidu.com',
    mark: '百',
    endpoint: 'https://www.baidu.com/s',
    queryParam: 'wd',
  }),
  Object.freeze({
    id: 'google',
    label: 'Google',
    domain: 'google.com',
    mark: 'G',
    endpoint: 'https://www.google.com/search',
    queryParam: 'q',
  }),
]);

let draftQuery = '';
let disposeEngineDropdown = null;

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
  if (disposeEngineDropdown) {
    disposeEngineDropdown();
    disposeEngineDropdown = null;
  }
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
  input.value = draftQuery;

  const engineWrap = element('div', 'home-engine-wrap');
  let selectedEngine = normalizeSearchEngineId(loadSearchEngineId());
  let activeOptionId = selectedEngine;
  const engineLabel = element(
    'span',
    'home-engine-label',
    SEARCH_ENGINES.find((item) => item.id === selectedEngine).label
  );
  const engineTrigger = element('button', 'home-engine-trigger');
  engineTrigger.type = 'button';
  engineTrigger.id = 'home-search-engine';
  engineTrigger.setAttribute('aria-haspopup', 'listbox');
  engineTrigger.setAttribute('aria-expanded', 'false');
  engineTrigger.setAttribute('aria-controls', 'home-engine-menu');
  engineTrigger.setAttribute('aria-label', `搜索引擎：${engineLabel.textContent}`);
  engineTrigger.setAttribute('title', '选择搜索引擎');
  engineTrigger.appendChild(engineLabel);

  const engineMenu = element('ul', 'home-engine-menu');
  engineMenu.id = 'home-engine-menu';
  engineMenu.setAttribute('role', 'listbox');
  engineMenu.setAttribute('aria-label', '选择搜索引擎');
  engineMenu.hidden = true;
  const engineOptions = new Map();
  for (const engine of SEARCH_ENGINES) {
    const option = element('li', 'home-engine-option');
    option.id = `home-engine-option-${engine.id}`;
    option.dataset.engine = engine.id;
    option.setAttribute('role', 'option');
    option.setAttribute('aria-selected', engine.id === selectedEngine ? 'true' : 'false');
    option.tabIndex = -1;
    const mark = element('span', 'home-engine-option-mark', engine.mark);
    mark.setAttribute('aria-hidden', 'true');
    const copy = element('span', 'home-engine-option-copy');
    copy.append(
      element('span', 'home-engine-option-label', engine.label),
      element('span', 'home-engine-option-domain', engine.domain)
    );
    option.append(mark, copy, icon('#i-check', 'icon home-engine-check'));
    option.addEventListener('click', () => selectEngine(engine.id));
    option.addEventListener('focus', () => {
      activeOptionId = engine.id;
    });
    engineOptions.set(engine.id, option);
    engineMenu.appendChild(option);
  }
  engineWrap.append(engineTrigger, icon('#i-chevron-down', 'icon home-engine-caret'), engineMenu);

  const isMenuOpen = () => !engineMenu.hidden;

  function syncSelectedEngine() {
    const engine = SEARCH_ENGINES.find((item) => item.id === selectedEngine);
    engineLabel.textContent = engine.label;
    engineTrigger.setAttribute('aria-label', `搜索引擎：${engine.label}`);
    for (const [id, option] of engineOptions) {
      option.setAttribute('aria-selected', id === selectedEngine ? 'true' : 'false');
    }
  }

  function focusOption(id) {
    const option = engineOptions.get(id) || engineOptions.get(selectedEngine);
    if (!option) return;
    activeOptionId = option.dataset.engine;
    option.focus({ preventScroll: true });
  }

  function openMenu() {
    if (isMenuOpen()) return;
    activeOptionId = selectedEngine;
    engineMenu.hidden = false;
    engineWrap.classList.add('is-open');
    engineTrigger.setAttribute('aria-expanded', 'true');
    window.requestAnimationFrame(() => focusOption(activeOptionId));
  }

  function closeMenu(returnFocus = false) {
    if (!isMenuOpen()) return;
    engineMenu.hidden = true;
    engineWrap.classList.remove('is-open');
    engineTrigger.setAttribute('aria-expanded', 'false');
    if (returnFocus) engineTrigger.focus({ preventScroll: true });
  }

  function selectEngine(id) {
    selectedEngine = saveSearchEngineId(id);
    syncSelectedEngine();
    closeMenu(true);
  }

  engineTrigger.addEventListener('click', () => {
    if (isMenuOpen()) closeMenu(true);
    else openMenu();
  });
  engineTrigger.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && isMenuOpen()) {
      event.preventDefault();
      closeMenu(true);
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      openMenu();
    }
  });
  engineMenu.addEventListener('keydown', (event) => {
    const list = [...engineOptions.values()];
    const currentIndex = list.indexOf(document.activeElement);
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const delta = event.key === 'ArrowDown' ? 1 : -1;
      const next = (Math.max(currentIndex, 0) + delta + list.length) % list.length;
      focusOption(list[next].dataset.engine);
    } else if (event.key === 'Home' || event.key === 'End') {
      event.preventDefault();
      focusOption(event.key === 'Home' ? list[0].dataset.engine : list[list.length - 1].dataset.engine);
    } else if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      selectEngine(activeOptionId);
    } else if (event.key === 'Escape') {
      event.preventDefault();
      closeMenu(true);
    } else if (event.key === 'Tab') {
      closeMenu(false);
    }
  });

  const onDocumentPointerDown = (event) => {
    if (!engineWrap.isConnected) {
      disposeEngineDropdown?.();
      return;
    }
    if (!engineWrap.contains(event.target)) closeMenu(false);
  };
  document.addEventListener('pointerdown', onDocumentPointerDown);
  const cleanupEngineDropdown = () => {
    document.removeEventListener('pointerdown', onDocumentPointerDown);
    if (disposeEngineDropdown === cleanupEngineDropdown) disposeEngineDropdown = null;
  };
  disposeEngineDropdown = cleanupEngineDropdown;
  syncSelectedEngine();

  const submit = element('button', 'home-search-button');
  submit.type = 'submit';
  submit.setAttribute('aria-label', '搜索');
  submit.appendChild(icon('#i-arrow-right', 'icon'));
  submit.appendChild(element('span', '', '搜索'));
  shell.append(input, engineWrap, submit);

  form.appendChild(shell);

  input.addEventListener('input', () => {
    draftQuery = input.value;
  });
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const url = buildSearchUrl(input.value, selectedEngine);
    if (!url) {
      input.focus();
      return;
    }
    draftQuery = input.value;
    saveSearchEngineId(selectedEngine);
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
