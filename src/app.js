import { BUILTIN_SCENES, VISUAL_PRESETS, DEFAULT_PARAMS, LAYER_PARAM_KEYS } from './presets.js?v=20261203c';
import { createRenderer } from './renderer.js?v=20261203c';
import { createLayerEngine, computeMapSize } from './layers.js?v=20261203c';
import { detectPreferredBackend, estimateDepthOffline } from './depthEngine.js?v=20261203c';
import {
  saveSceneDraft,
  loadSceneDraft,
  deleteSceneDraft,
  saveMeta,
  loadMeta,
} from './storage.js?v=20261203c';
import {
  buildZipBlob,
  parseZipBuffer,
  rgbaToPngBlob,
  imageToPngBlob,
  triggerDownload,
  loadImageFromBlob,
  buildSceneConfig,
} from './io.js?v=20261203c';

const $ = (id) => document.getElementById(id);

const OUTLINER_META = {
  atmosphere: { name: '天光气象', badge: '全局环境', color: '#3B82F6', paintable: false },
  depth:      { name: '深度空间', badge: '空间层',   color: '#6366F1', paintable: true },
  waterfall:  { name: '瀑布流向', badge: '动态层',   color: '#0EA5E9', paintable: true },
  lake:       { name: '湖面波纹', badge: '动态层',   color: '#06B6D4', paintable: true },
  foliage:    { name: '树叶风场', badge: '动态层',   color: '#10B981', paintable: true },
  mist:       { name: '山岚云雾', badge: '动态层',   color: '#8B5CF6', paintable: true },
  light:      { name: '暖灯光源', badge: '动态层',   color: '#F59E0B', paintable: true },
};

const LAYER_ICONS = {
  atmosphere: `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"/></svg>`,
  depth:      `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 2L2 7l10 5 10-5-10-5z"/><path d="M2 17l10 5 10-5"/><path d="M2 12l10 5 10-5"/></svg>`,
  waterfall:  `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 2v16"/><path d="M8 14l4 4 4-4"/><path d="M4 21c2.5-1.5 5.5-1.5 8 0s5.5 1.5 8 0"/></svg>`,
  lake:       `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M2 10c2.2-1.5 4.8-1.5 7 0s4.8 1.5 7 0 4-1.5 6 0"/><path d="M2 15c2.2-1.5 4.8-1.5 7 0s4.8 1.5 7 0 4-1.5 6 0"/></svg>`,
  foliage:    `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M11 20A7 7 0 0 1 9.8 6.1C15.5 5 17 4.48 19 2c1 2 2 4.18 2 8 0 5.5-4.78 10-10 10z"/><path d="M2 21c0-3 1.85-5.36 5.08-6C9.5 14.52 12 13 13 12"/></svg>`,
  mist:       `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 14h14a3 3 0 1 0-2.6-4.5A4.5 4.5 0 0 0 6.8 11H4"/><path d="M3 18h15"/><path d="M6 21h9"/></svg>`,
  light:      `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="4"/><path d="M12 2v2"/><path d="M12 20v2"/><path d="M4.93 4.93l1.41 1.41"/><path d="M17.66 17.66l1.41 1.41"/><path d="M2 12h2"/><path d="M20 12h2"/></svg>`,
};

const state = {
  sceneKey: 'builtin:autumn',
  sceneId: 'autumn',
  sceneName: '秋曮瀑亭',
  depthSource: '内置深度图',
  colorImg: null,
  customColorBlob: null,
  imgWidth: 1600,
  imgHeight: 686,
  mistColor: [...BUILTIN_SCENES.autumn.mistColor],

  // 1 -> 2 Single Selection Source
  selectedId: 'depth',          // 'atmosphere' | 'depth' | 'waterfall' | 'lake' | 'foliage' | 'mist' | 'light'
  lastPaintableLayerId: 'depth',
  atmosphereVisible: true,

  // Brush / Eraser (Option A docked inside Right Inspector)
  tool: 'preview',              // 'preview' | 'brush' | 'eraser'
  depthSubMode: 'near',         // 'near' | 'far' | 'smooth'
  eraseAllUnlocked: false,
  brushRadius: 42,
  brushStrength: 0.60,
  brushHardness: 0.45,

  // View
  viewMode: 'composite',        // 'composite' | 'depth' | 'hotspot'
  showHotspots: false,
  comparingOriginal: false,
  paused: false,

  // Orthogonal Rain memory so toggling 微雨 OFF->ON restores user's rain intensity
  lastRainMemory: { rainPct: 100, dropPct: 95 },

  // Custom saved presets
  customPresets: [],
  activeCustomPresetId: null,
  draftMap: {},                 // { 'builtin:autumn': true, ... }

  // Viewport zoom & pan
  zoomMode: 'fit',
  scale: 1,
  fitScale: 1,
  panX: 0,
  panY: 0,
  spaceDown: false,
  isPanning: false,
  panStartX: 0,
  panStartY: 0,
  panInitX: 0,
  panInitY: 0,

  // Painting
  isPainting: false,
  lastU: 0,
  lastV: 0,
  cursor: null,

  // Camera & Time
  targetX: 0,
  targetY: 0,
  curX: 0,
  curY: 0,
  lastFrameMs: 0,
  timeOffset: 0,
  todPhase: 0.5,

  depthBusy: false,
  params: { ...DEFAULT_PARAMS },
};

const stageViewport = $('stageViewport');
const artworkFrame = $('artworkFrame');
const glCanvas = $('glCanvas');
const overlayCanvas = $('overlayCanvas');
const octx = overlayCanvas.getContext('2d');

const renderer = createRenderer(glCanvas);
const layers = createLayerEngine(800, 343);

let toastTimer = null;
function showToast(msg, ms = 2200) {
  const el = $('toast');
  el.textContent = msg;
  el.classList.add('visible');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('visible'), ms);
}

function loadImg(url) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`资源加载失败: ${url}`));
    img.src = url;
  });
}

function uploadDirtyBuffers(dirty) {
  if (!dirty) return;
  const { width, height } = layers.getSize();
  const { depthRgba, flowRgba, envRgba } = layers.getBuffers();
  if (dirty.depth) renderer.setDepthBuffer(width, height, depthRgba);
  if (dirty.flow)  renderer.setFlowBuffer(width, height, flowRgba);
  if (dirty.env)   renderer.setEnvBuffer(width, height, envRgba);
}

// ===== Auto-Save Persistence (IndexedDB per scene) =====
let saveTimer = null;
function setSaveIndicator(status) {
  const dot = $('saveDot');
  const txt = $('saveText');
  if (!dot || !txt) return;
  if (status === 'saving') {
    dot.classList.add('saving');
    txt.textContent = '保存中…';
  } else {
    dot.classList.remove('saving');
    txt.textContent = '已自动保存';
  }
}

async function flushSaveCurrentScene() {
  clearTimeout(saveTimer);
  if (!state.colorImg) return false;
  setSaveIndicator('saving');

  const payload = {
    sceneId: state.sceneId,
    sceneName: state.sceneName,
    depthSource: state.depthSource,
    imgWidth: state.imgWidth,
    imgHeight: state.imgHeight,
    mistColor: [...state.mistColor],
    selectedId: state.selectedId,
    atmosphereVisible: state.atmosphereVisible,
    lastRainMemory: { ...state.lastRainMemory },
    params: { ...state.params },
    layerSnapshot: layers.exportStateSnapshot(),
  };

  if (state.sceneId === 'custom') {
    if (!state.customColorBlob) {
      state.customColorBlob = await imageToPngBlob(state.colorImg);
    }
    payload.colorBlob = state.customColorBlob;
  }

  const ok = await saveSceneDraft(state.sceneKey, payload);
  await saveMeta('lastSceneKey', state.sceneKey);
  if (ok) {
    state.draftMap[state.sceneKey] = true;
    renderSampleCards();
  }
  setSaveIndicator('saved');
  return ok;
}

function scheduleSave(immediate = false) {
  setSaveIndicator('saving');
  clearTimeout(saveTimer);
  if (immediate) {
    flushSaveCurrentScene();
  } else {
    saveTimer = setTimeout(() => { flushSaveCurrentScene(); }, 320);
  }
}

async function refreshDraftFlags() {
  for (const id of Object.keys(BUILTIN_SCENES)) {
    const key = `builtin:${id}`;
    const d = await loadSceneDraft(key);
    state.draftMap[key] = Boolean(d);
  }
  renderSampleCards();
}

// ===== Viewport Zoom & Pan =====
function getUsableStageRect() {
  const vw = stageViewport.clientWidth;
  const vh = stageViewport.clientHeight;
  const leftCollapsed = $('leftPanel').classList.contains('collapsed');
  const padL = leftCollapsed ? 32 : 280;
  const padR = 324;
  const padT = 68;
  const padB = 82; // slimmer pure timebar = more vertical breathing room!
  const w = Math.max(240, vw - padL - padR);
  const h = Math.max(180, vh - padT - padB);
  return { x: padL, y: padT, w, h, cx: padL + w / 2, cy: padT + h / 2 };
}

function computeFitTransform() {
  const box = getUsableStageRect();
  const s = Math.min(box.w / state.imgWidth, box.h / state.imgHeight);
  state.fitScale = s;
  if (state.zoomMode === 'fit') {
    state.scale = s;
    state.panX = box.cx - (state.imgWidth * s) / 2;
    state.panY = box.cy - (state.imgHeight * s) / 2;
  }
  applyArtworkTransform();
}

