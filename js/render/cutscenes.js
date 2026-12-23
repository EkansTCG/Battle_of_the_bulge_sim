// Multi-Shot Crisp 3D Cinematic Cutscene Director (Babylon.js + ACES Filmic Grading)
// Zero-allocation pooled architecture:
//  - ALL cutscene meshes, materials, shockwaves, tracers, rockets, debris, geysers, P-47s, and flags are
//    pre-allocated ONCE at startup via prewarmPools() and recycled with setEnabled(false) — flat GPU & JS heap!
//  - Runs strictly inside BattleScene3D's single deltaTime render loop (zero stacked requestAnimationFrame loops!).
//  - Pauses non-essential background work & freezes shadow-map updates while playing.
// Cutscenes:
//  1) Ardennes Fog Clearing & Dawn Sky Breakthrough (~6.2s, 3 camera shots)
//  2) P-47 Thunderbolt Dive-Bombing & Rocket Strike (~5.4s, 3 camera shots)
//  3) Bridge Demolition Detonation (~5.1s, 3 camera shots)
//  4) Dramatic Unit Destruction / Ammo Cook-Off (~2.4s, short close-up)
//  5) Individual Unit Surrender to Nearest Enemy (~7.4s, 3 camera shots)

import { UNIT_STATS, UNIT_TYPES } from '../constants.js';

export class CutsceneDirector {
  constructor(scene3d, sfx) {
    this.scene3d = scene3d;
    this.sfx = sfx;
    this.active = false;
    this.skipRequested = false;
    this._mats = null;
    this._pools = null;

    // Reusable scratch vectors to avoid per-frame Vector3 allocations
    this._v1 = new BABYLON.Vector3();
    this._v2 = new BABYLON.Vector3();
    this._v3 = new BABYLON.Vector3();
    this._v4 = new BABYLON.Vector3();

    this.overlay = document.getElementById('cutscene-overlay');
    this.fadeEl = document.getElementById('cutscene-fade');
    this.titleEl = document.getElementById('cutscene-title');
    this.subEl = document.getElementById('cutscene-subtitle');
    this.skipBtn = document.getElementById('btn-skip-cutscene');

    if (this.skipBtn) {
      this.skipBtn.addEventListener('click', () => {
        this.skipRequested = true;
      });
    }
    window.addEventListener('keydown', (e) => {
      if (this.active && (e.key === 'Escape' || e.key === ' ')) {
        this.skipRequested = true;
      }
    });
  }

  getMats() {
    if (this._mats) return this._mats;
    const scene = this.scene3d.scene;
    const mk = (name, r, g, b, spec = 0.25, alpha = 1.0) => {
      const m = new BABYLON.StandardMaterial(name, scene);
      m.diffuseColor = new BABYLON.Color3(r, g, b);
      m.specularColor = new BABYLON.Color3(spec, spec, spec);
      if (alpha < 1.0) m.alpha = alpha;
      return m;
    };
    const mkEm = (name, r, g, b, alpha = 1.0) => {
      const m = new BABYLON.StandardMaterial(name, scene);
      m.emissiveColor = new BABYLON.Color3(r, g, b);
      m.diffuseColor = new BABYLON.Color3(r, g, b);
      m.disableLighting = true;
      if (alpha < 1.0) m.alpha = alpha;
      return m;
    };

    const whiteFlag = mk('cs_whiteFlag', 0.96, 0.97, 0.99, 0.08);
    whiteFlag.emissiveColor = new BABYLON.Color3(0.28, 0.30, 0.34);
    whiteFlag.backFaceCulling = false;

    const splashMat = mk('cs_splash', 0.84, 0.94, 1.0, 0.15, 0.80);
    splashMat.emissiveColor = new BABYLON.Color3(0.36, 0.48, 0.62);

    this._mats = {
      p47Olive: mk('cs_p47_olive', 0.28, 0.35, 0.25, 0.42),
      p47Silver: mk('cs_p47_silver', 0.78, 0.81, 0.85, 0.85),
      p47Stripe: mk('cs_p47_stripe', 0.95, 0.95, 0.95, 0.20),
      p47Black: mk('cs_p47_blk', 0.10, 0.10, 0.11, 0.15),
      p47Nose: mk('cs_p47_nose', 0.86, 0.20, 0.15, 0.35),
      p47Glass: mk('cs_p47_glass', 0.36, 0.64, 0.86, 0.95, 0.80),
      p47Prop: mk('cs_p47_prop', 0.16, 0.16, 0.18, 0.15, 0.42),
      shockGold: mkEm('cs_shockGold', 1.0, 0.72, 0.28, 0.88),
      shockOrange: mkEm('cs_shockOrange', 1.0, 0.52, 0.14, 0.88),
      hvar: mkEm('cs_hvar', 1.0, 0.68, 0.16),
      tracer: mkEm('cs_tracer', 1.0, 0.92, 0.38, 0.92),
      c4: mkEm('cs_c4', 1.0, 0.12, 0.08),
      sunRay: mkEm('cs_sunRay', 1.0, 0.90, 0.62, 0.22),
      debris: mk('cs_debris', 0.30, 0.28, 0.26, 0.10),
      armorDebris: mk('cs_armorDebris', 0.16, 0.16, 0.17, 0.32),
      ember: mkEm('cs_ember', 1.0, 0.42, 0.08),
      splash: splashMat,
      flagPole: mk('cs_flagPole', 0.45, 0.34, 0.22, 0.10),
      whiteFlag,
    };
    return this._mats;
  }

