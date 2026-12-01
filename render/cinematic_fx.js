// Ashfall cinematic FX — CRT television, TV bounce light, burn-barrel fire, police strobes.
// Self-contained (Three.js r170). Does not touch gameplay lighting or sky/sky.js (moon stays 0.055).
// iPhone Safari: never toggle light.visible (recompiles every lit shader); cap lights; intensity only.
import * as THREE from 'three';

const _v = new THREE.Vector3();
const _c = new THREE.Color();
const _c2 = new THREE.Color();

function clamp01(v) { return v < 0 ? 0 : v > 1 ? 1 : v; }
function lerp(a, b, t) { return a + (b - a) * t; }
function smooth(a, b, x) {
  const t = clamp01((x - a) / Math.max(1e-5, b - a));
  return t * t * (3 - 2 * t);
}

// Shared flicker used by the CRT phosphor and the TV bounce light, so the room pulses with the screen.
export function tvFlicker(t, seed = 0) {
  const s = t + seed * 17.13;
  let f = 0.88
    + 0.08 * Math.sin(s * 23.0)
    + 0.05 * Math.cos(s * 37.2)
    + 0.03 * Math.sin(s * 4.7 + 1.1);
  // occasional scan-hitch dip
  const hitch = Math.sin(s * 2.15 + 0.4);
  if (hitch > 0.92) f *= 0.55 + 0.45 * Math.sin(s * 80.0);
  return clamp01(f);
}

// Power-off envelope: degauss -> collapse to a horizontal line -> shrink to a dot -> fade.
// Returns { scaleY, scaleX, line, dot, flash, fade, brightness } with all fields in 0..1.
export function powerOffEnvelope(u) {
  const k = clamp01(u);
  const degauss = 1 - smooth(0.00, 0.16, k);
  const flash = (1 - smooth(0.00, 0.10, k)) * 0.85 + Math.sin(k * 40.0) * 0.15 * degauss;
  const scaleY = 1 - smooth(0.10, 0.42, k);
  const line = smooth(0.18, 0.36, k) * (1 - smooth(0.52, 0.70, k));
  const scaleX = 1 - smooth(0.46, 0.72, k);
  const dot = smooth(0.52, 0.68, k) * (1 - smooth(0.74, 0.96, k));
  const fade = 1 - smooth(0.74, 1.00, k);
  const brightness = k < 0.12
    ? 1.15 + 0.35 * Math.sin(k * 50.0)
    : (scaleY > 0.08 ? 1.0 : Math.max(line, dot * 1.4) * fade);
  let phase = 'on';
  if (k <= 0) phase = 'on';
  else if (k < 0.16) phase = 'degauss';
  else if (k < 0.52) phase = 'line';
  else if (k < 0.78) phase = 'dot';
  else if (k < 1) phase = 'fade';
  else phase = 'off';
  return { k, degauss, flash, scaleY, scaleX, line, dot, fade, brightness, phase };
}

// ---------------------------------------------------------------------------
// Procedural content (used when the mesh has no map)
// ---------------------------------------------------------------------------
function makePatternTexture(kind = 'news', time = 0) {
  const w = 96, h = 72;
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const ctx = c.getContext('2d');
  const draw = (t) => {
    if (kind === 'smpte' || kind === 'colorbars') {
      const bars = ['#808080', '#c0c000', '#00c0c0', '#00c000', '#c000c0', '#c00000', '#0000c0'];
      const bw = w / bars.length;
      bars.forEach((col, i) => { ctx.fillStyle = col; ctx.fillRect(i * bw, 0, bw + 1, h * 0.72); });
      ctx.fillStyle = '#1a1c20'; ctx.fillRect(0, h * 0.72, w, h * 0.28);
      ctx.fillStyle = '#e8eef4'; ctx.fillRect(4, h * 0.80, w * 0.4, 6);
      ctx.fillStyle = '#aa1e22'; ctx.fillRect(0, h - 10, w, 10);
      return;
    }
    if (kind === 'static') {
      const img = ctx.createImageData(w, h);
      let s = ((t * 1000) | 0) ^ 0x9e3779b9;
      for (let i = 0; i < img.data.length; i += 4) {
        s = (s * 1664525 + 1013904223) >>> 0;
        const v = s >>> 24;
        img.data[i] = img.data[i + 1] = img.data[i + 2] = v;
        img.data[i + 3] = 255;
      }
      ctx.putImageData(img, 0, 0);
      return;
    }
    // 'news' — mini cable-news plate matching the intro's living-room feed
    ctx.fillStyle = '#101c2c';
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = Math.sin(t * 14) > 0 ? '#cc3322' : '#2255cc';
    ctx.fillRect(6, 12, 22, 18);
    ctx.fillStyle = '#ff9933';
    ctx.fillRect(58, 22, 16, 26);
    ctx.fillStyle = '#aa1e22';
    ctx.fillRect(0, 54, w, 10);
    ctx.fillStyle = '#e8eef4';
    ctx.fillRect(4, 57, 56, 3);
    ctx.fillStyle = '#f2c14e';
    ctx.fillRect(0, 64, w, 8);
    const barY = Math.floor((t * 36) % h);
    ctx.fillStyle = 'rgba(255,255,255,0.22)';
    ctx.fillRect(0, barY, w, 4);
  };
  draw(time);
  const tex = new THREE.CanvasTexture(c);
  tex.magFilter = THREE.NearestFilter;
  tex.minFilter = THREE.NearestFilter;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.generateMipmaps = false;
  return {
    texture: tex,
    canvas: c,
    ctx,
    kind,
    owned: true,
    update(t) { draw(t); tex.needsUpdate = true; },
    dispose() { tex.dispose(); },
  };
}