function setZoom(modeOrScale, anchorClientX = null, anchorClientY = null) {
  const box = getUsableStageRect();
  if (modeOrScale === 'fit') {
    state.zoomMode = 'fit';
    state.scale = state.fitScale;
    state.panX = box.cx - (state.imgWidth * state.scale) / 2;
    state.panY = box.cy - (state.imgHeight * state.scale) / 2;
    $('zoomSelect').value = 'fit';
  } else {
    const newScale = Math.max(0.22 * state.fitScale, Math.min(4.5 * state.fitScale, modeOrScale));
    const ax = anchorClientX ?? box.cx;
    const ay = anchorClientY ?? box.cy;
    const imgX = (ax - state.panX) / state.scale;
    const imgY = (ay - state.panY) / state.scale;
    state.zoomMode = 'custom';
    state.scale = newScale;
    state.panX = ax - imgX * newScale;
    state.panY = ay - imgY * newScale;

    const relRatio = newScale / state.fitScale;
    const sel = $('zoomSelect');
    const matched = ['0.5', '1', '1.5', '2', '3'].find((k) => Math.abs(parseFloat(k) - relRatio) < 0.04);
    if (matched) {
      sel.value = matched;
    } else {
      let opt = sel.querySelector('option[data-custom="1"]');
      if (!opt) {
        opt = document.createElement('option');
        opt.dataset.custom = '1';
        opt.value = '__custom__';
        sel.appendChild(opt);
      }
      opt.textContent = `${Math.round(relRatio * 100)}%`;
      sel.value = '__custom__';
    }
  }
  applyArtworkTransform();
}

function applyArtworkTransform() {
  const cssW = Math.max(120, Math.round(state.imgWidth * state.fitScale));
  const cssH = Math.max(90, Math.round(state.imgHeight * state.fitScale));
  const relScale = state.scale / Math.max(1e-5, state.fitScale);

  artworkFrame.style.width = `${cssW}px`;
  artworkFrame.style.height = `${cssH}px`;
  artworkFrame.style.transform = `translate3d(${state.panX.toFixed(1)}px, ${state.panY.toFixed(1)}px, 0) scale(${relScale.toFixed(4)})`;

  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  renderer.resize(cssW, cssH, dpr);
  const ow = Math.round(cssW * dpr);
  const oh = Math.round(cssH * dpr);
  if (overlayCanvas.width !== ow || overlayCanvas.height !== oh) {
    overlayCanvas.width = ow;
    overlayCanvas.height = oh;
  }
  redrawOverlay();
}

function clientToUv(clientX, clientY) {
  const rect = artworkFrame.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) return null;
  const u = (clientX - rect.left) / rect.width;
  const v = (clientY - rect.top) / rect.height;
  return { u, v, inside: u >= 0 && u <= 1 && v >= 0 && v <= 1 };
}

function getActivePaintLayerId() {
  return OUTLINER_META[state.selectedId]?.paintable ? state.selectedId : state.lastPaintableLayerId;
}

function redrawOverlay() {
  const viewModeInt = state.comparingOriginal ? 2 : (state.viewMode === 'depth' ? 1 : 0);
  layers.renderOverlay(octx, overlayCanvas.width, overlayCanvas.height, {
    showHotspots: state.showHotspots || state.viewMode === 'hotspot',
    activeLayerId: getActivePaintLayerId(),
    tool: state.tool,
    cursor: state.cursor,
    brushRadius: state.brushRadius,
    brushHardness: state.brushHardness,
    viewMode: viewModeInt,
  });
}

// ===== 1 -> 2 Contextual Selection & Outliner Rendering =====
function selectOutlinerItem(id) {
  if (!OUTLINER_META[id]) return;
  state.selectedId = id;
  if (OUTLINER_META[id].paintable) {
    state.lastPaintableLayerId = id;
  } else if (state.tool === 'brush' || state.tool === 'eraser') {
    // Non-paintable global item selected while in brush mode -> cleanly return to preview
    setTool('preview');
  }
  renderOutliner();
  syncContextualInspector();
  syncDockedBrushCard();
  redrawOverlay();
}

function syncContextualInspector() {
  const meta = OUTLINER_META[state.selectedId] || OUTLINER_META.depth;
  $('ctxDot').style.background = meta.color;
  $('ctxTitle').textContent = meta.name;
  $('ctxBadge').textContent = meta.badge;

  const clearBtn = $('btnClearActiveLayer');
  clearBtn.style.display = meta.paintable ? 'inline-flex' : 'none';
  clearBtn.textContent = state.selectedId === 'depth' ? '还原深度' : '清空层';

  document.querySelectorAll('.ctx-pane').forEach((pane) => {
    pane.classList.toggle('active', pane.dataset.ctx === state.selectedId);
  });
}

function renderOutliner() {
  // 1) Global Environment Node: 天光气象
  const gWrap = $('globalOutlinerList');
  gWrap.innerHTML = '';
  const gMeta = OUTLINER_META.atmosphere;
  const gRow = document.createElement('div');
  const gActiveEffects = state.params.todEnabled || state.params.rainPct > 0 || state.params.dropPct > 0;
  gRow.className = 'layer-row'
    + (state.selectedId === 'atmosphere' ? ' selected' : '')
    + (!state.atmosphereVisible ? ' hidden-layer' : '');
  gRow.dataset.outlinerId = 'atmosphere';
  gRow.innerHTML = `
    <span class="layer-icon">${LAYER_ICONS.atmosphere}</span>
    <span class="layer-dot ${gActiveEffects ? 'has-data' : ''}" style="background:${gMeta.color}"></span>
    <span class="layer-name">${gMeta.name}</span>
    <div class="layer-actions ${!state.atmosphereVisible ? 'pinned' : ''}">
      <button class="layer-act-btn ${!state.atmosphereVisible ? 'on' : ''}" data-act="vis" title="${state.atmosphereVisible ? '隐藏天光气象' : '显示天光气象'}">
        ${state.atmosphereVisible
          ? '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>'
          : '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94"/><path d="M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19"/><line x1="1" y1="1" x2="23" y2="23"/></svg>'}
      </button>
    </div>
  `;
  gRow.addEventListener('click', (e) => {
    const actBtn = e.target.closest('[data-act="vis"]');
    if (actBtn) {
      e.stopPropagation();
      state.atmosphereVisible = !state.atmosphereVisible;
      renderOutliner();
      scheduleSave();
      return;
    }
    selectOutlinerItem('atmosphere');
  });
  gWrap.appendChild(gRow);

  // 2) 6 Independent Paintable Layers
  const container = $('layerList');
  const stats = layers.getLayerStats();
  container.innerHTML = '';

  for (const l of layers.layers) {
    const row = document.createElement('div');
    row.className = 'layer-row'
      + (l.id === state.selectedId ? ' selected' : '')
      + (!l.visible ? ' hidden-layer' : '');
    row.dataset.layerId = l.id;

    const hasData = l.id === 'depth'
      ? (state.depthSource !== '平面深度 · 待生成' || (stats.depth || 0) > 0.0005)
      : (stats[l.id] || 0) > 0.0005;
    const pinned = l.locked || !l.visible || l.solo;

    row.innerHTML = `
      <span class="layer-icon">${LAYER_ICONS[l.id]}</span>
      <span class="layer-dot ${hasData ? 'has-data' : ''}" style="background:${l.color}"></span>
      <span class="layer-name">${l.name}</span>
      <div class="layer-actions ${pinned ? 'pinned' : ''}">
        <button class="layer-act-btn ${l.locked ? 'warn-on' : ''}" data-act="lock" title="${l.locked ? '解锁图层' : '锁定图层'}">
          ${l.locked
            ? '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/></svg>'
            : '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 9.9-1"/></svg>'}
        </button>
        <button class="layer-act-btn ${!l.visible ? 'on' : ''}" data-act="vis" title="${l.visible ? '隐藏图层' : '显示图层'}">
          ${l.visible
            ? '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>'
            : '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94"/><path d="M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19"/><line x1="1" y1="1" x2="23" y2="23"/></svg>'}
        </button>
        <button class="layer-act-btn ${l.solo ? 'solo-on' : ''}" data-act="solo" title="${l.solo ? '关闭热区独显' : '独显该层热区'}">
          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3l1.9 5.8L20 11l-6.1 2.2L12 19l-1.9-5.8L4 11l6.1-2.2z"/></svg>
        </button>
      </div>
    `;

    row.addEventListener('click', (e) => {
      const actBtn = e.target.closest('[data-act]');
      if (actBtn) {
        e.stopPropagation();
        const act = actBtn.dataset.act;
        if (act === 'lock') {
          l.locked = !l.locked;
          showToast(l.locked ? `已锁定「${l.name}」` : `已解锁「${l.name}」`, 1400);
          scheduleSave();
        } else if (act === 'vis') {
          l.visible = !l.visible;
          uploadDirtyBuffers(layers.compositeLayers([l.id]));
          redrawOverlay();
          scheduleSave();
        } else if (act === 'solo') {
          const next = !l.solo;
          for (const other of layers.layers) other.solo = false;
          l.solo = next;
          redrawOverlay();
        }
        renderOutliner();
        return;
      }

      selectOutlinerItem(l.id);
    });

    container.appendChild(row);
  }
}

function renderSampleCards() {
  const wrap = $('sampleCards');
  wrap.innerHTML = '';
  for (const sc of Object.values(BUILTIN_SCENES)) {
    const key = `builtin:${sc.id}`;
    const hasDraft = Boolean(state.draftMap[key]);
    const btn = document.createElement('button');
    btn.className = 'sample-card' + (state.sceneId === sc.id ? ' active' : '');
    btn.dataset.sceneId = sc.id;
    btn.innerHTML = `
      <img class="sample-thumb" src="${sc.color}" alt="${sc.name}" />
      <div class="sample-meta">
        <div class="sample-title">${sc.name}${hasDraft ? '<span class="draft-pill">已存草稿</span>' : ''}</div>
        <div class="sample-sub">${sc.subtitle}</div>
      </div>
    `;
    btn.addEventListener('click', () => switchBuiltinScene(sc.id));
    wrap.appendChild(btn);
  }
}

// ===== 4. Orthogonal 3x2 Visual Presets + Custom Saved Presets =====
function getActiveLightingCardId() {
  if (!state.params.todEnabled) return 'original';
  const t = state.params.tod;
  if (t <= 0.15) return 'day';
  if (t >= 0.35 && t <= 0.62) return 'dusk';
  if (t >= 0.85) return 'night';
  return '';
}

