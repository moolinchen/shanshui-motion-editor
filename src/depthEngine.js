/**
 * Pure-Browser Offline Depth Estimation Engine (T046)
 * Uses @huggingface/transformers (ONNX Runtime Web) + onnx-community/depth-anything-v2-small
 * Priority: WebGPU -> automatic fallback to WASM.
 * Models are cached automatically in browser CacheStorage after first download.
 */

const MODEL_ID = 'onnx-community/depth-anything-v2-small';
const CDN_URLS = [
  'https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.4.0',
  'https://unpkg.com/@huggingface/transformers@3.4.0',
];

let transformersMod = null;
let estimatorPromise = null;
let activeBackend = null; // 'webgpu' | 'wasm'

export async function detectPreferredBackend() {
  try {
    if (typeof navigator !== 'undefined' && navigator.gpu) {
      const adapter = await navigator.gpu.requestAdapter();
      if (adapter) return 'webgpu';
    }
  } catch {
    // ignore WebGPU probe errors
  }
  return 'wasm';
}

export function getEngineStatus() {
  return {
    loaded: Boolean(estimatorPromise && activeBackend),
    backend: activeBackend,
    modelId: MODEL_ID,
  };
}

async function loadTransformersLib(onProgress) {
  if (transformersMod) return transformersMod;
  let lastErr = null;
  for (let i = 0; i < CDN_URLS.length; i++) {
    const url = CDN_URLS[i];
    try {
      onProgress?.({
        stage: 'lib',
        percent: 5 + i * 3,
        message: `正在加载浏览器推理运行时 (${i === 0 ? 'jsDelivr' : 'unpkg'})…`,
      });
      const mod = await import(/* @vite-ignore */ url);
      if (mod && mod.pipeline) {
        if (mod.env) {
          mod.env.allowLocalModels = false;
          mod.env.useBrowserCache = true;
        }
        transformersMod = mod;
        return mod;
      }
    } catch (err) {
      lastErr = err;
    }
  }
  const e = new Error('无法加载 Transformers.js 运行时（当前可能离线或 CDN 不可达）。可联网缓存一次，或直接上传外部深度图。');
  e.code = 'OFFLINE_OR_NETWORK';
  e.cause = lastErr;
  throw e;
}

async function getEstimator(onProgress) {
  if (estimatorPromise) return estimatorPromise;

  const mod = await loadTransformersLib(onProgress);
  const preferred = await detectPreferredBackend();
  const candidates = preferred === 'webgpu' ? ['webgpu', 'wasm'] : ['wasm'];

  const progressTracker = new Map();
  const handleModelProgress = (ev) => {
    if (!ev) return;
    if (ev.status === 'progress' && ev.file) {
      progressTracker.set(ev.file, {
        loaded: ev.loaded || 0,
        total: ev.total || 0,
        progress: typeof ev.progress === 'number' ? ev.progress : 0,
      });
      let sumLoaded = 0;
      let sumTotal = 0;
      for (const item of progressTracker.values()) {
        sumLoaded += item.loaded;
        sumTotal += item.total;
      }
      const pct = sumTotal > 0 ? Math.round((sumLoaded / sumTotal) * 100) : Math.round(ev.progress || 0);
      const mapped = Math.min(82, 10 + Math.round(pct * 0.72));
      const shortName = ev.file.split('/').pop();
      onProgress?.({
        stage: 'download',
        percent: mapped,
        message: `加载模型 ${shortName} (${pct}%)…`,
      });
    } else if (ev.status === 'initiate' && ev.file) {
      onProgress?.({
        stage: 'download',
        percent: 12,
        message: `检查本地缓存 ${ev.file.split('/').pop()}…`,
      });
    } else if (ev.status === 'ready') {
      onProgress?.({
        stage: 'init',
        percent: 84,
        message: '模型已就绪，准备推理…',
      });
    }
  };

  let lastErr = null;
  for (const device of candidates) {
    try {
      onProgress?.({
        stage: 'init',
        percent: 10,
        message: `初始化 Depth Anything V2 Small (${device.toUpperCase()})…`,
      });
      const p = await mod.pipeline('depth-estimation', MODEL_ID, {
        device,
        dtype: device === 'webgpu' ? 'fp32' : 'q8',
        progress_callback: handleModelProgress,
      });
      activeBackend = device;
      estimatorPromise = Promise.resolve(p);
      return p;
    } catch (err) {
      lastErr = err;
      console.warn(`[DepthEngine] Backend ${device} failed:`, err);
    }
  }

  estimatorPromise = null;
  activeBackend = null;
  const e = new Error('Depth Anything V2 Small 初始化失败（可能处于离线状态且尚未缓存模型，或设备内存不足）。建议重试或手动上传外部深度图。');
  e.code = 'OFFLINE_OR_NETWORK';
  e.cause = lastErr;
  throw e;
}

function preprocessImageToCanvas(img, maxLongEdge = 640) {
  const srcW = img.naturalWidth || img.width;
  const srcH = img.naturalHeight || img.height;
  let w = srcW;
  let h = srcH;
  if (Math.max(srcW, srcH) > maxLongEdge) {
    if (srcW >= srcH) {
      w = maxLongEdge;
      h = Math.max(64, Math.round((srcH / srcW) * w));
    } else {
      h = maxLongEdge;
      w = Math.max(64, Math.round((srcW / srcH) * h));
    }
  }
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  ctx.drawImage(img, 0, 0, w, h);
  return canvas;
}