// ---------------------------------------------------------------------------
// CRT screen shader
// ---------------------------------------------------------------------------
const CRT_VERT = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const CRT_FRAG = /* glsl */ `
precision mediump float;
uniform sampler2D tMap;
uniform float uTime, uFlicker, uOff, uHasMap, uBarrel, uVignette, uScan, uNoise, uLines, uBright;
uniform vec2 uRes;
varying vec2 vUv;

float hash(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }

void main() {
  vec2 uv = vUv;
  float off = clamp(uOff, 0.0, 1.0);

  // degauss wobble + RGB split at the start of a power-off
  float deg = 1.0 - smoothstep(0.0, 0.16, off);
  uv.x += deg * 0.012 * sin(uv.y * 28.0 + uTime * 40.0);
  uv.y += deg * 0.006 * sin(uv.x * 18.0 + uTime * 22.0);

  // slight barrel (CRT curvature) — authored on the unit square
  vec2 b = uv * 2.0 - 1.0;
  b *= 1.0 + uBarrel * dot(b, b);
  uv = b * 0.5 + 0.5;

  // collapse: squeeze to a horizontal line, then to a centre dot
  float scaleY = 1.0 - smoothstep(0.10, 0.42, off);
  float scaleX = 1.0 - smoothstep(0.46, 0.72, off);
  scaleY = max(scaleY, 0.006);
  scaleX = max(scaleX, 0.006);
  vec2 uvc = (uv - 0.5) / vec2(scaleX, scaleY) + 0.5;

  vec3 col = vec3(0.02, 0.03, 0.04);
  if (uvc.x > 0.0 && uvc.x < 1.0 && uvc.y > 0.0 && uvc.y < 1.0) {
    vec2 su = uvc;
    // rolling flicker bar (slow vertical drift)
    float roll = fract(su.y + uTime * 0.07);
    if (uHasMap > 0.5) {
      float ca = deg * 0.006;
      float r = texture2D(tMap, su + vec2(ca, 0.0)).r;
      float g = texture2D(tMap, su).g;
      float bch = texture2D(tMap, su - vec2(ca, 0.0)).b;
      col = vec3(r, g, bch);
    } else {
      col = vec3(0.12, 0.18, 0.28);
    }
    // scanlines (pixel-art: hard-ish dark rows, counted in authored lines)
    float scan = 0.72 + 0.28 * step(0.45, fract(su.y * uLines));
    col *= mix(1.0, scan, uScan);
    // rolling highlight
    col += vec3(0.10, 0.13, 0.16) * (1.0 - smoothstep(0.0, 0.06, abs(roll - 0.5))) * uScan;
    // cheap noise / static
    float n = hash(floor(su * uRes) + floor(uTime * 18.0));
    col += (n - 0.5) * uNoise;
  } else {
    col = vec3(0.0);
  }

  // bright collapse line + dying phosphor dot
  float line = exp(-pow((uv.y - 0.5) / 0.010, 2.0)) * smoothstep(0.18, 0.36, off) * (1.0 - smoothstep(0.52, 0.70, off));
  vec2 ds = (uv - 0.5) / vec2(0.018 * max(scaleX, 0.15), 0.022);
  float dotp = exp(-dot(ds, ds)) * smoothstep(0.52, 0.68, off) * (1.0 - smoothstep(0.74, 0.96, off));
  vec3 phosphor = vec3(0.85, 0.95, 1.0);
  col += phosphor * (line * 1.8 + dotp * 2.2);

  // vignette (bezel falloff)
  vec2 vv = vUv * 2.0 - 1.0;
  float vig = 1.0 - uVignette * dot(vv, vv);
  col *= max(vig, 0.0);

  // phosphor flicker + power-off brightness
  float fade = 1.0 - smoothstep(0.74, 1.0, off);
  float bright = uBright * uFlicker;
  if (off > 0.001) {
    if (off < 0.12) bright *= 1.15 + 0.35 * sin(off * 50.0);
    else bright *= max(max(scaleY, line), dotp * 1.2) * fade + 0.02 * fade;
  }
  col *= bright;
  if (off >= 0.999) col = vec3(0.0);

  gl_FragColor = vec4(max(col, 0.0), 1.0);
}
`;