function renderPresetGrid() {
  const grid = $('presetGrid');
  grid.innerHTML = '';
  const activeLightId = getActiveLightingCardId();

  for (const p of VISUAL_PRESETS) {
    const isWeather = p.kind === 'weather';
    const isActive = isWeather
      ? Boolean(state.params[p.toggleKey])
      : activeLightId === p.id;

    const card = document.createElement('button');
    card.className = 'preset-card' + (isActive ? ' active' : '');
    card.dataset.presetId = p.id;
    card.title = p.desc;
    card.style.background = p.gradient;

    card.innerHTML = `
      <svg class="preset-card-art" viewBox="0 0 120 88" preserveAspectRatio="none">
        ${p.id === 'night' ? '<circle cx="88" cy="22" r="8" fill="#F8F3DC" opacity="0.92"/>' : ''}
        ${p.id === 'dusk' ? '<circle cx="84" cy="26" r="11" fill="#FFE6A8" opacity="0.72"/>' : ''}
        ${p.id === 'day' ? '<circle cx="32" cy="22" r="9" fill="#FFFFFF" opacity="0.62"/>' : ''}
        <path d="M0 68 Q28 42 56 58 T120 48 L120 88 L0 88 Z" fill="rgba(15,23,42,0.20)"/>
        <path d="M0 78 Q42 54 78 68 T120 62 L120 88 L0 88 Z" fill="rgba(15,23,42,0.34)"/>
        ${p.id === 'rain' ? '<g stroke="rgba(255,255,255,0.48)" stroke-width="1.2"><line x1="24" y1="8" x2="18" y2="30"/><line x1="56" y1="12" x2="50" y2="36"/><line x1="88" y1="8" x2="82" y2="30"/><line x1="104" y1="20" x2="98" y2="44"/></g>' : ''}
        ${p.id === 'wind' ? '<path d="M16 28 Q44 18 72 26 T106 20" fill="none" stroke="rgba(255,255,255,0.58)" stroke-width="1.5" stroke-linecap="round"/><path d="M26 40 Q54 32 88 38" fill="none" stroke="rgba(255,255,255,0.42)" stroke-width="1.3" stroke-linecap="round"/>' : ''}
      </svg>
      <span class="preset-card-label">${p.label}</span>
      ${isWeather && isActive ? '<span class="preset-toggle-badge">开</span>' : ''}
    `;
    card.addEventListener('click', () => handlePresetCardClick(p.id));
    grid.appendChild(card);
  }
}

function handlePresetCardClick(presetId) {
  const p = VISUAL_PRESETS.find((x) => x.id === presetId);
  if (!p) return;
  state.activeCustomPresetId = null;

  if (p.kind === 'lighting') {
    // Orthogonal: ONLY change time-of-day lighting, NEVER wipe water/foliage/mist/light/depth/rain!
    state.params.todAuto = false;
    state.atmosphereVisible = true;
    Object.assign(state.params, p.patch);
    if (typeof p.patch.tod === 'number') state.todPhase = p.patch.tod;
    showToast(`已切换光影：${p.label}（其余参数完整保留）`, 1500);
  } else if (p.id === 'wind') {
    state.params.windBoost = !state.params.windBoost;
    showToast(state.params.windBoost ? '已叠加山风增益（风速/流岚增强）' : '已关闭山风增益（还原自定义基准）', 1500);
  } else if (p.id === 'rain') {
    const next = !state.params.rainOverlay;
    state.params.rainOverlay = next;
    state.atmosphereVisible = true;
    if (next) {
      const mem = state.lastRainMemory;
      state.params.rainPct = mem.rainPct > 0 ? mem.rainPct : 100;
      state.params.dropPct = mem.dropPct > 0 ? mem.dropPct : 95;
      showToast('已叠加微雨与镜面水滴（不覆盖其他参数）', 1500);
    } else {
      if (state.params.rainPct > 0 || state.params.dropPct > 0) {
        state.lastRainMemory = { rainPct: state.params.rainPct, dropPct: state.params.dropPct };
      }
      state.params.rainPct = 0;
      state.params.dropPct = 0;
      showToast('已关闭微雨叠加', 1400);
    }
  }

  syncAllControls();
  renderOutliner();
  scheduleSave();
}

function renderCustomPresets() {
  const bar = $('customPresetsBar');
  bar.innerHTML = '';
  bar.classList.toggle('has-items', state.customPresets.length > 0);

  for (const cp of state.customPresets) {
    const chip = document.createElement('div');
    chip.className = 'custom-preset-chip' + (state.activeCustomPresetId === cp.id ? ' active' : '');
    chip.innerHTML = `
      <span>${cp.name}</span>
      <button class="custom-preset-del" data-del-id="${cp.id}" title="删除该方案">×</button>
    `;
    chip.addEventListener('click', (e) => {
      const del = e.target.closest('[data-del-id]');
      if (del) {
        e.stopPropagation();
        state.customPresets = state.customPresets.filter((x) => x.id !== cp.id);
        if (state.activeCustomPresetId === cp.id) state.activeCustomPresetId = null;
        saveMeta('customPresets', state.customPresets);
        renderCustomPresets();
        showToast(`已删除方案「${cp.name}」`, 1400);
        return;
      }
      Object.assign(state.params, cp.params);
      state.todPhase = state.params.tod;
      state.activeCustomPresetId = cp.id;
      syncAllControls();
      renderOutliner();
      scheduleSave();
      showToast(`已载入方案：${cp.name}`, 1500);
    });
    bar.appendChild(chip);
  }
}

async function saveCurrentAsCustomPreset(name) {
  const clean = (name || '').trim();
  if (!clean) return;
  const item = {
    id: `cp_${Date.now()}`,
    name: clean,
    params: { ...state.params },
  };
  state.customPresets.push(item);
  state.activeCustomPresetId = item.id;
  await saveMeta('customPresets', state.customPresets);
  renderCustomPresets();
  showToast(`已保存参数方案「${clean}」`, 1800);
}

// ===== Tool & Option A Docked Brush Card =====
function setTool(nextTool) {
  if ((nextTool === 'brush' || nextTool === 'eraser') && !OUTLINER_META[state.selectedId]?.paintable) {
    state.selectedId = state.lastPaintableLayerId || 'depth';
    const m = OUTLINER_META[state.selectedId];
    showToast(`「天光气象」为全局层，已自动切至「${m.name}」`, 1800);
    renderOutliner();
    syncContextualInspector();
  }

  state.tool = nextTool;
  document.querySelectorAll('[data-tool]').forEach((b) => {
    b.classList.toggle('active', b.dataset.tool === nextTool);
  });
  stageViewport.classList.toggle('painting-cursor', nextTool === 'brush' || nextTool === 'eraser');
  syncDockedBrushCard();
  redrawOverlay();
}

function syncDockedBrushCard() {
  const card = $('dockedBrushCard');
  const activeId = getActivePaintLayerId();
  const active = layers.getLayer(activeId);
  const show = (state.tool === 'brush' || state.tool === 'eraser') && Boolean(active);
  card.classList.toggle('visible', show);
  if (!show) return;

  const isEraser = state.tool === 'eraser';
  $('brushLayerDot').style.background = isEraser ? '#EF4444' : active.color;
  $('brushCardTitle').textContent = isEraser ? `橡皮擦 · ${active.name}` : `画笔 · ${active.name}`;

  const eraseBlock = $('eraserScopeBlock');
  eraseBlock.style.display = isEraser ? 'flex' : 'none';
  if (isEraser) {
    $('eraseScopeBanner').innerHTML = state.eraseAllUnlocked
      ? '模式：<strong>擦除全部未锁定图层</strong>'
      : `仅擦除：<strong>当前图层（${active.name}）</strong>`;
    $('btnEraseCurrent').classList.toggle('active', !state.eraseAllUnlocked);
    $('btnEraseAll').classList.toggle('active', state.eraseAllUnlocked);
  }

  const depthSub = $('depthSubmodeBlock');
  depthSub.style.display = (!isEraser && active.id === 'depth') ? 'flex' : 'none';
  document.querySelectorAll('[data-depth-sub]').forEach((b) => {
    b.classList.toggle('active', b.dataset.depthSub === state.depthSubMode);
  });
}

function syncUndoRedoButtons() {
  $('btnUndo').disabled = !layers.canUndo();
  $('btnRedo').disabled = !layers.canRedo();
}

function formatTodLabel(tod, enabled) {
  if (!enabled) return '原画色彩';
  if (tod < 0.22) return '清昼 · 澄明';
  if (tod < 0.40) return '午后 · 晴暖';
  if (tod < 0.62) return '金昏 · 夕照';
  if (tod < 0.82) return '暮色 · 初上';
  return '月夜 · 寒光';
}

function formatWindDirLabel(dir) {
  const pct = Math.round((dir || 0) * 100);
  if (Math.abs(pct) < 5) return '垂直 0%';
  return pct > 0 ? `向右 +${pct}% →` : `← 向左 ${pct}%`;
}