function normalizeAndResample(rawValues, srcW, srcH, dstW, dstH) {
  // Robust 1st–99th percentile normalization so single outlier pixels don't flatten the scene
  const n = srcW * srcH;
  const sampleStep = Math.max(1, Math.floor(n / 4096));
  const samples = [];
  for (let i = 0; i < n; i += sampleStep) {
    const v = rawValues[i];
    if (Number.isFinite(v)) samples.push(v);
  }
  samples.sort((a, b) => a - b);
  const lo = samples[Math.floor(samples.length * 0.01)] ?? 0;
  const hi = samples[Math.floor(samples.length * 0.99)] ?? 1;
  const span = Math.max(1e-5, hi - lo);

  const normSrc = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const v = (rawValues[i] - lo) / span;
    normSrc[i] = Math.max(0.01, Math.min(0.99, v));
  }

  // Bilinear resample to target map size
  const dst = new Float32Array(dstW * dstH);
  for (let y = 0; y < dstH; y++) {
    const gy = ((y + 0.5) / dstH) * srcH - 0.5;
    const y0 = Math.max(0, Math.min(srcH - 1, Math.floor(gy)));
    const y1 = Math.max(0, Math.min(srcH - 1, y0 + 1));
    const fy = Math.max(0, Math.min(1, gy - y0));

    for (let x = 0; x < dstW; x++) {
      const gx = ((x + 0.5) / dstW) * srcW - 0.5;
      const x0 = Math.max(0, Math.min(srcW - 1, Math.floor(gx)));
      const x1 = Math.max(0, Math.min(srcW - 1, x0 + 1));
      const fx = Math.max(0, Math.min(1, gx - x0));

      const v00 = normSrc[y0 * srcW + x0];
      const v10 = normSrc[y0 * srcW + x1];
      const v01 = normSrc[y1 * srcW + x0];
      const v11 = normSrc[y1 * srcW + x1];

      const top = v00 + (v10 - v00) * fx;
      const bot = v01 + (v11 - v01) * fx;
      dst[y * dstW + x] = top + (bot - top) * fy;
    }
  }

  // Gentle separable smoothing (radius 2) for silk-smooth 3D mesh deformation
  const tmp = new Float32Array(dstW * dstH);
  const rad = 2;
  for (let y = 0; y < dstH; y++) {
    const row = y * dstW;
    for (let x = 0; x < dstW; x++) {
      let sum = 0;
      let cnt = 0;
      for (let k = -rad; k <= rad; k++) {
        const xx = Math.max(0, Math.min(dstW - 1, x + k));
        sum += dst[row + xx];
        cnt++;
      }
      tmp[row + x] = sum / cnt;
    }
  }
  for (let y = 0; y < dstH; y++) {
    for (let x = 0; x < dstW; x++) {
      let sum = 0;
      let cnt = 0;
      for (let k = -rad; k <= rad; k++) {
        const yy = Math.max(0, Math.min(dstH - 1, y + k));
        sum += tmp[yy * dstW + x];
        cnt++;
      }
      dst[y * dstW + x] = sum / cnt;
    }
  }
  return dst;
}

/**
 * Run Depth Anything V2 Small entirely inside the browser.
 * Returns { depth: Float32Array(targetW * targetH), backend: 'webgpu'|'wasm', elapsedMs: number }
 */
export async function estimateDepthOffline(img, targetW, targetH, onProgress) {
  const t0 = performance.now();
  const estimator = await getEstimator(onProgress);

  onProgress?.({
    stage: 'infer',
    percent: 88,
    message: `正在本地推理 3D 深度 (${(activeBackend || 'wasm').toUpperCase()})…`,
  });

  const inputCanvas = preprocessImageToCanvas(img, 640);
  let inputArg = inputCanvas.toDataURL('image/png');
  if (transformersMod?.RawImage?.fromCanvas) {
    try {
      inputArg = transformersMod.RawImage.fromCanvas(inputCanvas);
    } catch {
      // fallback to data URL
    }
  }

  const output = await estimator(inputArg);
  onProgress?.({
    stage: 'post',
    percent: 95,
    message: '正在上采样并平滑 3D 深度网格…',
  });

  let rawData = null;
  let srcW = 0;
  let srcH = 0;

  if (output?.predicted_depth?.data && output.predicted_depth.dims) {
    const dims = output.predicted_depth.dims;
    srcH = dims[dims.length - 2];
    srcW = dims[dims.length - 1];
    rawData = output.predicted_depth.data;
  } else if (output?.depth?.data && output.depth.width && output.depth.height) {
    srcW = output.depth.width;
    srcH = output.depth.height;
    const ch = output.depth.channels || 1;
    if (ch === 1) {
      rawData = output.depth.data;
    } else {
      rawData = new Float32Array(srcW * srcH);
      for (let i = 0; i < srcW * srcH; i++) {
        rawData[i] = output.depth.data[i * ch];
      }
    }
  } else {
    throw new Error('深度推理返回格式异常');
  }

  const depth = normalizeAndResample(rawData, srcW, srcH, targetW, targetH);
  const elapsedMs = Math.round(performance.now() - t0);

  onProgress?.({
    stage: 'done',
    percent: 100,
    message: `深度图生成完成 (${(elapsedMs / 1000).toFixed(1)}s · ${(activeBackend || 'wasm').toUpperCase()})`,
  });

  return { depth, backend: activeBackend || 'wasm', elapsedMs };
}