const GLOW_VERT = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;
const GLOW_FRAG = /* glsl */ `
precision mediump float;
uniform vec3 uColor;
uniform float uAmt;
varying vec2 vUv;
void main() {
  vec2 p = vUv * 2.0 - 1.0;
  float r = length(p * vec2(1.0, 1.15));
  float a = uAmt * pow(1.0 - smoothstep(0.15, 0.92, r), 1.4);
  if (a < 0.02) discard;
  gl_FragColor = vec4(uColor * a, 1.0);
}
`;

function createCRT(mesh, opts = {}, ctx) {
  if (!mesh) throw new Error('createCRT(mesh) requires a mesh');
  const origMat = mesh.material;
  const mapFromMat = (origMat && origMat.map) || null;
  let content = null;
  let map = opts.map || opts.content || mapFromMat || null;
  let ownedPattern = null;
  if (typeof map === 'string') {
    ownedPattern = makePatternTexture(map, 0);
    map = ownedPattern.texture;
    content = ownedPattern;
  } else if (!map && opts.pattern) {
    ownedPattern = makePatternTexture(opts.pattern, 0);
    map = ownedPattern.texture;
    content = ownedPattern;
  } else if (!map) {
    ownedPattern = makePatternTexture('news', 0);
    map = ownedPattern.texture;
    content = ownedPattern;
  }

  const uniforms = {
    tMap: { value: map },
    uTime: { value: 0 },
    uFlicker: { value: 1 },
    uOff: { value: 0 },
    uHasMap: { value: map ? 1 : 0 },
    uBarrel: { value: opts.barrel ?? 0.12 },
    uVignette: { value: opts.vignette ?? 0.35 },
    uScan: { value: opts.scanlines ?? 0.85 },
    uNoise: { value: opts.noise ?? 0.08 },
    uLines: { value: opts.lines ?? 72 },
    uBright: { value: opts.brightness ?? 1.35 },
    uRes: { value: new THREE.Vector2(96, 72) },
  };
  if (map && map.image) {
    const img = map.image;
    if (img.width && img.height) uniforms.uRes.value.set(img.width, img.height);
  }

  const material = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: CRT_VERT,
    fragmentShader: CRT_FRAG,
    toneMapped: false, // pipeline composite (or a raw blit) applies ACES once
    fog: false,
    depthWrite: true,
    transparent: false,
  });
  material.name = 'ashfall-crt';
  mesh.material = material;

  // Soft additive halo just behind/around the glass, driven by the same flicker.
  const glowAmt = opts.glow ?? 0.42;
  let glow = null, glowMat = null;
  if (glowAmt > 0) {
    const gw = opts.glowScale || 1.28;
    glowMat = new THREE.ShaderMaterial({
      uniforms: {
        uColor: { value: new THREE.Color(opts.glowColor ?? 0x7eb6e8) },
        uAmt: { value: glowAmt },
      },
      vertexShader: GLOW_VERT,
      fragmentShader: GLOW_FRAG,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      depthTest: true,
      toneMapped: false,
      fog: false,
      transparent: true,
    });
    glow = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), glowMat);
    glow.name = 'ashfall-crt-glow';
    glow.scale.set(gw, gw, 1);
    glow.position.z = -0.01;
    glow.frustumCulled = false;
    mesh.add(glow);
  }

  let time = 0;
  let offT = 0;
  let offDur = 0;
  let offActive = false;
  let flicker = 1;
  let signal = 1;
  let phase = 'on';
  const color = new THREE.Color(opts.tint ?? 0x88c4ff);

  const api = {
    mesh, material, uniforms, glow,
    powerOff(duration = 1.15) {
      offDur = Math.max(0.2, duration);
      offT = 0;
      offActive = true;
      if (phase === 'off') { offT = 0; phase = 'degauss'; }
      return api;
    },
    powerOn() {
      offActive = false;
      offT = 0;
      uniforms.uOff.value = 0;
      phase = 'on';
      return api;
    },
    setContent(src) {
      if (ownedPattern && src !== ownedPattern.texture) {
        ownedPattern.dispose();
        ownedPattern = null;
        content = null;
      }
      if (typeof src === 'string') {
        ownedPattern = makePatternTexture(src, time);
        content = ownedPattern;
        uniforms.tMap.value = ownedPattern.texture;
        uniforms.uHasMap.value = 1;
      } else if (src && src.isTexture) {
        uniforms.tMap.value = src;
        uniforms.uHasMap.value = 1;
        if (src.image && src.image.width) uniforms.uRes.value.set(src.image.width, src.image.height);
      }
      return api;
    },
    update(dt) {
      time += dt;
      if (content && content.update && phase === 'on') content.update(time);
      flicker = tvFlicker(time, opts.seed || 0);
      if (offActive) {
        offT += dt;
        const u = clamp01(offT / offDur);
        uniforms.uOff.value = u;
        const env = powerOffEnvelope(u);
        phase = env.phase;
        signal = env.brightness * (phase === 'off' ? 0 : Math.max(flicker, 0.4));
        if (u >= 1) { offActive = false; phase = 'off'; signal = 0; }
      } else if (phase === 'off') {
        signal = 0;
        uniforms.uOff.value = 1;
      } else {
        uniforms.uOff.value = 0;
        signal = flicker;
      }
      uniforms.uTime.value = time;
      uniforms.uFlicker.value = phase === 'off' ? 0 : flicker;
      // Room light / halo should follow the dying picture, not the bright collapse line.
      let lightSig = flicker;
      if (phase === 'off') lightSig = 0;
      else if (offActive || phase !== 'on') {
        const env = powerOffEnvelope(uniforms.uOff.value);
        lightSig = (env.k < 0.12)
          ? flicker * (1.05 + 0.2 * env.flash)
          : flicker * (env.scaleY * 0.85 + env.line * 0.22 + env.dot * 0.10) * env.fade;
        if (glow) glow.scale.y = (opts.glowScale || 1.28) * Math.max(0.06, env.scaleY);
        if (glow) glow.scale.x = (opts.glowScale || 1.28) * Math.max(0.08, env.scaleX);
      } else if (glow) {
        const gw = opts.glowScale || 1.28;
        glow.scale.set(gw, gw, 1);
      }
      signal = (phase === 'off') ? 0 : (offActive || phase !== 'on' ? lightSig : flicker);
      if (glowMat) {
        const g = (phase === 'off') ? 0 : (opts.glow ?? 0.42) * Math.min(lightSig, 1);
        glowMat.uniforms.uAmt.value = g;
        glow.visible = g > 0.02;
      }
    },
    getFlicker() { return flicker; },
    getSignal() { return signal; },
    getColor(out = color) { return out; },
    getPhase() { return phase; },
    isOff() { return phase === 'off'; },
    isPoweringOff() { return offActive || (phase !== 'on' && phase !== 'off'); },
    dispose() {
      if (glow) {
        glow.removeFromParent();
        glow.geometry.dispose();
        glowMat.dispose();
        glow = null;
      }
      if (ownedPattern) { ownedPattern.dispose(); ownedPattern = null; }
      material.dispose();
      if (origMat) mesh.material = origMat;
    },
  };
  ctx.track(api);
  return api;
}