  // Pre-allocate EVERY cutscene mesh ONCE at startup (zero mesh creation or disposal during gameplay!)
  prewarmPools() {
    if (this._pools) return this._pools;
    const scene = this.scene3d.scene;
    const m = this.getMats();

    const p47s = [];
    for (let i = 0; i < 5; i++) {
      const p = this.buildDetailedP47(`pool_p47_${i}`);
      p.root.setEnabled(false);
      p47s.push(p);
    }

    const sunRays = [];
    for (let i = 0; i < 2; i++) {
      const shaft = BABYLON.MeshBuilder.CreateCylinder(`pool_ray_${i}`, { diameterTop: 2.2, diameterBottom: 7.5, height: 34, tessellation: 10 }, scene);
      shaft.material = m.sunRay;
      shaft.isPickable = false;
      shaft.receiveShadows = false;
      shaft.setEnabled(false);
      sunRays.push(shaft);
    }

    const debris = [];
    for (let i = 0; i < 18; i++) {
      const d = BABYLON.MeshBuilder.CreateBox(`pool_deb_${i}`, { width: 1, height: 1, depth: 1 }, scene);
      d.material = m.debris;
      d.isPickable = false;
      d.receiveShadows = false;
      d.setEnabled(false);
      debris.push({ mesh: d, vx: 0, vy: 0, vz: 0 });
    }

    const geysers = [];
    for (let i = 0; i < 6; i++) {
      const g = BABYLON.MeshBuilder.CreateCylinder(`pool_gey_${i}`, { diameterTop: 0.62, diameterBottom: 0.20, height: 1.0, tessellation: 8 }, scene);
      g.material = m.splash;
      g.isPickable = false;
      g.receiveShadows = false;
      g.setEnabled(false);
      geysers.push(g);
    }

    const charges = [];
    for (let i = 0; i < 3; i++) {
      const c = BABYLON.MeshBuilder.CreateSphere(`pool_c4_${i}`, { diameter: 0.22, segments: 6 }, scene);
      c.material = m.c4;
      c.isPickable = false;
      c.receiveShadows = false;
      c.setEnabled(false);
      charges.push(c);
    }

    const rockets = [];
    for (let i = 0; i < 4; i++) {
      const r = BABYLON.MeshBuilder.CreateSphere(`pool_hvar_${i}`, { diameter: 0.26, segments: 6 }, scene);
      r.material = m.hvar;
      r.isPickable = false;
      r.receiveShadows = false;
      r.setEnabled(false);
      rockets.push(r);
    }

    const tracers = [];
    for (let i = 0; i < 6; i++) {
      const tr = BABYLON.MeshBuilder.CreateBox(`pool_tr_${i}`, { width: 0.06, height: 0.06, depth: 1.0 }, scene);
      tr.material = m.tracer;
      tr.isPickable = false;
      tr.receiveShadows = false;
      tr.setEnabled(false);
      tracers.push(tr);
    }

    const shockwaves = [];
    for (let i = 0; i < 3; i++) {
      const ring = BABYLON.MeshBuilder.CreateTorus(`pool_shock_${i}`, { diameter: 0.9, thickness: 0.14, tessellation: 18 }, scene);
      ring.material = m.shockGold;
      ring.isPickable = false;
      ring.receiveShadows = false;
      ring.setEnabled(false);
      shockwaves.push(ring);
    }

    const flagRoot = new BABYLON.TransformNode('pool_surrenderFlagRoot', scene);
    const pole = BABYLON.MeshBuilder.CreateCylinder('pool_sFlagPole', { diameter: 0.055, height: 1.55, tessellation: 6 }, scene);
    pole.position.y = 0.78;
    pole.material = m.flagPole;
    pole.isPickable = false;
    pole.receiveShadows = false;
    pole.parent = flagRoot;

    const cloth = BABYLON.MeshBuilder.CreateBox('pool_sFlagCloth', { width: 0.78, height: 0.48, depth: 0.04 }, scene);
    cloth.position.set(0.40, 1.28, 0);
    cloth.material = m.whiteFlag;
    cloth.isPickable = false;
    cloth.receiveShadows = false;
    cloth.parent = flagRoot;
    flagRoot.setEnabled(false);

    this._pools = {
      p47s,
      sunRays,
      debris,
      geysers,
      charges,
      rockets,
      tracers,
      tracerCursor: 0,
      shockwaves,
      shockCursor: 0,
      surrenderFlag: { root: flagRoot, pole, cloth },
    };

    // Force-compile EVERY cutscene material/mesh shader at startup so zero WebGL shaders compile mid-cutscene!
    scene.executeWhenReady(() => {
      const p47Children = p47s[0].root.getChildMeshes();
      const compileList = [
        ...p47Children.map((mesh) => [mesh.material, mesh]),
        [m.sunRay, sunRays[0]],
        [m.debris, debris[0].mesh],
        [m.armorDebris, debris[0].mesh],
        [m.ember, debris[0].mesh],
        [m.splash, geysers[0]],
        [m.c4, charges[0]],
        [m.hvar, rockets[0]],
        [m.tracer, tracers[0]],
        [m.shockGold, shockwaves[0]],
        [m.shockOrange, shockwaves[0]],
        [m.flagPole, pole],
        [m.whiteFlag, cloth],
      ];
      for (const [mat, mesh] of compileList) {
        if (mat && mesh) {
          try { mat.forceCompilation(mesh); } catch (_) { /* ignore */ }
        }
      }
    });
    return this._pools;
  }

  releaseAllPools() {
    if (!this._pools) return;
    const p = this._pools;
    p.p47s.forEach((pl) => {
      pl.root.setEnabled(false);
      pl.rockets.forEach((r) => r.setEnabled(true));
    });
    p.sunRays.forEach((r) => r.setEnabled(false));
    p.debris.forEach((d) => d.mesh.setEnabled(false));
    p.geysers.forEach((g) => g.setEnabled(false));
    p.charges.forEach((c) => c.setEnabled(false));
    p.rockets.forEach((r) => r.setEnabled(false));
    p.tracers.forEach((tr) => tr.setEnabled(false));
    p.shockwaves.forEach((sw) => sw.setEnabled(false));
    p.surrenderFlag.root.setEnabled(false);
  }

