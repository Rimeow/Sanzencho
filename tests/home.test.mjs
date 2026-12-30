import test from 'node:test';
import assert from 'node:assert/strict';

import {
  DEFAULT_HOME_SHORTCUTS,
  DEFAULT_SEARCH_ENGINE_ID,
  HOME_ENGINE_STORAGE_KEY,
  SEARCH_ENGINES,
  buildSearchUrl,
  loadSearchEngineId,
  normalizeSearchEngineId,
  saveSearchEngineId,
} from '../src/home.js';

test('主页搜索引擎配置：默认必应、支持必应 / 百度 / Google，空查询不跳转', () => {
  assert.equal(DEFAULT_SEARCH_ENGINE_ID, 'bing');
  assert.equal(SEARCH_ENGINES.length, 3);
  assert.equal(new Set(SEARCH_ENGINES.map((engine) => engine.id)).size, 3);
  for (const engine of SEARCH_ENGINES) {
    assert.match(engine.endpoint, /^https:\/\//);
    assert.match(engine.queryParam, /^(q|wd)$/);
  }
  assert.equal(buildSearchUrl(''), null);
  assert.equal(buildSearchUrl('   \n\t'), null);

  const defaultUrl = new URL(buildSearchUrl('参禅町 Sanzencho'));
  assert.equal(defaultUrl.origin, 'https://www.bing.com');
  assert.equal(defaultUrl.pathname, '/search');
  assert.equal(defaultUrl.searchParams.get('q'), '参禅町 Sanzencho');

  const baiduUrl = new URL(buildSearchUrl('日程 & 待办', 'baidu'));
  assert.equal(baiduUrl.origin, 'https://www.baidu.com');
  assert.equal(baiduUrl.searchParams.get('wd'), '日程 & 待办');
  assert.equal(baiduUrl.searchParams.has('q'), false);

  const googleUrl = new URL(buildSearchUrl('notes', 'google'));
  assert.equal(googleUrl.origin, 'https://www.google.com');
  assert.equal(googleUrl.searchParams.get('q'), 'notes');

  // 查询内容只作为查询参数值传递，不能改变目标域名或注入额外参数。
  const tricky = buildSearchUrl('https://evil.example/?q=x&a=<script>', 'bing');
  const trickyUrl = new URL(tricky);
  assert.equal(trickyUrl.origin, 'https://www.bing.com');
  assert.equal(trickyUrl.searchParams.get('q'), 'https://evil.example/?q=x&a=<script>');
  assert.equal(trickyUrl.searchParams.has('a'), false);
  assert.equal(tricky.includes('<script>'), false);
});

test('主页搜索引擎偏好独立持久化；非法值、未知 ID 和存储异常回退到默认值', () => {
  const values = new Map();
  const storage = {
    getItem(key) {
      return values.has(key) ? values.get(key) : null;
    },
    setItem(key, value) {
      values.set(key, String(value));
    },
  };

  assert.equal(loadSearchEngineId(storage), 'bing');
  assert.equal(saveSearchEngineId('google', storage), 'google');
  assert.equal(values.get(HOME_ENGINE_STORAGE_KEY), 'google');
  assert.equal(loadSearchEngineId(storage), 'google');

  assert.equal(normalizeSearchEngineId('not-an-engine'), 'bing');
  values.set(HOME_ENGINE_STORAGE_KEY, 'unknown');
  assert.equal(loadSearchEngineId(storage), 'bing');
  assert.equal(saveSearchEngineId('unknown', storage), 'bing');
  assert.equal(values.get(HOME_ENGINE_STORAGE_KEY), 'bing');

  const brokenStorage = {
    getItem() {
      throw new Error('storage disabled');
    },
    setItem() {
      throw new Error('storage disabled');
    },
  };
  assert.equal(loadSearchEngineId(brokenStorage), 'bing');
  assert.equal(saveSearchEngineId('baidu', brokenStorage), 'baidu');

  assert.equal(Object.isFrozen(DEFAULT_HOME_SHORTCUTS), true);
  assert.equal(DEFAULT_HOME_SHORTCUTS.length, 0);
});