function syncAllControls() {
  const p = state.params;

  // 3. Slim Time Scrubber
  $('btnTodEnable').classList.toggle('active', p.todEnabled);
  $('todRange').value = Math.round(p.tod * 100);
  $('todStatusLabel').textContent = formatTodLabel(p.tod, p.todEnabled);
  $('btnTodAuto').classList.toggle('active', p.todAuto);
  $('btnPauseToggle').classList.toggle('active', state.paused);
  $('btnPauseToggle').textContent = state.paused ? '继续' : '暂停';

  // Hotspots & Depth quick view
  const hotOn = state.showHotspots || state.viewMode === 'hotspot';
  $('btnToggleHotspots').classList.toggle('active', hotOn);
  $('btnQuickDepthView').classList.toggle('active', state.viewMode === 'depth');
  $('viewModeSelect').value = state.viewMode;

  // Breathing switch
  const swB = $('swBreathing');
  swB.classList.toggle('on', p.breathing);
  swB.setAttribute('aria-checked', p.breathing ? 'true' : 'false');

  // 4. Orthogonal Preset Grid & Custom Presets
  renderPresetGrid();
  renderCustomPresets();

  // Sliders across contextual panes
  $('rngDepthStrength').value = Math.round(p.depthStrength * 100);
  $('valDepthStrength').textContent = `${Math.round(p.depthStrength * 100)}%`;

  $('rngOrbitDeg').value = Math.round(p.orbitDeg * 10);
  $('valOrbitDeg').textContent = `${p.orbitDeg.toFixed(1)}°`;

  $('rngMoonX').value = Math.round(p.moonX * 100);
  $('valMoonX').textContent = `${Math.round(p.moonX * 100)}%`;

  $('rngMoonY').value = Math.round(p.moonY * 100);
  $('valMoonY').textContent = `${Math.round(p.moonY * 100)}%`;

  $('rngMoonSize').value = Math.round(p.moonSize * 100);
  $('valMoonSize').textContent = `${Math.round(p.moonSize * 100)}%`;

  $('rngLightAmp').value = Math.round(p.lightPct);
  $('valLightAmp').textContent = `${Math.round(p.lightPct)}%`;

  $('rngLightSpeed').value = Math.round(p.lightSpeed * 100);
  $('valLightSpeed').textContent = `${Math.round(p.lightSpeed * 100)}%`;

  $('rngWaterSpeed').value = Math.round(p.waterSpeed * 100);
  $('valWaterSpeed').textContent = `${Math.round(p.waterSpeed * 100)}%`;

  $('rngFlowAmp').value = Math.round(p.flowAmpPx);
  $('valFlowAmp').textContent = `${Math.round(p.flowAmpPx)} px`;

  $('rngRipplePct').value = Math.round(p.ripplePct);
  $('valRipplePct').textContent = `${Math.round(p.ripplePct)}%`;

  $('rngShimmerAmp').value = Math.round(p.shimmerAmp * 100);
  $('valShimmerAmp').textContent = `${Math.round(p.shimmerAmp * 100)}%`;
  $('rngWfShimmer').value = Math.round(p.shimmerAmp * 100);
  $('valWfShimmer').textContent = `${Math.round(p.shimmerAmp * 100)}%`;

  $('rngWindAmp').value = Math.round(p.windAmpPx * 10);
  $('valWindAmp').textContent = `${p.windAmpPx.toFixed(1)} px`;

  $('rngWindSpeed').value = Math.round(p.windSpeed * 100);
  $('valWindSpeed').textContent = `${Math.round(p.windSpeed * 100)}%`;

  $('rngMistPct').value = Math.round(p.mistPct);
  $('valMistPct').textContent = `${Math.round(p.mistPct)}%`;

  $('rngMistSpeed').value = Math.round(p.mistSpeed * 100);
  $('valMistSpeed').textContent = `${Math.round(p.mistSpeed * 100)}%`;

  $('rngMistDepth').value = Math.round(p.mistDepthThresh * 100);
  $('valMistDepth').textContent = `${Math.round(p.mistDepthThresh * 100)}%`;

  $('rngRainPct').value = Math.round(p.rainPct);
  $('valRainPct').textContent = `${Math.round(p.rainPct)}%`;

  $('rngDropPct').value = Math.round(p.dropPct);
  $('valDropPct').textContent = `${Math.round(p.dropPct)}%`;

  const wdPct = Math.round((p.windDir ?? 0.5) * 100);
  const wdText = formatWindDirLabel(p.windDir ?? 0.5);
  $('rngWindDir').value = wdPct;
  $('valWindDir').textContent = wdText;
  $('rngMistWindDir').value = wdPct;
  $('valMistWindDir').textContent = wdText;
  document.querySelectorAll('[data-wind-dir]').forEach((b) => {
    const v = Number(b.dataset.windDir);
    const active = (v === 0 && Math.abs(wdPct) < 5)
      || (v < 0 && wdPct <= -5)
      || (v > 0 && wdPct >= 5);
    b.classList.toggle('active', active);
  });

  syncUndoRedoButtons();
}

function updateSceneHeader() {
  $('sceneTitle').textContent = state.sceneName;
  const { width, height } = layers.getSize();
  $('sceneMeta').textContent = `${state.imgWidth} × ${state.imgHeight} · 缓冲 ${width}×${height}`;
  $('engineStatusText').textContent = state.depthSource;
}

// ===== Scene Loading (with Auto-Restore of Saved Per-Scene Drafts!) =====
async function switchBuiltinScene(id) {
  if (state.colorImg) await flushSaveCurrentScene();
  await loadBuiltinScene(id, { restoreDraft: true, silent: false });
}

async function loadBuiltinScene(id, { restoreDraft = true, silent = false } = {}) {
  const sc = BUILTIN_SCENES[id];
  if (!sc) return;
  const sceneKey = `builtin:${id}`;

  try {
    const draft = restoreDraft ? await loadSceneDraft(sceneKey) : null;
    const colorImg = await loadImg(sc.color);

    state.sceneKey = sceneKey;
    state.sceneId = id;
    state.sceneName = draft?.sceneName || sc.name;
    state.colorImg = colorImg;
    state.customColorBlob = null;
    state.imgWidth = colorImg.naturalWidth;
    state.imgHeight = colorImg.naturalHeight;
    state.mistColor = draft?.mistColor ? [...draft.mistColor] : [...sc.mistColor];

    renderer.setColorImage(colorImg);

    if (draft?.layerSnapshot) {
      const dirty = layers.importStateSnapshot(draft.layerSnapshot);
      uploadDirtyBuffers(dirty);
      state.depthSource = draft.depthSource || '内置深度图';
      state.params = { ...DEFAULT_PARAMS, ...(draft.params || {}) };
      state.atmosphereVisible = draft.atmosphereVisible ?? true;
      state.lastRainMemory = draft.lastRainMemory || { rainPct: 100, dropPct: 95 };
      state.selectedId = OUTLINER_META[draft.selectedId] ? draft.selectedId : 'depth';
      if (OUTLINER_META[state.selectedId]?.paintable) state.lastPaintableLayerId = state.selectedId;
      state.todPhase = state.params.tod;
    } else {
      const [depthImg, flowImg, envImg] = await Promise.all([
        loadImg(sc.depth),
        loadImg(sc.flow),
        loadImg(sc.env),
      ]);
      state.depthSource = '内置深度图';
      state.params = { ...DEFAULT_PARAMS, moonX: sc.defaultMoonX, moonY: sc.defaultMoonY };
      state.atmosphereVisible = true;
      state.todPhase = state.params.tod;

      const mapSz = computeMapSize(state.imgWidth, state.imgHeight);
      layers.allocate(mapSz.width, mapSz.height);
      for (const l of layers.layers) {
        l.visible = true;
        l.locked = false;
        l.solo = false;
      }
      uploadDirtyBuffers(layers.loadMapsFromImages({ depthImg, flowImg, envImg }));
    }

    await saveMeta('lastSceneKey', sceneKey);
    state.zoomMode = 'fit';
    computeFitTransform();
    updateSceneHeader();
    renderOutliner();
    renderSampleCards();
    syncContextualInspector();
    syncDockedBrushCard();
    syncAllControls();
    setSaveIndicator('saved');
    $('depthProgressBox').classList.remove('visible');

    if (!silent) {
      showToast(draft ? `已切回「${sc.name}」并恢复上次编辑草稿` : `已载入示例场景：${sc.name}`, 1800);
    }
  } catch (err) {
    showToast(err.message || '示例加载失败', 3000);
  }
}

async function restoreCustomSceneDraft(draft) {
  if (!draft?.colorBlob) return false;
  try {
    const img = await loadImageFromBlob(draft.colorBlob);
    state.sceneKey = 'custom:latest';
    state.sceneId = 'custom';
    state.sceneName = draft.sceneName || '自定义山水';
    state.colorImg = img;
    state.customColorBlob = draft.colorBlob;
    state.imgWidth = img.naturalWidth;
    state.imgHeight = img.naturalHeight;
    state.mistColor = draft.mistColor ? [...draft.mistColor] : [0.92, 0.94, 0.96];
    state.depthSource = draft.depthSource || '平面深度 · 待生成';
    state.params = { ...DEFAULT_PARAMS, ...(draft.params || {}) };
    state.atmosphereVisible = draft.atmosphereVisible ?? true;
    state.lastRainMemory = draft.lastRainMemory || { rainPct: 100, dropPct: 95 };
    state.selectedId = OUTLINER_META[draft.selectedId] ? draft.selectedId : 'depth';
    if (OUTLINER_META[state.selectedId]?.paintable) state.lastPaintableLayerId = state.selectedId;
    state.todPhase = state.params.tod;

    renderer.setColorImage(img);
    if (draft.layerSnapshot) {
      uploadDirtyBuffers(layers.importStateSnapshot(draft.layerSnapshot));
    } else {
      const mapSz = computeMapSize(state.imgWidth, state.imgHeight);
      layers.allocate(mapSz.width, mapSz.height);
      uploadDirtyBuffers(layers.loadMapsFromImages({ depthImg: null, flowImg: null, envImg: null }));
    }

    state.zoomMode = 'fit';
    computeFitTransform();
    updateSceneHeader();
    renderOutliner();
    renderSampleCards();
    syncContextualInspector();
    syncDockedBrushCard();
    syncAllControls();
    setSaveIndicator('saved');
    return true;
  } catch {
    return false;
  }
}

async function importCustomColorFile(file) {
  try {
    if (state.colorImg) await flushSaveCurrentScene();
    const img = await loadImageFromBlob(file);
    const cleanName = file.name.replace(/\.[^.]+$/, '') || '自定义山水';
    state.sceneKey = 'custom:latest';
    state.sceneId = 'custom';
    state.sceneName = cleanName;
    state.colorImg = img;
    state.customColorBlob = file;
    state.imgWidth = img.naturalWidth;
    state.imgHeight = img.naturalHeight;
    state.mistColor = [0.92, 0.94, 0.96];
    state.depthSource = '平面深度 · 待生成';
    state.selectedId = 'depth'; // immediately reveal Depth generation panel!
    state.lastPaintableLayerId = 'depth';

    const mapSz = computeMapSize(state.imgWidth, state.imgHeight);
    layers.allocate(mapSz.width, mapSz.height);
    for (const l of layers.layers) {
      l.visible = true;
      l.locked = false;
      l.solo = false;
    }
    uploadDirtyBuffers(layers.loadMapsFromImages({ depthImg: null, flowImg: null, envImg: null }));
    renderer.setColorImage(img);

    state.zoomMode = 'fit';
    computeFitTransform();
    updateSceneHeader();
    renderOutliner();
    renderSampleCards();
    syncContextualInspector();
    syncDockedBrushCard();
    syncAllControls();
    await flushSaveCurrentScene();
    showToast(`已导入「${cleanName}」(${state.imgWidth}×${state.imgHeight})，可直接在右侧点击「生成 3D 深度」`, 3000);
  } catch (err) {
    showToast(err.message || '图片导入失败', 2800);
  }
}

