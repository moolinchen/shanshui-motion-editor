export const VS = `
attribute vec2 aUv;

uniform sampler2D uDepthTex;
uniform float uAspect;
uniform float uDepthScale;
uniform vec2 uOrbit;
uniform vec2 uCamPan;
uniform float uZoom;

varying vec2 vUv;

void main() {
  vUv = aUv;
  float d = pow(clamp(texture2D(uDepthTex, clamp(aUv, 0.0, 1.0)).r, 0.0, 1.0), 0.78);

  float x0 = (aUv.x * 2.0 - 1.0) * uAspect;
  float y0 = (1.0 - aUv.y * 2.0);

  float zCam = 2.65;
  float zWorld = (d - 0.42) * uDepthScale;
  float rayScale = (zCam - zWorld) / zCam;

  vec3 p = vec3(x0 * rayScale, y0 * rayScale, zWorld);

  float cy = cos(uOrbit.x), sy = sin(uOrbit.x);
  float cp = cos(uOrbit.y), sp = sin(uOrbit.y);

  vec3 p1 = vec3(p.x * cy + p.z * sy, p.y, -p.x * sy + p.z * cy);
  vec3 p2 = vec3(p1.x, p1.y * cp - p1.z * sp, p1.y * sp + p1.z * cp);

  vec3 rel = p2 - vec3(uCamPan.x, uCamPan.y, zCam);
  float dist = max(0.25, -rel.z);

  float projX = (rel.x * (zCam / dist)) / uAspect;
  float projY = rel.y * (zCam / dist);

  gl_Position = vec4(projX * uZoom, projY * uZoom, clamp(dist / 6.0 - 0.5, -0.95, 0.95), 1.0);
}
`;