// ---------------------------------------------------------------------------
// TV bounce light (same flicker / power-off signal as the CRT)
// ---------------------------------------------------------------------------
function createTVLight(opts = {}, ctx) {
  const host = opts.light || null;
  const color = new THREE.Color(opts.color ?? 0x88c4ff);
  const baseI = opts.intensity ?? (host ? (host.userData._fxBaseI ?? host.intensity ?? 11) : 11);
  const range = opts.range ?? (host ? host.distance : 8.5);
  const decay = opts.decay ?? (host ? host.decay : 1.3);
  let light = host;
  let owned = false;
  if (!light) {
    light = new THREE.PointLight(color, baseI, range, decay);
    light.name = 'ashfall-tv-light';
    light.castShadow = false;
    if (opts.position) light.position.copy(opts.position);
    else light.position.set(0, 1, 0);
    if (opts.parent) opts.parent.add(light);
    else if (ctx.scene) ctx.scene.add(light);
    owned = true;
  } else {
    light.userData._fxHost = {
      color: host.color.clone(),
      intensity: host.intensity,
      distance: host.distance,
      decay: host.decay,
    };
    light.color.copy(color);
    light.distance = range;
    light.decay = decay;
  }
  light.visible = true;
  light.userData._fxBaseI = baseI;
  if (ctx.pipeline && typeof ctx.pipeline.addPointLight === 'function') {
    ctx.pipeline.addPointLight(light, { glow: opts.volGlow ?? 1.4 });
  }

  let crt = opts.crt || null;
  let time = 0;
  const api = {
    light,
    attachCRT(c) { crt = c; return api; },
    update(dt) {
      time += dt;
      const sig = crt ? crt.getSignal() : tvFlicker(time, opts.seed || 1);
      const col = crt && crt.getColor ? crt.getColor(_c) : color;
      // slight chroma shift with the flicker so the bounce feels like a news picture
      const warm = 0.06 * Math.sin(time * 11.0);
      light.color.copy(col);
      light.color.r = clamp01(light.color.r + warm);
      light.color.b = clamp01(light.color.b - warm * 0.5);
      light.intensity = baseI * Math.max(0, sig);
      light.visible = true;
    },
    dispose() {
      if (ctx.pipeline && typeof ctx.pipeline.removePointLight === 'function') {
        ctx.pipeline.removePointLight(light);
      }
      if (owned) {
        light.removeFromParent();
        light.dispose();
      } else if (light.userData._fxHost) {
        const h = light.userData._fxHost;
        light.color.copy(h.color);
        light.intensity = h.intensity;
        light.distance = h.distance;
        light.decay = h.decay;
        delete light.userData._fxHost;
      }
    },
  };
  ctx.track(api);
  return api;
}

