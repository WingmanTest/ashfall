// Ashfall — In-engine Day 0 Intro Cinematic (Three.js r170, 9:16 portrait, pixel/PS1 look).
// Beats:
//   1 (0..11s)  SCADA / grid intrusion terminal & Western Interconnect blackout map
//   2 (11..23s) Reno/Sparks skyline at night — rolling blackouts under the 0.055 moon
//   3 (23..37s) Emergency cable news broadcast — civil unrest on 4th St & Prater Way
//   4 (37..52s) Sparks living room at night — Braith on couch with AR-15 & Wraith, TV dies
//   5 (52..56s) Fade to black -> ASHFALL title card -> Chapter 1 handoff

import * as THREE from "three";
import { getModel, fitToGround } from "./models3d.js?v=r16.4.1";
import {
  loadModel,
  loadArchModel,
  playClip,
  attachBraithRifle,
  setCrtScreen,
  makeNeonSign,
} from "../models/registry.js?v=r16.4.1";
import { createCinematicFX } from "../render/cinematic_fx.js?v=r16.4.1";
import { engineOf } from "./audioHook.js?v=r16.4.1";
import { hudHour } from "../sky/sky.js?v=r16.4.1";

export const INTRO_DURATION = 56.0;

const BEAT_TIMES = [
  { id: 1, name: "cyber_grid", start: 0.0, end: 11.0 },
  { id: 2, name: "blackout_skyline", start: 11.0, end: 23.0 },
  { id: 3, name: "news_unrest", start: 23.0, end: 37.0 },
  { id: 4, name: "living_room", start: 37.0, end: 52.0 },
  { id: 5, name: "title_card", start: 52.0, end: 56.0 },
];

const CITIES = [
  { code: "SEA", name: "SEATTLE",     x: 78,  y: 118, tripAt: 1.6 },
  { code: "PDX", name: "PORTLAND",    x: 72,  y: 158, tripAt: 2.9 },
  { code: "SFO", name: "BAY AREA",    x: 68,  y: 232, tripAt: 4.3 },
  { code: "SAC", name: "SACRAMENTO",  x: 112, y: 218, tripAt: 5.5 },
  { code: "LAS", name: "LAS VEGAS",   x: 248, y: 286, tripAt: 6.8 },
  { code: "RNO", name: "RENO/SPARKS", x: 162, y: 196, tripAt: 8.1 },
];

const GRID_LINKS = [
  [0, 1], [1, 2], [1, 3], [2, 3], [3, 5], [5, 4], [3, 4],
];

const LOG_LINES = [
  { t: 0.3,  col: "#8be09e", txt: "WECC SCADA TELEMETRY v4.2  ·  AUG 23 21:48 PDT" },
  { t: 1.4,  col: "#f2c14e", txt: "[WARN] BPA-NORTH RELAY TRIP  (PACKET FLOOD)" },
  { t: 2.7,  col: "#f2c14e", txt: "[ERR]  SUBSTATION 14 AUTH MISMATCH — PORTLAND" },
  { t: 4.1,  col: "#ff6b57", txt: "[CRIT] CYBER INTRUSION SUSPECTED — NERC ALERT" },
  { t: 5.4,  col: "#ff6b57", txt: "[CRIT] SOLAR / CME TELEMETRY CORRUPTED" },
  { t: 6.7,  col: "#ff6b57", txt: "[TRIP] HOOVER / ELDORADO CORRIDOR OFFLINE" },
  { t: 8.0,  col: "#ff4438", txt: "[FAIL] NV ENERGY — TRUCKEE MEADOWS BLACKOUT" },
  { t: 9.3,  col: "#e8eef4", txt: "GRID FREQUENCY: 00.00 Hz  ·  FAILSAFE LOST" },
];

function clamp01(v) { return v < 0 ? 0 : v > 1 ? 1 : v; }
function lerp(a, b, t) { return a + (b - a) * t; }
function smooth(a, b, x) {
  const t = clamp01((x - a) / Math.max(1e-5, b - a));
  return t * t * (3 - 2 * t);
}

export class IntroCinematic {
  constructor(game) {
    this.game = game;
    this.active = false;
    this.time = 0;
    this.duration = INTRO_DURATION;
    this.fromMenu = false;
    this.onComplete = null;
    this._root = null;
    this._beats = {};
    this._mixers = [];
    this._windowGroups = [];
    this._neonSigns = [];
    this._tvTex = null;
    this._tvCtx = null;
    this._tvMesh = null;
    this._tvScreenMesh = null;
    this._tvLight = null;
    this._candleLight = null;
    this._strobeRed = null;
    this._strobeBlue = null;
    this._burnLight = null;
    this._patrolRed = null;
    this._patrolBlue = null;
    this._unrestFlame = null;
    this._braith = null;
    this._braithMx = null;
    this._braithClips = null;
    this._braithState = "idle";
    this._wraith = null;
    this._wraithMx = null;
    this._wraithClips = null;
    this._wraithState = "sit";
    this._ar15 = null;
    this._fx = null;
    this._crt = null;
    this._burnFX = null;
    this._strobeFX = null;
    this._tvLightFX = null;
    this._savedWorldVis = null;
    this._savedTime = 0.38;
    this._savedCam = null;
    this._lastBeat = 0;
    this._lastCityIdx = -1;
    this._lastSectorDrop = -1;
    this._gridHumPlayed = false;
    this._braith1VoPlayed = false;
    this._newsMainVoPlayed = false;
    this._tvVoHandle = null;
    this._braith2VoPlayed = false;
    this._wraithWhinePlayed = false;
    this._tvOffPlayed = false;
    this._loaded = false;
    this._loadingPromise = null;

    this._ensureDom();
  }

  _audioTargets() {
    const g = this.game;
    const eng = engineOf(g.audio);
    return {
      eng,
      impl: g.audio?.impl,
      bus: g.audio,
      preloadIntro: () => {
        if (typeof g.audio?.preloadIntro === "function") return g.audio.preloadIntro();
        if (typeof g.audio?.impl?.preloadIntro === "function") return g.audio.impl.preloadIntro();
        return eng?.preloadIntro?.();
      },
      playIntroCue: (name, opts) => {
        if (typeof g.audio?.playIntroCue === "function") return g.audio.playIntroCue(name, opts);
        if (typeof g.audio?.impl?.playIntroCue === "function") return g.audio.impl.playIntroCue(name, opts);
        return eng?.playIntroCue?.(name, opts);
      },
      stopIntro: (fade) => {
        if (typeof g.audio?.stopIntro === "function") return g.audio.stopIntro(fade);
        if (typeof g.audio?.impl?.stopIntro === "function") return g.audio.impl.stopIntro(fade);
        return eng?.stopIntro?.(fade);
      },
    };
  }

  _ensureDom() {
    const frame = document.getElementById("frame") || document.body;
    let layer = document.getElementById("intro-layer");
    if (!layer) {
      layer = document.createElement("div");
      layer.id = "intro-layer";
      layer.style.cssText = [
        "position:absolute", "inset:0", "z-index:16", "display:none",
        "pointer-events:none", "overflow:hidden",
      ].join(";");

      const canvas = document.createElement("canvas");
      canvas.id = "intro-canvas";
      canvas.width = 360;
      canvas.height = 640;
      canvas.style.cssText = [
        "position:absolute", "inset:0", "width:100%", "height:100%",
        "image-rendering:pixelated", "image-rendering:crisp-edges",
        "pointer-events:none",
      ].join(";");

      const skip = document.createElement("button");
      skip.id = "btn-skip-intro";
      skip.type = "button";
      skip.textContent = "SKIP >>";
      skip.style.cssText = [
        "position:absolute",
        "top:max(10px, env(safe-area-inset-top))",
        "right:max(10px, env(safe-area-inset-right))",
        "z-index:18",
        "pointer-events:auto",
        "appearance:none",
        "background:rgba(10,13,18,0.72)",
        "color:#e8eef4",
        "border:1px solid rgba(232,238,244,0.72)",
        "padding:7px 11px",
        "font-family:inherit",
        "font-size:10px",
        "letter-spacing:0.16em",
        "cursor:pointer",
        "border-radius:3px",
      ].join(";");

      const goSkip = (e) => {
        if (e) {
          try { e.preventDefault(); e.stopPropagation(); } catch {}
        }
        this.skip();
      };
      skip.addEventListener("pointerup", goSkip);
      skip.addEventListener("click", goSkip);

      layer.appendChild(canvas);
      layer.appendChild(skip);
      frame.appendChild(layer);
    }
    this._layer = layer;
    this._canvas = document.getElementById("intro-canvas");
    this._ctx = this._canvas.getContext("2d");
    this._skipBtn = document.getElementById("btn-skip-intro");
  }

