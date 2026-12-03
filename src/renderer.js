import { VS, FS } from './shader.js?v=20261203c';

function compile(gl, type, src) {
  const s = gl.createShader(type);
  gl.shaderSource(s, src);
  gl.compileShader(s);
  if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
    throw new Error(gl.getShaderInfoLog(s) || 'Shader compile error');
  }
  return s;
}

function buildGrid(nx, ny) {
  const verts = new Float32Array((nx + 1) * (ny + 1) * 2);
  let p = 0;
  for (let j = 0; j <= ny; j++) {
    const v = j / ny;
    for (let i = 0; i <= nx; i++) {
      verts[p++] = i / nx;
      verts[p++] = v;
    }
  }
  const tris = new Uint16Array(nx * ny * 6);
  let t = 0;
  const row = nx + 1;
  for (let j = 0; j < ny; j++) {
    for (let i = 0; i < nx; i++) {
      const a = j * row + i;
      const b = a + 1;
      const c = a + row;
      const d = c + 1;
      tris[t++] = a; tris[t++] = c; tris[t++] = b;
      tris[t++] = b; tris[t++] = c; tris[t++] = d;
    }
  }
  return { verts, tris };
}

function makeTexture(gl) {
  const tex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  return tex;
}

export function createRenderer(canvas) {
  const gl = canvas.getContext('webgl', {
    alpha: false,
    antialias: true,
    preserveDrawingBuffer: true,
    powerPreference: 'high-performance',
  });
  if (!gl) throw new Error('当前浏览器不支持 WebGL');

  const prog = gl.createProgram();
  gl.attachShader(prog, compile(gl, gl.VERTEX_SHADER, VS));
  gl.attachShader(prog, compile(gl, gl.FRAGMENT_SHADER, FS));
  gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
    throw new Error(gl.getProgramInfoLog(prog) || 'WebGL program link error');
  }
  gl.useProgram(prog);

  const vbo = gl.createBuffer();
  const ibo = gl.createBuffer();
  const aUvLoc = gl.getAttribLocation(prog, 'aUv');
  let indexCount = 0;

  function rebuildGridForAspect(aspect) {
    const safeAspect = Math.max(0.35, Math.min(3.5, aspect || 1.77));
    // Target ~27,000 cells (well under 65535 Uint16 vertex cap), matching 252x108 at 2.333:1
    const targetCells = 27216;
    let nx = Math.round(Math.sqrt(targetCells * safeAspect));
    let ny = Math.round(targetCells / Math.max(1, nx));
    nx = Math.max(64, Math.min(280, nx));
    ny = Math.max(64, Math.min(240, ny));
    while ((nx + 1) * (ny + 1) >= 65500) {
      nx = Math.floor(nx * 0.92);
      ny = Math.floor(ny * 0.92);
    }
    const { verts, tris } = buildGrid(nx, ny);
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
    gl.bufferData(gl.ARRAY_BUFFER, verts, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(aUvLoc);
    gl.vertexAttribPointer(aUvLoc, 2, gl.FLOAT, false, 0, 0);

    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ibo);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, tris, gl.STATIC_DRAW);
    indexCount = tris.length;
  }

  rebuildGridForAspect(1600 / 686);

  const U = {};
  const count = gl.getProgramParameter(prog, gl.ACTIVE_UNIFORMS);
  for (let i = 0; i < count; i++) {
    const info = gl.getActiveUniform(prog, i);
    U[info.name] = gl.getUniformLocation(prog, info.name);
  }

  const colorTex = makeTexture(gl);
  const depthTex = makeTexture(gl);
  const flowTex = makeTexture(gl);
  const envTex = makeTexture(gl);

  let mapW = 800;
  let mapH = 343;

  function uploadImage(tex, img) {
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, 0);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img);
  }

  function uploadBuffer(tex, width, height, uint8Rgba) {
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, 0);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, uint8Rgba);
  }

  function resize(cssW, cssH, dpr = window.devicePixelRatio || 1) {
    const sc = Math.min(dpr, 2);
    const w = Math.max(1, Math.round(cssW * sc));
    const h = Math.max(1, Math.round(cssH * sc));
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
    gl.viewport(0, 0, w, h);
  }

  function render(opts) {
    const W = canvas.width;
    const H = canvas.height;
    const aspect = W / Math.max(H, 1);

    const flatMesh = opts.editing || opts.viewMode === 1 || opts.viewMode === 2;
    const effOrbitDeg = flatMesh ? 0 : opts.orbitDeg;
    const effDepth = flatMesh ? 0 : opts.depthStrength * 0.85;
    const orbitX = opts.curX * effOrbitDeg * (Math.PI / 180.0);
    const orbitY = opts.curY * effOrbitDeg * 0.55 * (Math.PI / 180.0);
    const panX = opts.curX * 0.08 * (effOrbitDeg / 10.0);
    const panY = -opts.curY * 0.04 * (effOrbitDeg / 10.0);
    const zoom = flatMesh ? 1.0 : 1.0 + 0.075 * (effOrbitDeg / 10.0);

    gl.clearColor(0.95, 0.96, 0.97, 1.0);
    gl.clearDepth(1.0);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.enable(gl.DEPTH_TEST);
    gl.useProgram(prog);

    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, colorTex); gl.uniform1i(U.uColorTex, 0);
    gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, depthTex); gl.uniform1i(U.uDepthTex, 1);
    gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, flowTex);  gl.uniform1i(U.uFlowTex, 2);
    gl.activeTexture(gl.TEXTURE3); gl.bindTexture(gl.TEXTURE_2D, envTex);   gl.uniform1i(U.uEnvTex, 3);

    gl.uniform1f(U.uAspect, aspect);
    gl.uniform2f(U.uTexelSize, 1.0 / Math.max(1, mapW), 1.0 / Math.max(1, mapH));
    gl.uniform1f(U.uDepthScale, effDepth);
    gl.uniform2f(U.uOrbit, orbitX, orbitY);
    gl.uniform2f(U.uCamPan, panX, panY);
    gl.uniform1f(U.uZoom, zoom);

    gl.uniform1f(U.uTime, opts.time);
    gl.uniform1f(U.uWaterSpeed, opts.waterSpeed);
    gl.uniform1f(U.uFlowAmp, opts.flowAmp);
    gl.uniform1f(U.uRippleAmp, opts.rippleAmp);
    gl.uniform1f(U.uShimmerAmp, opts.shimmerAmp);

    gl.uniform1f(U.uWindSpeed, opts.windSpeed);
    gl.uniform1f(U.uWindAmp, opts.windAmp);

    gl.uniform1f(U.uMistAmp, opts.mistAmp);
    gl.uniform1f(U.uMistSpeed, opts.mistSpeed);
    gl.uniform1f(U.uMistDepthThresh, opts.mistDepthThresh);
    gl.uniform3fv(U.uMistColor, opts.mistColor);

    gl.uniform1f(U.uLightAmp, opts.lightAmp);
    gl.uniform1f(U.uLightSpeed, opts.lightSpeed);

    gl.uniform1f(U.uRainAmp, opts.rainAmp);
    gl.uniform1f(U.uDropAmp, opts.dropAmp);
    gl.uniform1f(U.uWindDir, opts.windDir ?? 0.5);

    gl.uniform1f(U.uTod, opts.tod);
    gl.uniform1i(U.uTodEnabled, opts.todEnabled ? 1 : 0);
    gl.uniform2f(U.uMoonPos, opts.moonX, opts.moonY);
    gl.uniform1f(U.uMoonSize, opts.moonSize);

    gl.uniform1i(U.uEnableWater, opts.enableWater ? 1 : 0);
    gl.uniform1i(U.uEnableFoliage, opts.enableFoliage ? 1 : 0);
    gl.uniform1i(U.uEnableMist, opts.enableMist ? 1 : 0);
    gl.uniform1i(U.uEnableLight, opts.enableLight ? 1 : 0);
    gl.uniform1i(U.uPaused, opts.paused ? 1 : 0);
    gl.uniform1i(U.uViewMode, opts.viewMode || 0);

    gl.drawElements(gl.TRIANGLES, indexCount, gl.UNSIGNED_SHORT, 0);
  }

  return {
    resize,
    render,
    rebuildGridForAspect,
    setColorImage(img) {
      uploadImage(colorTex, img);
      if (img.naturalWidth && img.naturalHeight) {
        rebuildGridForAspect(img.naturalWidth / img.naturalHeight);
      }
    },
    setDepthBuffer(w, h, buf) {
      mapW = w; mapH = h;
      uploadBuffer(depthTex, w, h, buf);
    },
    setFlowBuffer(w, h, buf) {
      mapW = w; mapH = h;
      uploadBuffer(flowTex, w, h, buf);
    },
    setEnvBuffer(w, h, buf) {
      mapW = w; mapH = h;
      uploadBuffer(envTex, w, h, buf);
    },
  };
}
