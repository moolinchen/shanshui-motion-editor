export const BUILTIN_SCENES = {
  autumn: {
    id: 'autumn',
    name: '秋曮瀑亭',
    subtitle: '青绿浅绛 · 瀑布亭台',
    color: './assets/autumn_color.png',
    depth: './assets/autumn_depth.png',
    flow: './assets/autumn_flow.png',
    env: './assets/autumn_env.png',
    mistColor: [0.97, 0.88, 0.72],
    defaultMoonX: 0.755,
    defaultMoonY: 0.16,
  },
  moonlit: {
    id: 'moonlit',
    name: '月夜竹谷',
    subtitle: '靛青水墨 · 溪竹山岚',
    color: './assets/moonlit_color.png',
    depth: './assets/moonlit_depth.png',
    flow: './assets/moonlit_flow.png',
    env: './assets/moonlit_env.png',
    mistColor: [0.76, 0.85, 0.92],
    defaultMoonX: 0.72,
    defaultMoonY: 0.18,
  },
};

export const DEFAULT_PARAMS = {
  depthStrength: 0.72,
  orbitDeg: 5.0,
  breathing: true,

  waterSpeed: 0.68,
  flowAmpPx: 20,
  ripplePct: 70,
  shimmerAmp: 0.48,

  windSpeed: 1.15,
  windAmpPx: 3.6,

  mistPct: 90,
  mistSpeed: 1.10,
  mistDepthThresh: 0.50,

  lightPct: 85,
  lightSpeed: 0.90,

  rainPct: 0,
  dropPct: 0,
  windDir: 0.50, // -1.0 = 向左吹 (<-), 0.0 = 垂直, +1.0 = 向右吹 (->)

  tod: 0.5,
  todEnabled: false,
  todAuto: false,
  moonX: 0.755,
  moonY: 0.16,
  moonSize: 1.0,

  // Orthogonal weather overlay toggles (non-destructive!)
  windBoost: false,
  rainOverlay: false,
};

/**
 * Per-layer parameter defaults for scoped single-layer reset (↺)
 */
export const LAYER_PARAM_KEYS = {
  atmosphere: ['moonX', 'moonY', 'moonSize', 'windDir', 'rainPct', 'dropPct', 'windBoost', 'rainOverlay'],
  depth:      ['depthStrength', 'orbitDeg', 'breathing'],
  waterfall:  ['waterSpeed', 'flowAmpPx', 'shimmerAmp'],
  lake:       ['ripplePct', 'shimmerAmp'],
  foliage:    ['windAmpPx', 'windSpeed'],
  mist:       ['mistPct', 'mistSpeed', 'mistDepthThresh', 'windDir'],
  light:      ['lightPct', 'lightSpeed'],
};

/**
 * 3x2 Orthogonal Visual Preset Cards (matching ref_ui.jpg "Effects" grid):
 *   - Lighting cards (kind: 'lighting'): ONLY update todEnabled + tod, NEVER touch water/foliage/mist/light/depth/rain!
 *   - Weather cards  (kind: 'weather') : Toggle wind gust / rain+drops ON/OFF orthogonally; remember user baseline so turning OFF restores exact custom values!
 */
export const VISUAL_PRESETS = [
  {
    id: 'original',
    kind: 'lighting',
    label: '原画',
    desc: '仅保留原画色彩，不覆盖已调动态参数',
    gradient: 'linear-gradient(145deg, #d7e3d8 0%, #a5c4b0 45%, #5b786c 100%)',
    patch: { todEnabled: false },
  },
  {
    id: 'day',
    kind: 'lighting',
    label: '清昼',
    desc: '切换至清昼天光，保留所有水/树/雾/灯参数',
    gradient: 'linear-gradient(155deg, #c6e6f5 0%, #e7f3ee 48%, #77a896 100%)',
    patch: { todEnabled: true, tod: 0.0 },
  },
  {
    id: 'dusk',
    kind: 'lighting',
    label: '金昏',
    desc: '切换至金昏夕照，保留所有水/树/雾/灯参数',
    gradient: 'linear-gradient(150deg, #f7d08a 0%, #e08d58 52%, #594148 100%)',
    patch: { todEnabled: true, tod: 0.48 },
  },
  {
    id: 'night',
    kind: 'lighting',
    label: '月夜',
    desc: '切换至靛青月夜，保留所有水/树/雾/灯参数',
    gradient: 'linear-gradient(155deg, #1b2f4d 0%, #2a496f 52%, #101d31 100%)',
    patch: { todEnabled: true, tod: 1.0 },
  },
  {
    id: 'wind',
    kind: 'weather',
    toggleKey: 'windBoost',
    label: '山风',
    desc: '开关山风叠加（增益风速与流岚，关闭即还原基准）',
    gradient: 'linear-gradient(150deg, #dce6ec 0%, #9ab4b8 50%, #44656c 100%)',
  },
  {
    id: 'rain',
    kind: 'weather',
    toggleKey: 'rainOverlay',
    label: '微雨',
    desc: '开关微雨叠加（斜雨与镜面水滴，可与任意时辰组合）',
    gradient: 'linear-gradient(155deg, #9db1c4 0%, #637991 52%, #2c3e52 100%)',
  },
];