  _beatFor(t) {
    for (const b of BEAT_TIMES) {
      if (t >= b.start && t < b.end) return b;
    }
    return BEAT_TIMES[BEAT_TIMES.length - 1];
  }

  getState() {
    const b = this._beatFor(this.time);
    return {
      active: this.active,
      time: Number(this.time.toFixed(3)),
      duration: this.duration,
      beat: b.id,
      beatName: b.name,
      fromMenu: this.fromMenu,
      braithState: this._braithState,
      wraithState: this._wraithState,
      crtPhase: this._crt?.getPhase?.() || null,
    };
  }

  async _buildScene() {
    if (this._loaded) return;
    if (this._loadingPromise) return this._loadingPromise;
    this._loadingPromise = (async () => {
      const g = this.game;
      const world = g.world;
      const root = new THREE.Group();
      root.name = "intro_root";
      this._root = root;
      g.scene.add(root);

      const gltfLoader = world.gltf;
      const tryGLB = (url) => (world.tryGLB ? world.tryGLB(url) : null);

      // ---- BEAT 1: Dark void (2D terminal canvas sits in front) ----
      const b1 = new THREE.Group();
      b1.name = "beat1_void";
      root.add(b1);
      this._beats[1] = b1;

      // ---- BEAT 2: Reno / Sparks skyline at night + rolling blackouts ----
      const b2 = new THREE.Group();
      b2.name = "beat2_skyline";
      root.add(b2);
      this._beats[2] = b2;
      await this._buildSkylineBeat(b2, tryGLB, gltfLoader, world);

      // ---- BEAT 3: Civil unrest street at night (news feed) ----
      const b3 = new THREE.Group();
      b3.name = "beat3_unrest";
      root.add(b3);
      this._beats[3] = b3;
      await this._buildUnrestBeat(b3, tryGLB, gltfLoader, world);

      // ---- BEAT 4: Sparks living room at night — Braith, AR-15, Wraith, CRT TV ----
      const b4 = new THREE.Group();
      b4.name = "beat4_living_room";
      root.add(b4);
      this._beats[4] = b4;
      await this._buildLivingRoomBeat(b4, gltfLoader, world);

      // ---- BEAT 5: Fade to black + title card ----
      const b5 = new THREE.Group();
      b5.name = "beat5_black";
      root.add(b5);
      this._beats[5] = b5;

      this._loaded = true;
    })();
    return this._loadingPromise;
  }

  _attachFX() {
    if (this._fx) return;
    const g = this.game;
    this._fx = createCinematicFX({
      scene: g.world.scene,
      camera: g.player.camera,
      renderer: g.renderer,
      pipeline: g.pipeline,
    });
    if (this._beats[3]) {
      this._burnFX = this._fx.createBurnBarrel([0.95, 0, -10.4], {
        light: this._burnLight,
        hide: this._unrestFlame,
        parent: this._beats[3],
        intensity: 20,
        range: 18,
        decay: 1.35,
      });
      this._strobeFX = this._fx.createStrobes([-1.0, 2.2, -16.0], {
        red: this._strobeRed,
        blue: this._strobeBlue,
        redBar: this._patrolRed,
        blueBar: this._patrolBlue,
        parent: this._beats[3],
        intensity: 20,
        range: 22,
        decay: 1.25,
        bars: false,
      });
    }
    if (this._tvScreenMesh) {
      this._crt = this._fx.createCRT(this._tvScreenMesh, {
        map: this._tvTex,
        barrel: 0.12,
        vignette: 0.38,
        scanlines: 0.9,
        noise: 0.08,
        glow: 0.42,
        glowScale: 0.78,
        brightness: 1.35,
        lines: 72,
      });
      // Center CRT glow quad on arch_crt_tv's 'screen' geometry center
      if (this._crt?.glow) {
        this._crt.glow.position.set(0, 0.855, 0.22);
      }
      this._tvLightFX = this._fx.createTVLight({
        light: this._tvLight,
        crt: this._crt,
        intensity: 12.5,
        range: 8.5,
      });
    }
  }

  _disposeFX() {
    if (this._fx) {
      try { this._fx.dispose(); } catch {}
      this._fx = null;
      this._crt = null;
      this._burnFX = null;
      this._strobeFX = null;
      this._tvLightFX = null;
    }
  }