// ---------------------------------------------------------------------------
// Burn-barrel fire (flame cards + embers + one flickering point light)
// Reuses the campfire shader idea from lighting.js without the log/stone base,
// so it sits cleanly in the intro's existing arch_drum_burn.
// ---------------------------------------------------------------------------
const FLAME_VERT = /* glsl */ `
uniform float uTime;
varying vec2 vUv;
void main() {
  vUv = uv;
  vec3 centre = (modelMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
  vec3 toCam = cameraPosition - centre; toCam.y = 0.0; toCam = normalize(toCam + 1e-5);
  vec3 right = normalize(cross(vec3(0.0, 1.0, 0.0), toCam));
  vec3 scale = vec3(length(modelMatrix[0].xyz), length(modelMatrix[1].xyz), 1.0);
  vec3 wp = centre + right * position.x * scale.x + vec3(0.0, 1.0, 0.0) * position.y * scale.y;
  gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
}
`;
const FLAME_FRAG = /* glsl */ `
precision highp float;
uniform float uTime, uSeed, uIntensity;
uniform vec2 uTexels;
varying vec2 vUv;
float h(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float n2(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.0-2.0*f);
  return mix(mix(h(i),h(i+vec2(1,0)),f.x), mix(h(i+vec2(0,1)),h(i+vec2(1,1)),f.x), f.y); }
void main() {
  vec2 uv = (floor(vUv * uTexels) + 0.5) / uTexels;
  float t = uTime * 2.2 + uSeed * 10.0;
  float n = n2(vec2(uv.x * 4.0, uv.y * 3.0 - t)) * 0.6 + n2(vec2(uv.x * 9.0, uv.y * 7.0 - t * 1.7)) * 0.4;
  float w = (1.0 - uv.y) * 0.55 + 0.05;
  float shape = w - abs(uv.x - 0.5) - (n - 0.5) * 0.35 * uv.y;
  if (shape < 0.0 || uv.y > 0.95) discard;
  float heat = clamp(shape * 3.2 + (1.0 - uv.y) * 0.4, 0.0, 1.0);
  vec3 col = mix(vec3(0.9, 0.18, 0.04), vec3(1.0, 0.62, 0.22), smoothstep(0.15, 0.6, heat));
  col = mix(col, vec3(1.0, 0.92, 0.7), smoothstep(0.7, 1.0, heat));
  gl_FragColor = vec4(col * uIntensity * (0.7 + 0.6 * heat), 1.0);
}
`;
const EMBER_VERT = /* glsl */ `
attribute float aSeed;
uniform float uTime, uViewH, uAmt;
varying float vHeat;
void main() {
  float life = fract(uTime * (0.25 + aSeed * 0.3) + aSeed * 7.0);
  vec3 p = position;
  p.y += life * (1.6 + aSeed) * uAmt;
  p.x += sin(uTime * 2.0 + aSeed * 30.0) * 0.15 * life + life * 0.3 * (aSeed - 0.5);
  p.z += cos(uTime * 1.7 + aSeed * 20.0) * 0.15 * life;
  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  gl_Position = projectionMatrix * mv;
  vHeat = 1.0 - life;
  gl_PointSize = clamp(0.035 * uViewH * projectionMatrix[1][1] * 0.5 / -mv.z, 1.0, 2.5);
}
`;
const EMBER_FRAG = /* glsl */ `
precision mediump float;
varying float vHeat;
void main() {
  if (vHeat < 0.15) discard;
  gl_FragColor = vec4(vec3(1.0, 0.45, 0.12) * (1.0 + 4.0 * vHeat), 1.0);
}
`;