async function importExternalDepthFile(file) {
  try {
    const img = await loadImageFromBlob(file);
    uploadDirtyBuffers(layers.setDepthFromImage(img, { keepUndo: true }));
    state.depthSource = '外部深度图';
    updateSceneHeader();
    syncUndoRedoButtons();
    renderOutliner();
    $('depthProgressBox').classList.remove('visible');
    $('engineStatusDot').className = 'engine-dot';
    scheduleSave(true);
    showToast(`已载入外部深度图：${file.name}`, 2200);
  } catch (err) {
    showToast(err.message || '外部深度图解析失败', 2800);
  }
}

async function importProjectFiles(fileList) {
  const files = Array.from(fileList || []);
  if (!files.length) return;

  const zipFile = files.find((f) => f.name.toLowerCase().endsWith('.zip'));
  if (zipFile) {
    try {
      const buf = await zipFile.arrayBuffer();
      const map = parseZipBuffer(buf);
      const cfgBytes = map.get('scene_config.json');
      const cfg = cfgBytes ? JSON.parse(new TextDecoder('utf-8').decode(cfgBytes)) : null;

      const loadFromMap = async (name) => {
        const b = map.get(name);
        if (!b) return null;
        return { img: await loadImageFromBlob(new Blob([b], { type: 'image/png' })), blob: new Blob([b], { type: 'image/png' }) };
      };

      const colorRes = await loadFromMap(cfg?.files?.color || 'color.png');
      const depthRes = await loadFromMap(cfg?.files?.depth || 'depth.png');
      const flowRes  = await loadFromMap(cfg?.files?.flow  || 'flow.png');
      const envRes   = await loadFromMap(cfg?.files?.env   || 'env.png');

      if (colorRes) {
        state.sceneKey = 'custom:latest';
        state.sceneId = 'custom';
        state.sceneName = cfg?.sceneName || zipFile.name.replace(/\.zip$/i, '');
        state.colorImg = colorRes.img;
        state.customColorBlob = colorRes.blob;
        state.imgWidth = colorRes.img.naturalWidth;
        state.imgHeight = colorRes.img.naturalHeight;
        renderer.setColorImage(colorRes.img);
        const mapSz = cfg?.mapSize
          ? { width: cfg.mapSize.width, height: cfg.mapSize.height }
          : computeMapSize(state.imgWidth, state.imgHeight);
        layers.allocate(mapSz.width, mapSz.height);
      }

      if (depthRes || flowRes || envRes) {
        uploadDirtyBuffers(layers.loadMapsFromImages({
          depthImg: depthRes?.img || null,
          flowImg: flowRes?.img || null,
          envImg: envRes?.img || null,
        }));
      }

      if (cfg) applyImportedConfig(cfg);
      state.zoomMode = 'fit';
      computeFitTransform();
      updateSceneHeader();
      renderOutliner();
      renderSampleCards();
      syncContextualInspector();
      syncDockedBrushCard();
      syncAllControls();
      await flushSaveCurrentScene();
      showToast(`已完整回载工程包：${state.sceneName}`, 2400);
      return;
    } catch (err) {
      showToast(err.message || '工程包解析失败', 3400);
      return;
    }
  }

  try {
    let cfg = null;
    let colorFile = null, depthFile = null, flowFile = null, envFile = null;
    for (const f of files) {
      const lower = f.name.toLowerCase();
      if (lower.endsWith('.json')) cfg = JSON.parse(await f.text());
      else if (lower.includes('depth')) depthFile = f;
      else if (lower.includes('flow')) flowFile = f;
      else if (lower.includes('env')) envFile = f;
      else if (f.type.startsWith('image/')) colorFile = f;
    }
    if (colorFile) await importCustomColorFile(colorFile);
    if (depthFile || flowFile || envFile) {
      const [dImg, fImg, eImg] = await Promise.all([
        depthFile ? loadImageFromBlob(depthFile) : Promise.resolve(null),
        flowFile ? loadImageFromBlob(flowFile) : Promise.resolve(null),
        envFile ? loadImageFromBlob(envFile) : Promise.resolve(null),
      ]);
      uploadDirtyBuffers(layers.loadMapsFromImages({ depthImg: dImg, flowImg: fImg, envImg: eImg }));
    }
    if (cfg) {
      applyImportedConfig(cfg);
      updateSceneHeader();
      renderOutliner();
      syncAllControls();
      await flushSaveCurrentScene();
      showToast(`已回载场景配置：${cfg.sceneName || 'scene_config.json'}`, 2200);
    }
  } catch (err) {
    showToast(err.message || '配置导入失败', 3000);
  }
}

function applyImportedConfig(cfg) {
  if (cfg.sceneName) state.sceneName = cfg.sceneName;
  if (cfg.depthSource) state.depthSource = cfg.depthSource;
  if (Array.isArray(cfg.mistColor) && cfg.mistColor.length === 3) state.mistColor = [...cfg.mistColor];
  if (cfg.params && typeof cfg.params === 'object') {
    state.params = { ...DEFAULT_PARAMS, ...cfg.params };
    state.todPhase = state.params.tod;
  }
  if (Array.isArray(cfg.layers)) {
    for (const meta of cfg.layers) {
      const l = layers.getLayer(meta.id);
      if (l) {
        if (typeof meta.visible === 'boolean') l.visible = meta.visible;
        if (typeof meta.locked === 'boolean') l.locked = meta.locked;
      }
    }
    uploadDirtyBuffers(layers.compositeAll());
  }
  if (Array.isArray(cfg.customPresets) && cfg.customPresets.length) {
    const existingIds = new Set(state.customPresets.map((c) => c.id));
    for (const cp of cfg.customPresets) {
      if (cp?.id && cp?.name && cp?.params && !existingIds.has(cp.id)) {
        state.customPresets.push(cp);
      }
    }
    saveMeta('customPresets', state.customPresets);
  }
}

// ===== Offline Depth Anything V2 Small =====
async function runOfflineDepthGeneration() {
  if (state.depthBusy || !state.colorImg) return;
  state.depthBusy = true;

  const btn = $('btnGenerateDepth');
  const box = $('depthProgressBox');
  const txt = $('depthProgressText');
  const fill = $('depthProgressFill');
  const fbRow = $('depthFallbackRow');
  const dot = $('engineStatusDot');

  btn.disabled = true;
  box.classList.add('visible');
  box.classList.remove('error');
  fbRow.style.display = 'none';
  dot.className = 'engine-dot busy';
  fill.style.width = '4%';
  txt.textContent = '准备在浏览器本地启动 Depth Anything V2 Small…';
  $('engineStatusText').textContent = '正在生成深度…';

  try {
    const { width, height } = layers.getSize();
    const res = await estimateDepthOffline(state.colorImg, width, height, (ev) => {
      fill.style.width = `${Math.max(4, Math.min(100, ev.percent || 0))}%`;
      txt.textContent = ev.message || '推理中…';
      $('engineStatusText').textContent = `推理中 ${Math.round(ev.percent || 0)}%`;
    });

    uploadDirtyBuffers(layers.setDepthFromFloat32(res.depth, { keepUndo: true }));
    state.depthSource = `Depth V2 · ${res.backend.toUpperCase()}`;
    dot.className = 'engine-dot';
    updateSceneHeader();
    syncUndoRedoButtons();
    renderOutliner();
    await flushSaveCurrentScene();
    showToast(`3D 深度图生成完成并已自动保存（${(res.elapsedMs / 1000).toFixed(1)}s · ${res.backend.toUpperCase()}）`, 2800);
    setTimeout(() => {
      if (!state.depthBusy) box.classList.remove('visible');
    }, 3200);
  } catch (err) {
    box.classList.add('error');
    fbRow.style.display = 'flex';
    fill.style.width = '100%';
    dot.className = 'engine-dot warn';
    txt.textContent = err?.message || '深度推理失败，请重试或手动上传外部深度图。';
    $('engineStatusText').textContent = '需联网缓存或上传';
    showToast('本地深度推理受阻，可点击「手动上传外部深度图」', 3200);
  } finally {
    state.depthBusy = false;
    btn.disabled = false;
  }
}

// ===== Export Logic =====
function makeCurrentConfig() {
  const { width, height } = layers.getSize();
  const cfg = buildSceneConfig({
    sceneName: state.sceneName,
    imageWidth: state.imgWidth,
    imageHeight: state.imgHeight,
    mapWidth: width,
    mapHeight: height,
    mistColor: state.mistColor,
    depthSource: state.depthSource,
    params: state.params,
    layers: layers.layers,
  });
  cfg.customPresets = state.customPresets;
  return cfg;
}

async function exportSingle(kind) {
  const { width, height } = layers.getSize();
  const { depthRgba, flowRgba, envRgba } = layers.getBuffers();
  const base = state.sceneName.replace(/[^\w\u4e00-\u9fa5-]+/g, '_') || 'scene';

  if (kind === 'depth') {
    triggerDownload(await rgbaToPngBlob(width, height, depthRgba), `${base}_depth.png`);
    showToast(`已导出 ${base}_depth.png`, 1600);
  } else if (kind === 'flow') {
    triggerDownload(await rgbaToPngBlob(width, height, flowRgba), `${base}_flow.png`);
    showToast(`已导出 ${base}_flow.png`, 1600);
  } else if (kind === 'env') {
    triggerDownload(await rgbaToPngBlob(width, height, envRgba), `${base}_env.png`);
    showToast(`已导出 ${base}_env.png`, 1600);
  } else if (kind === 'config') {
    const blob = new Blob([JSON.stringify(makeCurrentConfig(), null, 2)], { type: 'application/json' });
    triggerDownload(blob, `${base}_scene_config.json`);
    showToast(`已导出 ${base}_scene_config.json`, 1600);
  }
}

