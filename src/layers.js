/**
 * 6-Layer Independent Memory Buffer Engine (T046)
 *
 * Each layer owns its own isolated buffer in memory:
 *   1. depth     : Float32Array (0..1) + origDepth Float32Array (backup for non-destructive erase/reset)
 *   2. waterfall : flowX (Uint8Array, 128=0), flowY (Uint8Array, 128=0), mask (Uint8Array)
 *   3. lake      : mask (Uint8Array)
 *   4. foliage   : mask (Uint8Array)
 *   5. mist      : mask (Uint8Array)
 *   6. light     : mask (Uint8Array)
 *
 * Erasing a layer ONLY modifies that layer's isolated buffer (unless eraseAllUnlocked is enabled).
 * Composites cleanly on demand into the standard 3 GPU map textures (depthRgba, flowRgba, envRgba).
 */

export const LAYER_DEFS = [
  { id: 'depth',     name: '深度空间', en: 'Depth',     color: '#6366F1', rgb: [99, 102, 241] },
  { id: 'waterfall', name: '瀑布流向', en: 'Waterfall', color: '#0EA5E9', rgb: [14, 165, 233] },
  { id: 'lake',      name: '湖面波纹', en: 'Lake',      color: '#06B6D4', rgb: [6, 182, 212] },
  { id: 'foliage',   name: '树叶风场', en: 'Foliage',   color: '#10B981', rgb: [16, 185, 129] },
  { id: 'mist',      name: '山岚云雾', en: 'Mist',      color: '#8B5CF6', rgb: [139, 92, 246] },
  { id: 'light',     name: '暖灯光源', en: 'Light',     color: '#F59E0B', rgb: [245, 158, 11] },
];

const MAX_HISTORY = 35;

export function computeMapSize(imgW, imgH) {
  const maxLong = 800;
  if (!imgW || !imgH) return { width: 800, height: 343 };
  if (imgW >= imgH) {
    const w = maxLong;
    const h = Math.max(160, Math.round((imgH / imgW) * w));
    return { width: w, height: h };
  }
  const h = maxLong;
  const w = Math.max(160, Math.round((imgW / imgH) * h));
  return { width: w, height: h };
}

