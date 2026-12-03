# Shanshui Motion Editor

**English** | [简体中文](./README.zh-CN.md) | **[🚀 Live Demo](https://moolinchen.github.io/shanshui-motion-editor/)**

> **Try it online right now (no installation required):** https://moolinchen.github.io/shanshui-motion-editor/

A pure-frontend, zero-build, cross-platform 2.5D living landscape scene editor. Import any 2D painting or illustration of any aspect ratio, generate a 3D depth map offline right inside your browser with **Depth Anything V2 Small** (WebGPU / WASM), paint independent water, foliage, mountain mist, and warm lantern layers, preview real-time Day / Dusk / Moonlit Night relighting and organic weather dynamics, and export standardized texture maps + JSON configs for game engines or web runtime.

![Shanshui Motion Editor Workbench](./docs/screenshots/workbench-depth.jpg)

---

## Key Features

- **Zero External API & Zero Build Step**
  - Pure native ES Modules + WebGL 1.0 + HTML5 Canvas. Serve with any static HTTP server (or GitHub Pages) on macOS / Windows / Linux.
- **In-Browser Offline 3D Depth Generation**
  - Runs [`onnx-community/depth-anything-v2-small`](https://huggingface.co/onnx-community/depth-anything-v2-small) directly in the browser via `@huggingface/transformers` (prefers **WebGPU**, automatically falls back to **WASM**).
  - Model weights are cached locally in browser `CacheStorage` after the first run; your artwork never leaves your machine.
  - Also supports uploading external high-precision grayscale depth maps (`PNG / JPG / WebP`) and local brush touch-ups (`Near / Far / Smooth`, with non-destructive eraser restore).
- **6-Layer Independent Memory Buffers & Isolated Erasing**
  - Six completely isolated typed-array layers in memory, composited on demand into a standard 3-map GPU pipeline:
    1. **Depth Space (`深度空间`)** — 3D parallax mesh displacement & local sculpting
    2. **Waterfall Flow (`瀑布流向`)** — directional flow vectors + dual-phase advection + water filaments
    3. **Lake Ripples (`湖面波纹`)** — calm horizontal wave distortion + shimmering glints (strictly separated from waterfall flow)
    4. **Foliage Wind (`树叶风场`)** — low-frequency coherent canopy breeze sway
    5. **Mountain Mist (`山岚云雾`)** — dual-layer Inigo Quilez domain-warped drifting clouds with depth-gated foreground occlusion
    6. **Warm Lanterns (`暖灯光源`)** — organic candle/lantern breathing glow & synchronized lake reflections
  - **Strict Per-Layer Erasing**: The eraser defaults to erasing **only the currently selected layer**, never accidentally damaging overlapping channels (optional toggle for all unlocked layers).
  - Supports per-layer **Lock (`🔒`)**, **Visibility (`👁️`)**, **Solo Hotspot (`✦`)**, and **35-step Undo / Redo**.
- **Unified Physical Wind Field & Organic Weather**
  - Single unified **Wind Direction (`-100% ← 0% ↓ +100% →`)** synchronizes rain streak slant, mountain mist drift velocity, and foliage wind wave direction.
  - 4-layer organic rain shader with per-drop randomized thickness, slant jitter, length, opacity, and sub-pixel anti-aliasing, paired with first-person sliding screen raindrops.
  - Continuous **Day → Dusk → Moonlit Night** depth-normal relighting with procedural full moon behind mountains and moonlit lake reflections.
- **Selection-Driven Contextual Workbench & Non-Destructive Persistence**
  - Selecting an item in the left Outliner (`Global Atmosphere` + 6 layers) dynamically switches the right Inspector to that layer's dedicated parameters; Brush / Eraser controls dock cleanly inside the right panel with **zero canvas occlusion**.
  - **Orthogonal Presets**: Switching lighting cards (`Original / Day / Dusk / Night`) never overwrites custom water/foliage/mist/light sliders; `Wind` and `Rain` toggle orthogonally on top of any time of day.
  - **Automatic IndexedDB Persistence**: Parameters, generated 3D depth maps, and all 6 painted layers auto-save per scene across scene switches and page reloads, plus custom named preset snapshots (`+ Save Current`).
- **Standardized Export & One-Click Reload**
  - Exports `depth.png`, `flow.png`, `env.png`, `scene_config.json`, and `color.png` individually or as a zero-dependency `.zip` bundle that can be dragged right back onto the canvas to resume editing.

---

## Screenshots

| Moonlit Night + Unified Wind & Organic Rain | Per-Layer Isolated Eraser & Flow Hotspots |
| :---: | :---: |
| ![Moonlit Night and Rain](./docs/screenshots/night-rain-wind.jpg) | ![Per-Layer Eraser and Flow Vectors](./docs/screenshots/layer-eraser.jpg) |

---

## Quick Start

Because ES Modules and WebGL textures require an HTTP origin (not `file://`), start any local static server in the repository root:

```bash
# Option 1: Python 3 (built-in on macOS / Linux)
python3 -m http.server 8040

# Option 2: Node.js
npx serve -l 8040 .
```

Then open **`http://127.0.0.1:8040/`** in Chrome, Edge, or Safari.

> **Tip**: Two complete sample scenes (*Autumn Waterfall Pavilion* and *Moonlit Bamboo Valley*) are bundled in `assets/` so you can test every feature immediately. Drag and drop any local PNG/JPG/WebP onto the canvas to start with your own artwork.

---

## Keyboard Shortcuts

| Shortcut | Action |
|---|---|
| `V` | Preview / Hand tool |
| `B` | Layer Brush (active paintable layer) |
| `E` | Layer Eraser (active layer only by default) |
| `[` / `]` | Decrease / Increase brush size |
| `H` | Toggle hotspot overlay |
| `Space + Drag` | Pan canvas |
| `Mouse Wheel` | Zoom around cursor (`25% – 400%`) |
| `0` / Double-click canvas | Reset zoom to Fit |
| `⌘Z` / `Ctrl+Z` | Undo (up to 35 steps) |
| `⌘⇧Z` / `Ctrl+Y` | Redo |

---

## Exported Asset Specification

Exporting a bundle produces a game-engine-ready package:

| File | Encoding |
|---|---|
| `color.png` | Original 2D scene artwork |
| `depth.png` | Grayscale depth map (`0` = far sky, `255` = nearest foreground, includes local brush refinements) |
| `flow.png` | `R` = flowX (`128` = 0), `G` = flowY (`128` = 0, `>128` downward), `B` = water mask (`\|flow\| >= 0.42` triggers directional waterfall; `< 0.42` triggers calm lake ripples) |
| `env.png` | `R` = foliage sway mask, `G` = mountain mist mask, `B` = warm lantern glow mask |
| `scene_config.json` | Complete shader parameters, unified wind direction, layer metadata, and custom presets (`schema: wangchuan-landscape-scene/v1`) |

---

## Project Structure

```text
shanshui-motion-editor/
├── index.html              # Workbench layout & contextual inspector markup
├── styles/
│   └── editor.css          # Light floating studio theme
├── src/
│   ├── app.js              # State, outliner-inspector binding, interactions & render loop
│   ├── layers.js           # 6-layer isolated typed-array engine, compositing & undo/redo
│   ├── shader.js           # WebGL vertex/fragment shaders (3D depth mesh, water, mist, rain, ToD)
│   ├── renderer.js         # Dynamic aspect-ratio WebGL mesh & texture uploader
│   ├── depthEngine.js      # Offline Depth Anything V2 Small (Transformers.js WebGPU/WASM)
│   ├── presets.js          # Built-in scenes, defaults & orthogonal visual presets
│   ├── storage.js          # IndexedDB per-scene draft persistence & custom presets
│   └── io.js               # Zero-dependency PNG/JSON/Store-ZIP export & reload
├── assets/                 # Two bundled sample scenes (color, depth, flow, env)
└── docs/
    └── screenshots/        # README preview screenshots
```

---

## License

MIT License. See [LICENSE](./LICENSE) for details.