async function exportBundleZip() {
  const { width, height } = layers.getSize();
  const { depthRgba, flowRgba, envRgba } = layers.getBuffers();
  const base = state.sceneName.replace(/[^\w\u4e00-\u9fa5-]+/g, '_') || 'scene';

  const [colorBlob, depthBlob, flowBlob, envBlob] = await Promise.all([
    state.colorImg ? imageToPngBlob(state.colorImg) : Promise.resolve(null),
    rgbaToPngBlob(width, height, depthRgba),
    rgbaToPngBlob(width, height, flowRgba),
    rgbaToPngBlob(width, height, envRgba),
  ]);

  const cfgBytes = new TextEncoder().encode(JSON.stringify(makeCurrentConfig(), null, 2));
  const entries = [
    { name: 'scene_config.json', data: cfgBytes },
    { name: 'depth.png', data: new Uint8Array(await depthBlob.arrayBuffer()) },
    { name: 'flow.png', data: new Uint8Array(await flowBlob.arrayBuffer()) },
    { name: 'env.png', data: new Uint8Array(await envBlob.arrayBuffer()) },
  ];
  if (colorBlob) entries.push({ name: 'color.png', data: new Uint8Array(await colorBlob.arrayBuffer()) });

  triggerDownload(buildZipBlob(entries), `${base}_landscape_bundle.zip`);
  $('exportModal').classList.remove('open');
  showToast(`已打包导出 ${base}_landscape_bundle.zip（含 5 个标准文件）`, 2400);
}

// ===== Pointer, Wheel Zoom & Spacebar Pan =====
stageViewport.addEventListener('wheel', (e) => {
  e.preventDefault();
  const factor = e.deltaY < 0 ? 1.12 : 1 / 1.12;
  setZoom(state.scale * factor, e.clientX, e.clientY);
}, { passive: false });

stageViewport.addEventListener('pointerdown', (e) => {
  const shouldPan = e.button === 1 || state.spaceDown || (state.tool === 'preview' && e.button === 0 && state.zoomMode !== 'fit');
  if (shouldPan) {
    state.isPanning = true;
    state.panStartX = e.clientX;
    state.panStartY = e.clientY;
    state.panInitX = state.panX;
    state.panInitY = state.panY;
    stageViewport.classList.add('panning-active');
    stageViewport.setPointerCapture(e.pointerId);
    return;
  }

  if (e.button !== 0) return;
  if (state.tool !== 'brush' && state.tool !== 'eraser') return;

  const pt = clientToUv(e.clientX, e.clientY);
  if (!pt || !pt.inside) return;

  const activeLayerId = getActivePaintLayerId();
  const targets = layers.getAffectedLayerIds(activeLayerId, state.tool, state.eraseAllUnlocked);
  if (!targets.length) {
    const active = layers.getLayer(activeLayerId);
    showToast(`「${active?.name || '当前图层'}」已锁定，请先点击 🔒 解锁后再绘制`, 1800);
    return;
  }

  layers.pushUndo(targets);
  syncUndoRedoButtons();

  state.isPainting = true;
  state.lastU = pt.u;
  state.lastV = pt.v;
  state.cursor = { u: pt.u, v: pt.v };
  stageViewport.setPointerCapture(e.pointerId);

  uploadDirtyBuffers(layers.paintDab({
    u: pt.u,
    v: pt.v,
    du: 0,
    dv: 0,
    activeLayerId,
    tool: state.tool,
    depthSubMode: state.depthSubMode,
    eraseAllUnlocked: state.eraseAllUnlocked,
    radiusPx: state.brushRadius,
    strength: state.brushStrength,
    hardness: state.brushHardness,
  }));
  redrawOverlay();
});

stageViewport.addEventListener('pointermove', (e) => {
  if (state.isPanning) {
    state.panX = state.panInitX + (e.clientX - state.panStartX);
    state.panY = state.panInitY + (e.clientY - state.panStartY);
    applyArtworkTransform();
    return;
  }

  const pt = clientToUv(e.clientX, e.clientY);
  if (pt && pt.inside) {
    state.cursor = { u: pt.u, v: pt.v };
    if (state.tool === 'preview') {
      state.targetX = (pt.u - 0.5) * 2.0;
      state.targetY = (pt.v - 0.5) * 2.0;
    }
  } else {
    state.cursor = null;
  }

  if (state.isPainting && pt) {
    const activeLayerId = getActivePaintLayerId();
    const du = pt.u - state.lastU;
    const dv = pt.v - state.lastV;
    const dist = Math.hypot(du, dv);
    const steps = Math.max(1, Math.min(24, Math.ceil(dist / 0.004)));
    const mergedDirty = { depth: false, flow: false, env: false };

    for (let s = 1; s <= steps; s++) {
      const t = s / steps;
      const iu = Math.max(0, Math.min(1, state.lastU + du * t));
      const iv = Math.max(0, Math.min(1, state.lastV + dv * t));
      const d = layers.paintDab({
        u: iu,
        v: iv,
        du,
        dv,
        activeLayerId,
        tool: state.tool,
        depthSubMode: state.depthSubMode,
        eraseAllUnlocked: state.eraseAllUnlocked,
        radiusPx: state.brushRadius,
        strength: state.brushStrength,
        hardness: state.brushHardness,
      });
      if (d?.depth) mergedDirty.depth = true;
      if (d?.flow) mergedDirty.flow = true;
      if (d?.env) mergedDirty.env = true;
    }
    uploadDirtyBuffers(mergedDirty);
    state.lastU = pt.u;
    state.lastV = pt.v;
  }

  if (state.tool === 'brush' || state.tool === 'eraser') {
    redrawOverlay();
  }
});

function endPointer(e) {
  if (state.isPanning) {
    state.isPanning = false;
    stageViewport.classList.remove('panning-active');
  }
  if (state.isPainting) {
    state.isPainting = false;
    renderOutliner();
    scheduleSave(true);
  }
  if (e && stageViewport.hasPointerCapture?.(e.pointerId)) {
    stageViewport.releasePointerCapture(e.pointerId);
  }
}

stageViewport.addEventListener('pointerup', endPointer);
stageViewport.addEventListener('pointercancel', endPointer);
stageViewport.addEventListener('pointerleave', () => {
  state.cursor = null;
  if (state.tool === 'preview') {
    state.targetX = 0;
    state.targetY = 0;
  }
  redrawOverlay();
});

// ===== Keyboard Shortcuts =====
window.addEventListener('keydown', (e) => {
  if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA') return;

  if (e.code === 'Space' && !e.repeat) {
    e.preventDefault();
    state.spaceDown = true;
    stageViewport.classList.add('panning');
    return;
  }

  const meta = e.metaKey || e.ctrlKey;
  if (meta && e.key.toLowerCase() === 'z') {
    e.preventDefault();
    const dirty = e.shiftKey ? layers.redo() : layers.undo();
    if (dirty) {
      uploadDirtyBuffers(dirty);
      renderOutliner();
      redrawOverlay();
      syncUndoRedoButtons();
      scheduleSave();
      showToast(e.shiftKey ? '已重做' : '已撤销', 1000);
    }
    return;
  }

  if (meta && e.key.toLowerCase() === 'y') {
    e.preventDefault();
    const dirty = layers.redo();
    if (dirty) {
      uploadDirtyBuffers(dirty);
      renderOutliner();
      redrawOverlay();
      syncUndoRedoButtons();
      scheduleSave();
      showToast('已重做', 1000);
    }
    return;
  }

  const k = e.key.toLowerCase();
  if (k === 'v') setTool('preview');
  else if (k === 'b') setTool('brush');
  else if (k === 'e') setTool('eraser');
  else if (k === 'h') {
    state.showHotspots = !state.showHotspots;
    syncAllControls();
    redrawOverlay();
  } else if (k === '[') {
    state.brushRadius = Math.max(8, state.brushRadius - 6);
    $('brushSizeRange').value = state.brushRadius;
    $('brushSizeVal').textContent = `${state.brushRadius} px`;
    redrawOverlay();
  } else if (k === ']') {
    state.brushRadius = Math.min(160, state.brushRadius + 6);
    $('brushSizeRange').value = state.brushRadius;
    $('brushSizeVal').textContent = `${state.brushRadius} px`;
    redrawOverlay();
  } else if (k === '0') {
    setZoom('fit');
  }
});

window.addEventListener('keyup', (e) => {
  if (e.code === 'Space') {
    state.spaceDown = false;
    stageViewport.classList.remove('panning');
  }
});

// ===== Drag & Drop Import =====
let dragCounter = 0;
window.addEventListener('dragenter', (e) => {
  e.preventDefault();
  dragCounter++;
  $('dropOverlay').classList.add('visible');
});
window.addEventListener('dragover', (e) => e.preventDefault());
window.addEventListener('dragleave', (e) => {
  e.preventDefault();
  dragCounter = Math.max(0, dragCounter - 1);
  if (dragCounter === 0) $('dropOverlay').classList.remove('visible');
});
window.addEventListener('drop', (e) => {
  e.preventDefault();
  dragCounter = 0;
  $('dropOverlay').classList.remove('visible');
  const files = Array.from(e.dataTransfer?.files || []);
  if (!files.length) return;
  if (files.some((f) => f.name.toLowerCase().endsWith('.zip') || f.name.toLowerCase().endsWith('.json')) || files.length > 1) {
    importProjectFiles(files);
  } else {
    importCustomColorFile(files[0]);
  }
});