export function createLayerEngine(initW = 800, initH = 343) {
  let width = initW;
  let height = initH;

  // Per-layer metadata
  const layers = LAYER_DEFS.map((def) => ({
    ...def,
    visible: true,
    locked: false,
    solo: false,
  }));
  const layerById = Object.fromEntries(layers.map((l) => [l.id, l]));

  // Independent buffers
  let origDepth;
  let depthData;
  let wfFlowX;
  let wfFlowY;
  let wfMask;
  let lakeMask;
  let foliageMask;
  let mistMask;
  let lightMask;

  // Composited GPU buffers
  let depthRgba;
  let flowRgba;
  let envRgba;

  // Reusable offscreen overlay canvas
  const offOverlay = document.createElement('canvas');
  let offCtx = null;
  let offImgData = null;

  // Undo / Redo stacks
  const undoStack = [];
  const redoStack = [];

  function allocate(w, h) {
    width = w;
    height = h;
    const n = w * h;

    origDepth = new Float32Array(n);
    depthData = new Float32Array(n);
    origDepth.fill(0.42);
    depthData.fill(0.42);

    wfFlowX = new Uint8Array(n);
    wfFlowY = new Uint8Array(n);
    wfMask = new Uint8Array(n);
    wfFlowX.fill(128);
    wfFlowY.fill(128);

    lakeMask = new Uint8Array(n);
    foliageMask = new Uint8Array(n);
    mistMask = new Uint8Array(n);
    lightMask = new Uint8Array(n);

    depthRgba = new Uint8Array(n * 4);
    flowRgba = new Uint8Array(n * 4);
    envRgba = new Uint8Array(n * 4);

    offOverlay.width = w;
    offOverlay.height = h;
    offCtx = offOverlay.getContext('2d');
    offImgData = offCtx.createImageData(w, h);

    undoStack.length = 0;
    redoStack.length = 0;
    compositeAll();
  }

  function snapshotLayers(layerIds) {
    const entry = { width, height, data: {} };
    for (const id of layerIds) {
      if (id === 'depth') {
        entry.data.depth = new Float32Array(depthData);
      } else if (id === 'waterfall') {
        entry.data.waterfall = {
          flowX: new Uint8Array(wfFlowX),
          flowY: new Uint8Array(wfFlowY),
          mask: new Uint8Array(wfMask),
        };
      } else if (id === 'lake') {
        entry.data.lake = new Uint8Array(lakeMask);
      } else if (id === 'foliage') {
        entry.data.foliage = new Uint8Array(foliageMask);
      } else if (id === 'mist') {
        entry.data.mist = new Uint8Array(mistMask);
      } else if (id === 'light') {
        entry.data.light = new Uint8Array(lightMask);
      }
    }
    return entry;
  }

  function restoreSnapshot(snap) {
    if (!snap || snap.width !== width || snap.height !== height) return [];
    const touched = [];
    for (const [id, payload] of Object.entries(snap.data)) {
      touched.push(id);
      if (id === 'depth') {
        depthData.set(payload);
      } else if (id === 'waterfall') {
        wfFlowX.set(payload.flowX);
        wfFlowY.set(payload.flowY);
        wfMask.set(payload.mask);
      } else if (id === 'lake') {
        lakeMask.set(payload);
      } else if (id === 'foliage') {
        foliageMask.set(payload);
      } else if (id === 'mist') {
        mistMask.set(payload);
      } else if (id === 'light') {
        lightMask.set(payload);
      }
    }
    return touched;
  }

  function pushUndo(layerIds) {
    const ids = Array.isArray(layerIds) ? layerIds : [layerIds];
    if (!ids.length) return;
    undoStack.push(snapshotLayers(ids));
    if (undoStack.length > MAX_HISTORY) undoStack.shift();
    redoStack.length = 0;
  }

  function undo() {
    const snap = undoStack.pop();
    if (!snap) return null;
    const ids = Object.keys(snap.data);
    redoStack.push(snapshotLayers(ids));
    restoreSnapshot(snap);
    return compositeLayers(ids);
  }

  function redo() {
    const snap = redoStack.pop();
    if (!snap) return null;
    const ids = Object.keys(snap.data);
    undoStack.push(snapshotLayers(ids));
    restoreSnapshot(snap);
    return compositeLayers(ids);
  }

  function compositeDepth() {
    const n = width * height;
    const src = layerById.depth.visible ? depthData : origDepth;
    for (let i = 0; i < n; i++) {
      const v = Math.max(0, Math.min(255, Math.round(src[i] * 255)));
      const idx = i * 4;
      depthRgba[idx] = v;
      depthRgba[idx + 1] = v;
      depthRgba[idx + 2] = v;
      depthRgba[idx + 3] = 255;
    }
  }

  function compositeFlow() {
    const n = width * height;
    const wfVis = layerById.waterfall.visible;
    const lkVis = layerById.lake.visible;
    // Gentle lake drift vector (-0.18, +0.05) -> flowMag ≈ 0.187 (strictly < 0.35 wfFactor threshold)
    const lakeR = 105;
    const lakeG = 134;

    for (let i = 0; i < n; i++) {
      const wm = wfVis ? wfMask[i] : 0;
      const lm = lkVis ? lakeMask[i] : 0;
      const idx = i * 4;

      if (wm === 0 && lm === 0) {
        flowRgba[idx] = 128;
        flowRgba[idx + 1] = 128;
        flowRgba[idx + 2] = 0;
        flowRgba[idx + 3] = 255;
      } else if (wm > 0 && lm === 0) {
        flowRgba[idx] = wfFlowX[i];
        flowRgba[idx + 1] = wfFlowY[i];
        flowRgba[idx + 2] = wm;
        flowRgba[idx + 3] = 255;
      } else if (lm > 0 && wm === 0) {
        flowRgba[idx] = lakeR;
        flowRgba[idx + 1] = lakeG;
        flowRgba[idx + 2] = lm;
        flowRgba[idx + 3] = 255;
      } else {
        // Overlap: waterfall dominates direction proportionally to its mask strength
        const t = wm / (wm + lm * 0.45);
        flowRgba[idx] = Math.round(lakeR + (wfFlowX[i] - lakeR) * t);
        flowRgba[idx + 1] = Math.round(lakeG + (wfFlowY[i] - lakeG) * t);
        flowRgba[idx + 2] = Math.max(wm, lm);
        flowRgba[idx + 3] = 255;
      }
    }
  }

  function compositeEnv() {
    const n = width * height;
    const fVis = layerById.foliage.visible;
    const mVis = layerById.mist.visible;
    const lVis = layerById.light.visible;
    for (let i = 0; i < n; i++) {
      const idx = i * 4;
      envRgba[idx] = fVis ? foliageMask[i] : 0;
      envRgba[idx + 1] = mVis ? mistMask[i] : 0;
      envRgba[idx + 2] = lVis ? lightMask[i] : 0;
      envRgba[idx + 3] = 255;
    }
  }

  function compositeLayers(ids) {
    const set = new Set(ids);
    const dirty = { depth: false, flow: false, env: false };
    if (set.has('depth')) {
      compositeDepth();
      dirty.depth = true;
    }
    if (set.has('waterfall') || set.has('lake')) {
      compositeFlow();
      dirty.flow = true;
    }
    if (set.has('foliage') || set.has('mist') || set.has('light')) {
      compositeEnv();
      dirty.env = true;
    }
    return dirty;
  }

  function compositeAll() {
    compositeDepth();
    compositeFlow();
    compositeEnv();
    return { depth: true, flow: true, env: true };
  }

  function readImagePixels(img, w, h) {
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const ctx = c.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(img, 0, 0, w, h);
    return ctx.getImageData(0, 0, w, h).data;
  }

  function setDepthFromImage(img, { keepUndo = false } = {}) {
    if (keepUndo) pushUndo(['depth']);
    const data = readImagePixels(img, width, height);
    const n = width * height;
    for (let i = 0; i < n; i++) {
      const idx = i * 4;
      const lum = (data[idx] * 0.299 + data[idx + 1] * 0.587 + data[idx + 2] * 0.114) / 255;
      origDepth[i] = lum;
      depthData[i] = lum;
    }
    compositeDepth();
    return { depth: true, flow: false, env: false };
  }

  function setDepthFromFloat32(floatArr, { keepUndo = true } = {}) {
    if (floatArr.length !== width * height) {
      throw new Error('深度图尺寸与当前图层缓冲不匹配');
    }
    if (keepUndo) pushUndo(['depth']);
    origDepth.set(floatArr);
    depthData.set(floatArr);
    compositeDepth();
    return { depth: true, flow: false, env: false };
  }

  function setFlatDepth(val = 0.42) {
    origDepth.fill(val);
    depthData.fill(val);
    compositeDepth();
    return { depth: true, flow: false, env: false };
  }

  function loadMapsFromImages({ depthImg, flowImg, envImg }) {
    const n = width * height;
    wfFlowX.fill(128);
    wfFlowY.fill(128);
    wfMask.fill(0);
    lakeMask.fill(0);
    foliageMask.fill(0);
    mistMask.fill(0);
    lightMask.fill(0);

    if (depthImg) {
      setDepthFromImage(depthImg, { keepUndo: false });
    } else {
      setFlatDepth(0.42);
    }

    if (flowImg) {
      const data = readImagePixels(flowImg, width, height);
      for (let i = 0; i < n; i++) {
        const idx = i * 4;
        const r = data[idx];
        const g = data[idx + 1];
        const b = data[idx + 2];
        if (b < 2) continue;
        const fx = (r / 255) * 2 - 1;
        const fy = (g / 255) * 2 - 1;
        const mag = Math.hypot(fx, fy);
        // Cleanly separate directional waterfall pixels vs gentle lake pixels into independent buffers
        if (mag >= 0.42) {
          wfFlowX[i] = r;
          wfFlowY[i] = g;
          wfMask[i] = b;
        } else {
          lakeMask[i] = b;
        }
      }
    }

    if (envImg) {
      const data = readImagePixels(envImg, width, height);
      for (let i = 0; i < n; i++) {
        const idx = i * 4;
        foliageMask[i] = data[idx];
        mistMask[i] = data[idx + 1];
        lightMask[i] = data[idx + 2];
      }
    }

    undoStack.length = 0;
    redoStack.length = 0;
    return compositeAll();
  }

  function clearLayer(layerId) {
    const layer = layerById[layerId];
    if (!layer) return null;
    if (layer.locked) return { blocked: 'locked', layerId };
    pushUndo([layerId]);

    if (layerId === 'depth') {
      depthData.set(origDepth);
    } else if (layerId === 'waterfall') {
      wfFlowX.fill(128);
      wfFlowY.fill(128);
      wfMask.fill(0);
    } else if (layerId === 'lake') {
      lakeMask.fill(0);
    } else if (layerId === 'foliage') {
      foliageMask.fill(0);
    } else if (layerId === 'mist') {
      mistMask.fill(0);
    } else if (layerId === 'light') {
      lightMask.fill(0);
    }
    return compositeLayers([layerId]);
  }

  function getAffectedLayerIds(activeLayerId, tool, eraseAllUnlocked) {
    if (tool === 'eraser' && eraseAllUnlocked) {
      return layers.filter((l) => !l.locked).map((l) => l.id);
    }
    const layer = layerById[activeLayerId];
    if (!layer || layer.locked) return [];
    return [activeLayerId];
  }

  function paintDab({
    u, v, du, dv,
    activeLayerId,
    tool,
    depthSubMode = 'near',
    eraseAllUnlocked = false,
    radiusPx = 42,
    strength = 0.6,
    hardness = 0.45,
  }) {
    const targets = getAffectedLayerIds(activeLayerId, tool, eraseAllUnlocked);
    if (!targets.length) {
      return { blocked: 'locked', layerId: activeLayerId };
    }

    const cx = u * width;
    const cy = v * height;
    const r = Math.max(3, radiusPx * (Math.max(width, height) / 1200));
    const r2 = r * r;
    const x0 = Math.max(0, Math.floor(cx - r));
    const x1 = Math.min(width - 1, Math.ceil(cx + r));
    const y0 = Math.max(0, Math.floor(cy - r));
    const y1 = Math.min(height - 1, Math.ceil(cy + r));

    const len = Math.hypot(du, dv);
    let nx = 0;
    let ny = 1; // default downward waterfall direction if clicked in place
    if (len > 0.0004) {
      nx = du / len;
      ny = dv / len;
    }

    // Snapshot depth locally for smooth brush to avoid directional bias
    let depthCopy = null;
    if (tool === 'brush' && activeLayerId === 'depth' && depthSubMode === 'smooth') {
      const bw = x1 - x0 + 5;
      const bh = y1 - y0 + 5;
      depthCopy = { x0: Math.max(0, x0 - 2), y0: Math.max(0, y0 - 2), bw, bh };
      const ox = depthCopy.x0;
      const oy = depthCopy.y0;
      const buf = new Float32Array(bw * bh);
      for (let yy = 0; yy < bh; yy++) {
        const sy = Math.min(height - 1, oy + yy);
        for (let xx = 0; xx < bw; xx++) {
          const sx = Math.min(width - 1, ox + xx);
          buf[yy * bw + xx] = depthData[sy * width + sx];
        }
      }
      depthCopy.buf = buf;
    }

    const innerCore = hardness * 0.72;

    for (let y = y0; y <= y1; y++) {
      const dy = y - cy;
      for (let x = x0; x <= x1; x++) {
        const dx = x - cx;
        const d2 = dx * dx + dy * dy;
        if (d2 >= r2) continue;
        const distNorm = Math.sqrt(d2) / r;
        let t;
        if (distNorm <= innerCore) {
          t = 1.0;
        } else {
          const k = (distNorm - innerCore) / Math.max(0.001, 1.0 - innerCore);
          t = 1.0 - k * k * (3.0 - 2.0 * k);
        }
        const w = t * strength;
        const i = y * width + x;

        if (tool === 'brush') {
          if (activeLayerId === 'depth') {
            if (depthSubMode === 'near') {
              depthData[i] = Math.min(1.0, depthData[i] + 0.085 * w);
            } else if (depthSubMode === 'far') {
              depthData[i] = Math.max(0.0, depthData[i] - 0.085 * w);
            } else if (depthSubMode === 'smooth' && depthCopy) {
              let sum = 0;
              let cnt = 0;
              for (let ky = -2; ky <= 2; ky++) {
                const sy = Math.max(0, Math.min(depthCopy.bh - 1, (y + ky) - depthCopy.y0));
                for (let kx = -2; kx <= 2; kx++) {
                  const sx = Math.max(0, Math.min(depthCopy.bw - 1, (x + kx) - depthCopy.x0));
                  sum += depthCopy.buf[sy * depthCopy.bw + sx];
                  cnt++;
                }
              }
              const avg = sum / cnt;
              depthData[i] = depthData[i] + (avg - depthData[i]) * Math.min(1.0, w * 0.55);
            }
          } else if (activeLayerId === 'waterfall') {
            // Paint strong directional vector (mag ~ 0.92 so wfFactor = 1.0)
            const targetR = Math.round((nx * 0.48 + 0.5) * 255);
            const targetG = Math.round((ny * 0.48 + 0.5) * 255);
            const dirMix = Math.min(1, t * (len > 0.0004 ? 0.92 : 0.45));
            wfFlowX[i] = Math.round(wfFlowX[i] + (targetR - wfFlowX[i]) * dirMix);
            wfFlowY[i] = Math.round(wfFlowY[i] + (targetG - wfFlowY[i]) * dirMix);
            wfMask[i] = Math.min(255, Math.round(wfMask[i] + 255 * w * 0.68));
          } else if (activeLayerId === 'lake') {
            lakeMask[i] = Math.min(255, Math.round(lakeMask[i] + 255 * w * 0.65));
          } else if (activeLayerId === 'foliage') {
            foliageMask[i] = Math.min(255, Math.round(foliageMask[i] + 255 * w * 0.65));
          } else if (activeLayerId === 'mist') {
            mistMask[i] = Math.min(255, Math.round(mistMask[i] + 255 * w * 0.62));
          } else if (activeLayerId === 'light') {
            lightMask[i] = Math.min(255, Math.round(lightMask[i] + 255 * w * 0.72));
          }
        } else if (tool === 'eraser') {
          const eraseFactor = Math.min(1, w * 0.92);
          for (const tid of targets) {
            if (tid === 'depth') {
              depthData[i] = depthData[i] + (origDepth[i] - depthData[i]) * eraseFactor;
            } else if (tid === 'waterfall') {
              wfFlowX[i] = Math.round(wfFlowX[i] + (128 - wfFlowX[i]) * eraseFactor);
              wfFlowY[i] = Math.round(wfFlowY[i] + (128 - wfFlowY[i]) * eraseFactor);
              wfMask[i] = Math.max(0, Math.round(wfMask[i] * (1.0 - eraseFactor)));
            } else if (tid === 'lake') {
              lakeMask[i] = Math.max(0, Math.round(lakeMask[i] * (1.0 - eraseFactor)));
            } else if (tid === 'foliage') {
              foliageMask[i] = Math.max(0, Math.round(foliageMask[i] * (1.0 - eraseFactor)));
            } else if (tid === 'mist') {
              mistMask[i] = Math.max(0, Math.round(mistMask[i] * (1.0 - eraseFactor)));
            } else if (tid === 'light') {
              lightMask[i] = Math.max(0, Math.round(lightMask[i] * (1.0 - eraseFactor)));
            }
          }
        }
      }
    }

    return compositeLayers(targets);
  }

  function getLayerStats() {
    const n = width * height;
    const step = 4; // fast subsampled coverage check
    let dDiff = 0, wf = 0, lk = 0, fo = 0, mi = 0, li = 0;
    const total = Math.ceil(n / step);
    for (let i = 0; i < n; i += step) {
      if (Math.abs(depthData[i] - origDepth[i]) > 0.015) dDiff++;
      if (wfMask[i] > 18) wf++;
      if (lakeMask[i] > 18) lk++;
      if (foliageMask[i] > 18) fo++;
      if (mistMask[i] > 18) mi++;
      if (lightMask[i] > 18) li++;
    }
    return {
      depth: dDiff / total,
      waterfall: wf / total,
      lake: lk / total,
      foliage: fo / total,
      mist: mi / total,
      light: li / total,
    };
  }

  function renderOverlay(ctx, cw, ch, {
    showHotspots,
    activeLayerId,
    tool,
    cursor,
    brushRadius,
    brushHardness,
    viewMode,
  }) {
    ctx.clearRect(0, 0, cw, ch);

    const soloLayer = layers.find((l) => l.solo);
    const shouldRenderMask = viewMode !== 2 && (showHotspots || Boolean(soloLayer));

    if (shouldRenderMask && offImgData) {
      const out = offImgData.data;
      const n = width * height;
      const onlyId = soloLayer ? soloLayer.id : null;

      for (let i = 0; i < n; i++) {
        const idx = i * 4;
        let rSum = 0, gSum = 0, bSum = 0, wSum = 0, maxA = 0;

        const addChannel = (id, val, alphaScale) => {
          if (val < 0.03) return;
          if (onlyId && onlyId !== id) return;
          const l = layerById[id];
          if (!l.visible) return;
          const boost = (onlyId === id || id === activeLayerId) ? 1.15 : 0.72;
          rSum += l.rgb[0] * val;
          gSum += l.rgb[1] * val;
          bSum += l.rgb[2] * val;
          wSum += val;
          maxA = Math.max(maxA, val * alphaScale * boost);
        };

        // For depth hotspot: show edited delta from original depth in indigo/coral
        if (onlyId === 'depth' || (showHotspots && activeLayerId === 'depth')) {
          const diff = depthData[i] - origDepth[i];
          if (Math.abs(diff) > 0.015 && layerById.depth.visible) {
            const v = Math.min(1, Math.abs(diff) * 3.0);
            if (diff > 0) {
              rSum += 99 * v; gSum += 102 * v; bSum += 241 * v;
            } else {
              rSum += 244 * v; gSum += 114 * v; bSum += 182 * v;
            }
            wSum += v;
            maxA = Math.max(maxA, v * 0.52);
          }
        }

        addChannel('waterfall', wfMask[i] / 255, 0.50);
        addChannel('lake',      lakeMask[i] / 255, 0.42);
        addChannel('foliage',   foliageMask[i] / 255, 0.44);
        addChannel('mist',      mistMask[i] / 255, 0.42);
        addChannel('light',     lightMask[i] / 255, 0.58);

        if (wSum < 0.03) {
          out[idx + 3] = 0;
        } else {
          out[idx]     = Math.min(255, Math.round(rSum / wSum));
          out[idx + 1] = Math.min(255, Math.round(gSum / wSum));
          out[idx + 2] = Math.min(255, Math.round(bSum / wSum));
          out[idx + 3] = Math.min(170, Math.round(Math.min(0.66, maxA) * 255));
        }
      }

      offCtx.putImageData(offImgData, 0, 0);
      ctx.save();
      ctx.imageSmoothingEnabled = true;
      ctx.drawImage(offOverlay, 0, 0, cw, ch);
      ctx.restore();

      // Draw waterfall directional arrows if waterfall is visible & not filtered out by another solo layer
      if (layerById.waterfall.visible && (!onlyId || onlyId === 'waterfall')) {
        ctx.save();
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.92)';
        ctx.fillStyle = 'rgba(255, 255, 255, 0.92)';
        ctx.shadowColor = 'rgba(14, 165, 233, 0.75)';
        ctx.shadowBlur = 4;
        ctx.lineWidth = Math.max(1.2, cw / 900);
        const cols = Math.max(18, Math.round(36 * (width / 800)));
        const rows = Math.max(12, Math.round(cols * (height / width)));
        for (let ry = 0; ry < rows; ry++) {
          for (let rx = 0; rx < cols; rx++) {
            const u = (rx + 0.5) / cols;
            const v = (ry + 0.5) / rows;
            const mx = Math.floor(u * width);
            const my = Math.floor(v * height);
            const idx = my * width + mx;
            const wm = wfMask[idx] / 255;
            if (wm < 0.14) continue;
            const dx = (wfFlowX[idx] / 255) * 2 - 1;
            const dy = (wfFlowY[idx] / 255) * 2 - 1;
            const mag = Math.hypot(dx, dy);
            if (mag < 0.08) continue;

            const px = u * cw;
            const py = v * ch;
            const len = Math.min(22, (8 + mag * 14) * (cw / 1100));
            const ex = px + (dx / mag) * len;
            const ey = py + (dy / mag) * len;

            ctx.beginPath();
            ctx.moveTo(px, py);
            ctx.lineTo(ex, ey);
            ctx.stroke();

            const ang = Math.atan2(ey - py, ex - px);
            const head = Math.max(3.5, 4.5 * (cw / 1100));
            ctx.beginPath();
            ctx.moveTo(ex, ey);
            ctx.lineTo(ex - Math.cos(ang - 0.55) * head, ey - Math.sin(ang - 0.55) * head);
            ctx.lineTo(ex - Math.cos(ang + 0.55) * head, ey - Math.sin(ang + 0.55) * head);
            ctx.closePath();
            ctx.fill();
          }
        }
        ctx.restore();
      }
    }

    // Draw crisp brush / eraser reticle
    if (cursor && (tool === 'brush' || tool === 'eraser')) {
      const scaleRef = Math.max(cw, ch) / 1200;
      const rCss = Math.max(4, brushRadius * scaleRef);
      const active = layerById[activeLayerId];
      const strokeColor = tool === 'eraser' ? '#EF4444' : (active ? active.color : '#18181B');
      const cx = cursor.u * cw;
      const cy = cursor.v * ch;

      ctx.save();
      // Outer crisp contrast halo
      ctx.beginPath();
      ctx.arc(cx, cy, rCss, 0, Math.PI * 2);
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.9)';
      ctx.lineWidth = 3.2;
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(cx, cy, rCss, 0, Math.PI * 2);
      ctx.strokeStyle = strokeColor;
      ctx.lineWidth = 1.6;
      if (tool === 'eraser') ctx.setLineDash([5, 4]);
      ctx.stroke();
      ctx.setLineDash([]);

      // Inner hardness ring
      if (brushHardness > 0.08) {
        ctx.beginPath();
        ctx.arc(cx, cy, rCss * brushHardness * 0.72, 0, Math.PI * 2);
        ctx.strokeStyle = 'rgba(255,255,255,0.45)';
        ctx.lineWidth = 1;
        ctx.stroke();
      }

      // Tiny center dot
      ctx.beginPath();
      ctx.arc(cx, cy, 2, 0, Math.PI * 2);
      ctx.fillStyle = strokeColor;
      ctx.fill();
      ctx.restore();
    }
  }

  function exportStateSnapshot() {
    return {
      width,
      height,
      meta: layers.map((l) => ({ id: l.id, visible: l.visible, locked: l.locked })),
      origDepth: new Float32Array(origDepth),
      depthData: new Float32Array(depthData),
      wfFlowX: new Uint8Array(wfFlowX),
      wfFlowY: new Uint8Array(wfFlowY),
      wfMask: new Uint8Array(wfMask),
      lakeMask: new Uint8Array(lakeMask),
      foliageMask: new Uint8Array(foliageMask),
      mistMask: new Uint8Array(mistMask),
      lightMask: new Uint8Array(lightMask),
    };
  }

  function importStateSnapshot(snap) {
    if (!snap || !snap.width || !snap.height) return null;
    allocate(snap.width, snap.height);
    if (snap.origDepth?.length === origDepth.length) origDepth.set(snap.origDepth);
    if (snap.depthData?.length === depthData.length) depthData.set(snap.depthData);
    if (snap.wfFlowX?.length === wfFlowX.length) wfFlowX.set(snap.wfFlowX);
    if (snap.wfFlowY?.length === wfFlowY.length) wfFlowY.set(snap.wfFlowY);
    if (snap.wfMask?.length === wfMask.length) wfMask.set(snap.wfMask);
    if (snap.lakeMask?.length === lakeMask.length) lakeMask.set(snap.lakeMask);
    if (snap.foliageMask?.length === foliageMask.length) foliageMask.set(snap.foliageMask);
    if (snap.mistMask?.length === mistMask.length) mistMask.set(snap.mistMask);
    if (snap.lightMask?.length === lightMask.length) lightMask.set(snap.lightMask);
    if (Array.isArray(snap.meta)) {
      for (const m of snap.meta) {
        const l = layerById[m.id];
        if (l) {
          if (typeof m.visible === 'boolean') l.visible = m.visible;
          if (typeof m.locked === 'boolean') l.locked = m.locked;
        }
      }
    }
    return compositeAll();
  }

  allocate(initW, initH);

  return {
    layers,
    getLayer: (id) => layerById[id],
    getSize: () => ({ width, height }),
    getBuffers: () => ({ depthRgba, flowRgba, envRgba }),
    getRawLayers: () => ({ origDepth, depthData, wfFlowX, wfFlowY, wfMask, lakeMask, foliageMask, mistMask, lightMask }),
    allocate,
    exportStateSnapshot,
    importStateSnapshot,
    setDepthFromImage,
    setDepthFromFloat32,
    setFlatDepth,
    loadMapsFromImages,
    clearLayer,
    getAffectedLayerIds,
    pushUndo,
    undo,
    redo,
    canUndo: () => undoStack.length > 0,
    canRedo: () => redoStack.length > 0,
    compositeLayers,
    compositeAll,
    paintDab,
    getLayerStats,
    renderOverlay,
  };
}