  yieldFrames(count = 2) {
    return new Promise((resolve) => {
      let left = count;
      const tick = () => {
        if (--left <= 0) resolve();
        else requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    });
  }

  async beginOverlay(title, subtitle, { allowWeather = false, initialCamera = null } = {}) {
    this.active = true;
    this.skipRequested = false;

    // 1) IMMEDIATELY hide all tactical HUD overlays (unit card, Terrain Color Key, Battlefeed, Execute Turn, world badges)
    //    and trigger the crisp 150ms black transition curtain!
    document.body.classList.add('in-cutscene');
    const toasts = document.getElementById('toast-container');
    if (toasts) toasts.innerHTML = '';
    if (this.fadeEl) this.fadeEl.classList.add('visible');

    // 2) Yield 2 animation frames so the browser actually paints the hidden HUD & black fade before 3D setup!
    await this.yieldFrames(2);
    // Let the 150ms black fade peak cleanly before snapping the 3D camera
    await this.scene3d.runTween(120, () => {}, { ignoreSkip: true });

    // 3) Behind the black curtain: configure 3D scene & snap camera to exact frame-0 pose
    this.prewarmPools();
    this.savedCam = {
      target: this.scene3d.camera.target.clone(),
      alpha: this.scene3d.camera.alpha,
      beta: this.scene3d.camera.beta,
      radius: this.scene3d.camera.radius,
    };
    this.scene3d.cameraTargetGoal = null;
    if (this.scene3d.setCutsceneMode) this.scene3d.setCutsceneMode(true, { allowWeather });
    if (this.scene3d.setCinematicGrading) this.scene3d.setCinematicGrading(true);

    if (initialCamera) {
      const cam = this.scene3d.camera;
      if (initialCamera.target) cam.target.copyFrom(initialCamera.target);
      if (initialCamera.alpha !== undefined) cam.alpha = initialCamera.alpha;
      if (initialCamera.beta !== undefined) cam.beta = initialCamera.beta;
      if (initialCamera.radius !== undefined) cam.radius = initialCamera.radius;
    }

    if (this.titleEl) this.titleEl.textContent = title;
    if (this.subEl) this.subEl.textContent = subtitle;
    if (this.overlay) this.overlay.classList.remove('hidden');

    // 4) Lift the 150ms black curtain immediately WITHOUT blocking — camera & animation start moving on frame 0!
    if (this.fadeEl) this.fadeEl.classList.remove('visible');
  }

  setCaption(title, subtitle) {
    if (this.titleEl && title) this.titleEl.textContent = title;
    if (this.subEl && subtitle) this.subEl.textContent = subtitle;
  }

  async endOverlay() {
    try {
      // Crisp 150ms black fade-out unless user pressed Skip (instant exit on Skip!)
      if (this.fadeEl && !this.skipRequested) {
        this.fadeEl.classList.add('visible');
        await this.scene3d.runTween(140, () => {}, { ignoreSkip: true });
      }

      // Behind the black curtain: release pooled cutscene meshes, hide letterbox, snap camera back to tactical view
      this.releaseAllPools();
      if (this.overlay) this.overlay.classList.add('hidden');
      if (this.scene3d.setCinematicGrading) this.scene3d.setCinematicGrading(false);
      if (this.savedCam) {
        const cam = this.scene3d.camera;
        cam.target.copyFrom(this.savedCam.target);
        cam.alpha = this.savedCam.alpha;
        cam.beta = this.savedCam.beta;
        cam.radius = this.savedCam.radius;
      }
      if (this.scene3d.setCutsceneMode) this.scene3d.setCutsceneMode(false);
      document.body.classList.remove('in-cutscene');

      // Yield 2 frames so the restored tactical view & HUD paint cleanly behind the curtain, then lift!
      await this.yieldFrames(2);
    } finally {
      if (this.fadeEl) this.fadeEl.classList.remove('visible');
      if (this.scene3d.inCutscene && this.scene3d.setCutsceneMode) this.scene3d.setCutsceneMode(false);
      document.body.classList.remove('in-cutscene');
      if (this.overlay) this.overlay.classList.add('hidden');
      this.active = false;
      this.skipRequested = false;
      this.savedCam = null;
    }
  }

  // Runs inside BattleScene3D's single deltaTime render loop (zero extra rAF loops!)
  cinematicTween(durationMs, onUpdate, ignoreSkip = false) {
    return this.scene3d.runTween(durationMs, onUpdate, {
      ignoreSkip,
      isSkipRequested: () => this.skipRequested,
    });
  }

  spawnShockwaveRing(pos, maxScale = 4.2, orange = false) {
    const pools = this.prewarmPools();
    const mats = this.getMats();
    const ring = pools.shockwaves[pools.shockCursor];
    pools.shockCursor = (pools.shockCursor + 1) % pools.shockwaves.length;

    ring.position.set(pos.x, pos.y + 0.12, pos.z);
    ring.material = orange ? mats.shockOrange : mats.shockGold;
    ring.scaling.set(0.5, 1, 0.5);
    ring.visibility = 1.0;
    ring.setEnabled(true);

    this.cinematicTween(500, (t) => {
      const s = 0.5 + t * maxScale;
      ring.scaling.set(s, 1, s);
      ring.visibility = Math.max(0, 1 - t);
    }, true).then(() => {
      ring.setEnabled(false);
    });
  }

  spawnTracerStreak(start, end) {
    const pools = this.prewarmPools();
    const tr = pools.tracers[pools.tracerCursor];
    pools.tracerCursor = (pools.tracerCursor + 1) % pools.tracers.length;

    const mid = this._v4;
    mid.set((start.x + end.x) * 0.5, (start.y + end.y) * 0.5, (start.z + end.z) * 0.5);
    const len = BABYLON.Vector3.Distance(start, end);
    tr.position.copyFrom(mid);
    tr.scaling.set(1, 1, Math.max(0.2, len * 0.45));
    tr.lookAt(end);
    tr.visibility = 1.0;
    tr.setEnabled(true);

    this.cinematicTween(85, (t) => {
      tr.visibility = Math.max(0, 1 - t);
    }, true).then(() => {
      tr.setEnabled(false);
    });
  }

  launchRocket(slotIdx, start, end, durMs) {
    const pools = this.prewarmPools();
    const rkt = pools.rockets[slotIdx % pools.rockets.length];
    const startCopy = start.clone();
    const endCopy = end.clone();
    rkt.position.copyFrom(startCopy);
    rkt.setEnabled(true);

    let tick = 0;
    this.cinematicTween(durMs, (t) => {
      if (!this.active) {
        rkt.setEnabled(false);
        return;
      }
      tick++;
      BABYLON.Vector3.LerpToRef(startCopy, endCopy, t, rkt.position);
      if (tick % 4 === 0) {
        this.scene3d.spawnSmokePuff(rkt.position, 0.22, 0.80, 0.65);
      }
    }, true).then(() => {
      rkt.setEnabled(false);
      if (this.active) this.scene3d.spawnExplosion(endCopy, 1.5);
    });
  }

  buildDetailedP47(name = 'p47') {
    const scene = this.scene3d.scene;
    const m = this.getMats();
    const root = new BABYLON.TransformNode(name, scene);

    const prep = (mesh, mat) => {
      mesh.material = mat;
      mesh.isPickable = false;
      mesh.receiveShadows = false;
      mesh.parent = root;
      return mesh;
    };

    const fuse = prep(BABYLON.MeshBuilder.CreateCylinder(`${name}_fuse`, { diameterTop: 0.26, diameterBottom: 0.64, height: 2.8, tessellation: 10 }, scene), m.p47Silver);
    fuse.rotation.z = Math.PI / 2;

    const cowl = prep(BABYLON.MeshBuilder.CreateCylinder(`${name}_cowl`, { diameter: 0.66, height: 0.56, tessellation: 10 }, scene), m.p47Nose);
    cowl.rotation.z = Math.PI / 2;
    cowl.position.x = 1.28;

    const propDisc = prep(BABYLON.MeshBuilder.CreateCylinder(`${name}_prop`, { diameter: 1.22, height: 0.04, tessellation: 12 }, scene), m.p47Prop);
    propDisc.rotation.z = Math.PI / 2;
    propDisc.position.x = 1.60;

    const wing = prep(BABYLON.MeshBuilder.CreateBox(`${name}_wing`, { width: 0.86, height: 0.09, depth: 3.85 }, scene), m.p47Olive);
    wing.position.set(0.35, -0.08, 0);

    for (const wz of [-1.08, 1.08]) {
      const bandW = prep(BABYLON.MeshBuilder.CreateBox(`${name}_stw_${wz}`, { width: 0.88, height: 0.10, depth: 0.44 }, scene), m.p47Stripe);
      bandW.position.set(0.35, -0.08, wz);
      const bandB = prep(BABYLON.MeshBuilder.CreateBox(`${name}_stb_${wz}`, { width: 0.89, height: 0.105, depth: 0.16 }, scene), m.p47Black);
      bandB.position.set(0.35, -0.08, wz);
    }

    const canopy = prep(BABYLON.MeshBuilder.CreateSphere(`${name}_can`, { diameterX: 0.98, diameterY: 0.44, diameterZ: 0.44, segments: 8 }, scene), m.p47Glass);
    canopy.position.set(0.10, 0.30, 0);

    const tailFin = prep(BABYLON.MeshBuilder.CreateBox(`${name}_vtail`, { width: 0.56, height: 0.76, depth: 0.08 }, scene), m.p47Nose);
    tailFin.position.set(-1.22, 0.36, 0);

    const hStab = prep(BABYLON.MeshBuilder.CreateBox(`${name}_htail`, { width: 0.44, height: 0.06, depth: 1.40 }, scene), m.p47Silver);
    hStab.position.set(-1.22, 0.08, 0);

    const rockets = [];
    for (const rz of [-1.42, -0.84, 0.84, 1.42]) {
      const rkt = prep(BABYLON.MeshBuilder.CreateCylinder(`${name}_rkt_${rz}`, { diameter: 0.095, height: 0.68, tessellation: 6 }, scene), m.p47Nose);
      rkt.rotation.z = Math.PI / 2;
      rkt.position.set(0.38, -0.22, rz);
      rockets.push(rkt);
    }

    return { root, propDisc, rockets };
  }

  // ==================== 1) MULTI-SHOT CUTSCENE: ARDENNES FOG CLEARING (~6.2s) ====================
  async playFogClearingCutscene() {
    const s3 = this.scene3d;
    const cam = s3.camera;
    const pools = this.prewarmPools();
    const bastogne = s3.gridToWorld(16, 17);
    const center = s3.gridToWorld(17, 12);

    await this.beginOverlay(
      'DECEMBER 23, 1944 — DAWN OVER THE ARDENNES',
      'After seven days of blinding blizzard and low valley fog, the cloud ceiling begins to fracture...',
      {
        allowWeather: true,
        initialCamera: {
          target: new BABYLON.Vector3(bastogne.x, 1.0, bastogne.z),
          alpha: -Math.PI * 0.78,
          beta: 1.28,
          radius: 18,
        },
      }
    );

    try {
      if (this.sfx) this.sfx.playFogClearingCinematic();

      const rays = pools.sunRays;
      for (let i = 0; i < rays.length; i++) {
        const shaft = rays[i];
        shaft.position.set(center.x + (i === 0 ? -9 : 9), 12, center.z + (i === 0 ? -4 : 4));
        shaft.rotation.set(-0.20, 0, 0.34);
        shaft.visibility = 0.0;
        shaft.setEnabled(true);
      }

      // SHOT 1 (0 -> 2.0s): Low misty dolly across Bastogne & forested ridges
      await this.cinematicTween(2000, (t) => {
        s3.weatherLerp.clearTarget = 1;
        s3.weatherLerp.current = t * 0.32;
        cam.target.set(bastogne.x + t * 5, 1.0, bastogne.z - t * 3);
        cam.alpha = -Math.PI * 0.78 + t * 0.25;
        cam.beta = 1.28;
        cam.radius = 18 + t * 4;
      });

      // SHOT 2 (2.0 -> 4.0s): Sweeping crane rise as fog rolls back & golden sunbeams pierce through!
      this.setCaption(
        'THE WINTER SKIES BREAK CLEAR',
        'Visibility restored across the entire 36×24 theater — IX Tactical Air Command launches!'
      );
      await this.cinematicTween(2000, (t) => {
        s3.weatherLerp.current = 0.32 + t * 0.68;
        const vis = Math.sin(t * Math.PI);
        for (let i = 0; i < rays.length; i++) rays[i].visibility = vis;
        cam.target.set(center.x, 1.5 + t * 2.5, center.z);
        cam.alpha = -Math.PI * 0.55 + t * 0.32;
        cam.beta = 1.22 - t * 0.38;
        cam.radius = 26 + t * 12;
      });

      for (let i = 0; i < rays.length; i++) rays[i].setEnabled(false);

      // SHOT 3 (4.0 -> 6.2s): 5-Plane P-47 Thunderbolt V-Squadron roars across crisp blue sky!
      this.setCaption(
        'P-47 THUNDERBOLTS AIRBORNE',
        'Allied fighter-bombers sweep over the Ardennes — Close Air Support unlocked!'
      );
      const squadronOffsets = [
        [0, 0, 0],
        [-4.0, 0.3, -3.5],
        [-4.0, 0.2, 3.5],
        [-8.2, 0.6, -7.0],
        [-8.2, 0.5, 7.0],
      ];
      for (let i = 0; i < pools.p47s.length; i++) {
        const p = pools.p47s[i];
        p.root.scaling.set(1.22, 1.22, 1.22);
        p.root.rotation.set(0, 0.14, 0);
        p.root.setEnabled(true);
      }

      let frameCount = 0;
      await this.cinematicTween(2200, (t) => {
        frameCount++;
        const leadX = center.x - 36 + t * 76;
        const leadY = 9.5 + Math.sin(t * Math.PI) * 1.8;
        const leadZ = center.z - 5 + t * 10;
        cam.target.set(leadX * 0.45 + center.x * 0.55, leadY * 0.45 + 1.5, leadZ);
        cam.alpha = -Math.PI * 0.38 - t * 0.42;
        cam.beta = 1.05;
        cam.radius = 24;

        for (let idx = 0; idx < pools.p47s.length; idx++) {
          const p = pools.p47s[idx];
          const off = squadronOffsets[idx];
          p.root.position.set(leadX + off[0], leadY + off[1], leadZ + off[2]);
          p.root.rotation.x = Math.sin(t * 5) * 0.08;
          if (frameCount % 6 === idx % 6) {
            this._v1.set(p.root.position.x - 1.5, p.root.position.y, p.root.position.z - 1.7);
            s3.spawnSmokePuff(this._v1, 0.22, 0.90, 0.70);
            this._v1.z += 3.4;
            s3.spawnSmokePuff(this._v1, 0.22, 0.90, 0.70);
          }
        }
      });

      s3.weatherLerp.current = 1;
      s3.weatherLerp.clearTarget = 1;
    } finally {
      await this.endOverlay();
    }
  }

  // ==================== 2) MULTI-SHOT CUTSCENE: P-47 THUNDERBOLT STRIKE (~5.4s) ====================
  async playAirStrikeCutscene(targetUnit) {
    const s3 = this.scene3d;
    const cam = s3.camera;
    const pools = this.prewarmPools();
    const w = s3.gridToWorld(targetUnit.x, targetUnit.y);
    const elev = s3.sampleTerrainHeight(w.x, w.z);
    const targetPos = new BABYLON.Vector3(w.x, elev + 0.35, w.z);

    const diveStart = new BABYLON.Vector3(w.x - 34, elev + 20, w.z - 15);
    await this.beginOverlay(
      'IX TACTICAL AIR COMMAND — P-47 THUNDERBOLT',
      `Target Acquired: ${targetUnit.name} · Rolling into 45° Attack Dive...`,
      {
        initialCamera: {
          target: diveStart,
          alpha: -Math.PI * 0.82,
          beta: 1.02,
          radius: 9.5,
        },
      }
    );

    try {
      if (this.sfx) this.sfx.playAirStrikeCinematic();

      const p47 = pools.p47s[0];
      p47.root.scaling.set(1.22, 1.22, 1.22);
      p47.rockets.forEach((r) => r.setEnabled(true));
      p47.root.setEnabled(true);

      const diveMid = new BABYLON.Vector3(w.x - 10, elev + 8.5, w.z - 4.5);
      const pulloutLow = new BABYLON.Vector3(w.x + 2, elev + 3.2, w.z + 1.0);
      const climbOut = new BABYLON.Vector3(w.x + 34, elev + 21, w.z + 15);

      const setPlaneAlong = (pos, nextPos, bank = 0) => {
        p47.root.position.copyFrom(pos);
        nextPos.subtractToRef(pos, this._v3);
        this._v3.normalize();
        p47.root.rotation.y = -Math.atan2(this._v3.z, this._v3.x);
        p47.root.rotation.z = Math.asin(Math.max(-0.88, Math.min(0.88, this._v3.y)));
        p47.root.rotation.x = bank;
      };

      // SHOT 1 (0 -> 1.8s): High wingman chase cam as the P-47 rolls over into a steep dive!
      await this.cinematicTween(1800, (t) => {
        BABYLON.Vector3.LerpToRef(diveStart, diveMid, t, this._v1);
        BABYLON.Vector3.LerpToRef(diveStart, diveMid, Math.min(1, t + 0.05), this._v2);
        setPlaneAlong(this._v1, this._v2, Math.sin(t * Math.PI) * 0.55);
        cam.target.copyFrom(this._v1);
        cam.alpha = -Math.PI * 0.82 + t * 0.22;
        cam.beta = 1.02 + t * 0.14;
        cam.radius = 9.5;
      });

      // SHOT 2 (1.8 -> 3.6s): Low dramatic ground-level angle — .50-cal M2 tracers & 4 HVAR rockets launched!
      this.setCaption(
        'WEAPONS FREE — .50-CAL & HVAR ROCKETS AWAY!',
        `Strafing ${targetUnit.name} at treetop altitude!`
      );
      let rocketsFired = false;
      let tracerTick = 0;
      const wingL = new BABYLON.Vector3();
      const wingR = new BABYLON.Vector3();
      const spread = new BABYLON.Vector3();

      await this.cinematicTween(1800, (t) => {
        tracerTick++;
        BABYLON.Vector3.LerpToRef(diveMid, pulloutLow, t, this._v1);
        BABYLON.Vector3.LerpToRef(diveMid, pulloutLow, Math.min(1, t + 0.05), this._v2);
        setPlaneAlong(this._v1, this._v2, -0.15 * Math.sin(t * Math.PI));

        cam.target.set(w.x, elev + 1.6, w.z);
        cam.alpha = -Math.PI * 0.52 + t * 0.40;
        cam.beta = 1.24 - t * 0.08;
        cam.radius = 15.0 - t * 3.0;

        if (t > 0.08 && t < 0.72 && tracerTick % 4 === 0) {
          wingL.set(this._v1.x, this._v1.y - 0.1, this._v1.z - 1.1);
          wingR.set(this._v1.x, this._v1.y - 0.1, this._v1.z + 1.1);
          spread.set(targetPos.x + (Math.random() - 0.5) * 1.4, targetPos.y, targetPos.z + (Math.random() - 0.5) * 1.4);
          this.spawnTracerStreak(wingL, spread);
          spread.set(targetPos.x + (Math.random() - 0.5) * 1.4, targetPos.y, targetPos.z + (Math.random() - 0.5) * 1.4);
          this.spawnTracerStreak(wingR, spread);
        }

        if (!rocketsFired && t >= 0.42) {
          rocketsFired = true;
          p47.rockets.forEach((r, idx) => {
            r.setEnabled(false);
            const off = new BABYLON.Vector3(targetPos.x + (idx - 1.5) * 0.52, targetPos.y, targetPos.z + (idx % 2 === 0 ? -0.45 : 0.45));
            this.launchRocket(idx, this._v1, off, 420 + idx * 95);
          });
        }
      });

      // SHOT 3 (3.6 -> 5.4s): Concussion impact shockwave + fiery smoke + steep P-47 climb-out!
      this.setCaption(
        'DIRECT HIT CONFIRMED',
        `Target enveloped in rocket blast — P-47 pulling out over the Ardennes!`
      );
      this.spawnShockwaveRing(targetPos, 4.6, false);
      s3.spawnExplosion(targetPos, 2.5);
      this._v3.set(targetPos.x + 0.8, targetPos.y + 0.25, targetPos.z - 0.6);
      s3.spawnExplosion(this._v3, 1.7);
      this._v3.set(targetPos.x - 0.7, targetPos.y + 0.2, targetPos.z + 0.7);
      s3.spawnExplosion(this._v3, 1.7);
      for (let i = 0; i < 6; i++) {
        this._v3.set(targetPos.x + (Math.random() - 0.5) * 1.9, targetPos.y + 0.3, targetPos.z + (Math.random() - 0.5) * 1.9);
        s3.spawnSmokePuff(this._v3, 0.54, 0.07, 2.8);
      }

      await this.cinematicTween(1800, (t) => {
        BABYLON.Vector3.LerpToRef(pulloutLow, climbOut, t, this._v1);
        BABYLON.Vector3.LerpToRef(pulloutLow, climbOut, Math.min(1, t + 0.05), this._v2);
        setPlaneAlong(this._v1, this._v2, 0.35 * Math.sin(t * Math.PI));

        const shake = t < 0.55 ? (Math.random() - 0.5) * 0.58 * (1 - t / 0.55) : 0;
        cam.target.set(w.x + shake, elev + 1.2 + shake * 0.4, w.z + shake);
        cam.alpha = -Math.PI * 0.12 + t * 0.35;
        cam.beta = 1.16 - t * 0.12;
        cam.radius = 12.0 + t * 6.5;
      });
    } finally {
      await this.endOverlay();
    }
  }

  // ==================== 3) MULTI-SHOT CUTSCENE: BRIDGE DEMOLITION DETONATION (~5.1s) ====================
  async playBridgeDetonationCutscene(bx, by, onDetonateCallback) {
    const s3 = this.scene3d;
    const cam = s3.camera;
    const pools = this.prewarmPools();
    const mats = this.getMats();
    const w = s3.gridToWorld(bx, by);
    const elev = s3.sampleTerrainHeight(w.x, w.z);
    const bridgePos = new BABYLON.Vector3(w.x, elev + 0.18, w.z);
    let detonated = false;

    await this.beginOverlay(
      'ENGINEER DEMOLITION — CHARGES ARMED',
      'Satchel charges rigged to stone bridge piers — clearing the riverbank!',
      {
        initialCamera: {
          target: new BABYLON.Vector3(w.x, elev + 0.45, w.z),
          alpha: -Math.PI * 0.22,
          beta: 1.28,
          radius: 10.5,
        },
      }
    );

    try {
      if (this.sfx) this.sfx.playBridgeDetonationCinematic();

      const offsets = [-0.72, 0, 0.72];
      for (let i = 0; i < pools.charges.length; i++) {
        const c = pools.charges[i];
        c.position.set(w.x + offsets[i], elev + 0.34, w.z);
        c.visibility = 1;
        c.setEnabled(true);
      }

      // SHOT 1 (0 -> 1.65s): Low suspenseful riverbank dolly along the wired bridge piers
      await this.cinematicTween(1650, (t) => {
        cam.target.set(w.x, elev + 0.45, w.z);
        cam.alpha = -Math.PI * 0.22 - t * 0.45;
        cam.beta = 1.28;
        cam.radius = 10.5 + t * 2.5;
        const vis = Math.sin(t * 42) > 0 ? 1 : 0;
        for (let i = 0; i < pools.charges.length; i++) pools.charges[i].visibility = vis;
      });

      for (let i = 0; i < pools.charges.length; i++) pools.charges[i].setEnabled(false);

      // SHOT 2 (1.65 -> 3.65s): Sequential TNT explosions + flying girders + icy water geysers!
      this.setCaption(
        'FIRE IN THE HOLE — BRIDGE DETONATION!',
        'Span collapses into the icy river — severing armored supply lines!'
      );

      detonated = true;
      if (onDetonateCallback) onDetonateCallback();

      this.spawnShockwaveRing(bridgePos, 4.8, true);
      this._v1.set(bridgePos.x - 0.75, bridgePos.y + 0.2, bridgePos.z);
      s3.spawnExplosion(this._v1, 2.1);

      for (let i = 0; i < pools.debris.length; i++) {
        const d = pools.debris[i];
        d.mesh.material = mats.debris;
        d.mesh.scaling.set(0.20 + Math.random() * 0.34, 0.12 + Math.random() * 0.18, 0.16 + Math.random() * 0.26);
        d.mesh.position.copyFrom(bridgePos);
        d.mesh.rotation.set(0, 0, 0);
        d.mesh.setEnabled(true);
        d.vx = (Math.random() - 0.5) * 8.2;
        d.vy = 5.2 + Math.random() * 5.8;
        d.vz = (Math.random() - 0.5) * 8.2;
      }

      for (let i = 0; i < pools.geysers.length; i++) {
        const g = pools.geysers[i];
        g.position.set(w.x + (i - 2.5) * 0.42, elev - 0.1, w.z + (Math.random() - 0.5) * 0.6);
        g.scaling.set(1, 0.1, 1);
        g.visibility = 1.0;
        g.setEnabled(true);
      }

      for (let i = 0; i < 8; i++) {
        this._v1.set(bridgePos.x + (Math.random() - 0.5) * 2.1, bridgePos.y + 0.35, bridgePos.z + (Math.random() - 0.5) * 1.6);
        s3.spawnSmokePuff(this._v1, 0.58, 0.07, 3.0);
      }

      let blast2 = false;
      let blast3 = false;
      await this.cinematicTween(2000, (t) => {
        if (!blast2 && t >= 0.095) {
          blast2 = true;
          s3.spawnExplosion(bridgePos, 2.6);
        }
        if (!blast3 && t >= 0.19) {
          blast3 = true;
          this._v1.set(bridgePos.x + 0.75, bridgePos.y + 0.2, bridgePos.z);
          s3.spawnExplosion(this._v1, 2.2);
        }

        const shake = t < 0.7 ? (Math.random() - 0.5) * 0.65 * (1 - t / 0.7) : 0;
        cam.target.set(w.x + shake, elev + 0.7 + shake * 0.4, w.z + shake);
        cam.alpha = -Math.PI * 0.67 - t * 0.35;
        cam.beta = 1.20 - t * 0.12;
        cam.radius = 13.0 + t * 3.5;

        const elapsed = t * 2.0;
        for (let i = 0; i < pools.debris.length; i++) {
          const d = pools.debris[i];
          d.mesh.position.x = bridgePos.x + d.vx * elapsed;
          d.mesh.position.z = bridgePos.z + d.vz * elapsed;
          d.mesh.position.y = Math.max(elev - 0.35, bridgePos.y + d.vy * elapsed - 5.4 * elapsed * elapsed);
          d.mesh.rotation.x += 0.14;
          d.mesh.rotation.y += 0.11;
        }
        const gVis = Math.max(0, 1 - Math.min(1, t / 0.78));
        const gt = Math.min(1, t / 0.68);
        const hScale = Math.sin(gt * Math.PI) * 3.8;
        for (let i = 0; i < pools.geysers.length; i++) {
          const g = pools.geysers[i];
          g.scaling.set(1 + gt * 0.9, Math.max(0.05, hScale), 1 + gt * 0.9);
          g.position.y = elev + hScale * 0.45;
          g.visibility = gVis;
        }
      });

      for (let i = 0; i < pools.debris.length; i++) pools.debris[i].mesh.setEnabled(false);
      for (let i = 0; i < pools.geysers.length; i++) pools.geysers[i].setEnabled(false);

      // SHOT 3 (3.65 -> 5.1s): Smoke-drifting aftermath pan over the open river & sunken piers
      this.setCaption(
        'CROSSING SEVERED — RIVER BLOCKED',
        'Only sunken piers remain. Engineers will require 2 turns to construct a pontoon bridge.'
      );
      await this.cinematicTween(1450, (t) => {
        cam.target.set(w.x, elev + 0.35, w.z);
        cam.alpha = -Math.PI * 1.02 + t * 0.25;
        cam.beta = 1.08 - t * 0.10;
        cam.radius = 16.5 + t * 3.0;
      });
    } finally {
      if (!detonated && onDetonateCallback) onDetonateCallback();
      await this.endOverlay();
    }
  }

  // ==================== 4) SHORT DRAMATIC CUTSCENE: UNIT DESTROYED (~2.4s) ====================
  async playUnitDestroyedCutscene(unit) {
    if (!unit) return;
    const s3 = this.scene3d;
    const cam = s3.camera;
    const pools = this.prewarmPools();
    const mats = this.getMats();
    const rec = s3.unitNodes.get(unit.id);
    const w = s3.gridToWorld(unit.x, unit.y);
    const elev = s3.sampleUnitHeight(w.x, w.z);
    const pos = rec ? rec.root.position.clone() : new BABYLON.Vector3(w.x, elev, w.z);
    const stats = UNIT_STATS[unit.type];
    const isArmor = !!(stats && (stats.usesFuel || unit.type === UNIT_TYPES.ARTILLERY));

    await this.beginOverlay(
      isArmor ? `UNIT KNOCKED OUT — ${unit.name.toUpperCase()}` : `SQUAD OVERRUN — ${unit.name.toUpperCase()}`,
      isArmor
        ? 'Catastrophic ammunition cook-off! Hull engulfed in flames and black oil smoke!'
        : 'Direct heavy fire shatters the position — unit eliminated from the order of battle!',
      {
        initialCamera: {
          target: new BABYLON.Vector3(pos.x, pos.y + 0.55, pos.z),
          alpha: -Math.PI * 0.35,
          beta: 1.24,
          radius: 7.8,
        },
      }
    );

    try {
      if (this.sfx) this.sfx.playUnitDestroyedCinematic(isArmor);

      this._v1.set(pos.x, pos.y + 0.12, pos.z);
      this.spawnShockwaveRing(this._v1, isArmor ? 3.8 : 3.0, true);
      this._v1.set(pos.x, pos.y + 0.38, pos.z);
      s3.spawnExplosion(this._v1, isArmor ? 2.2 : 1.7);

      const count = isArmor ? 14 : 10;
      for (let i = 0; i < count; i++) {
        const d = pools.debris[i];
        const isTurret = isArmor && i === 0;
        d.mesh.scaling.set(
          isTurret ? 0.58 : 0.14 + Math.random() * 0.22,
          isTurret ? 0.28 : 0.10 + Math.random() * 0.14,
          isTurret ? 0.46 : 0.14 + Math.random() * 0.20
        );
        d.mesh.position.set(pos.x, pos.y + 0.45, pos.z);
        d.mesh.rotation.set(0, 0, 0);
        d.mesh.material = i % 3 === 0 ? mats.ember : (isArmor ? mats.armorDebris : mats.debris);
        d.mesh.setEnabled(true);
        d.vx = isTurret ? 1.1 : (Math.random() - 0.5) * 6.4;
        d.vy = isTurret ? 7.6 : 4.0 + Math.random() * 4.8;
        d.vz = isTurret ? -0.9 : (Math.random() - 0.5) * 6.4;
      }

      for (let i = 0; i < 6; i++) {
        this._v1.set(pos.x + (Math.random() - 0.5) * 1.1, pos.y + 0.35 + i * 0.12, pos.z + (Math.random() - 0.5) * 1.1);
        s3.spawnSmokePuff(this._v1, 0.46, 0.07, 2.8);
      }

      let cookoffFired = false;
      let wreckSpawned = false;
      await this.cinematicTween(2400, (t) => {
        if (!cookoffFired && t >= 0.11) {
          cookoffFired = true;
          this._v1.set(pos.x + 0.25, pos.y + 0.55, pos.z - 0.2);
          s3.spawnExplosion(this._v1, isArmor ? 1.85 : 1.25);
        }

        const shake = t < 0.45 ? (Math.random() - 0.5) * 0.52 * (1 - t / 0.45) : 0;
        cam.target.set(pos.x + shake, pos.y + 0.55 + shake * 0.35, pos.z + shake);
        cam.alpha = -Math.PI * 0.35 + t * 0.58;
        cam.beta = 1.24 - t * 0.14;
        cam.radius = 7.8 + t * 3.8;

        const elapsed = t * 2.4;
        for (let i = 0; i < count; i++) {
          const c = pools.debris[i];
          c.mesh.position.x = pos.x + c.vx * elapsed;
          c.mesh.position.z = pos.z + c.vz * elapsed;
          c.mesh.position.y = Math.max(pos.y + 0.08, pos.y + 0.45 + c.vy * elapsed - 6.0 * elapsed * elapsed);
          c.mesh.rotation.x += 0.18;
          c.mesh.rotation.y += 0.14;
        }

        if (rec && t > 0.28) {
          const shrink = Math.max(0.01, 1 - (t - 0.28) / 0.24);
          rec.root.scaling.set(shrink, shrink, shrink);
          if (t >= 0.52 && !wreckSpawned) {
            wreckSpawned = true;
            rec.root.setEnabled(false);
            rec.labelEl.style.display = 'none';
            s3.spawnWreck(pos);
          }
        }
      });

      if (rec && !wreckSpawned) {
        rec.root.setEnabled(false);
        rec.labelEl.style.display = 'none';
        s3.spawnWreck(pos);
      }
    } finally {
      await this.endOverlay();
    }
  }

  // ==================== 5) LONGER CUTSCENE: INDIVIDUAL UNIT SURRENDER (~7.4s, 3 SHOTS) ====================
  async playSurrenderCutscene(unit, captor) {
    if (!unit || !captor) return;
    const s3 = this.scene3d;
    const cam = s3.camera;
    const pools = this.prewarmPools();
    const unitRec = s3.unitNodes.get(unit.id);
    const captorRec = s3.unitNodes.get(captor.id);

    const wStart = s3.gridToWorld(unit.x, unit.y);
    const wCap = s3.gridToWorld(captor.x, captor.y);
    const startPos = unitRec ? unitRec.root.position.clone() : new BABYLON.Vector3(wStart.x, s3.sampleUnitHeight(wStart.x, wStart.z), wStart.z);
    const captorPos = captorRec ? captorRec.root.position.clone() : new BABYLON.Vector3(wCap.x, s3.sampleUnitHeight(wCap.x, wCap.z), wCap.z);

    const delta = captorPos.subtract(startPos);
    const dist = Math.max(0.001, delta.length());
    const dir = delta.scale(1 / dist);
    const haltDist = Math.min(dist * 0.85, Math.max(0.6, dist - 1.25));
    const haltPos = startPos.add(dir.scale(haltDist));
    haltPos.y = s3.sampleUnitHeight(haltPos.x, haltPos.z);

    const marchYaw = -Math.atan2(dir.z, dir.x);
    const coverYaw = -Math.atan2(-dir.z, -dir.x);

    await this.beginOverlay(
      `WHITE FLAG RAISED — ${unit.name.toUpperCase()}`,
      'Surrounded and unable to fight on, the unit lays down its arms and signals surrender...',
      {
        initialCamera: {
          target: new BABYLON.Vector3(startPos.x, startPos.y + 0.75, startPos.z),
          alpha: -Math.PI * 0.45,
          beta: 1.26,
          radius: 8.4,
        },
      }
    );

    try {
      if (this.sfx) this.sfx.playSurrenderCinematic();

      const { root: flagRoot, cloth } = pools.surrenderFlag;
      flagRoot.position.set(startPos.x, startPos.y + 0.35, startPos.z);
      flagRoot.scaling.set(1, 0.05, 1);
      flagRoot.setEnabled(true);

      if (unitRec) unitRec.labelEl.style.display = 'none';

      // SHOT 1 (0 -> 2.4s): Somber slow orbit as the white surrender flag rises above the unit
      await this.cinematicTween(2400, (t) => {
        const ease = 1 - Math.pow(1 - t, 3);
        flagRoot.position.set(startPos.x, startPos.y + 0.15 + ease * 0.55, startPos.z);
        flagRoot.scaling.set(1, Math.max(0.05, ease), 1);
        cloth.rotation.y = Math.sin(t * 14) * 0.22;

        if (unitRec) {
          unitRec.root.rotation.y = s3.lerpAngle(unitRec.root.rotation.y, marchYaw, t * 0.35);
        }

        cam.target.set(startPos.x, startPos.y + 0.75, startPos.z);
        cam.alpha = -Math.PI * 0.45 + t * 0.72;
        cam.beta = 1.26 - t * 0.08;
        cam.radius = 8.4 + t * 1.4;
      });

      // SHOT 2 (2.4 -> 5.2s): Slow march across the frozen Ardennes snow toward the nearest enemy unit
      this.setCaption(
        `MARCHING TO CAPTURE — ${captor.name.toUpperCase()}`,
        `${unit.name} advances under a white flag to surrender to the nearest enemy formation.`
      );
      await this.cinematicTween(2800, (t) => {
        const ease = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
        const cx = startPos.x + (haltPos.x - startPos.x) * ease;
        const cz = startPos.z + (haltPos.z - startPos.z) * ease;
        const cy = s3.sampleUnitHeight(cx, cz);

        if (unitRec) {
          unitRec.root.position.set(cx, cy, cz);
          unitRec.root.rotation.y = s3.lerpAngle(unitRec.root.rotation.y, marchYaw, 0.25);
        }
        if (captorRec) {
          captorRec.root.rotation.y = s3.lerpAngle(captorRec.root.rotation.y, coverYaw, Math.min(1, t * 1.6));
        }

        flagRoot.position.set(cx, cy + 0.70, cz);
        cloth.rotation.y = Math.sin(t * 20) * 0.28;

        const focusX = cx * 0.72 + captorPos.x * 0.28;
        const focusZ = cz * 0.72 + captorPos.z * 0.28;
        cam.target.set(focusX, cy + 0.65, focusZ);
        cam.alpha = -Math.PI * 0.45 + 0.72 + t * 0.45;
        cam.beta = 1.18;
        cam.radius = 9.8 + Math.sin(t * Math.PI) * 2.2;
      });

      // SHOT 3 (5.2 -> 7.4s): Unit halts before enemy captor, lowers its white flag, and stands down as POWs
      this.setCaption(
        `${unit.name.toUpperCase()} SURRENDERED`,
        `Prisoners taken by ${captor.name} — formation removed from the battlefield.`
      );
      await this.cinematicTween(2200, (t) => {
        const lower = Math.min(1, t / 0.55);
        flagRoot.position.set(haltPos.x, haltPos.y + 0.70 - lower * 0.48, haltPos.z);
        flagRoot.scaling.set(1, Math.max(0.05, 1 - lower * 0.85), 1);
        cloth.rotation.y = Math.sin(t * 10) * 0.12;

        if (unitRec && t > 0.45) {
          const fade = Math.max(0.01, 1 - (t - 0.45) / 0.55);
          unitRec.root.scaling.set(fade, fade, fade);
        }

        const midX = (haltPos.x + captorPos.x) * 0.5;
        const midZ = (haltPos.z + captorPos.z) * 0.5;
        cam.target.set(midX, haltPos.y + 0.65, midZ);
        cam.alpha = -Math.PI * 0.45 + 1.17 + t * 0.35;
        cam.beta = 1.18 - t * 0.22;
        cam.radius = 9.8 + t * 5.2;
      });

      if (unitRec) {
        unitRec.root.setEnabled(false);
        unitRec.labelEl.style.display = 'none';
      }
    } finally {
      await this.endOverlay();
    }
  }
}