// ===== UI Events Wireup =====
function wireEvents() {
  // Left collapse/expand
  $('leftCollapseBtn').addEventListener('click', () => {
    $('leftPanel').classList.add('collapsed');
    $('leftExpandBtn').classList.add('visible');
    computeFitTransform();
  });
  $('leftExpandBtn').addEventListener('click', () => {
    $('leftPanel').classList.remove('collapsed');
    $('leftExpandBtn').classList.remove('visible');
    computeFitTransform();
  });

  // Left tabs (Layers | Assets)
  document.querySelectorAll('[data-left-tab]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const tab = btn.dataset.leftTab;
      document.querySelectorAll('[data-left-tab]').forEach((b) => b.classList.toggle('active', b === btn));
      $('paneLayers').classList.toggle('active', tab === 'layers');
      $('paneAssets').classList.toggle('active', tab === 'assets');
    });
  });

  // Top toolbar tools
  document.querySelectorAll('[data-tool]').forEach((btn) => {
    btn.addEventListener('click', () => setTool(btn.dataset.tool));
  });
  $('btnExitBrush').addEventListener('click', () => setTool('preview'));

  // View mode
  $('viewModeSelect').addEventListener('change', (e) => {
    state.viewMode = e.target.value;
    syncAllControls();
    redrawOverlay();
  });

  $('btnQuickDepthView').addEventListener('click', () => {
    state.viewMode = state.viewMode === 'depth' ? 'composite' : 'depth';
    syncAllControls();
    redrawOverlay();
  });

  // Zoom select
  $('zoomSelect').addEventListener('change', (e) => {
    const v = e.target.value;
    if (v === 'fit') setZoom('fit');
    else if (v !== '__custom__') setZoom(parseFloat(v) * state.fitScale);
  });

  // Undo / Redo
  $('btnUndo').addEventListener('click', () => {
    const dirty = layers.undo();
    if (dirty) {
      uploadDirtyBuffers(dirty);
      renderOutliner();
      redrawOverlay();
      syncUndoRedoButtons();
      scheduleSave();
      showToast('已撤销', 1000);
    }
  });
  $('btnRedo').addEventListener('click', () => {
    const dirty = layers.redo();
    if (dirty) {
      uploadDirtyBuffers(dirty);
      renderOutliner();
      redrawOverlay();
      syncUndoRedoButtons();
      scheduleSave();
      showToast('已重做', 1000);
    }
  });

  // Hold compare original
  const cmpBtn = $('btnCompareOriginal');
  const startCmp = () => { state.comparingOriginal = true; cmpBtn.classList.add('soft-active'); redrawOverlay(); };
  const stopCmp = () => { state.comparingOriginal = false; cmpBtn.classList.remove('soft-active'); redrawOverlay(); };
  cmpBtn.addEventListener('pointerdown', startCmp);
  cmpBtn.addEventListener('pointerup', stopCmp);
  cmpBtn.addEventListener('pointerleave', stopCmp);
  cmpBtn.addEventListener('pointercancel', stopCmp);

  // Docked Option A brush controls
  $('brushSizeRange').addEventListener('input', (e) => {
    state.brushRadius = Number(e.target.value);
    $('brushSizeVal').textContent = `${state.brushRadius} px`;
    redrawOverlay();
  });
  $('brushStrengthRange').addEventListener('input', (e) => {
    state.brushStrength = Number(e.target.value) / 100;
    $('brushStrengthVal').textContent = `${e.target.value}%`;
  });
  $('brushHardnessRange').addEventListener('input', (e) => {
    state.brushHardness = Number(e.target.value) / 100;
    $('brushHardnessVal').textContent = `${e.target.value}%`;
    redrawOverlay();
  });
  $('btnEraseCurrent').addEventListener('click', () => {
    state.eraseAllUnlocked = false;
    syncDockedBrushCard();
  });
  $('btnEraseAll').addEventListener('click', () => {
    state.eraseAllUnlocked = true;
    syncDockedBrushCard();
  });
  document.querySelectorAll('[data-depth-sub]').forEach((b) => {
    b.addEventListener('click', () => {
      state.depthSubMode = b.dataset.depthSub;
      syncDockedBrushCard();
    });
  });

  // Contextual Header Actions: Clear Layer / Scoped Param Reset
  $('btnClearActiveLayer').addEventListener('click', () => {
    const activeId = getActivePaintLayerId();
    const active = layers.getLayer(activeId);
    const res = layers.clearLayer(activeId);
    if (res?.blocked) {
      showToast(`「${active.name}」已锁定，无法清空`, 1600);
      return;
    }
    uploadDirtyBuffers(res);
    renderOutliner();
    redrawOverlay();
    syncUndoRedoButtons();
    scheduleSave(true);
    showToast(active.id === 'depth' ? '已还原至原始深度图' : `已清空「${active.name}」图层`, 1500);
  });

  $('btnResetLayerParams').addEventListener('click', () => {
    const keys = LAYER_PARAM_KEYS[state.selectedId] || [];
    const sc = BUILTIN_SCENES[state.sceneId];
    for (const k of keys) {
      if (k === 'moonX' && sc) state.params.moonX = sc.defaultMoonX;
      else if (k === 'moonY' && sc) state.params.moonY = sc.defaultMoonY;
      else state.params[k] = DEFAULT_PARAMS[k];
    }
    state.activeCustomPresetId = null;
    syncAllControls();
    renderOutliner();
    scheduleSave();
    showToast(`已重置「${OUTLINER_META[state.selectedId].name}」参数`, 1500);
  });

  // Left Footer: Hotspots & Reset Whole Scene
  $('btnToggleHotspots').addEventListener('click', () => {
    state.showHotspots = !state.showHotspots;
    if (!state.showHotspots && state.viewMode === 'hotspot') state.viewMode = 'composite';
    syncAllControls();
    redrawOverlay();
  });

  $('btnResetScene').addEventListener('click', async () => {
    await deleteSceneDraft(state.sceneKey);
    state.draftMap[state.sceneKey] = false;
    if (BUILTIN_SCENES[state.sceneId]) {
      await loadBuiltinScene(state.sceneId, { restoreDraft: false, silent: true });
      showToast(`已清除本地草稿并还原「${state.sceneName}」默认状态`, 2000);
    } else {
      state.params = { ...DEFAULT_PARAMS };
      uploadDirtyBuffers(layers.loadMapsFromImages({ depthImg: null, flowImg: null, envImg: null }));
      state.depthSource = '平面深度 · 待生成';
      updateSceneHeader();
      renderOutliner();
      syncAllControls();
      showToast('已重置当前自定义场景', 1800);
    }
  });

  // 3. Slim Time Scrubber controls
  $('btnTodEnable').addEventListener('click', () => {
    state.params.todEnabled = !state.params.todEnabled;
    if (!state.params.todEnabled) state.params.todAuto = false;
    state.atmosphereVisible = true;
    state.activeCustomPresetId = null;
    syncAllControls();
    renderOutliner();
    scheduleSave();
  });

  $('todRange').addEventListener('input', (e) => {
    state.params.tod = Number(e.target.value) / 100;
    state.todPhase = state.params.tod;
    state.params.todEnabled = true;
    state.atmosphereVisible = true;
    state.activeCustomPresetId = null;
    syncAllControls();
    renderOutliner();
    scheduleSave();
  });

  $('btnTodAuto').addEventListener('click', () => {
    state.params.todAuto = !state.params.todAuto;
    if (state.params.todAuto) {
      state.params.todEnabled = true;
      state.atmosphereVisible = true;
      state.todPhase = state.params.tod;
    }
    syncAllControls();
    scheduleSave();
  });

  $('btnPauseToggle').addEventListener('click', () => {
    state.paused = !state.paused;
    syncAllControls();
  });

  // Contextual Inspector Controls
  $('swBreathing').addEventListener('click', () => {
    state.params.breathing = !state.params.breathing;
    state.activeCustomPresetId = null;
    syncAllControls();
    scheduleSave();
  });

  const bindRange = (id, fn) => {
    $(id).addEventListener('input', (e) => {
      fn(Number(e.target.value));
      state.activeCustomPresetId = null;
      syncAllControls();
      scheduleSave();
    });
  };
  bindRange('rngDepthStrength', (v) => { state.params.depthStrength = v / 100; });
  bindRange('rngOrbitDeg',      (v) => { state.params.orbitDeg = v / 10; });
  bindRange('rngMoonX',         (v) => { state.params.moonX = v / 100; });
  bindRange('rngMoonY',         (v) => { state.params.moonY = v / 100; });
  bindRange('rngMoonSize',      (v) => { state.params.moonSize = v / 100; });
  bindRange('rngLightAmp',      (v) => { state.params.lightPct = v; });
  bindRange('rngLightSpeed',    (v) => { state.params.lightSpeed = v / 100; });
  bindRange('rngWaterSpeed',    (v) => { state.params.waterSpeed = v / 100; });
  bindRange('rngFlowAmp',       (v) => { state.params.flowAmpPx = v; });
  bindRange('rngRipplePct',     (v) => { state.params.ripplePct = v; });
  bindRange('rngShimmerAmp',    (v) => { state.params.shimmerAmp = v / 100; });
  bindRange('rngWfShimmer',     (v) => { state.params.shimmerAmp = v / 100; });
  bindRange('rngWindAmp',       (v) => { state.params.windAmpPx = v / 10; });
  bindRange('rngWindSpeed',     (v) => { state.params.windSpeed = v / 100; });
  bindRange('rngMistPct',       (v) => { state.params.mistPct = v; });
  bindRange('rngMistSpeed',     (v) => { state.params.mistSpeed = v / 100; });
  bindRange('rngMistDepth',     (v) => { state.params.mistDepthThresh = v / 100; });
  bindRange('rngWindDir',       (v) => { state.params.windDir = v / 100; });
  bindRange('rngMistWindDir',   (v) => { state.params.windDir = v / 100; });
  document.querySelectorAll('[data-wind-dir]').forEach((b) => {
    b.addEventListener('click', () => {
      state.params.windDir = Number(b.dataset.windDir) / 100;
      state.activeCustomPresetId = null;
      syncAllControls();
      scheduleSave();
    });
  });
  bindRange('rngRainPct',       (v) => {
    state.params.rainPct = v;
    state.params.rainOverlay = state.params.rainPct > 0 || state.params.dropPct > 0;
    if (state.params.rainOverlay) state.lastRainMemory = { rainPct: state.params.rainPct, dropPct: state.params.dropPct };
    renderOutliner();
  });
  bindRange('rngDropPct',       (v) => {
    state.params.dropPct = v;
    state.params.rainOverlay = state.params.rainPct > 0 || state.params.dropPct > 0;
    if (state.params.rainOverlay) state.lastRainMemory = { rainPct: state.params.rainPct, dropPct: state.params.dropPct };
    renderOutliner();
  });

  // Depth AI & Upload (exclusively inside 深度空间 contextual pane)
  $('btnGenerateDepth').addEventListener('click', runOfflineDepthGeneration);
  $('btnDepthRetry').addEventListener('click', runOfflineDepthGeneration);
  $('btnUploadDepth').addEventListener('click', () => $('inputDepthFile').click());
  $('btnDepthFallbackUpload').addEventListener('click', () => $('inputDepthFile').click());

  // File imports
  $('btnImportColor').addEventListener('click', () => $('inputColorFile').click());
  $('btnImportProject').addEventListener('click', () => $('inputProjectFile').click());

  $('inputColorFile').addEventListener('change', (e) => {
    if (e.target.files?.[0]) importCustomColorFile(e.target.files[0]);
    e.target.value = '';
  });
  $('inputDepthFile').addEventListener('change', (e) => {
    if (e.target.files?.[0]) importExternalDepthFile(e.target.files[0]);
    e.target.value = '';
  });
  $('inputProjectFile').addEventListener('change', (e) => {
    if (e.target.files?.length) importProjectFiles(e.target.files);
    e.target.value = '';
  });

  // Save Custom Preset Modal
  const openSavePreset = () => {
    $('customPresetNameInput').value = '';
    $('savePresetModal').classList.add('open');
    setTimeout(() => $('customPresetNameInput').focus(), 40);
  };
  const closeSavePreset = () => $('savePresetModal').classList.remove('open');
  $('btnSaveCustomPreset').addEventListener('click', openSavePreset);
  $('btnClosePresetModal').addEventListener('click', closeSavePreset);
  $('btnCancelPresetModal').addEventListener('click', closeSavePreset);
  $('savePresetModal').addEventListener('click', (e) => { if (e.target === $('savePresetModal')) closeSavePreset(); });
  $('btnConfirmSavePreset').addEventListener('click', async () => {
    const val = $('customPresetNameInput').value.trim();
    if (!val) { showToast('请输入方案名称', 1400); return; }
    await saveCurrentAsCustomPreset(val);
    closeSavePreset();
  });
  $('customPresetNameInput').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') $('btnConfirmSavePreset').click();
  });

  // Export Modal
  $('btnOpenExport').addEventListener('click', () => {
    const { width, height } = layers.getSize();
    $('expDepthMeta').textContent = `${width} × ${height} 灰度 PNG（含深度空间微调）`;
    $('expFlowMeta').textContent = `${width} × ${height} RGBA PNG（瀑布矢量 + 湖面遮罩）`;
    $('expEnvMeta').textContent = `${width} × ${height} RGBA PNG（树叶 R / 山岚 G / 暖灯 B）`;
    $('exportModal').classList.add('open');
  });
  $('btnCloseExport').addEventListener('click', () => $('exportModal').classList.remove('open'));
  $('btnCancelExport').addEventListener('click', () => $('exportModal').classList.remove('open'));
  $('exportModal').addEventListener('click', (e) => { if (e.target === $('exportModal')) $('exportModal').classList.remove('open'); });
  document.querySelectorAll('[data-export-single]').forEach((b) => {
    b.addEventListener('click', () => exportSingle(b.dataset.exportSingle));
  });
  $('btnExportZip').addEventListener('click', exportBundleZip);

  // Double-click blank viewport resets zoom
  stageViewport.addEventListener('dblclick', (e) => {
    if (e.target === stageViewport) setZoom('fit');
  });

  window.addEventListener('resize', () => computeFitTransform());
}