function createBurnBarrel(pos, opts = {}, ctx) {
  const p = pos && pos.isVector3 ? pos : new THREE.Vector3().fromArray(pos || [0, 0, 0]);
  const group = new THREE.Group();
  group.name = 'ashfall-burn-barrel';
  group.position.copy(p);
  const parent = opts.parent || ctx.scene;
  if (parent) parent.add(group);

  const color = new THREE.Color(opts.color ?? 0xff7a28);
  const baseI = opts.intensity ?? 20;
  const range = opts.range ?? 18;
  const decay = opts.decay ?? 1.35;
  const host = opts.light || null;
  let light = host;
  let owned = false;
  if (!light) {
    light = new THREE.PointLight(color, baseI, range, decay);
    light.name = 'ashfall-burn-light';
    light.castShadow = false;
    light.position.set(0, opts.lightHeight ?? 1.4, 0);
    group.add(light);
    owned = true;
  } else {
    light.userData._fxHost = {
      color: host.color.clone(), intensity: host.intensity,
      distance: host.distance, decay: host.decay,
      pos: host.position.clone(),
    };
    // Drive the existing intro light in place (world position already set).
    light.color.copy(color);
    light.distance = range;
    light.decay = decay;
    light.visible = true;
  }
  if (ctx.pipeline && typeof ctx.pipeline.addPointLight === 'function') {
    ctx.pipeline.addPointLight(light, { glow: opts.volGlow ?? 1.8 });
  }

  const hidden = [];
  if (opts.hide && opts.hide.isObject3D) {
    hidden.push({ obj: opts.hide, vis: opts.hide.visible });
    opts.hide.visible = false;
  }

  const flameUniforms = [];
  const flameGeo = new THREE.PlaneGeometry(1, 1);
  flameGeo.translate(0, 0.5, 0);
  flameGeo.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0.5, 0), 1.2);
  const nFlames = opts.flames ?? 2; // 2 cards: cheap, reads as a fire
  const flameY = opts.flameY ?? 0.72;
  for (let i = 0; i < nFlames; i++) {
    const u = {
      uTime: { value: 0 }, uSeed: { value: i * 0.37 + (opts.seed || 0) },
      uIntensity: { value: 3.0 }, uTexels: { value: new THREE.Vector2(10, 16) },
    };
    flameUniforms.push(u);
    const mat = new THREE.ShaderMaterial({
      uniforms: u, vertexShader: FLAME_VERT, fragmentShader: FLAME_FRAG,
      fog: false, toneMapped: false, depthWrite: true,
    });
    const flame = new THREE.Mesh(flameGeo, mat);
    flame.scale.set(0.62 - i * 0.14, 1.05 - i * 0.18, 1);
    flame.position.set((i - 0.5) * 0.05, flameY, (i - 0.5) * 0.04);
    flame.name = 'ashfall-flame';
    group.add(flame);
  }

  let embers = null, emberU = null, emberGeo = null;
  if (opts.embers !== false) {
    const EMB = opts.emberCount ?? 28;
    emberGeo = new THREE.BufferGeometry();
    const ep = new Float32Array(EMB * 3);
    const es = new Float32Array(EMB);
    for (let i = 0; i < EMB; i++) {
      ep[i * 3] = Math.sin(i * 12.9898) * 0.18;
      ep[i * 3 + 1] = flameY;
      ep[i * 3 + 2] = Math.cos(i * 78.233) * 0.18;
      es[i] = (Math.sin(i * 43.17) * 0.5 + 0.5);
    }
    emberGeo.setAttribute('position', new THREE.BufferAttribute(ep, 3));
    emberGeo.setAttribute('aSeed', new THREE.BufferAttribute(es, 1));
    emberGeo.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 1.0, 0), 2.0);
    emberU = { uTime: { value: 0 }, uViewH: { value: 320 }, uAmt: { value: 1 } };
    embers = new THREE.Points(emberGeo, new THREE.ShaderMaterial({
      uniforms: emberU, vertexShader: EMBER_VERT, fragmentShader: EMBER_FRAG, fog: false, toneMapped: false,
    }));
    embers.name = 'ashfall-embers';
    group.add(embers);
  }

  let time = 0;
  let flicker = 1;
  const api = {
    group, light,
    getFlicker() { return flicker; },
    update(dt, viewH) {
      time += dt;
      flicker = 0.82
        + 0.10 * Math.sin(time * 9.1)
        + 0.07 * Math.sin(time * 23.7 + 1.3)
        + 0.05 * Math.sin(time * 4.3);
      // occasional pop
      if (Math.sin(time * 1.7) > 0.94) flicker += 0.12;
      flicker = clamp01(flicker * 1.02);
      light.intensity = baseI * flicker;
      light.visible = true;
      if (owned) light.position.x = Math.sin(time * 7.0) * 0.04;
      const k = Math.max(1, (viewH || 320) / 320);
      for (const u of flameUniforms) {
        u.uTime.value = time;
        u.uIntensity.value = 1.25 + 0.55 * flicker;
        u.uTexels.value.set(Math.round(10 * k), Math.round(16 * k));
      }
      if (emberU) { emberU.uTime.value = time; emberU.uViewH.value = viewH || 320; }
    },
    dispose() {
      if (ctx.pipeline && typeof ctx.pipeline.removePointLight === 'function') {
        ctx.pipeline.removePointLight(light);
      }
      for (const h of hidden) h.obj.visible = h.vis;
      group.traverse((o) => {
        if (o.geometry) o.geometry.dispose();
        if (o.material) (Array.isArray(o.material) ? o.material : [o.material]).forEach((m) => m.dispose());
      });
      if (owned) { light.removeFromParent(); light.dispose(); }
      else if (light.userData._fxHost) {
        const h = light.userData._fxHost;
        light.color.copy(h.color);
        light.intensity = h.intensity;
        light.distance = h.distance;
        light.decay = h.decay;
        light.position.copy(h.pos);
        delete light.userData._fxHost;
      }
      group.removeFromParent();
    },
  };
  ctx.track(api);
  return api;
}