export const FS = `
precision highp float;

varying vec2 vUv;

uniform sampler2D uColorTex;
uniform sampler2D uDepthTex;
uniform sampler2D uFlowTex;     // R: flowX (0.5=0), G: flowY (0.5=0, >0.5 downward), B: waterMask
uniform sampler2D uEnvTex;      // R: foliageMask, G: mistMask, B: lightMask

uniform float uTime;
uniform float uAspect;
uniform vec2  uTexelSize;

uniform float uWaterSpeed;
uniform float uFlowAmp;
uniform float uRippleAmp;
uniform float uShimmerAmp;

uniform float uWindSpeed;
uniform float uWindAmp;

uniform float uMistAmp;
uniform float uMistSpeed;
uniform float uMistDepthThresh;
uniform vec3  uMistColor;

uniform float uLightAmp;
uniform float uLightSpeed;

uniform float uRainAmp;
uniform float uDropAmp;
uniform float uWindDir;         // -1.0 = wind blowing LEFT (<-), 0.0 = calm vertical, +1.0 = wind blowing RIGHT (->)

uniform float uTod;             // 0.0 = 清昼, 0.5 = 金昏, 1.0 = 月夜
uniform int   uTodEnabled;
uniform vec2  uMoonPos;
uniform float uMoonSize;

uniform int uEnableWater;
uniform int uEnableFoliage;
uniform int uEnableMist;
uniform int uEnableLight;
uniform int uPaused;
uniform int uViewMode;          // 0 = composite, 1 = depth view, 2 = raw original

float hash11(float p) {
  p = fract(p * 0.1031);
  p *= p + 33.33;
  p *= p + p;
  return fract(p);
}

float hash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

float noise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(hash21(i + vec2(0.0, 0.0)), hash21(i + vec2(1.0, 0.0)), u.x),
    mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), u.x),
    u.y
  );
}

float fbm(vec2 p) {
  float v = 0.0;
  float a = 0.5;
  for (int i = 0; i < 3; i++) {
    v += a * noise(p);
    p *= 2.03;
    a *= 0.5;
  }
  return v;
}

// Organic non-uniform rain streak layer:
// - Base slant aligns strictly with unified wind direction (uWindDir > 0 => Top-Left to Bottom-Right, matching L->R mist)
// - Each individual raindrop has independent random slant jitter, random thickness, random length, and random opacity
// - Evaluates 3 horizontal neighbor cells so tilted streaks never clip across cell boundaries
float rainStreakLayer(vec2 uv, float cols, float speed, float baseSlant, float slantJitter, float width, float seed) {
  // Align cell grid roughly with main wind vector:
  // Since vUv.y increases downward, x(y) = x0 + baseSlant * y => constant coordinate is (uv.x * uAspect - uv.y * baseSlant)
  vec2 p = vec2(uv.x * uAspect - uv.y * baseSlant, uv.y);
  float baseCol = floor(p.x * cols);
  float baseFx  = fract(p.x * cols);

  float acc = 0.0;
  for (int ox = -1; ox <= 1; ox++) {
    float colId = baseCol + float(ox);
    float fx = baseFx - float(ox);

    float c1 = hash11(colId * 1.37 + seed);
    float c2 = hash11(colId * 3.91 + seed * 2.3);
    float c3 = hash11(colId * 7.13 + seed * 4.1);

    float spd  = speed * (0.68 + 0.68 * c2);
    float rows = 2.1 + 2.3 * c3;
    float yScroll = p.y * rows - uTime * spd + c1 * 17.0;
    float rowId = floor(yScroll);
    float fy = fract(yScroll);

    vec2 cellKey = vec2(colId, rowId);
    float spawn = hash21(cellKey + seed * 5.7);
    if (spawn < 0.44) continue;

    // Independent per-drop random parameters (every falling cycle gets fresh thickness, slant, length, brightness)
    float hPos   = hash21(cellKey * 1.13 + seed * 3.1);
    float hThick = hash21(cellKey * 2.41 + seed * 7.3);
    float hSlant = hash21(cellKey * 3.77 + seed * 11.9);
    float hLen   = hash21(cellKey * 5.19 + seed * 13.7);
    float hAlpha = hash21(cellKey * 6.83 + seed * 19.3);

    // Subtle localized gust curl varying slowly in space & time
    float gust = (noise(vec2(colId * 0.22 - uTime * 0.35 * sign(baseSlant + 0.001), rowId * 0.4)) - 0.5) * 0.08;
    // Per-drop random slant deviation around the unified wind direction
    float deltaSlant = (hSlant - 0.5) * slantJitter + gust;

    float dropX = 0.16 + 0.68 * hPos;
    float dropLen = 0.30 + 0.54 * hLen;
    float headY = 0.55 + 0.38 * fract(hPos * 7.3);
    float tailY = max(0.03, headY - dropLen);

    // Normalized position along streak: 0 at upper tail, 1 at lower falling head
    float alongT = clamp((fy - tailY) / max(0.08, headY - tailY), 0.0, 1.0);
    float vMask = smoothstep(tailY, tailY + dropLen * 0.55, fy) * smoothstep(headY + 0.05, headY - 0.06, fy);
    if (vMask <= 0.001) continue;

    // Horizontal offset caused by this drop's individual random slant deviation
    float slantDx = (fy - headY) * deltaSlant * (cols / rows);
    float distX = abs((fx - dropX) - slantDx);

    // Heavy-tailed random thickness (mostly delicate fine threads, occasional bold near drops) + head-to-tail taper
    // Sub-pixel anti-aliasing prevents ultra-thin tilted streaks from breaking into dotted aliasing artifacts
    float rawWidth = width * (0.36 + 1.50 * hThick * hThick) * mix(0.45, 1.18, alongT);
    float aaMin = max(cols / 620.0, 0.028);
    float effWidth = max(rawWidth, aaMin);
    float aaCov = clamp(rawWidth / effWidth, 0.28, 1.0);
    float hLine = smoothstep(effWidth, effWidth * 0.12, distX) * aaCov;

    float brightness = 0.34 + 0.76 * hAlpha;
    acc = max(acc, vMask * hLine * brightness);
  }
  return acc;
}

// Sticky-slip sliding screen raindrops + trailing micro-beads
float slidingDropLayer(vec2 uv, vec2 grid, float speed, float seed) {
  vec2 p = vec2(uv.x * uAspect, uv.y) * grid;
  float tBase = uTime * speed;
  p.y -= tBase * 0.42;

  vec2 id = floor(p);
  vec2 gv = fract(p) - 0.5;

  float n = hash21(id + seed * 17.3);
  if (n < 0.38) return 0.0;

  float tCell = tBase * (1.2 + 0.7 * fract(n * 13.7)) + n * 6.2831;
  float y = sin(tCell + sin(tCell + sin(tCell) * 0.5)) * 0.34;
  float x = (fract(n * 34.5) - 0.5) * 0.68 + sin(uv.y * 24.0 + n * 19.0) * 0.06;

  float cellRatio = grid.x / grid.y;
  vec2 dDrop = (gv - vec2(x, y)) * vec2(1.0, cellRatio * 0.68);
  float mainDrop = smoothstep(0.145, 0.025, length(dDrop));

  float subY = (fract(p.y * 7.0 + n * 5.0) - 0.5) / 7.0;
  vec2 dTrail = vec2(gv.x - x, subY * cellRatio * 0.75);
  float trailZone = smoothstep(y + 0.02, y - 0.07, gv.y) * smoothstep(-0.48, -0.22, gv.y);
  float trailBeads = smoothstep(0.055, 0.015, length(dTrail)) * trailZone * 0.65;

  return max(mainDrop, trailBeads);
}

float staticGlassDrops(vec2 uv) {
  vec2 p = vec2(uv.x * uAspect, uv.y) * 16.0;
  vec2 id = floor(p);
  vec2 gv = fract(p) - 0.5;
  float n = hash21(id + 41.2);
  if (n < 0.68) return 0.0;
  vec2 pos = (vec2(fract(n * 23.1), fract(n * 57.7)) - 0.5) * 0.68;
  float fade = smoothstep(0.0, 0.35, sin(uTime * 0.55 + n * 18.0) * 0.5 + 0.5);
  return smoothstep(0.13, 0.02, length(gv - pos)) * fade * 0.55;
}

float screenDropHeight(vec2 uv) {
  float d1 = slidingDropLayer(uv, vec2(6.5, 2.2), 0.52, 1.0);
  float d2 = slidingDropLayer(uv, vec2(10.5, 3.5), 0.72, 2.9);
  float ds = staticGlassDrops(uv);
  return clamp(max(max(d1, d2 * 0.82), ds), 0.0, 1.0);
}

void main() {
  // Raw original comparison mode
  if (uViewMode == 2 || uPaused == 1) {
    gl_FragColor = vec4(texture2D(uColorTex, vUv).rgb, 1.0);
    return;
  }

  float rawDepth = texture2D(uDepthTex, vUv).r;

  // Clean high-contrast depth inspection view (near = crisp warm white, far = cool deep slate)
  if (uViewMode == 1) {
    vec3 farCol = vec3(0.08, 0.11, 0.19);
    vec3 midCol = vec3(0.32, 0.47, 0.64);
    vec3 nearCol = vec3(0.97, 0.96, 0.92);
    vec3 dVis = (rawDepth < 0.5)
      ? mix(farCol, midCol, rawDepth * 2.0)
      : mix(midCol, nearCol, (rawDepth - 0.5) * 2.0);
    // Subtle contour bands every 10% depth for clear spatial reading
    float contour = smoothstep(0.93, 0.99, abs(fract(rawDepth * 10.0) * 2.0 - 1.0));
    dVis = mix(dVis, vec3(1.0), contour * 0.12);
    gl_FragColor = vec4(dVis, 1.0);
    return;
  }

  vec3 fl = texture2D(uFlowTex, vUv).rgb;
  vec3 env = texture2D(uEnvTex, vUv).rgb;

  vec2 flowDir = fl.rg * 2.0 - 1.0;
  float flowMag = length(flowDir);
  float waterMask = (uEnableWater == 1) ? fl.b : 0.0;
  float leafMask  = (uEnableFoliage == 1) ? env.r : 0.0;
  float mistMask  = (uEnableMist == 1) ? env.g : 0.0;
  float lightMask = (uEnableLight == 1) ? env.b : 0.0;

  // Foreground depth gate for mist (user configurable threshold)
  float mistDepthGate = 1.0 - smoothstep(uMistDepthThresh, min(1.0, uMistDepthThresh + 0.26), rawDepth);

  // 1. Coherent gentle foliage breeze sway (synced with unified wind direction)
  vec2 uvBase = vUv;
  float windSign = (uWindDir >= 0.0) ? 1.0 : -1.0;
  if (leafMask > 0.004 && uWindAmp > 0.00001) {
    float tW = uTime * uWindSpeed;
    float slowWave = sin(vUv.x * 2.6 * windSign - tW * 1.15 - vUv.y * 1.0);
    float microWave = sin(vUv.x * 5.2 * windSign - tW * 2.10 + vUv.y * 1.8) * 0.25;
    float swayNorm = (slowWave + microWave) / 1.25;
    float dx = (swayNorm + uWindDir * 0.22) * uWindAmp * leafMask;
    float dy = (slowWave * slowWave - 0.5) * uWindAmp * 0.12 * uAspect * leafMask;
    uvBase = clamp(vUv - vec2(dx, dy), 0.0, 1.0);
  }

  vec3 baseCol = texture2D(uColorTex, uvBase).rgb;
  vec3 finalCol = baseCol;

  // 2. Water: Strict separation between directional WATERFALL vs calm LAKE ripples
  float wfFactor = smoothstep(0.35, 0.75, flowMag);
  if (waterMask > 0.004) {
    vec2 dirNorm = (flowMag > 0.001) ? (flowDir / flowMag) : vec2(0.0, 1.0);
    vec2 perpNorm = vec2(-dirNorm.y, dirNorm.x);

    float alongCoord = dot(vUv * vec2(uAspect, 1.0), dirNorm);
    float acrossCoord = dot(vUv * vec2(uAspect, 1.0), perpNorm);

    float strandJitter = fbm(vec2(acrossCoord * 18.0, alongCoord * 2.2)) * 0.35;
    float cycle = uTime * uWaterSpeed;
    float p0 = fract(cycle + strandJitter);
    float p1 = fract(cycle + strandJitter + 0.5);
    float blend = abs(2.0 * p0 - 1.0);

    vec2 flowUvStep = vec2(flowDir.x / uAspect, flowDir.y) * uFlowAmp * waterMask;

    float lakeWeight = waterMask * (1.0 - wfFactor) * uRippleAmp;
    float ripNoise = fbm(vUv * vec2(12.0, 9.0) + vec2(uTime * 0.12, -uTime * 0.08));
    vec2 lakeRip = vec2(
      sin(vUv.y * 135.0 - uTime * 2.15 + ripNoise * 4.5) * 0.0032,
      sin(vUv.x * 68.0 - uTime * 1.45 + ripNoise * 2.5) * 0.0009
    ) * lakeWeight;

    float upMaskA = texture2D(uFlowTex, clamp(vUv - flowUvStep * p0, 0.0, 1.0)).b;
    float upMaskB = texture2D(uFlowTex, clamp(vUv - flowUvStep * p1, 0.0, 1.0)).b;

    vec2 uvA = clamp(vUv - flowUvStep * p0 * upMaskA + lakeRip, 0.0, 1.0);
    vec2 uvB = clamp(vUv - flowUvStep * p1 * upMaskB + lakeRip * 0.85, 0.0, 1.0);

    vec3 colA = texture2D(uColorTex, uvA).rgb;
    vec3 colB = texture2D(uColorTex, uvB).rgb;
    vec3 waterCol = mix(colA, colB, blend);

    float luma = dot(waterCol, vec3(0.299, 0.587, 0.114));
    if (wfFactor > 0.01) {
      float fallSpeed = uWaterSpeed * 5.2;
      float f1 = noise(vec2(acrossCoord * 95.0, alongCoord * 8.5 - uTime * fallSpeed));
      float f2 = noise(vec2(acrossCoord * 185.0 + 3.1, alongCoord * 15.0 - uTime * fallSpeed * 1.4));
      float filament = smoothstep(0.40, 0.84, f1 * 0.62 + f2 * 0.48);
      float fallHighlight = filament * wfFactor * waterMask * smoothstep(0.24, 0.68, luma);
      waterCol = mix(waterCol, waterCol * 1.24 + vec3(0.11, 0.12, 0.13), fallHighlight * (0.55 + 0.45 * uShimmerAmp));
    }

    if (lakeWeight > 0.01 && uShimmerAmp > 0.01) {
      float s1 = noise(vec2(vUv.x * 32.0 - flowDir.x * uTime * 1.4, vUv.y * 62.0 - uTime * 0.55));
      float s2 = noise(vec2(vUv.x * 48.0 + uTime * 0.45, vUv.y * 84.0 - uTime * 0.75));
      float glint = pow(max(0.0, s1 * s2), 2.6);
      waterCol += glint * uShimmerAmp * lakeWeight * (0.35 + 0.95 * luma) * vec3(0.95, 0.97, 1.0) * 0.75;
    }

    finalCol = mix(baseCol, waterCol, waterMask);
  }

  // 3. Continuous Time-of-Day Depth-Normal Relighting (清昼 -> 金昏 -> 月夜)
  float dayW   = (uTodEnabled == 1) ? clamp(1.0 - uTod * 2.0, 0.0, 1.0) : 0.0;
  float nightW = (uTodEnabled == 1) ? smoothstep(0.48, 1.0, uTod) : 0.0;
  float duskW  = (uTodEnabled == 1) ? max(0.0, 1.0 - dayW - nightW) : 1.0;

  vec2 moonPos = vec2(uMoonPos.x, mix(uMoonPos.y + 0.14, uMoonPos.y, smoothstep(0.55, 1.0, uTod)));
  float skyMask = 0.0;
  if (uTodEnabled == 1) {
    skyMask = (1.0 - smoothstep(0.02, 0.095, rawDepth)) * (1.0 - smoothstep(0.45, 0.64, vUv.y));
    float luma0 = dot(finalCol, vec3(0.299, 0.587, 0.114));
    float warm0 = max(0.0, finalCol.r - finalCol.b);

    vec2 te = uTexelSize;
    float dL = texture2D(uDepthTex, clamp(vUv - vec2(te.x * 2.0, 0.0), 0.0, 1.0)).r;
    float dR = texture2D(uDepthTex, clamp(vUv + vec2(te.x * 2.0, 0.0), 0.0, 1.0)).r;
    float dU = texture2D(uDepthTex, clamp(vUv - vec2(0.0, te.y * 2.0), 0.0, 1.0)).r;
    float dD = texture2D(uDepthTex, clamp(vUv + vec2(0.0, te.y * 2.0), 0.0, 1.0)).r;
    vec3 surfN = normalize(vec3((dL - dR) * 3.8, (dU - dD) * 3.8, 0.28));

    // A) DAYLIGHT (清昼)
    if (dayW > 0.001) {
      vec3 daySky = mix(vec3(0.76, 0.87, 0.94), vec3(0.93, 0.96, 0.95), smoothstep(0.0, 0.45, vUv.y));
      daySky *= (0.86 + 0.18 * clamp(luma0 / 0.82, 0.0, 1.25));

      vec3 dayLand = finalCol;
      float notMaple = 1.0 - smoothstep(0.28, 0.50, finalCol.r - finalCol.g);
      float lakeDay = waterMask * (1.0 - wfFactor);
      dayLand.r -= warm0 * (0.11 * notMaple + 0.14 * lakeDay);
      dayLand.g += warm0 * (0.06 * notMaple + 0.04 * lakeDay);
      dayLand.b += warm0 * (0.24 * notMaple + 0.28 * lakeDay);

      float sunDot = clamp(dot(surfN, normalize(vec3(-0.22, -0.82, 0.54))), -0.5, 1.0);
      dayLand = pow(clamp(dayLand, 0.0, 1.0), vec3(0.88)) * (1.03 + 0.07 * sunDot);

      float farHaze = (1.0 - smoothstep(0.08, 0.42, rawDepth)) * (1.0 - skyMask);
      dayLand = mix(dayLand, vec3(0.82, 0.90, 0.93), farHaze * 0.22);
      dayLand = mix(dayLand, mix(dayLand, vec3(0.74, 0.85, 0.90), 0.34), lakeDay * smoothstep(0.28, 0.78, luma0));

      vec3 dayCol = mix(dayLand, daySky, skyMask);
      finalCol = mix(finalCol, dayCol, dayW);
    }

    // B) MOONLIT NIGHT (月夜)
    if (nightW > 0.001) {
      vec3 nightSky = mix(vec3(0.055, 0.10, 0.19), vec3(0.14, 0.23, 0.35), smoothstep(0.0, 0.48, vUv.y));
      nightSky *= (0.82 + 0.28 * clamp(luma0, 0.0, 1.0));

      float mr = length((vUv - moonPos) * vec2(uAspect, 1.0));
      float mScale = max(0.35, uMoonSize);
      float moonDisc = smoothstep(0.044 * mScale, 0.036 * mScale, mr);
      float maria = 0.86 + 0.14 * fbm(vUv * vec2(58.0, 26.0));
      vec3 moonCol = vec3(0.98, 0.96, 0.88) * maria;
      float halo1 = exp(-mr * (10.5 / mScale)) * 0.44;
      float halo2 = exp(-mr * (3.0 / mScale)) * 0.18;
      nightSky += vec3(0.48, 0.64, 0.82) * (halo1 + halo2);
      nightSky = mix(nightSky, moonCol, moonDisc);

      float lN = dot(finalCol, vec3(0.299, 0.587, 0.114));
      vec3 desat = mix(vec3(lN), finalCol, 0.38);
      vec3 nightLand = desat * vec3(0.26, 0.41, 0.62);
      float silverFoam = smoothstep(0.62, 0.92, lN) * mix(1.0, 0.32, waterMask * (1.0 - wfFactor));
      nightLand += vec3(0.32, 0.42, 0.52) * silverFoam * 0.55;

      vec3 moonVec = normalize(vec3(moonPos.x - vUv.x, moonPos.y - vUv.y, 0.45));
      float moonRim = clamp(dot(surfN, moonVec), 0.0, 1.0);
      nightLand += vec3(0.24, 0.36, 0.52) * moonRim * 0.22 * (0.3 + 0.7 * lN);

      float farNight = (1.0 - smoothstep(0.08, 0.45, rawDepth)) * (1.0 - skyMask);
      nightLand = mix(nightLand, vec3(0.11, 0.19, 0.31), farNight * 0.48);

      if (waterMask > 0.05 && wfFactor < 0.35) {
        float lakeRipW = sin(vUv.y * 145.0 - uTime * 2.2) * 0.012;
        float distX = abs((vUv.x - moonPos.x) + lakeRipW);
        float reflBeam = exp(-distX * 19.0) * smoothstep(0.74, 0.94, vUv.y) * waterMask * (1.0 - wfFactor);
        float glintTex = smoothstep(0.28, 0.85, noise(vec2(vUv.x * 42.0, vUv.y * 110.0 - uTime * 1.4)));
        nightLand += vec3(0.72, 0.82, 0.94) * reflBeam * (0.24 + 0.38 * glintTex);
      }

      vec3 nightCol = mix(nightLand, nightSky, skyMask);
      finalCol = mix(finalCol, nightCol, nightW);
    }
  }

  // 4. Domain-Warped Dual-Layer Flowing Mountain Mist (after ToD relighting)
  if (mistMask > 0.004 && uMistAmp > 0.001) {
    vec3 mistCrest = mix(uMistColor, vec3(1.0), 0.35);
    vec3 mistBelly = uMistColor * vec3(0.72, 0.78, 0.86);
    if (uTodEnabled == 1) {
      vec3 cDay   = vec3(1.00, 1.00, 1.00);
      vec3 bDay   = vec3(0.72, 0.82, 0.88);
      vec3 cDusk  = vec3(1.00, 0.96, 0.86);
      vec3 bDusk  = vec3(0.74, 0.64, 0.58);
      vec3 cNight = vec3(0.66, 0.80, 0.95);
      vec3 bNight = vec3(0.18, 0.28, 0.42);
      mistCrest = cDay * dayW + cDusk * duskW + cNight * nightW;
      mistBelly = bDay * dayW + bDusk * duskW + bNight * nightW;
    }

    float tM = uTime * uMistSpeed;
    // Unified mist drift matching uWindDir (>0 drifts Left->Right, <0 drifts Right->Left, ~0 gently rises in place)
    float mistDrift = (abs(uWindDir) < 0.05) ? 0.0 : uWindDir;
    float calmRise  = (1.0 - smoothstep(0.0, 0.25, abs(uWindDir))) * 0.14;
    vec2 p1 = vec2(vUv.x * uAspect * 1.05 - tM * 0.50 * mistDrift, vUv.y * 3.6 + tM * (0.03 + calmRise));
    vec2 q1 = vec2(
      fbm(p1 + vec2(0.0, 1.7) - vec2(tM * 0.20 * mistDrift, -tM * calmRise * 0.5)),
      fbm(p1 + vec2(5.2, 1.3) - vec2(tM * 0.28 * mistDrift, -tM * (0.05 + calmRise * 0.6)))
    );
    float n1 = fbm(p1 + q1 * 1.85 - vec2(tM * 0.26 * mistDrift, -tM * 0.04));
    float wisp1 = smoothstep(0.38, 0.72, n1);

    vec2 p2 = vec2(vUv.x * uAspect * 1.45 - tM * 0.84 * mistDrift, vUv.y * 6.4 + tM * (0.11 + calmRise * 1.2));
    vec2 q2 = vec2(fbm(p2 - vec2(tM * 0.34 * mistDrift, 0.0)), fbm(p2 + vec2(3.4, 7.1)));
    float n2 = fbm(p2 + q2 * 1.55);
    float wisp2 = smoothstep(0.41, 0.74, n2);

    float swellA = 0.50 + 0.50 * sin(tM * 1.15 - vUv.x * 5.2 * windSign + vUv.y * 2.4 + q1.x * 3.8);
    float swellB = 0.50 + 0.50 * sin(tM * 0.72 + vUv.x * 3.1 * windSign - vUv.y * 4.0 + q2.y * 3.0);
    float densityWave = 0.16 + 1.18 * (swellA * 0.68 + swellB * 0.32);

    float cloudDensity = clamp((wisp1 * 0.78 + wisp2 * 0.68) * densityWave, 0.0, 1.25);
    float crestShade = clamp(0.28 + (wisp1 - q1.y * 0.52) * 0.95 + wisp2 * 0.45, 0.0, 1.0);
    vec3 mistRgb = mix(mistBelly, mistCrest, crestShade);

    float skySuppress = 1.0 - skyMask * 0.72;
    float mistAlpha = clamp(cloudDensity * mistMask * mistDepthGate * skySuppress * uMistAmp * 0.76, 0.0, 0.82);

    finalCol = mix(finalCol, mistRgb, mistAlpha);
    finalCol += mistCrest * (wisp2 * densityWave * mistMask * mistDepthGate * skySuppress * uMistAmp * (0.09 + nightW * 0.05));
  }

  // 5. Warm lantern breathing + lake warm reflection sync
  if (uEnableLight == 1 && uLightAmp > 0.001) {
    float todLightScale = (uTodEnabled == 1)
      ? mix(0.12, 1.0, smoothstep(0.15, 0.55, uTod)) * (1.0 + nightW * 1.05)
      : 1.0;
    float effLightAmp = uLightAmp * todLightScale;

    float tL = uTime * uLightSpeed;
    float flicker = 0.52 * sin(tL * 1.35 + vUv.x * 11.0)
                  + 0.30 * sin(tL * 3.17 + vUv.x * 23.0 + 1.4)
                  + 0.18 * sin(tL * 6.83 - vUv.y * 17.0 + 0.7);
    float pulse = 0.5 + 0.5 * flicker;

    vec3 origCol = texture2D(uColorTex, vUv).rgb;
    float lumaO = dot(origCol, vec3(0.299, 0.587, 0.114));
    float warmO = clamp((origCol.r - origCol.b) * 2.4, 0.0, 1.0);

    if (lightMask > 0.004) {
      float core = smoothstep(0.24, 0.62, lumaO) * smoothstep(0.10, 0.36, warmO);
      vec3 candleCore = mix(finalCol, vec3(1.0, 0.68, 0.24), nightW * 0.82);
      finalCol += candleCore * (0.18 + flicker * 0.20 + nightW * 0.34) * effLightAmp * lightMask * core;
      float rainScatter = 1.0 + uRainAmp * 0.35;
      vec3 halo = vec3(0.98, 0.64, 0.22) * lightMask * (0.05 + 0.08 * pulse + nightW * 0.10) * effLightAmp * rainScatter;
      finalCol = 1.0 - (1.0 - finalCol) * (1.0 - clamp(halo, 0.0, 0.44));
    }

    if (waterMask > 0.10 && wfFactor < 0.30) {
      float reflKey = smoothstep(0.26, 0.52, lumaO) * smoothstep(0.18, 0.44, warmO) * waterMask * (1.0 - wfFactor);
      float pavRefl = (uTodEnabled == 1)
        ? exp(-pow((vUv.x - 0.710) * 16.0, 2.0)) * smoothstep(0.77, 0.93, vUv.y) * nightW * 0.46
        : 0.0;
      float totalRefl = clamp(reflKey * (1.0 - nightW * 0.82) + pavRefl, 0.0, 1.0);
      finalCol += vec3(1.0, 0.66, 0.24) * totalRefl * (0.12 + flicker * 0.18 + nightW * 0.20) * effLightAmp;
    }
  }

  // 6. Natural multi-layer slanted rain streaks (unified wind direction + per-drop random slant & thickness)
  if (uRainAmp > 0.01) {
    float slantBase = uWindDir * 0.48;
    float jitterAmt = 0.22 + abs(uWindDir) * 0.14;
    float rFar   = rainStreakLayer(vUv, 96.0, 2.0, slantBase * 0.80, jitterAmt * 0.78, 0.070, 1.1) * 0.32;
    float rMid1  = rainStreakLayer(vUv, 58.0, 2.9, slantBase * 0.96, jitterAmt * 1.02, 0.068, 4.7) * 0.56;
    float rMid2  = rainStreakLayer(vUv, 37.0, 3.6, slantBase * 1.10, jitterAmt * 1.22, 0.064, 7.9) * 0.74;
    float rNear  = rainStreakLayer(vUv, 23.0, 4.5, slantBase * 1.22, jitterAmt * 1.38, 0.060, 11.3) * 0.92;
    float rain = clamp(rFar + rMid1 + rMid2 + rNear, 0.0, 1.35) * smoothstep(0.01, 0.08, vUv.y);
    finalCol = mix(finalCol, finalCol * vec3(0.86, 0.91, 0.96), uRainAmp * 0.24);
    finalCol += vec3(0.84, 0.91, 0.98) * rain * uRainAmp * 0.44;
  }

  // 7. First-person glass raindrops sliding down the screen
  if (uDropAmp > 0.01) {
    float hC = screenDropHeight(vUv);
    if (hC > 0.01) {
      float eps = 0.0022;
      float hX = screenDropHeight(vUv + vec2(eps, 0.0));
      float hY = screenDropHeight(vUv + vec2(0.0, eps));
      vec2 dropNrm = vec2(hX - hC, hY - hC) * 18.0;
      float dropMask = smoothstep(0.02, 0.28, hC) * clamp(uDropAmp, 0.0, 1.0);

      vec2 refrUv = clamp(vUv - dropNrm * 0.032 * uDropAmp, 0.0, 1.0);
      vec3 refrCol = texture2D(uColorTex, refrUv).rgb;
      if (uTodEnabled == 1) {
        float rl = dot(refrCol, vec3(0.299, 0.587, 0.114));
        vec3 rDay = pow(clamp(refrCol + vec3(-0.04, 0.03, 0.10) * max(0.0, refrCol.r - refrCol.b), 0.0, 1.0), vec3(0.90));
        vec3 rNight = mix(vec3(rl), refrCol, 0.38) * vec3(0.26, 0.41, 0.62);
        refrCol = mix(refrCol, rDay, dayW);
        refrCol = mix(refrCol, rNight, nightW);
      }
      refrCol = mix(refrCol, refrCol * vec3(0.92, 0.96, 1.02), 0.35);

      vec3 N = normalize(vec3(dropNrm * 2.2, 0.48));
      float spec = pow(max(0.0, dot(N, normalize(vec3(-0.55, -0.70, 0.55)))), 7.0);
      float rimDark = smoothstep(0.0, 0.55, dot(N, normalize(vec3(0.35, 0.85, 0.25)))) * 0.14;
      vec3 dropCol = refrCol * (1.0 - rimDark) + vec3(0.95, 0.98, 1.0) * spec * 0.68;

      finalCol = mix(finalCol, dropCol, dropMask * 0.80);
    }
  }

  gl_FragColor = vec4(clamp(finalCol, 0.0, 1.0), 1.0);
}
`;