// ===== Animation Loop =====
function tick(now) {
  if (!state.lastFrameMs) state.lastFrameMs = now;
  const dt = Math.min(0.05, Math.max(0, (now - state.lastFrameMs) / 1000));
  state.lastFrameMs = now;

  if (!state.paused) {
    state.timeOffset += dt;
    if (state.params.todAuto && state.params.todEnabled) {
      state.todPhase = (state.todPhase + dt * 0.055) % 1.0;
      const tri = state.todPhase < 0.5 ? state.todPhase * 2.0 : (1.0 - state.todPhase) * 2.0;
      state.params.tod = tri;
      $('todRange').value = Math.round(tri * 100);
      $('todStatusLabel').textContent = formatTodLabel(tri, true);
    }
  }

  const t = state.timeOffset;
  let tx = state.targetX;
  let ty = state.targetY;
  if (state.params.breathing && state.tool === 'preview' && !state.paused) {
    tx += Math.sin(t * 0.52) * 0.22;
    ty += Math.cos(t * 0.38) * 0.14;
  }
  state.curX += (tx - state.curX) * 0.08;
  state.curY += (ty - state.curY) * 0.08;

  const p = state.params;
  const wfLayer = layers.getLayer('waterfall');
  const lkLayer = layers.getLayer('lake');
  const viewModeInt = state.comparingOriginal ? 2 : (state.viewMode === 'depth' ? 1 : 0);

  // Non-destructive orthogonal windBoost multipliers (never mutates user's sliders!)
  const windMul = p.windBoost ? 1.55 : 1.0;
  const mistSpeedMul = p.windBoost ? 1.48 : 1.0;
  const waterMul = p.windBoost ? 1.22 : 1.0;

  const effTodEnabled = state.atmosphereVisible && p.todEnabled;
  const effRainAmp = state.atmosphereVisible ? (p.rainPct / 100) : 0;
  const effDropAmp = state.atmosphereVisible ? (p.dropPct / 100) : 0;
  const baseWindDir = p.windDir ?? 0.5;
  const effWindDir = Math.max(-1.25, Math.min(1.25, baseWindDir * (p.windBoost ? 1.25 : 1.0)));

  renderer.render({
    time: t,
    curX: state.curX,
    curY: state.curY,
    depthStrength: p.depthStrength,
    orbitDeg: p.orbitDeg,
    editing: state.tool === 'brush' || state.tool === 'eraser',
    waterSpeed: p.waterSpeed * waterMul,
    flowAmp: p.flowAmpPx / Math.max(1, state.imgHeight),
    rippleAmp: (p.ripplePct / 100) * waterMul,
    shimmerAmp: p.shimmerAmp,
    windSpeed: p.windSpeed * windMul,
    windAmp: (p.windAmpPx * windMul) / Math.max(1, state.imgWidth),
    mistAmp: p.mistPct / 100,
    mistSpeed: p.mistSpeed * mistSpeedMul,
    mistDepthThresh: p.mistDepthThresh,
    mistColor: state.mistColor,
    lightAmp: p.lightPct / 100,
    lightSpeed: p.lightSpeed,
    rainAmp: effRainAmp,
    dropAmp: effDropAmp,
    windDir: effWindDir,
    tod: p.tod,
    todEnabled: effTodEnabled,
    moonX: p.moonX,
    moonY: p.moonY,
    moonSize: p.moonSize,
    enableWater: wfLayer.visible || lkLayer.visible,
    enableFoliage: layers.getLayer('foliage').visible,
    enableMist: layers.getLayer('mist').visible,
    enableLight: layers.getLayer('light').visible,
    paused: state.paused,
    viewMode: viewModeInt,
  });

  requestAnimationFrame(tick);
}

// ===== Debug / Verification Hook =====
window.__T046 = {
  state,
  layers,
  selectOutlinerItem,
  setTool,
  handlePresetCardClick,
  saveCurrentAsCustomPreset,
  switchBuiltinScene,
  loadBuiltinScene,
  importCustomColorFile,
  flushSaveCurrentScene,
  setZoom,
  syncAllControls,
  renderOutliner,
  redrawOverlay,
  uploadDirtyBuffers,
  buildZipForTest: async () => {
    const { width, height } = layers.getSize();
    const { depthRgba, flowRgba, envRgba } = layers.getBuffers();
    const [d, f, e] = await Promise.all([
      rgbaToPngBlob(width, height, depthRgba),
      rgbaToPngBlob(width, height, flowRgba),
      rgbaToPngBlob(width, height, envRgba),
    ]);
    const cfg = makeCurrentConfig();
    const zip = buildZipBlob([
      { name: 'scene_config.json', data: new TextEncoder().encode(JSON.stringify(cfg, null, 2)) },
      { name: 'depth.png', data: new Uint8Array(await d.arrayBuffer()) },
      { name: 'flow.png', data: new Uint8Array(await f.arrayBuffer()) },
      { name: 'env.png', data: new Uint8Array(await e.arrayBuffer()) },
    ]);
    const parsed = parseZipBuffer(await zip.arrayBuffer());
    return { zipBytes: zip.size, files: Array.from(parsed.keys()), cfg };
  },
};

// ===== Boot =====
(async function init() {
  wireEvents();

  detectPreferredBackend().then((backend) => {
    $('engineStatusPill').title = `浏览器本地推理后端支持：${backend.toUpperCase()} (Depth Anything V2 Small)`;
  });

  const savedCustom = await loadMeta('customPresets', []);
  if (Array.isArray(savedCustom)) state.customPresets = savedCustom;
  await refreshDraftFlags();

  const lastKey = await loadMeta('lastSceneKey', 'builtin:autumn');
  let restored = false;
  if (lastKey === 'custom:latest') {
    const draft = await loadSceneDraft('custom:latest');
    if (draft) restored = await restoreCustomSceneDraft(draft);
  } else if (lastKey?.startsWith('builtin:')) {
    const id = lastKey.slice('builtin:'.length);
    if (BUILTIN_SCENES[id]) {
      await loadBuiltinScene(id, { restoreDraft: true, silent: true });
      restored = true;
    }
  }
  if (!restored) {
    await loadBuiltinScene('autumn', { restoreDraft: true, silent: true });
  }

  requestAnimationFrame(tick);
})();