// ---------------------------------------------------------------------------
// Red/blue police strobes + optional emissive bar / glow sprite
// ---------------------------------------------------------------------------
function makeStrobeGlow(color, size = 0.55) {
  const mat = new THREE.ShaderMaterial({
    uniforms: { uColor: { value: new THREE.Color(color) }, uAmt: { value: 0 } },
    vertexShader: GLOW_VERT, fragmentShader: GLOW_FRAG,
    blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false, fog: false, transparent: true,
  });
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(size, size * 0.55), mat);
  mesh.name = 'ashfall-strobe-glow';
  mesh.frustumCulled = false;
  return { mesh, mat };
}

function createStrobes(pos, opts = {}, ctx) {
  const p = pos && pos.isVector3 ? pos : new THREE.Vector3().fromArray(pos || [0, 2, 0]);
  const group = new THREE.Group();
  group.name = 'ashfall-strobes';
  group.position.copy(p);
  const parent = opts.parent || ctx.scene;
  if (parent) parent.add(group);

  const redCol = new THREE.Color(opts.redColor ?? 0xff2244);
  const blueCol = new THREE.Color(opts.blueColor ?? 0x3377ff);
  const baseI = opts.intensity ?? 20;
  const range = opts.range ?? 22;
  const decay = opts.decay ?? 1.25;
  const sep = opts.separation ?? 0.6;

  function adopt(host, color, localX, name) {
    let light = host, owned = false;
    if (!light) {
      light = new THREE.PointLight(color, 0, range, decay);
      light.name = name;
      light.castShadow = false;
      light.position.set(localX, 0, 0);
      group.add(light);
      owned = true;
    } else {
      light.userData._fxHost = {
        color: host.color.clone(), intensity: host.intensity,
        distance: host.distance, decay: host.decay,
      };
      light.color.copy(color);
      light.distance = range;
      light.decay = decay;
      light.visible = true;
    }
    if (ctx.pipeline && typeof ctx.pipeline.addPointLight === 'function') {
      ctx.pipeline.addPointLight(light, { glow: opts.volGlow ?? 1.6 });
    }
    return { light, owned };
  }

  const red = adopt(opts.red, redCol, -sep, 'ashfall-strobe-red');
  const blue = adopt(opts.blue, blueCol, +sep, 'ashfall-strobe-blue');

  // Emissive bars: drive existing MeshBasic materials, or create two small boxes.
  let redBarMat = opts.redBar || null;
  let blueBarMat = opts.blueBar || null;
  const madeBars = [];
  if (opts.bars !== false && !redBarMat) {
    redBarMat = new THREE.MeshBasicMaterial({ color: redCol, toneMapped: false });
    blueBarMat = new THREE.MeshBasicMaterial({ color: blueCol, toneMapped: false });
    const redBar = new THREE.Mesh(new THREE.BoxGeometry(0.45, 0.16, 0.22), redBarMat);
    const blueBar = new THREE.Mesh(new THREE.BoxGeometry(0.45, 0.16, 0.22), blueBarMat);
    redBar.position.set(-sep, opts.barY ?? -0.3, opts.barZ ?? -1.4);
    blueBar.position.set(+sep * 0.5, opts.barY ?? -0.3, opts.barZ ?? -1.4);
    group.add(redBar, blueBar);
    madeBars.push(redBar, blueBar);
  }

  const redGlow = makeStrobeGlow(redCol, opts.glowSize ?? 0.7);
  const blueGlow = makeStrobeGlow(blueCol, opts.glowSize ?? 0.7);
  if (opts.glow !== false) {
    // Place glows at the bar height so the light-bar itself blooms.
    redGlow.mesh.position.set(-sep, opts.barY ?? 0, opts.barZ ?? 0);
    blueGlow.mesh.position.set(+sep * 0.5, opts.barY ?? 0, opts.barZ ?? 0);
    group.add(redGlow.mesh, blueGlow.mesh);
  }

  const hz = opts.hz ?? 1.9; // full red/blue cycle (intro used sin(t*12) ~ 1.9 Hz)
  let time = 0;
  const api = {
    group, red: red.light, blue: blue.light,
    update(dt) {
      time += dt;
      const cam = ctx.camera;
      const redOn = Math.sin(time * hz * Math.PI * 2) > 0;
      red.light.intensity = redOn ? baseI : 0;
      blue.light.intensity = redOn ? 0 : baseI;
      red.light.visible = true;
      blue.light.visible = true;
      if (redBarMat && redBarMat.color) {
        redBarMat.color.copy(redOn ? redCol : _c2.setHex(0x2a0808));
        if (redBarMat.emissive) redBarMat.emissive.copy(redOn ? redCol : _c2.setHex(0x000000));
      }
      if (blueBarMat && blueBarMat.color) {
        blueBarMat.color.copy(redOn ? _c2.setHex(0x081428) : blueCol);
        if (blueBarMat.emissive) blueBarMat.emissive.copy(redOn ? _c2.setHex(0x000000) : blueCol);
      }
      redGlow.mat.uniforms.uAmt.value = redOn ? (opts.glowAmt ?? 1.1) : 0.0;
      blueGlow.mat.uniforms.uAmt.value = redOn ? 0.0 : (opts.glowAmt ?? 1.1);
      if (cam && redGlow.mesh.parent) {
        redGlow.mesh.lookAt(cam.position);
        blueGlow.mesh.lookAt(cam.position);
      }
    },
    dispose() {
      for (const slot of [red, blue]) {
        if (ctx.pipeline && typeof ctx.pipeline.removePointLight === 'function') {
          ctx.pipeline.removePointLight(slot.light);
        }
        if (slot.owned) { slot.light.removeFromParent(); slot.light.dispose(); }
        else if (slot.light.userData._fxHost) {
          const h = slot.light.userData._fxHost;
          slot.light.color.copy(h.color);
          slot.light.intensity = h.intensity;
          slot.light.distance = h.distance;
          slot.light.decay = h.decay;
          delete slot.light.userData._fxHost;
        }
      }
      for (const b of madeBars) {
        b.geometry.dispose();
        b.material.dispose();
        b.removeFromParent();
      }
      for (const g of [redGlow, blueGlow]) {
        g.mesh.removeFromParent();
        g.mesh.geometry.dispose();
        g.mat.dispose();
      }
      group.removeFromParent();
    },
  };
  ctx.track(api);
  return api;
}

