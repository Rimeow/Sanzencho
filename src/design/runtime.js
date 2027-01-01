/**
 * Sanzencho Design Runtime · 1.0.0
 * 由参禅町页面设计工坊生成到 sanzencho/src/design/runtime.js。
 *
 * 设计补丁在真实 Sanzencho 运行时上重放：
 *   · 既有元素：按稳定选择器全局应用文本 / 字段 / 图标 / 内联样式补丁
 *   · 新增元素：按场景（视图 + 弹窗/浮层）条件挂载
 *   · 主题令牌：全局应用，后出现的值覆盖先出现的值
 * 运行时监听 DOM 变化并自动重放，因此视图切换、列表刷新、弹窗打开后仍然生效。
 */
(() => {
  'use strict';

  const VERSION = '1.0.0';
  const SCHEMA = 'sanzencho.design/v1';
  const params = new URLSearchParams(location.search);
  if (params.get('sanzencho-design') === 'off') return;
  if (window.__SANZENCHO_DESIGN_RUNTIME__) return;
  window.__SANZENCHO_DESIGN_RUNTIME__ = true;

  const state = {
    spec: null,
    merged: null,
    revision: null,
    observer: null,
    rootObserver: null,
    applying: false,
    scheduled: false,
    pendingAgain: false,
    freeNodes: new Map(),
    tokenBaseline: new Map(),
    appliedTokens: new Set(),
    lastAppliedAt: null,
    lastActiveScenes: [],
    applyCount: 0,
  };

  function currentView() {
    const active = document.querySelector('#module-nav .nav-item.is-active[data-view]');
    if (active) return active.getAttribute('data-view');
    const map = [
      ['home-view', 'home'],
      ['today-view', 'today'],
      ['calendar-view', 'calendar'],
      ['tasks-view', 'tasks'],
      ['notes-view', 'notes'],
      ['admin-view', 'admin'],
    ];
    for (const [cls, id] of map) {
      if (document.querySelector(`#view-root .${cls}`)) return id;
    }
    return null;
  }

  function isOverlayActive(overlay) {
    if (!overlay || !overlay.selector) return false;
    const el = resolve(overlay.selector);
    if (!el) return false;
    if (el.tagName === 'DIALOG') {
      if (!el.hasAttribute('open')) return false;
    } else {
      if (el.hidden) return false;
      const style = getComputedStyle(el);
      if (style.display === 'none' || style.visibility === 'hidden') return false;
      if (el.getClientRects().length === 0) return false;
    }
    if (overlay.subSelector) {
      const sub = resolve(overlay.subSelector);
      if (!sub || sub.hidden) return false;
      const style = getComputedStyle(sub);
      if (style.display === 'none' || style.visibility === 'hidden' || sub.getClientRects().length === 0) return false;
    }
    return true;
  }

  function isSceneActive(scene) {
    const sceneState = scene.state || {};
    if (sceneState.view && sceneState.view !== currentView()) return false;
    if (sceneState.overlay) return isOverlayActive(sceneState.overlay);
    return true;
  }

  function resolve(selector) {
    if (!selector) return null;
    try {
      return document.querySelector(selector);
    } catch {
      return null;
    }
  }

  function isEditingElement(el) {
    const active = document.activeElement;
    if (!active) return false;
    if (active !== el && !el.contains(active)) return false;
    const tag = el.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
    return Boolean(el.isContentEditable || el.closest('[contenteditable="true"]'));
  }

  function rebuildMerged(spec) {
    const texts = new Map();
    const fields = new Map();
    const icons = new Map();
    const styles = new Map();
    const freeNodes = [];
    for (const scene of spec.scenes || []) {
      for (const patch of scene.patches || []) {
        if (patch.type === 'text') {
          texts.set(patch.selector, patch.text);
        } else if (patch.type === 'field') {
          const current = fields.get(patch.selector) || { selector: patch.selector };
          if (typeof patch.placeholder === 'string') current.placeholder = patch.placeholder;
          if (typeof patch.value === 'string') current.value = patch.value;
          fields.set(patch.selector, current);
        } else if (patch.type === 'icon') {
          const current = icons.get(patch.selector) || { selector: patch.selector };
          if (typeof patch.href === 'string' && patch.href) current.href = patch.href;
          if (patch.strokeWidth !== undefined) current.strokeWidth = String(patch.strokeWidth);
          icons.set(patch.selector, current);
        } else if (patch.type === 'style') {
          const current = styles.get(patch.selector) || { selector: patch.selector, set: new Map(), remove: new Set() };
          const incoming = patch.styles && typeof patch.styles === 'object' ? patch.styles : {};
          for (const [name, value] of Object.entries(incoming)) {
            current.set.set(name, value);
            current.remove.delete(name);
          }
          for (const name of Array.isArray(patch.remove) ? patch.remove : []) {
            current.remove.add(name);
            current.set.delete(name);
          }
          styles.set(patch.selector, current);
        }
      }
      for (const node of scene.freeNodes || []) {
        freeNodes.push({ ...node, sceneId: scene.id });
      }
    }
    return { texts, fields, icons, styles, freeNodes };
  }

  function applyTokens() {
    const next = state.spec.tokens && typeof state.spec.tokens === 'object' ? state.spec.tokens : {};
    const root = document.documentElement;
    for (const name of [...state.appliedTokens]) {
      if (Object.prototype.hasOwnProperty.call(next, name)) continue;
      const baseline = state.tokenBaseline.get(name);
      if (baseline && baseline.value) root.style.setProperty(name, baseline.value, baseline.priority || '');
      else root.style.removeProperty(name);
      state.tokenBaseline.delete(name);
      state.appliedTokens.delete(name);
    }
    for (const [name, value] of Object.entries(next)) {
      if (!state.appliedTokens.has(name)) {
        state.tokenBaseline.set(name, {
          value: root.style.getPropertyValue(name),
          priority: root.style.getPropertyPriority(name),
        });
      }
      if (value === null || value === '') root.style.removeProperty(name);
      else root.style.setProperty(name, String(value));
      state.appliedTokens.add(name);
    }
  }

  function applyTextPatches(merged) {
    for (const [selector, text] of merged.texts) {
      const el = resolve(selector);
      if (!el || isEditingElement(el)) continue;
      if (el.textContent !== text) {
        el.textContent = text;
        if (text.includes('\n')) el.style.whiteSpace = 'pre-wrap';
      }
    }
  }

  function applyFieldPatches(merged) {
    for (const [selector, patch] of merged.fields) {
      const el = resolve(selector);
      if (!el) continue;
      if (typeof patch.placeholder === 'string') {
        if (patch.placeholder) {
          if (el.getAttribute('placeholder') !== patch.placeholder) el.setAttribute('placeholder', patch.placeholder);
        } else if (el.hasAttribute('placeholder')) {
          el.removeAttribute('placeholder');
        }
      }
      if (typeof patch.value === 'string' && document.activeElement !== el) {
        if (el.tagName === 'SELECT') {
          if ([...el.options].some((option) => option.value === patch.value)) {
            if (el.value !== patch.value) el.value = patch.value;
          }
        } else if (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA') {
          if (el.value !== patch.value) el.value = patch.value;
        }
      }
    }
  }

  function applyIconPatches(merged) {
    for (const [selector, patch] of merged.icons) {
      const el = resolve(selector);
      if (!el) continue;
      let use = el.querySelector('use');
      if (!use && patch.href) {
        use = document.createElementNS('http://www.w3.org/2000/svg', 'use');
        el.appendChild(use);
      }
      if (use && patch.href) {
        if (use.getAttribute('href') !== patch.href) use.setAttribute('href', patch.href);
        try {
          if (use.hasAttributeNS('http://www.w3.org/1999/xlink', 'href')) use.removeAttributeNS('http://www.w3.org/1999/xlink', 'href');
        } catch {
          /* ignore */
        }
      }
      if (patch.strokeWidth) {
        for (const shape of el.querySelectorAll('path, circle, rect, line, polyline, polygon, ellipse')) {
          if (shape.getAttribute('stroke') === 'none') continue;
          shape.style.strokeWidth = patch.strokeWidth;
        }
      }
    }
  }

  function applyStylePatches(merged) {
    for (const [, patch] of merged.styles) {
      const el = resolve(patch.selector);
      if (!el) continue;
      for (const name of patch.remove) {
        if (el.style.getPropertyValue(name)) el.style.removeProperty(name);
      }
      for (const [name, value] of patch.set) {
        if (el.style.getPropertyValue(name) !== value) el.style.setProperty(name, value);
      }
    }
  }

  function findAnchor(freeNode) {
    const anchor = freeNode.anchor || { type: 'body' };
    if (!anchor.selector || anchor.type === 'body') return document.body;
    return resolve(anchor.selector);
  }

  function createFreeNode(freeNode) {
    const template = document.createElement('template');
    template.innerHTML = String(freeNode.html || '').trim();
    const node = template.content.firstElementChild;
    if (!node) return null;
    node.setAttribute('data-sanzencho-design-node', freeNode.id);
    if (freeNode.placement === 'viewport') node.style.position = 'fixed';
    return node;
  }

  function applyFreeNodes(merged, activeSceneIds) {
    const wanted = new Map(merged.freeNodes.map((node) => [node.id, node]));
    for (const [id, record] of [...state.freeNodes]) {
      if (!wanted.has(id)) {
        record.node.remove();
        state.freeNodes.delete(id);
      }
    }
    for (const [id, definition] of wanted) {
      const active = activeSceneIds.has(definition.sceneId);
      const existing = state.freeNodes.get(id);
      if (!active) {
        if (existing) {
          existing.node.remove();
          state.freeNodes.delete(id);
        }
        continue;
      }
      const anchor = findAnchor(definition);
      if (!anchor) continue;
      let record = existing;
      if (!record) {
        const node = createFreeNode(definition);
        if (!node) continue;
        record = { node };
        state.freeNodes.set(id, record);
      }
      if (record.node.parentElement !== anchor) anchor.appendChild(record.node);
      if (definition.placement === 'viewport') {
        if (record.node.style.position !== 'fixed') record.node.style.position = 'fixed';
      }
    }
  }

  function observeDom() {
    if (state.observer) state.observer.disconnect();
    if (state.rootObserver) state.rootObserver.disconnect();
    if (!document.body) return;
    state.observer = new MutationObserver(() => scheduleApply());
    state.observer.observe(document.body, {
      childList: true,
      subtree: true,
      characterData: true,
      attributes: true,
      attributeFilter: ['class', 'hidden', 'open', 'aria-expanded', 'aria-current'],
    });
    state.rootObserver = new MutationObserver(() => scheduleApply());
    state.rootObserver.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['style', 'data-theme', 'class'],
    });
  }

  function applyAll(reason = 'manual') {
    if (!state.spec || !document.body) return;
    if (state.applying) {
      state.pendingAgain = true;
      return;
    }
    state.applying = true;
    if (state.observer) state.observer.disconnect();
    if (state.rootObserver) state.rootObserver.disconnect();
    try {
      if (!state.merged) state.merged = rebuildMerged(state.spec);
      const activeSceneIds = new Set(
        (state.spec.scenes || []).filter((scene) => (scene.freeNodes || []).length > 0 && isSceneActive(scene)).map((scene) => scene.id)
      );
      applyTokens();
      applyTextPatches(state.merged);
      applyFieldPatches(state.merged);
      applyIconPatches(state.merged);
      applyStylePatches(state.merged);
      applyFreeNodes(state.merged, activeSceneIds);
      state.lastActiveScenes = [...activeSceneIds];
      state.lastAppliedAt = new Date().toISOString();
      state.applyCount += 1;
      document.dispatchEvent(new CustomEvent('sanzencho:design-applied', {
        detail: {
          revision: state.revision,
          reason,
          activeScenes: state.lastActiveScenes,
          applyCount: state.applyCount,
        },
      }));
    } catch (error) {
      console.error('[SanzenchoDesign] 应用设计补丁失败', error);
    } finally {
      if (state.observer) {
        state.observer.takeRecords();
        state.observer.observe(document.body, {
          childList: true,
          subtree: true,
          characterData: true,
          attributes: true,
          attributeFilter: ['class', 'hidden', 'open', 'aria-expanded', 'aria-current'],
        });
      }
      if (state.rootObserver) {
        state.rootObserver.takeRecords();
        state.rootObserver.observe(document.documentElement, {
          attributes: true,
          attributeFilter: ['style', 'data-theme', 'class'],
        });
      }
      state.applying = false;
      if (state.pendingAgain) {
        state.pendingAgain = false;
        scheduleApply('pending');
      }
    }
  }

  function scheduleApply(reason = 'mutation') {
    if (state.scheduled) return;
    state.scheduled = true;
    const run = () => {
      state.scheduled = false;
      applyAll(reason);
    };
    if (typeof requestAnimationFrame === 'function') requestAnimationFrame(run);
    else setTimeout(run, 16);
  }

  function setSpec(spec, reason = 'manual') {
    if (!spec || spec.schema !== SCHEMA || !Array.isArray(spec.scenes)) {
      throw new Error('无效的 sanzencho.design/v1 设计文档');
    }
    state.spec = spec;
    state.revision = spec.revision || null;
    state.merged = rebuildMerged(spec);
    applyAll(reason);
    return true;
  }

  async function loadSpec() {
    try {
      const response = await fetch(new URL('./design.json', import.meta.url), { cache: 'no-store' });
      if (!response.ok) return;
      const spec = await response.json();
      if (!spec || spec.schema !== SCHEMA) return;
      setSpec(spec, 'load');
      if (!state.observer) observeDom();
      document.dispatchEvent(new CustomEvent('sanzencho:design-ready', { detail: { revision: state.revision, version: VERSION } }));
    } catch (error) {
      console.warn('[SanzenchoDesign] 读取 design.json 失败，设计覆盖未启用。', error);
    }
  }

  window.SanzenchoDesign = {
    version: VERSION,
    schema: SCHEMA,
    getSpec: () => state.spec,
    getRevision: () => state.revision,
    getStatus: () => ({
      version: VERSION,
      revision: state.revision,
      loadedAt: state.lastAppliedAt,
      applyCount: state.applyCount,
      activeScenes: [...state.lastActiveScenes],
      freeNodeCount: state.freeNodes.size,
      patchCount: state.merged
        ? state.merged.texts.size + state.merged.fields.size + state.merged.icons.size + state.merged.styles.size
        : 0,
      currentView: currentView(),
    }),
    apply: (spec) => setSpec(spec, 'api'),
    refresh: () => applyAll('api-refresh'),
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', loadSpec, { once: true });
  } else {
    loadSpec();
  }
})();