  async _buildSkylineBeat(group, tryGLB, gltfLoader, world) {
    // Dark asphalt valley floor
    const roadPbr = world.pbrCache?.road_damaged || world.pbrCache?.asphalt_snow;
    const groundMat = new THREE.MeshStandardMaterial({
      color: 0x161a20,
      map: roadPbr?.diff || null,
      roughness: 0.95,
      metalness: 0.05,
    });
    const ground = new THREE.Mesh(new THREE.PlaneGeometry(140, 140), groundMat);
    ground.rotation.x = -Math.PI / 2;
    ground.position.set(0, 0, -25);
    group.add(ground);

    // Distant Sierra / Virginia Range ridge silhouettes so horizon feels like Reno/Sparks
    const ridgeMat = new THREE.MeshStandardMaterial({ color: 0x0b0e14, roughness: 1, metalness: 0 });
    for (let i = 0; i < 9; i++) {
      const w = 24 + (i % 3) * 8;
      const h = 9 + (i % 4) * 3.5;
      const peak = new THREE.Mesh(new THREE.ConeGeometry(w * 0.65, h, 4), ridgeMat);
      peak.position.set(-48 + i * 12, h * 0.42, -74 - (i % 2) * 8);
      peak.rotation.y = 0.35 * i;
      group.add(peak);
    }

    // Load Kenney buildings for skyline blocks
    const bNames = ["building-a", "building-c", "building-d", "building-e", "building-f", "building-h", "building-k", "building-m"];
    const bSrc = {};
    await Promise.all(bNames.map(async (n) => {
      const gltf = await tryGLB(`./assets/kenney/industrial/${n}.glb`);
      if (gltf?.scene) bSrc[n] = gltf.scene;
    }));
    const lightGlb = await tryGLB("./assets/kenney/roads/light-square.glb");

    this._windowGroups = [[], [], [], []];
    this._neonSigns = [[], [], [], []];
    const winInstances = [[], [], [], []];
    const bBoxes = [];

    const specs = [
      // sector, model, x, z, h, rotY
      [0, "building-m", -22, -46, 17, 0.0],
      [0, "building-k", -14, -42, 15, 0.2],
      [0, "building-h", -26, -32, 13, 1.57],
      [0, "building-c", -13, -28, 12, 0.0],
      [1, "building-d",  -4, -48, 20, 0.0],
      [1, "building-e",   4, -44, 18, 0.0],
      [1, "building-f",  -3, -32, 13, 1.57],
      [1, "building-a",   5, -26, 11, 0.0],
      [2, "building-m",  14, -46, 16, 0.0],
      [2, "building-k",  22, -40, 14, -0.2],
      [2, "building-c",  14, -28, 12, -1.57],
      [2, "building-h",  24, -26, 11, 0.0],
      // Sector 4 (foreground Sparks)
      [3, "building-a",  -8, -16,  9, 0.0],
      [3, "building-d",   8, -17, 10, 0.0],
      [3, "building-f", -17, -14,  8, 1.57],
      [3, "building-e",  17, -13,  9, -1.57],
    ];

    for (const [sector, name, x, z, h, rotY] of specs) {
      let mesh;
      if (bSrc[name]) {
        mesh = bSrc[name].clone(true);
        const box = new THREE.Box3().setFromObject(mesh);
        const sz = new THREE.Vector3();
        box.getSize(sz);
        if (sz.y > 0.01) mesh.scale.multiplyScalar(h / sz.y);
      } else {
        mesh = new THREE.Mesh(
          new THREE.BoxGeometry(5.5, h, 5.5),
          new THREE.MeshStandardMaterial({ color: 0x222832, roughness: 0.9 })
        );
        mesh.position.y = h / 2;
      }
      mesh.position.set(x, 0, z);
      mesh.rotation.y = rotY;
      group.add(mesh);

      mesh.updateMatrixWorld(true);
      const bb = new THREE.Box3().setFromObject(mesh);
      bBoxes.push({ sector, x, z, bb });
      const bw = Math.max(2.5, bb.max.x - bb.min.x);
      const bh = Math.max(4.0, bb.max.y - bb.min.y);
      const rows = Math.max(2, Math.floor(bh / 2.6));
      const cols = Math.max(2, Math.floor(bw / 1.5));
      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          if (((r * 7 + c * 13 + sector) % 5) === 0) continue;
          const warm = ((r + c) % 3 === 0) ? 0x99d8ff : 0xffcc77;
          const wx = bb.min.x + (c + 0.5) * (bw / cols);
          const wy = 1.6 + r * ((bh - 2.0) / rows);
          winInstances[sector].push({ x: wx, y: wy, z: bb.max.z + 0.06, color: warm });
        }
      }
    }

    // Batch each sector's windows into a single InstancedMesh (4 draw calls instead of 340)
    const winGeo = new THREE.PlaneGeometry(0.55, 0.65);
    const dummy = new THREE.Object3D();
    const colTmp = new THREE.Color();
    for (let sIdx = 0; sIdx < 4; sIdx++) {
      const list = winInstances[sIdx];
      if (!list.length) continue;
      const wMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
      const im = new THREE.InstancedMesh(winGeo, wMat, list.length);
      for (let i = 0; i < list.length; i++) {
        dummy.position.set(list[i].x, list[i].y, list[i].z);
        dummy.rotation.set(0, 0, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        im.setMatrixAt(i, dummy.matrix);
        im.setColorAt(i, colTmp.setHex(list[i].color));
      }
      im.instanceMatrix.needsUpdate = true;
      if (im.instanceColor) im.instanceColor.needsUpdate = true;
      group.add(im);
      this._windowGroups[sIdx].push({ mesh: im });
    }

    // Sculptor's Reno/Sparks neon signs mounted cleanly in front of actual building facades (bb.max.z)
    const neonSpecs = [
      // sector, modelId, x, y, z, scale, rotY, phase
      [0, "arch_neon_sign",         -11.5, 6.2, Math.max(-23.5, bBoxes[3].bb.max.z + 0.35), 1.35,  0.14, 0.4],
      [1, "arch_neon_sign_motel",    -2.6, 5.8, Math.max(-25.0, bBoxes[6].bb.max.z + 0.35), 1.55,  0.04, 1.3],
      [1, "arch_neon_sign",           2.2, 9.6, Math.max(-36.0, bBoxes[5].bb.max.z + 0.35), 1.85,  0.00, 2.1],
      [2, "arch_neon_sign_vacancy",  11.0, 6.0, Math.max(-23.5, bBoxes[10].bb.max.z + 0.35), 1.40, -0.16, 3.0],
      [3, "arch_neon_sign_motel",    -4.6, 4.6, bBoxes[12].bb.max.z + 0.42, 1.25,  0.22, 4.2],
      [3, "arch_neon_sign_vacancy",   4.6, 5.2, bBoxes[13].bb.max.z + 0.42, 1.25, -0.22, 5.1],
    ];
    await Promise.all(neonSpecs.map(async ([sector, id, x, y, z, sc, ry, phase]) => {
      try {
        const sign = await loadModel(id, gltfLoader);
        sign.position.set(x, y, z);
        sign.rotation.y = ry;
        sign.scale.setScalar(sc);
        group.add(sign);
        const neon = makeNeonSign(sign);
        neon.set(2.2, 1.8);
        this._neonSigns[sector].push({ sign, neon, phase });
      } catch (e) {
        console.warn("[intro] neon sign load failed", id, e);
      }
    }));

    // Streetlight poles down the avenue
    for (let i = 0; i < 6; i++) {
      const z = -12 - i * 7.5;
      const side = (i % 2 === 0) ? -4.5 : 4.5;
      const sector = i < 2 ? 3 : i < 4 ? 1 : 0;
      if (lightGlb?.scene) {
        const pole = lightGlb.scene.clone(true);
        const sz = new THREE.Vector3();
        new THREE.Box3().setFromObject(pole).getSize(sz);
        if (sz.y > 0.01) pole.scale.multiplyScalar(4.4 / sz.y);
        pole.position.set(side, 0, z);
        pole.rotation.y = side < 0 ? 0 : Math.PI;
        group.add(pole);
      }
      const bulbMat = new THREE.MeshBasicMaterial({ color: 0xffd899 });
      const bulb = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.16, 0.28), bulbMat);
      bulb.position.set(side * 0.85, 4.15, z);
      group.add(bulb);
      this._windowGroups[sector].push({ mesh: bulb, mat: bulbMat, baseColor: 0xffd899 });
    }
  }

  async _buildUnrestBeat(group, tryGLB, gltfLoader, world) {
    // 4th St / Prater Way night street under unrest
    const roadPbr = world.pbrCache?.road_damaged || world.pbrCache?.asphalt_snow;
    const roadMat = new THREE.MeshStandardMaterial({
      color: 0x3b3d42,
      map: roadPbr?.diff || null,
      roughness: 0.94,
    });
    const road = new THREE.Mesh(new THREE.PlaneGeometry(24, 48), roadMat);
    road.rotation.x = -Math.PI / 2;
    road.position.set(0, 0, -10);
    group.add(road);

    const brickPbr = world.pbrCache?.red_brick || world.pbrCache?.dirty_concrete;
    const wallMat = new THREE.MeshStandardMaterial({
      color: 0x3a2f2c,
      map: brickPbr?.diff || null,
      roughness: 0.92,
    });
    const leftBld = new THREE.Mesh(new THREE.BoxGeometry(6, 8, 28), wallMat);
    leftBld.position.set(-9.5, 4, -12);
    const rightBld = new THREE.Mesh(new THREE.BoxGeometry(6, 8, 28), wallMat);
    rightBld.position.set(9.5, 4, -12);
    group.add(leftBld, rightBld);

    // Wrecked car, barricades, burning drum
    const sedan = await tryGLB("./assets/tevy/wrecked-sedan-lod1.glb");
    if (sedan?.scene) {
      const car = sedan.scene.clone(true);
      car.position.set(-2.3, 0, -10.5);
      car.rotation.y = 0.42;
      group.add(car);
    }

    const placeArch = async (id, x, z, yaw = 0) => {
      try {
        const m = await loadArchModel(id, gltfLoader);
        m.position.set(x, 0, z);
        m.rotation.y = yaw;
        group.add(m);
        return m;
      } catch { return null; }
    };

    await placeArch("arch_barricade", 0.6, -8.8, -0.2);
    await placeArch("arch_barricade", -1.6, -12.6, 0.35);
    await placeArch("arch_drum_burn", 0.95, -10.4, 0.1);

    // Fallback flame cone (hidden by Lumen's createBurnBarrel)
    const flameMat = new THREE.MeshBasicMaterial({ color: 0xff8a30 });
    const flame = new THREE.Mesh(new THREE.ConeGeometry(0.28, 0.72, 5), flameMat);
    flame.position.set(0.95, 1.05, -10.4);
    group.add(flame);
    this._unrestFlame = flame;

    // Silhouetted crowd & watch figures using real rigged models
    const crowdSpecs = [
      ["civ_summer_a", -0.6, -9.8, 0.2],
      ["civ_summer_b",  2.4, -11.0, -0.5],
      ["civ_summer_a", -3.0, -13.5, 0.4],
      ["watch_militia", 1.1, -13.4, 0.05],
    ];
    for (const [id, x, z, yaw] of crowdSpecs) {
      const m = await getModel(id);
      if (m) {
        fitToGround(m, 1.75);
        m.position.set(x, 0, z);
        m.rotation.y = yaw;
        group.add(m);
        if (m.animations?.length) {
          const mx = new THREE.AnimationMixer(m);
          const clip = m.animations.find((c) => /idle|alert|stand/i.test(c.name)) || m.animations[0];
          if (clip) mx.clipAction(clip).play();
          this._mixers.push(mx);
        }
      }
    }

    // Patrol car light bar (driven by Lumen createStrobes)
    const redBarMat = new THREE.MeshBasicMaterial({ color: 0xff2222 });
    const blueBarMat = new THREE.MeshBasicMaterial({ color: 0x2266ff });
    const redBar = new THREE.Mesh(new THREE.BoxGeometry(0.45, 0.16, 0.22), redBarMat);
    const blueBar = new THREE.Mesh(new THREE.BoxGeometry(0.45, 0.16, 0.22), blueBarMat);
    redBar.position.set(-1.3, 1.85, -17.5);
    blueBar.position.set(-0.7, 1.85, -17.5);
    group.add(redBar, blueBar);
    this._patrolRed = redBarMat;
    this._patrolBlue = blueBarMat;

    const burnLight = new THREE.PointLight(0xff7a28, 20, 18, 1.35);
    burnLight.position.set(0.95, 1.4, -10.4);
    group.add(burnLight);
    this._burnLight = burnLight;

    const strobeRed = new THREE.PointLight(0xff2222, 0, 22, 1.25);
    strobeRed.position.set(-1.6, 2.2, -16.0);
    const strobeBlue = new THREE.PointLight(0x2266ff, 0, 22, 1.25);
    strobeBlue.position.set(-0.4, 2.2, -16.0);
    group.add(strobeRed, strobeBlue);
    this._strobeRed = strobeRed;
    this._strobeBlue = strobeBlue;
  }

  async _buildLivingRoomBeat(group, gltfLoader, world) {
    // Braith & Carly's Sparks living room (x in [-2.6, 2.6], z in [-2.2, 2.6], y in [0, 2.85])
    const floorPbr = world.pbrCache?.dirty_concrete || world.pbrCache?.dirt;
    const wallPbr = world.pbrCache?.red_brick || world.pbrCache?.dirty_concrete;
    const floorMat = new THREE.MeshStandardMaterial({
      color: 0x7c7060,
      map: floorPbr?.diff || null,
      roughness: 0.95,
    });
    const wallMat = new THREE.MeshStandardMaterial({
      color: 0x5c534a,
      map: wallPbr?.diff || null,
      roughness: 0.92,
    });
    const ceilMat = new THREE.MeshStandardMaterial({ color: 0x353230, roughness: 0.98 });

    const floor = new THREE.Mesh(new THREE.PlaneGeometry(5.6, 5.6), floorMat);
    floor.rotation.x = -Math.PI / 2;
    floor.receiveShadow = true;
    group.add(floor);

    const ceil = new THREE.Mesh(new THREE.PlaneGeometry(5.6, 5.6), ceilMat);
    ceil.rotation.x = Math.PI / 2;
    ceil.position.y = 2.85;
    group.add(ceil);

    // Back wall behind couch (z = -2.2) with window opening for night sky & 0.055 moon
    const addWall = (w, h, d, x, y, z) => {
      const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), wallMat);
      m.position.set(x, y, z);
      group.add(m);
      return m;
    };
    addWall(3.15, 2.85, 0.18, -1.12, 1.425, -2.2);
    addWall(1.05, 2.85, 0.18, 2.28, 1.425, -2.2);
    addWall(1.30, 0.95, 0.18, 1.10, 0.475, -2.2);
    addWall(1.30, 0.70, 0.18, 1.10, 2.50, -2.2);
    addWall(0.18, 2.85, 5.6, -2.65, 1.425, 0);
    addWall(0.18, 2.85, 5.6, 2.65, 1.425, 0);
    addWall(5.6, 2.85, 0.18, 0, 1.425, 2.6);

    const extHouse = new THREE.Mesh(
      new THREE.BoxGeometry(6.0, 2.2, 4.0),
      new THREE.MeshStandardMaterial({ color: 0x0b0e13, roughness: 1 })
    );
    extHouse.position.set(1.5, 0.5, -14.0);
    group.add(extHouse);

    try {
      const win = await loadArchModel("window_intact", gltfLoader);
      win.position.set(1.10, 0.95, -2.18);
      win.scale.set(1.0, 0.98, 1.0);
      group.add(win);
    } catch {}

    // Couch at (-0.35, 0, -1.42) facing +Z
    let couch = null;
    try {
      couch = await loadArchModel("arch_couch", gltfLoader);
      couch.position.set(-0.35, 0, -1.42);
      group.add(couch);
      this._couch = couch;
    } catch {
      couch = new THREE.Group();
      const fallbackMesh = new THREE.Mesh(
        new THREE.BoxGeometry(1.9, 0.85, 0.88),
        new THREE.MeshStandardMaterial({ color: 0x4b4238, roughness: 0.9 })
      );
      fallbackMesh.position.y = 0.425;
      couch.add(fallbackMesh);
      couch.position.set(-0.35, 0, -1.42);
      group.add(couch);
    }

    // Coffee table + landline phone + candle cluster + mug
    try {
      const table = await loadArchModel("arch_table", gltfLoader);
      table.position.set(-0.30, 0, -0.35);
      table.scale.set(0.85, 0.52, 0.72);
      group.add(table);
      this._coffeeTable = table;
    } catch {}
    try {
      const candles = await loadArchModel("arch_candle_cluster", gltfLoader);
      candles.position.set(-0.72, 0.40, -0.38);
      group.add(candles);
    } catch {}
    try {
      const mug = await loadArchModel("arch_mug", gltfLoader);
      mug.position.set(-0.08, 0.40, -0.25);
      group.add(mug);
    } catch {}
    try {
      const phone = await loadArchModel("arch_phone_landline", gltfLoader);
      phone.position.set(0.88, 0.76, -1.62);
      phone.rotation.y = -0.3;
      group.add(phone);
      const sideTbl = await loadArchModel("arch_table", gltfLoader);
      sideTbl.position.set(0.92, 0, -1.60);
      sideTbl.scale.set(0.42, 0.95, 0.50);
      group.add(sideTbl);
    } catch {}

    // Animated TV screen texture (96x72 mini news feed)
    const tvCanvas = document.createElement("canvas");
    tvCanvas.width = 96;
    tvCanvas.height = 72;
    this._tvCtx = tvCanvas.getContext("2d");
    this._tvTex = new THREE.CanvasTexture(tvCanvas);
    this._tvTex.magFilter = THREE.NearestFilter;
    this._tvTex.minFilter = THREE.NearestFilter;
    this._tvTex.colorSpace = THREE.SRGBColorSpace;
    this._tvTex.generateMipmaps = false;

    // Sculptor's arch_crt_tv.glb loaded via loadModel (NOT loadArchModel); faces +Z -> rotY = PI
    const tv = await loadModel("arch_crt_tv", gltfLoader);
    tv.position.set(-0.25, 0, 1.15);
    tv.rotation.y = Math.PI;
    group.add(tv);
    this._tvMesh = tv;
    this._tvScreenMesh = setCrtScreen(tv, this._tvTex);

    // Sculptor's rigged braith_summer.glb: couch-local (-0.27, 0, 0.06), rotY = 0.14, scale 1, y 0
    const braith = await loadModel("braith_summer", gltfLoader);
    if (braith) {
      braith.position.set(-0.27, 0.0, 0.06);
      braith.rotation.y = 0.14;
      braith.scale.setScalar(1);
      couch.add(braith);
      this._braith = braith;

      if (braith.animations?.length) {
        const bMx = new THREE.AnimationMixer(braith);
        const findClip = (n) => braith.animations.find((c) => c.name === n) || null;
        const idleClip = findClip("idle") || braith.animations[0];
        const sitRifleClip = findClip("sit_rifle") || idleClip;
        const idleAct = bMx.clipAction(idleClip);
        const sitAct = bMx.clipAction(sitRifleClip);
        idleAct.setLoop(THREE.LoopRepeat, Infinity);
        sitAct.setLoop(THREE.LoopRepeat, Infinity);
        sitAct.play();
        this._braithMx = bMx;
        this._braithClips = { idle: idleAct, sit_rifle: sitAct };
        this._braithState = "sit_rifle";
        this._mixers.push(bMx);
      }

      // Attach Sculptor's props/ar15_prop.glb via attachBraithRifle(braith, loader)
      this._ar15 = await attachBraithRifle(braith, gltfLoader);
    }

    // Sculptor's rigged wraith_malinois.glb: scale 1 (NO fitToGround while lying down!)
    // Placed clearly beside/in front of couch (couch x:[-1.30,0.60], z:[-1.86,-0.97]) and table (x:[-0.81,0.21])
    const wraith = await loadModel("wraith_malinois", gltfLoader);
    if (wraith) {
      wraith.position.set(0.74, 0.0, -0.42);
      wraith.rotation.y = -0.25;
      wraith.scale.setScalar(1);
      group.add(wraith);
      this._wraith = wraith;

      if (wraith.animations?.length) {
        const wMx = new THREE.AnimationMixer(wraith);
        const findClip = (n) => wraith.animations.find((c) => c.name === n) || null;
        const sitClip = findClip("sit") || findClip("idle") || wraith.animations[0];
        const transClip = findClip("lie_transition") || findClip("lie_down") || sitClip;
        const lieClip = findClip("lie_down") || sitClip;

        const sitAct = wMx.clipAction(sitClip);
        const transAct = wMx.clipAction(transClip);
        const lieAct = wMx.clipAction(lieClip);

        sitAct.setLoop(THREE.LoopRepeat, Infinity);
        transAct.setLoop(THREE.LoopOnce, 1);
        transAct.clampWhenFinished = true;
        lieAct.setLoop(THREE.LoopRepeat, Infinity);

        sitAct.play();
        this._wraithMx = wMx;
        this._wraithClips = { sit: sitAct, lie_transition: transAct, lie_down: lieAct };
        this._wraithState = "sit";
        this._mixers.push(wMx);
      }
    }

    // Living room PointLights: TV blue-white flicker (driven by Lumen createTVLight) + candle amber
    const tvLight = new THREE.PointLight(0x88c4ff, 12.5, 8.5, 1.3);
    tvLight.position.set(-0.25, 1.0, 0.55);
    group.add(tvLight);
    this._tvLight = tvLight;

    const candleLight = new THREE.PointLight(0xffa44d, 3.2, 6.0, 1.4);
    candleLight.position.set(-0.72, 0.65, -0.38);
    group.add(candleLight);
    this._candleLight = candleLight;
  }

  _syncBraithPose(t, dt) {
    if (!this._braithMx || !this._braithClips) return;
    const { idle, sit_rifle } = this._braithClips;
    const want = t < 37.2 ? "idle" : "sit_rifle";
    if (dt === 0) {
      // Deterministic seek pose
      for (const act of [idle, sit_rifle]) {
        act.enabled = false;
        act.setEffectiveWeight(0);
      }
      if (want === "idle") {
        idle.enabled = true;
        idle.setEffectiveWeight(1).play();
      } else {
        sit_rifle.enabled = true;
        sit_rifle.setEffectiveWeight(1).play();
      }
      this._braithState = want;
      this._braithMx.update(Math.max(0, (t - 37.0) % 4.0));
      return;
    }
    if (want !== this._braithState) {
      const from = this._braithClips[this._braithState];
      const to = this._braithClips[want];
      if (to && from !== to) {
        to.reset().enabled = true;
        to.setEffectiveWeight(1).play();
        if (from) from.crossFadeTo(to, 0.65, true);
      }
      this._braithState = want;
    }
  }

  _syncWraithPose(t, dt) {
    if (!this._wraithMx || !this._wraithClips) return;
    const { sit, lie_transition, lie_down } = this._wraithClips;
    // t < 40.5: sit; 40.5 <= t < 41.4: lie_transition (0.9s); t >= 41.4: lie_down (3.2s loop)
    const want = t < 40.5 ? "sit" : (t < 41.4 ? "lie_transition" : "lie_down");
    if (dt === 0) {
      for (const act of [sit, lie_transition, lie_down]) {
        act.enabled = false;
        act.setEffectiveWeight(0);
      }
      if (want === "sit") {
        sit.enabled = true;
        sit.setEffectiveWeight(1).play();
        this._wraithMx.update(0.01);
      } else if (want === "lie_transition") {
        lie_transition.reset().enabled = true;
        lie_transition.setEffectiveWeight(1).play();
        this._wraithMx.update(Math.max(0.01, t - 40.5));
      } else {
        lie_down.enabled = true;
        lie_down.setEffectiveWeight(1).play();
        this._wraithMx.update(Math.max(0.01, (t - 41.4) % 3.2));
      }
      this._wraithState = want;
      return;
    }
    if (want !== this._wraithState) {
      const from = this._wraithClips[this._wraithState];
      const to = this._wraithClips[want];
      if (to && from !== to) {
        to.reset().enabled = true;
        to.setEffectiveWeight(1).play();
        const fade = want === "lie_transition" ? 0.25 : 0.3;
        if (from) from.crossFadeTo(to, fade, true);
      }
      this._wraithState = want;
    }
  }

  async start({ fromMenu = false, onComplete = null } = {}) {
    try { document.getElementById("loader")?.classList.remove("show"); } catch {}
    this.fromMenu = !!fromMenu;
    this.onComplete = onComplete || null;
    this.time = 0;
    this._lastBeat = 0;
    this._lastCityIdx = -1;
    this._lastSectorDrop = -1;
    this._gridHumPlayed = false;
    this._braith1VoPlayed = false;
    this._newsMainVoPlayed = false;
    this._tvVoHandle = null;
    this._braith2VoPlayed = false;
    this._wraithWhinePlayed = false;
    this._tvOffPlayed = false;

    const g = this.game;
    this._savedTime = g.timeOfDay;
    this._savedVmVis = g.player.vm ? g.player.vm.visible : true;
    if (g.player.vm) g.player.vm.visible = false;
    this._savedCam = {
      pos: g.player.camera.position.clone(),
      rot: g.player.camera.rotation.clone(),
      fov: g.player.camera.fov,
    };

    // Hide world ground/road/level meshes while intro plays in its own root
    this._savedWorldVis = {
      ground: g.world._ground ? g.world._ground.visible : true,
      road: g.world._roadMesh ? g.world._roadMesh.visible : true,
      level: g.world.levelGroup ? g.world.levelGroup.visible : true,
    };
    if (g.world._ground) g.world._ground.visible = false;
    if (g.world._roadMesh) g.world._roadMesh.visible = false;
    if (g.world.levelGroup) g.world.levelGroup.visible = false;

    await this._buildScene();
    if (this._root) this._root.visible = true;
    this._attachFX();
    this._crt?.powerOn?.();

    // Set Lumen summer night environment
    if (g.pipeline?.setEnvironment) {
      g.pipeline.setEnvironment("summer");
      g.pipeline.setFlashlight?.(false);
    }

    // Echoes §15: unlock + preload all intro cues alongside blackout music & late-summer wind
    const aud = this._audioTargets();
    try {
      g.audio?.unlock?.();
      aud.preloadIntro();
      aud.eng?.playMusic?.("blackout", { fade: 2.0, volume: 0.75 });
      aud.eng?.setSeason?.("summer", { fade: 1.5, music: false, wind: true });
    } catch {}

    this.active = true;
    g.mode = "intro";
    try { document.getElementById("loader")?.classList.remove("show"); } catch {}
    document.body.classList.remove("playing");
    document.body.classList.add("menu-open");
    for (const s of document.querySelectorAll(".screen")) s.classList.remove("show");
    if (this._layer) this._layer.style.display = "block";
    try { localStorage.setItem("ashfall.introSeen", "1"); } catch {}

    this.seek(0);
  }

  seek(seconds) {
    const next = Math.max(0, Math.min(this.duration, Number(seconds) || 0));
    const prev = this.time;
    this.time = next;
    // Reset one-shot cue flags when scrubbing backward so seek() is deterministic
    if (next < prev) {
      this._lastBeat = 0;
      this._lastCityIdx = -1;
      this._lastSectorDrop = -1;
      this._gridHumPlayed = next >= 5.8;
      this._braith1VoPlayed = next >= 14.8;
      this._newsMainVoPlayed = next >= 23.3;
      this._tvVoHandle = null;
      this._braith2VoPlayed = next >= 41.8;
      this._wraithWhinePlayed = next >= 41.5;
      this._tvOffPlayed = false;
      if (next < 49.2) this._crt?.powerOn?.();
    }
    this._applyTime(0);
  }

  skip() {
    if (!this.active) return;
    try { engineOf(this.game.audio)?.play?.("ui_click", { volume: 0.6 }); } catch {}
    this._finish(true);
  }

  _finish(skipped = false) {
    if (!this.active) return;
    this.active = false;
    if (this._layer) this._layer.style.display = "none";
    if (this._ctx) this._ctx.clearRect(0, 0, 360, 640);
    if (this._root) this._root.visible = false;

    const aud = this._audioTargets();
    try {
      if (this._tvVoHandle) { try { this._tvVoHandle.stop?.(0.15); } catch {} this._tvVoHandle = null; }
      aud.stopIntro(0.6);
      aud.eng?.setLayer?.("fire", 0, 0.5);
    } catch {}

    // Remove intro point lights from pipeline & restore screen/light hosts before Chapter 1
    this._disposeFX();

    const g = this.game;
    if (this._savedWorldVis) {
      if (g.world._ground) g.world._ground.visible = this._savedWorldVis.ground;
      if (g.world._roadMesh) g.world._roadMesh.visible = this._savedWorldVis.road;
      if (g.world.levelGroup) g.world.levelGroup.visible = this._savedWorldVis.level;
    }
    if (g.player.vm && this._savedVmVis !== undefined) g.player.vm.visible = this._savedVmVis;
    if (this._savedCam) {
      g.player.camera.position.copy(this._savedCam.pos);
      g.player.camera.rotation.copy(this._savedCam.rot);
      if (g.player.camera.fov !== this._savedCam.fov) {
        g.player.camera.fov = this._savedCam.fov;
        g.player.camera.updateProjectionMatrix();
      }
    }
    g.timeOfDay = this._savedTime ?? 0.38;

    const cb = this.onComplete;
    this.onComplete = null;
    if (cb) cb({ skipped, fromMenu: this.fromMenu });
  }

  update(dt) {
    if (!this.active) return;
    this.time += dt;
    if (this.time >= this.duration) {
      this._finish(false);
      return;
    }
    this._applyTime(dt);
  }

  _applyTime(dt) {
    const t = this.time;
    const b = this._beatFor(t);
    const beatId = b.id;

    for (let id = 1; id <= 5; id++) {
      if (this._beats[id]) this._beats[id].visible = (id === beatId);
    }

    // Advance mixers (skipping Braith/Wraith if scrubbing with dt=0 since _sync* handles seek)
    for (const mx of this._mixers) {
      if (dt > 0) mx.update(dt);
    }
    if (beatId === 4) {
      this._syncBraithPose(t, dt);
      this._syncWraithPose(t, dt);
    }

    const g = this.game;
    const cam = g.player.camera;
    const aud = this._audioTargets();

    // Echoes §15 beat transition audio cues
    if (beatId !== this._lastBeat) {
      this._lastBeat = beatId;
      try {
        if (beatId === 1) {
          this._gridHumPlayed = false;
        } else if (beatId === 2) {
          aud.stopIntro(0.4);
          aud.eng?.setLayer?.("fire", 0, 0.4);
        } else if (beatId === 3) {
          aud.stopIntro(0.3);
          aud.playIntroCue("intro_news_bed", { volume: 0.18, fade: 0.6 });
          aud.playIntroCue("intro_distant_siren", { volume: 0.26, fade: 1.2 });
          aud.playIntroCue("intro_crowd_loop", { volume: 0.30, fade: 1.0 });
          aud.eng?.setLayer?.("fire", 0.20, 1.2);
        } else if (beatId === 4) {
          aud.stopIntro(0.5);
          aud.eng?.setLayer?.("fire", 0, 0.5);
          aud.playIntroCue("intro_tv_room_bed", { volume: 0.18, fade: 0.6 });
          if (t < 49.0) {
            this._tvVoHandle = aud.playIntroCue("intro_vo_news_tv", { volume: 0.32, duck: false });
          }
        } else if (beatId === 5) {
          aud.stopIntro(0.35);
          aud.playIntroCue("intro_title_sting", { volume: 0.75 });
        }
      } catch {}
    }

    // Update sky & camera per beat
    // Night timeOfDay 0.69 => ~22:34 PDT, stars visible & 0.055 moon centered in -Z sky!
    g.timeOfDay = beatId === 4 ? 0.57 : 0.69;
    let weather = "clear";
    let interior = { amount: 0, window: 0 };
    let tvAlive = true;

    if (beatId === 1) {
      cam.position.set(0, 2, 5);
      cam.lookAt(0, 2, 0);
      if (t >= 5.8 && !this._gridHumPlayed) {
        this._gridHumPlayed = true;
        try { aud.playIntroCue("intro_grid_hum_drop", { volume: 0.60 }); } catch {}
      }
      let tripped = -1;
      CITIES.forEach((c, idx) => { if (t >= c.tripAt) tripped = idx; });
      if (tripped > this._lastCityIdx) {
        this._lastCityIdx = tripped;
        try {
          aud.playIntroCue(tripped === CITIES.length - 1 ? "intro_scada_fault" : "intro_scada_relay", { volume: 0.65 });
        } catch {}
      }
    } else if (beatId === 2) {
      const p = clamp01((t - 11.0) / 12.0);
      // Rolling blackout sectors: 0 (12.2s), 1 (14.6s), 2 (17.2s), 3 (19.6s)
      const dropTimes = [12.2, 14.6, 17.2, 19.6];
      let dropped = -1;
      dropTimes.forEach((dtSec, sIdx) => {
        const alive = t < dtSec;
        const flickering = !alive && t < dtSec + 0.28;
        const flickOn = flickering && Math.sin(t * 95 + sIdx * 3) > 0.1;
        if (t >= dtSec) dropped = sIdx;
        for (const w of (this._windowGroups[sIdx] || [])) {
          w.mesh.visible = alive || flickOn;
        }
        for (const n of (this._neonSigns[sIdx] || [])) {
          if (alive) {
            const pGlow = 2.1 + 0.25 * Math.sin(t * 11 + n.phase);
            const aGlow = 1.85 + (Math.sin(t * 37 + n.phase) > 0.88 ? -1.1 : 0.15);
            n.neon.set(pGlow, aGlow);
            for (const m of n.neon.primary) m.visible = true;
            for (const m of n.neon.accent) m.visible = true;
          } else if (flickering) {
            n.neon.set(flickOn ? 1.85 : 0.0, flickOn ? 1.45 : 0.0);
            for (const m of n.neon.primary) m.visible = flickOn;
            for (const m of n.neon.accent) m.visible = flickOn;
          } else {
            n.neon.set(0, 0);
            for (const m of n.neon.primary) m.visible = false;
            for (const m of n.neon.accent) m.visible = false;
          }
        }
      });
      if (dropped > this._lastSectorDrop) {
        this._lastSectorDrop = dropped;
        try {
          aud.playIntroCue(`intro_sector_thunk_${Math.min(4, dropped + 1)}`, { volume: 0.72 });
        } catch {}
      }
      if (t >= 14.8 && !this._braith1VoPlayed) {
        this._braith1VoPlayed = true;
        try { aud.playIntroCue("intro_vo_braith_1", { volume: 0.92 }); } catch {}
      }
      // Oblique pan looking north (-Z) across skyline so the 0.055 moon sits above the dark towers
      cam.position.set(lerp(-5.5, 4.5, p), lerp(4.8, 4.2, p), lerp(5.0, -1.0, p));
      cam.lookAt(lerp(-1.0, 1.5, p), lerp(14.0, 15.5, p), -42.0);
    } else if (beatId === 3) {
      if (t >= 23.3 && !this._newsMainVoPlayed) {
        this._newsMainVoPlayed = true;
        try { aud.playIntroCue("intro_vo_news_main", { volume: 0.90 }); } catch {}
      }
      const p = clamp01((t - 23.0) / 14.0);
      // Handheld street news camera shake
      const jx = Math.sin(t * 7.3) * 0.04 + Math.cos(t * 13.1) * 0.02;
      const jy = Math.cos(t * 6.1) * 0.03;
      cam.position.set(0.2 + jx - p * 0.4, 1.55 + jy, -2.5 - p * 2.2);
      cam.lookAt(-0.1, 1.35, -11.5);
    } else if (beatId === 4) {
      const p = clamp01((t - 37.0) / 15.0);
      tvAlive = t < 49.2;

      if (t >= 41.5 && !this._wraithWhinePlayed) {
        this._wraithWhinePlayed = true;
        try { aud.playIntroCue("intro_wraith_whine", { volume: 0.55 }); } catch {}
      }
      if (t >= 41.8 && !this._braith2VoPlayed) {
        this._braith2VoPlayed = true;
        try {
          if (this._tvVoHandle?.gain) {
            const ct = aud.eng?.ctx?.currentTime ?? 0;
            this._tvVoHandle.gain.gain.setTargetAtTime(0.12, ct, 0.12);
          }
          aud.playIntroCue("intro_vo_braith_2", { volume: 0.92 });
        } catch {}
      }

      if (!tvAlive && !this._tvOffPlayed) {
        this._tvOffPlayed = true;
        this._crt?.powerOff?.(1.15);
        try {
          if (this._tvVoHandle) { this._tvVoHandle.stop?.(0.05); this._tvVoHandle = null; }
          aud.playIntroCue("intro_tv_room_bed", { volume: 0, fade: 0.06, stop: true });
          aud.playIntroCue("intro_crt_degauss", { volume: 0.75 });
        } catch {}
      } else if (tvAlive && this._tvOffPlayed) {
        this._tvOffPlayed = false;
        this._crt?.powerOn?.();
      }

      // Skip canvas black-fill while CRT collapse runs so the freeze-frame collapses cleanly
      if (!this._crt?.isPoweringOff?.()) {
        this._drawLivingRoomTv(t, tvAlive);
      }

      if (this._candleLight) {
        this._candleLight.intensity = 2.8 + Math.sin(t * 9.5) * 0.35;
      }

      // Beat 4 camera choreography:
      //  37.0..38.8s (p < 0.12): 3/4 establishing shot on Sculptor's CRT TV + stand + antennas
      //  38.8..42.1s (0.12..0.34): pull back & arc right toward couch
      //  42.1..48.7s (0.34..0.78): slow push-in toward Braith (AR-15) & Wraith + moonlit window
      //  48.7..52.0s (p >= 0.78): reverse angle on CRT TV so powerOff(1.15) collapse at 49.2s plays on screen
      if (p < 0.12) {
        const k = smooth(0.0, 0.12, p);
        cam.position.set(lerp(0.36, 0.28, k), lerp(0.96, 0.94, k), lerp(-0.14, 0.02, k));
        cam.lookAt(-0.25, 0.82, 1.12);
      } else if (p < 0.34) {
        const k = smooth(0.12, 0.34, p);
        cam.position.set(lerp(0.28, 0.96, k), lerp(0.94, 1.18, k), lerp(0.02, 1.48, k));
        cam.lookAt(lerp(-0.25, 0.04, k), lerp(0.82, 0.72, k), lerp(1.12, -1.15, k));
      } else if (p < 0.78) {
        const k = smooth(0.34, 0.78, p);
        cam.position.set(lerp(0.96, 0.62, k), lerp(1.18, 1.04, k), lerp(1.48, 1.06, k));
        cam.lookAt(lerp(0.04, 0.02, k), lerp(0.72, 0.70, k), -1.15);
      } else {
        const k = smooth(0.78, 0.83, p);
        cam.position.set(lerp(0.62, 0.24, k), lerp(1.04, 0.92, k), lerp(1.06, 0.16, k));
        cam.lookAt(lerp(0.02, -0.25, k), lerp(0.70, 0.85, k), lerp(-1.15, 1.10, k));
      }

      interior = { amount: 0.72, window: 0.88 };
    } else {
      cam.position.set(0.25, 1.16, 0.42);
      cam.lookAt(-0.28, 0.80, -1.25);
      interior = { amount: 0.72, window: 0.88 };
    }

    // Update Lumen sky & lighting (moon kept at 0.055 inside sky.js)
    if (g.sky) {
      const st = g.sky.update(Math.max(dt, 1 / 60), {
        timeOfDay: hudHour(g.timeOfDay),
        weather,
        environment: "summer",
        pipeline: g.pipeline,
        interior,
      });
      g.sky.applyTo({
        sun: g.world.lights.sun,
        hemi: g.world.lights.hemi,
        amb: g.world.lights.amb,
        fog: g.world.scene.fog,
        scene: g.world.scene,
      });
      if (beatId === 4 && g.world.lights.amb) {
        g.world.lights.amb.intensity = Math.max(g.world.lights.amb.intensity, 0.34);
        if (g.world.lights.hemi) g.world.lights.hemi.intensity = Math.max(g.world.lights.hemi.intensity, 0.22);
      }
      if (beatId === 2 && g.world.lights.hemi) {
        g.world.lights.hemi.intensity = Math.max(g.world.lights.hemi.intensity, 0.14);
      }
      g._syncPipeline({ day: st.day, night: st.night }, false);
      g.pipeline?.setFlashlight?.(false);
      if (g.world.lights.flash) g.world.lights.flash.intensity = 0;
    }

    // Update Lumen cinematic FX AFTER _applyTime's lighting/CRT state
    if (this._fx) {
      if (beatId === 4 && !tvAlive && dt === 0 && this._crt) {
        // Deterministic seek into the CRT collapse window (49.2..50.35s)
        this._crt.powerOn();
        this._crt.powerOff(1.15);
        this._fx.update(Math.max(0.01, t - 49.2));
      } else {
        this._fx.update(Math.max(dt, 1 / 60));
      }
    }

    // Silence inactive beats' point lights (without toggling .visible) so pipeline volGlow never bleeds across beats
    if (beatId !== 3) {
      if (this._burnLight) this._burnLight.intensity = 0;
      if (this._strobeRed) this._strobeRed.intensity = 0;
      if (this._strobeBlue) this._strobeBlue.intensity = 0;
    }
    if (beatId !== 4) {
      if (this._tvLight) this._tvLight.intensity = 0;
      if (this._candleLight) this._candleLight.intensity = 0;
    }

    this._drawOverlay(t, beatId);
  }

  _drawLivingRoomTv(t, alive) {
    const ctx = this._tvCtx;
    if (!ctx) return;
    if (!alive) {
      ctx.fillStyle = "#06080b";
      ctx.fillRect(0, 0, 96, 72);
      this._tvTex.needsUpdate = true;
      return;
    }
    ctx.fillStyle = "#101c2c";
    ctx.fillRect(0, 0, 96, 72);
    ctx.fillStyle = Math.sin(t * 14) > 0 ? "#cc3322" : "#2255cc";
    ctx.fillRect(6, 12, 22, 18);
    ctx.fillStyle = "#ff9933";
    ctx.fillRect(58, 22, 16, 26);
    ctx.fillStyle = "#aa1e22";
    ctx.fillRect(0, 54, 96, 10);
    ctx.fillStyle = "#e8eef4";
    ctx.fillRect(4, 57, 56, 3);
    ctx.fillStyle = "#f2c14e";
    ctx.fillRect(0, 64, 96, 8);
    const barY = Math.floor((t * 36) % 72);
    ctx.fillStyle = "rgba(255,255,255,0.22)";
    ctx.fillRect(0, barY, 96, 4);
    this._tvTex.needsUpdate = true;
  }

  _drawOverlay(t, beatId) {
    const ctx = this._ctx;
    if (!ctx) return;
    const w = 360, h = 640;
    ctx.clearRect(0, 0, w, h);
    ctx.imageSmoothingEnabled = false;

    if (beatId === 1) {
      this._drawBeat1Terminal(ctx, w, h, t);
    } else if (beatId === 2) {
      this._drawBeat2Caption(ctx, w, h, t);
    } else if (beatId === 3) {
      this._drawBeat3Broadcast(ctx, w, h, t);
    } else if (beatId === 4) {
      this._drawBeat4Caption(ctx, w, h, t);
    } else {
      this._drawBeat5Title(ctx, w, h, t);
    }

    // Brief glitch static flashes at beat cuts
    if (Math.abs(t - 11.0) < 0.22 || Math.abs(t - 23.0) < 0.25 || Math.abs(t - 37.0) < 0.25) {
      for (let i = 0; i < 18; i++) {
        const y = Math.floor(((t * 917 + i * 73) % 1) * h);
        const hh = 2 + (i % 5);
        ctx.fillStyle = i % 2 === 0 ? "rgba(232,238,244,0.32)" : "rgba(10,13,18,0.65)";
        ctx.fillRect(0, y, w, hh);
      }
    }
  }

  _drawBeat1Terminal(ctx, w, h, t) {
    ctx.fillStyle = "#06090d";
    ctx.fillRect(0, 0, w, h);

    ctx.strokeStyle = "rgba(70,140,95,0.16)";
    ctx.lineWidth = 1;
    for (let x = 20; x < w; x += 20) {
      ctx.beginPath(); ctx.moveTo(x, 48); ctx.lineTo(x, 380); ctx.stroke();
    }
    for (let y = 48; y < 380; y += 20) {
      ctx.beginPath(); ctx.moveTo(16, y); ctx.lineTo(w - 16, y); ctx.stroke();
    }

    ctx.fillStyle = "#102117";
    ctx.fillRect(14, 48, w - 28, 24);
    ctx.strokeStyle = "#54c97a";
    ctx.strokeRect(14, 48, w - 28, 24);
    ctx.fillStyle = "#8be09e";
    ctx.font = "bold 10px monospace";
    ctx.fillText("WECC / NERC GRID MONITOR · DAY 0", 22, 64);

    ctx.strokeStyle = "#2b6140";
    ctx.strokeRect(14, 80, w - 28, 244);
    ctx.strokeStyle = "#397d54";
    ctx.beginPath();
    ctx.moveTo(64, 96); ctx.lineTo(54, 175); ctx.lineTo(52, 232);
    ctx.lineTo(96, 298); ctx.lineTo(148, 316); ctx.lineTo(290, 316);
    ctx.lineTo(296, 102); ctx.closePath();
    ctx.stroke();

    ctx.strokeStyle = "rgba(242,193,78,0.45)";
    ctx.strokeRect(140, 172, 126, 130);

    for (const [ia, ib] of GRID_LINKS) {
      const a = CITIES[ia], b = CITIES[ib];
      const dead = t >= a.tripAt || t >= b.tripAt;
      ctx.strokeStyle = dead ? "rgba(255,68,56,0.28)" : "rgba(102,224,138,0.75)";
      ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
    }

    for (const c of CITIES) {
      const tripped = t >= c.tripAt;
      const flashing = tripped && t < c.tripAt + 0.65 && Math.sin(t * 36) > 0;
      ctx.fillStyle = flashing ? "#ffffff" : (tripped ? "#ff4438" : "#66e08a");
      ctx.fillRect(c.x - 4, c.y - 4, 8, 8);
      if (tripped) {
        ctx.strokeStyle = "rgba(255,68,56,0.65)";
        ctx.strokeRect(c.x - 8, c.y - 8, 16, 16);
      }
      ctx.font = "9px monospace";
      ctx.fillStyle = tripped ? "#ff988f" : "#c5f5d2";
      ctx.fillText(`${c.code} ${tripped ? "OFF" : "OK"}`, c.x + 10, c.y + 3);
    }

    ctx.fillStyle = "#08100c";
    ctx.fillRect(14, 336, w - 28, 224);
    ctx.strokeStyle = "#397d54";
    ctx.strokeRect(14, 336, w - 28, 224);

    let ly = 358;
    ctx.font = "9px monospace";
    for (const line of LOG_LINES) {
      if (t < line.t) continue;
      ctx.fillStyle = line.col;
      ctx.fillText(line.txt, 22, ly);
      ly += 24;
    }

    if (Math.sin(t * 8) > 0) {
      ctx.fillStyle = "#8be09e";
      ctx.fillRect(22, Math.min(542, ly - 10), 7, 11);
    }

    ctx.fillStyle = "rgba(0,0,0,0.20)";
    for (let y = 0; y < h; y += 3) ctx.fillRect(0, y, w, 1);
  }

  _drawBeat2Caption(ctx, w, h, t) {
    ctx.fillStyle = "#05070a";
    ctx.fillRect(0, 0, w, 46);
    ctx.fillRect(0, h - 98, w, 98);

    const dropCount = [12.2, 14.6, 17.2, 19.6].filter((dtSec) => t >= dtSec).length;
    const sectorMsg = dropCount === 0 ? "AUG 23 · 22:14 · RENO / SPARKS"
      : dropCount < 4 ? `ROLLING BLACKOUT — SECTOR ${dropCount} OFFLINE`
      : "SECTOR 4 (SPARKS) — GRID DEAD";

    ctx.fillStyle = dropCount === 4 ? "#ff6b57" : "#f2c14e";
    ctx.font = "bold 10px monospace";
    ctx.fillText(sectorMsg, 18, h - 66);

    ctx.fillStyle = "#d4dde6";
    ctx.font = "10px monospace";
    ctx.fillText("First the downtown casinos went dark.", 18, h - 42);
    ctx.fillText("Then the whole valley.", 18, h - 26);
  }

  _drawBeat3Broadcast(ctx, w, h, t) {
    ctx.fillStyle = "rgba(7,9,12,0.55)";
    ctx.fillRect(0, 0, w, 52);

    ctx.fillStyle = "#b81d24";
    ctx.fillRect(14, 58, 52, 18);
    ctx.fillStyle = "#ffffff";
    ctx.font = "bold 10px monospace";
    ctx.fillText("● LIVE", 20, 71);

    ctx.fillStyle = "rgba(10,13,18,0.82)";
    ctx.fillRect(68, 58, 170, 18);
    ctx.fillStyle = "#e8eef4";
    ctx.font = "9px monospace";
    ctx.fillText("RENO · 4TH ST & PRATER", 74, 70);

    ctx.fillStyle = "rgba(232,238,244,0.75)";
    ctx.font = "bold 9px monospace";
    ctx.fillText("NV-NEWS BACKUP FEED", 220, 92);

    ctx.fillStyle = "#0b0f16";
    ctx.fillRect(0, h - 126, w, 126);
    ctx.fillStyle = "#b81d24";
    ctx.fillRect(12, h - 118, 146, 20);
    ctx.fillStyle = "#ffffff";
    ctx.font = "bold 10px monospace";
    ctx.fillText("BREAKING NEWS · AUG 24", 18, h - 104);

    ctx.fillStyle = "#e8eef4";
    ctx.font = "bold 11px monospace";
    ctx.fillText("CYBERATTACK FEARS SPARK UNREST", 14, h - 78);
    ctx.fillStyle = "#c5d0da";
    ctx.font = "9px monospace";
    ctx.fillText("CURFEWS IN RENO & SPARKS · SOLAR/SCADA PROBE", 14, h - 60);

    ctx.fillStyle = "#d99b26";
    ctx.fillRect(0, h - 40, w, 24);
    const ticker = "WECC SUBSTATIONS OFFLINE ACROSS 7 STATES  ·  WASHOE 911 OVERWHELMED  ·  LOOTING ON 4TH ST & PRATER WAY  ·  NATIONAL GUARD MOBILIZED  ·  ";
    const pxOffset = Math.floor(((t - 23.0) * 62) % (ticker.length * 6));
    ctx.fillStyle = "#0a0d12";
    ctx.font = "bold 10px monospace";
    ctx.fillText(ticker + ticker, 10 - pxOffset, h - 24);

    if (t > 35.0) {
      const k = smooth(35.0, 36.8, t);
      ctx.fillStyle = `rgba(10,13,18,${0.4 + k * 0.55})`;
      ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = "#ff6b57";
      ctx.font = "bold 11px monospace";
      ctx.fillText("BACKUP POWER FAILING — SIGNAL LOST", 48, h / 2);
    }
  }

  _drawBeat4Caption(ctx, w, h, t) {
    ctx.fillStyle = "#05070a";
    ctx.fillRect(0, 0, w, 40);
    ctx.fillRect(0, h - 88, w, 88);

    if (t >= 41.0 && t < 50.8) {
      const alpha = smooth(41.0, 42.0, t) * (1 - smooth(49.8, 50.8, t));
      ctx.fillStyle = `rgba(232,238,244,${alpha.toFixed(3)})`;
      ctx.font = "10px monospace";
      ctx.fillText("AUG 25 · SPARKS, NEVADA", 18, h - 60);
      ctx.fillStyle = `rgba(205,216,228,${alpha.toFixed(3)})`;
      ctx.fillText("Carly wouldn't leave the 911 floor.", 18, h - 40);
      ctx.fillText("So Wraith and I stayed.", 18, h - 24);
    }

    if (t > 50.4) {
      const fade = smooth(50.4, 52.0, t);
      ctx.fillStyle = `rgba(7,9,12,${fade.toFixed(3)})`;
      ctx.fillRect(0, 0, w, h);
    }
  }

  _drawBeat5Title(ctx, w, h, t) {
    ctx.fillStyle = "#07090c";
    ctx.fillRect(0, 0, w, h);

    const aIn = smooth(52.1, 53.1, t);
    const aOut = 1 - smooth(55.0, 56.0, t);
    const alpha = Math.max(0, Math.min(1, aIn * aOut));

    ctx.textAlign = "center";
    ctx.fillStyle = `rgba(232,238,244,${alpha.toFixed(3)})`;
    ctx.font = "bold 28px monospace";
    ctx.fillText("A S H F A L L", w / 2, h * 0.45);

    ctx.fillStyle = `rgba(165,180,196,${alpha.toFixed(3)})`;
    ctx.font = "10px monospace";
    ctx.fillText("TRUCKEE MEADOWS  ·  DAY THREE — AUG 26", w / 2, h * 0.51);
    ctx.textAlign = "left";
  }

  dispose() {
    this.active = false;
    this._disposeFX();
    if (this._layer) this._layer.style.display = "none";
    for (const mx of this._mixers) mx.stopAllAction();
    this._mixers.length = 0;
    if (this._tvTex) { this._tvTex.dispose(); this._tvTex = null; }
    if (this._root) {
      this._root.parent?.remove(this._root);
      this._root = null;
    }
  }
}