// ---------------------------------------------------------------------------
// Public factory
// ---------------------------------------------------------------------------
/**
 * createCinematicFX({ scene, camera, renderer, pipeline })
 *   .createCRT(mesh, opts)        // shader material + powerOff(duration)
 *   .createTVLight(opts)          // point light locked to a CRT flicker signal
 *   .createBurnBarrel(pos, opts)  // flame + embers + warm flicker light
 *   .createStrobes(pos, opts)     // alternating red/blue + optional bars/glows
 *   .update(dt)
 *   .dispose()                    // restores host lights / materials, drops owned GPU objects
 */
export function createCinematicFX({ scene = null, camera = null, renderer = null, pipeline = null } = {}) {
  const items = [];
  const ctx = {
    scene, camera, renderer, pipeline,
    track(api) { items.push(api); return api; },
  };
  let time = 0;
  const api = {
    get time() { return time; },
    createCRT(mesh, opts) { return createCRT(mesh, opts || {}, ctx); },
    createTVLight(opts) { return createTVLight(opts || {}, ctx); },
    createBurnBarrel(pos, opts) { return createBurnBarrel(pos, opts || {}, ctx); },
    createStrobes(pos, opts) { return createStrobes(pos, opts || {}, ctx); },
    update(dt) {
      time += dt;
      const viewH = (renderer && renderer.domElement && renderer.domElement.height) || 320;
      for (const it of items) {
        if (typeof it.update === 'function') it.update(dt, viewH);
      }
    },
    dispose() {
      for (let i = items.length - 1; i >= 0; i--) {
        try { items[i].dispose(); } catch {}
      }
      items.length = 0;
    },
    get items() { return items; },
  };
  return api;
}

export default createCinematicFX;
