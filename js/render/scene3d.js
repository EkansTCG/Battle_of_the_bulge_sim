import { FACTIONS, TERRAIN, TERRAIN_META, UNIT_STATS, UNIT_TYPES, WEATHER } from '../constants.js';

export const TILE_SIZE = 2.2;

export class BattleScene3D {
  constructor(canvas, overlayContainer, callbacks) {
    this.canvas = canvas;
    this.overlayContainer = overlayContainer;
    this.callbacks = callbacks || {};

    this.engine = new BABYLON.Engine(canvas, true, {
      preserveDrawingBuffer: false,
      stencil: true,
      antialias: true,
      powerPreference: 'high-performance',
    });
    // Cap hardware scaling at 1x CSS pixels so HDR Bloom + FXAA never render at 3456x2234 on Retina displays
    this.engine.setHardwareScalingLevel(1);
    this.scene = new BABYLON.Scene(this.engine);
    this.shadowGenerator = null;
    this.camera = null;
    this.hemiLight = null;
    this.sunLight = null;

    this.inCutscene = false;
    this.cutsceneAllowsWeather = false;
    this._skipOverlayFrames = 0;
    this._snowNoiseCanvas = null;
    this._activeTweens = [];
    this._vfxPools = null;
    this._perfFrameTimes = [];
    this._lastFrameTs = performance.now();
    this._fogSig = '';

    this.terrainMesh = null;
    this.terrainMat = null;
    this.waterMat = null;
    this.waterTex = null;
    this.skyDome = null;
    this.fogMeshLow = null;
    this.fogMeshHigh = null;
    this.fogTexture = null;
    this.fogSpriteManager = null;
    this.fogSprites = [];
    this.fogDriftOffset = 0;

    this.bridgeMeshes = new Map();     // "x,y" -> { root, kind }
    this.blownPierMeshes = new Map();  // "x,y" -> mesh[]
    this.pontoonJobMeshes = new Map(); // "x,y" -> mesh
    this.fogCloudUrl = null;
    this.sharedTreadMat = null;
    this.tileFlags = new Map();        // "x,y" -> flagMat
    this.highlightMeshes = new Map();  // "x,y" -> highlight mesh
    this.highlightMats = {};
    this.unitNodes = new Map();        // unitId -> { root, turret, statusRing, ringMat, labelEl, smokeTimer, unit }
    this.landmarkLabels = new Map();   // "x,y" -> { el, worldPos, landmark }
    this.floatingTexts = [];
    this.treadMarks = [];
    this.smokePuffs = [];
    this.orderLines = [];
    this.wrecks = [];
    this.hoverMesh = null;

    this.state = null;
    this.keysPressed = new Set();
    this.cameraTargetGoal = null;
    this.animSpeed = 1.0;

    this.weatherLerp = {
      clearTarget: 0, // 0 = heavy snow & low valley fog, 1 = crisp winter daylight
      current: 0,
    };

    this.initScene();
    this.bindInputs();
  }

  initScene() {
    const scene = this.scene;
    scene.clearColor = new BABYLON.Color4(0.62, 0.70, 0.78, 1.0);
    scene.fogMode = BABYLON.Scene.FOGMODE_EXP2;
    scene.fogColor = new BABYLON.Color3(0.69, 0.76, 0.83);
    scene.fogDensity = 0.0082;

    this.camera = new BABYLON.ArcRotateCamera(
      'tacticalCam',
      -Math.PI / 2,
      0.86,
      44,
      new BABYLON.Vector3(0, 0, 0),
      scene
    );
    this.camera.lowerBetaLimit = 0.34;
    this.camera.upperBetaLimit = 1.40; // Crisp flat-horizon tilt without clipping under map!
    this.camera.lowerRadiusLimit = 10;
    this.camera.upperRadiusLimit = 98;
    this.camera.wheelPrecision = 10;
    this.camera.panningSensibility = 95;
    this.camera.inertia = 0.78;
    this.camera.attachControl(this.canvas, true, false, 2);

    this.hemiLight = new BABYLON.HemisphericLight('hemi', new BABYLON.Vector3(0.2, 1, 0.3), scene);
    this.hemiLight.intensity = 0.64;
    this.hemiLight.diffuse = new BABYLON.Color3(0.88, 0.93, 0.98);
    this.hemiLight.groundColor = new BABYLON.Color3(0.30, 0.36, 0.44);

    this.sunLight = new BABYLON.DirectionalLight('sun', new BABYLON.Vector3(-0.55, -0.82, 0.42), scene);
    this.sunLight.position = new BABYLON.Vector3(44, 56, -30);
    this.sunLight.intensity = 0.96;
    this.sunLight.diffuse = new BABYLON.Color3(0.96, 0.97, 1.0);

    this.shadowGenerator = new BABYLON.ShadowGenerator(1024, this.sunLight);
    this.shadowGenerator.usePercentageCloserFiltering = true;
    this.shadowGenerator.filteringQuality = BABYLON.ShadowGenerator.QUALITY_LOW;
    this.shadowGenerator.bias = 0.0008;

    // Secondary cool rim directional light to sculpt tank armor & terrain silhouettes like UE5!
    const rimLight = new BABYLON.DirectionalLight('rimLight', new BABYLON.Vector3(0.65, -0.45, -0.60), scene);
    rimLight.intensity = 0.36;
    rimLight.diffuse = new BABYLON.Color3(0.72, 0.85, 1.0);
    this.rimLight = rimLight;

    // Unreal-Inspired AAA Post-Processing Pipeline: ACES Filmic Tone Mapping + Bloom + FXAA + Sharpen + Vignette
    this.setupFilmicPipeline();

    // Surrounding winter valley table + atmospheric winter sky dome gradient!
    const skirt = BABYLON.MeshBuilder.CreateGround('skirt', { width: 240, height: 190 }, scene);
    skirt.position.y = -0.45;
    const skirtMat = new BABYLON.StandardMaterial('skirtMat', scene);
    skirtMat.diffuseColor = new BABYLON.Color3(0.22, 0.28, 0.34);
    skirtMat.specularColor = new BABYLON.Color3(0.04, 0.04, 0.04);
    skirt.material = skirtMat;
    skirt.isPickable = false;

    this.createWinterSkyDome();

    // Hover reticle
    this.hoverMesh = BABYLON.MeshBuilder.CreateGround(
      'hoverReticle',
      { width: TILE_SIZE * 0.94, height: TILE_SIZE * 0.94 },
      scene
    );
    const hoverMat = new BABYLON.StandardMaterial('hoverMat', scene);
    hoverMat.diffuseColor = new BABYLON.Color3(1, 1, 1);
    hoverMat.emissiveColor = new BABYLON.Color3(0.95, 0.85, 0.35);
    hoverMat.alpha = 0.28;
    hoverMat.disableLighting = true;
    this.hoverMesh.material = hoverMat;
    this.hoverMesh.isPickable = false;
    this.hoverMesh.setEnabled(false);

    this.createRealisticSnowSystem();
    this.initVfxPools();

    this.engine.runRenderLoop(() => {
      const now = performance.now();
      const rawFrameMs = now - this._lastFrameTs;
      this._lastFrameTs = now;
      if (rawFrameMs > 0 && rawFrameMs < 5000) {
        this._perfFrameTimes.push(rawFrameMs);
        if (this._perfFrameTimes.length > 180) this._perfFrameTimes.shift();
      }

      const dt = Math.min(0.05, this.engine.getDeltaTime() / 1000);
      // Single unified deltaTime-driven tween/cutscene tick (zero stacked requestAnimationFrame loops!)
      this.tickActiveTweens(dt);

      if (this.inCutscene) {
        // Pause non-essential background work (camera pan, idle unit rings, DOM overlay projections) during cutscenes
        if (this.cutsceneAllowsWeather) {
          this.updateWeatherVisuals(dt);
        }
        this.updateSmokeAndTreads(dt);
        this.scene.render();
      } else {
        this.updateCameraPan(dt);
        this.updateWeatherVisuals(dt);
        this.updateUnitIdleVisuals(dt);
        this.updateSmokeAndTreads(dt);
        this.scene.render();
        if (this._skipOverlayFrames > 0) {
          this._skipOverlayFrames--;
        } else {
          this.updateProjectedOverlays();
        }
      }
    });

    window.addEventListener('resize', () => this.engine.resize());
  }

  // Unified deltaTime animation scheduler — replaces all standalone requestAnimationFrame loops!
  runTween(durationMs, onUpdate, options = {}) {
    return new Promise((resolve) => {
      const entry = {
        elapsedMs: 0,
        durationMs: Math.max(1, durationMs),
        onUpdate,
        resolve,
        ignoreSkip: !!options.ignoreSkip,
        isSkipRequested: options.isSkipRequested || null,
        done: false,
      };
      // Safety fallback if the browser tab is hidden and Babylon pauses rAF
      entry.guard = setTimeout(() => {
        if (entry.done) return;
        entry.done = true;
        try { entry.onUpdate(1, 0); } catch (_) { /* ignore */ }
        entry.resolve();
      }, durationMs + 1200);
      this._activeTweens.push(entry);
    });
  }

  tickActiveTweens(dt) {
    if (this._activeTweens.length === 0) return;
    const dtMs = dt * 1000;
    for (let i = this._activeTweens.length - 1; i >= 0; i--) {
      const tw = this._activeTweens[i];
      if (tw.done) {
        this._activeTweens.splice(i, 1);
        continue;
      }
      if (!tw.ignoreSkip && tw.isSkipRequested && tw.isSkipRequested()) {
        tw.done = true;
        clearTimeout(tw.guard);
        this._activeTweens.splice(i, 1);
        try { tw.onUpdate(1, dt); } catch (_) { /* ignore */ }
        tw.resolve();
        continue;
      }
      tw.elapsedMs += dtMs;
      const t = Math.min(1, tw.elapsedMs / tw.durationMs);
      try {
        tw.onUpdate(t, dt);
      } catch (_) {
        tw.done = true;
        clearTimeout(tw.guard);
        this._activeTweens.splice(i, 1);
        tw.resolve();
        continue;
      }
      if (t >= 1) {
        tw.done = true;
        clearTimeout(tw.guard);
        this._activeTweens.splice(i, 1);
        tw.resolve();
      }
    }
  }

  // Lightweight cutscene mode toggle — avoids shadow-map refreshRate resets & mesh-hierarchy setEnabled churn!
  setCutsceneMode(active, { allowWeather = false } = {}) {
    this.inCutscene = active;
    this.cutsceneAllowsWeather = active && allowWeather;
    if (active) {
      this.keysPressed.clear();
      this.hoverMesh.setEnabled(false);
      if (this.camera) this.camera.detachControl();
      if (!allowWeather) {
        if (this.snowFine) { this.snowFine.updateSpeed = 0; this.snowFine.emitRate = 0; }
        if (this.snowHeavy) { this.snowHeavy.updateSpeed = 0; this.snowHeavy.emitRate = 0; }
        if (this.fogMeshLow) this.fogMeshLow.isVisible = false;
        if (this.fogMeshHigh) this.fogMeshHigh.isVisible = false;
        for (let i = 0; i < this.fogSprites.length; i++) {
          this.fogSprites[i].sprite.isVisible = false;
        }
      }
      // Toggle isVisible (cheap boolean, zero scene-graph invalidation!) instead of setEnabled() on 108 ring meshes
      for (const rec of this.unitNodes.values()) {
        if (rec.statusRing) rec.statusRing.isVisible = false;
        if (rec.pulseRing) rec.pulseRing.isVisible = false;
      }
    } else {
      // Defer DOM overlay projection by 2 frames so exit frame never stalls with overlay layout writes
      this._skipOverlayFrames = 2;
      if (this.camera) this.camera.attachControl(this.canvas, true, false, 2);
      if (this.snowFine) this.snowFine.updateSpeed = 0.01;
      if (this.snowHeavy) this.snowHeavy.updateSpeed = 0.01;
      if (this.fogMeshLow) this.fogMeshLow.isVisible = true;
      if (this.fogMeshHigh) this.fogMeshHigh.isVisible = true;
      for (let i = 0; i < this.fogSprites.length; i++) {
        this.fogSprites[i].sprite.isVisible = true;
      }
      for (const rec of this.unitNodes.values()) {
        if (rec.statusRing) rec.statusRing.isVisible = true;
        if (rec.pulseRing) rec.pulseRing.isVisible = true;
      }
    }
  }

  getPerfSnapshot() {
    const times = this._perfFrameTimes;
    const avgMs = times.length ? times.reduce((a, b) => a + b, 0) / times.length : 16.6;
    const maxMs = times.length ? Math.max(...times) : 16.6;
    return {
      avgFps: Math.round((1000 / Math.max(1, avgMs)) * 10) / 10,
      avgFrameMs: Math.round(avgMs * 10) / 10,
      maxFrameMs: Math.round(maxMs * 10) / 10,
      meshCount: this.scene.meshes.length,
      materialCount: this.scene.materials.length,
      activeTweens: this._activeTweens.length,
    };
  }

  resetPerfSnapshot() {
    this._perfFrameTimes = [];
    this._lastFrameTs = performance.now();
  }

  // Intricate dendritic 6-pointed snowflake crystal texture + real-world swirling/fluttering trajectory!
  createRealisticSnowSystem() {
    const dt = new BABYLON.DynamicTexture('flakeTex', 128, this.scene, false);
    const ctx = dt.getContext();
    ctx.clearRect(0, 0, 128, 128);

    // Subtle icy halo
    const grad = ctx.createRadialGradient(64, 64, 4, 64, 64, 54);
    grad.addColorStop(0, 'rgba(255,255,255,0.95)');
    grad.addColorStop(0.35, 'rgba(235,246,255,0.45)');
    grad.addColorStop(1, 'rgba(210,235,255,0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 128, 128);

    // Crisp 6-pointed dendritic snowflake crystal with feathered side branches
    ctx.strokeStyle = 'rgba(255,255,255,0.96)';
    ctx.lineCap = 'round';
    for (let i = 0; i < 6; i++) {
      const a = (i * Math.PI) / 3;
      const cos = Math.cos(a);
      const sin = Math.sin(a);
      // Primary crystal spine
      ctx.lineWidth = 3.2;
      ctx.beginPath();
      ctx.moveTo(64, 64);
      ctx.lineTo(64 + cos * 48, 64 + sin * 48);
      ctx.stroke();

      // Two pairs of angled dendritic side branches per arm
      ctx.lineWidth = 2.1;
      for (const [dist, len] of [[22, 14], [35, 11]]) {
        const bx = 64 + cos * dist;
        const by = 64 + sin * dist;
        for (const side of [-0.95, 0.95]) {
          ctx.beginPath();
          ctx.moveTo(bx, by);
          ctx.lineTo(bx + Math.cos(a + side) * len, by + Math.sin(a + side) * len);
          ctx.stroke();
        }
      }
    }
    // Hexagonal crystal core
    ctx.fillStyle = 'rgba(255,255,255,0.98)';
    ctx.beginPath();
    for (let i = 0; i < 6; i++) {
      const a = (i * Math.PI) / 3;
      const x = 64 + Math.cos(a) * 9;
      const y = 64 + Math.sin(a) * 9;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.closePath();
    ctx.fill();
    dt.update();

    // Real-world fluttering snow trajectory: each flake sways sinusoidally, catches swirling eddies & tumbles naturally!
    const attachFlutterPhysics = (ps, flutterAmp, baseFallSpeed) => {
      ps.updateFunction = (particles) => {
        if (this.inCutscene && !this.cutsceneAllowsWeather) return;
        const dtSec = this.scene.getAnimationRatio() * 0.0166;
        const now = performance.now() * 0.001;
        const globalGustX = Math.sin(now * 0.42) * 1.15 + Math.cos(now * 0.95) * 0.45;
        const globalGustZ = Math.cos(now * 0.35) * 0.65;

        for (let i = 0; i < particles.length; i++) {
          const p = particles[i];
          p.age += dtSec;
          if (p.age >= p.lifeTime || p.position.y < -0.5) {
            ps.recycleParticle(p);
            i--;
            continue;
          }
          if (p._phase === undefined) {
            p._phase = Math.random() * Math.PI * 2;
            p._freq = 1.4 + Math.random() * 1.8;
            p._sway = flutterAmp * (0.6 + Math.random() * 0.9);
            p._fall = baseFallSpeed * (0.72 + Math.random() * 0.56);
          }

          // Gentle sinusoidal leaf-like flutter + swirling vertical height eddy + crosswind gust
          const flutterX = Math.sin(now * p._freq + p._phase) * p._sway;
          const flutterZ = Math.cos(now * p._freq * 0.85 + p._phase * 1.3) * p._sway * 0.8;
          const eddy = Math.sin(p.position.y * 0.38 + now * 1.1 + p._phase) * 0.42;

          p.position.x += (globalGustX + flutterX + eddy) * dtSec;
          p.position.z += (globalGustZ + flutterZ) * dtSec;
          p.position.y -= (p._fall + Math.sin(now * p._freq + p._phase) * 0.18) * dtSec;
          p.angle += p.angularSpeed * dtSec;

          // Smooth fade in at spawn & fade out near snowpack
          const lifeRatio = p.age / p.lifeTime;
          const fadeIn = Math.min(1, lifeRatio * 8);
          const fadeOut = lifeRatio > 0.82 ? Math.max(0, (1 - lifeRatio) / 0.18) : 1;
          p.color.a = Math.min(0.95, fadeIn * fadeOut * 0.9);
        }
      };
    };

    // Layer 1: Fine drifting winter snow crystals (tuned particle count to prevent main-thread spikes)
    const snowFine = new BABYLON.ParticleSystem('snowFine', 750, this.scene);
    snowFine.particleTexture = dt;
    snowFine.emitter = new BABYLON.Vector3(0, 21, 0);
    snowFine.minEmitBox = new BABYLON.Vector3(-48, 0, -36);
    snowFine.maxEmitBox = new BABYLON.Vector3(48, 8, 36);
    snowFine.color1 = new BABYLON.Color4(0.98, 0.99, 1.0, 0.90);
    snowFine.color2 = new BABYLON.Color4(0.88, 0.94, 1.0, 0.65);
    snowFine.minSize = 0.11;
    snowFine.maxSize = 0.23;
    snowFine.minLifeTime = 6.0;
    snowFine.maxLifeTime = 10.5;
    snowFine.emitRate = 120;
    snowFine.minEmitPower = 0.05;
    snowFine.maxEmitPower = 0.15;
    snowFine.minAngularSpeed = -1.8;
    snowFine.maxAngularSpeed = 1.8;
    attachFlutterPhysics(snowFine, 1.15, 2.2);
    snowFine.start();

    // Layer 2: Larger slow-fluttering dendritic snowflakes
    const snowHeavy = new BABYLON.ParticleSystem('snowHeavy', 300, this.scene);
    snowHeavy.particleTexture = dt;
    snowHeavy.emitter = new BABYLON.Vector3(0, 17, 0);
    snowHeavy.minEmitBox = new BABYLON.Vector3(-44, 0, -32);
    snowHeavy.maxEmitBox = new BABYLON.Vector3(44, 5, 32);
    snowHeavy.color1 = new BABYLON.Color4(1.0, 1.0, 1.0, 0.96);
    snowHeavy.color2 = new BABYLON.Color4(0.93, 0.97, 1.0, 0.72);
    snowHeavy.minSize = 0.24;
    snowHeavy.maxSize = 0.38;
    snowHeavy.minLifeTime = 7.5;
    snowHeavy.maxLifeTime = 12.0;
    snowHeavy.emitRate = 45;
    snowHeavy.minEmitPower = 0.05;
    snowHeavy.maxEmitPower = 0.12;
    snowHeavy.minAngularSpeed = -2.4;
    snowHeavy.maxAngularSpeed = 2.4;
    attachFlutterPhysics(snowHeavy, 1.55, 1.45);
    snowHeavy.start();

    this.snowFine = snowFine;
    this.snowHeavy = snowHeavy;
  }

  applyWeather(weatherId) {
    this.weatherLerp.clearTarget = weatherId === WEATHER.CLEAR_DAY ? 1 : 0;
  }

  updateWeatherVisuals(dt) {
    const wl = this.weatherLerp;
    if (Math.abs(wl.current - wl.clearTarget) > 0.001) {
      wl.current += (wl.clearTarget - wl.current) * Math.min(1, dt * 1.4);
    } else {
      wl.current = wl.clearTarget;
    }
    const c = wl.current;

    // Smoothly transition sky, atmospheric haze, sun warmth & snow rate
    this.scene.clearColor.set(0.60 + 0.14 * c, 0.68 + 0.17 * c, 0.76 + 0.19 * c, 1.0);
    this.scene.fogColor.set(0.68 + 0.14 * c, 0.75 + 0.13 * c, 0.82 + 0.13 * c);
    this.scene.fogDensity = 0.0085 - 0.0058 * c;
    this.hemiLight.intensity = 0.64 + 0.16 * c;
    this.sunLight.intensity = 0.96 + 0.78 * c;
    this.sunLight.diffuse.set(0.95 + 0.05 * c, 0.96 - 0.02 * c, 1.0 - 0.15 * c);

    // Swirling winter gusts on snowfall (halved during weather-clearing cutscene to keep fillrate flat)
    const gust = Math.sin(performance.now() * 0.0007) * 0.9;
    const snowCutsceneMult = this.inCutscene ? 0.5 : 1.0;
    if (this.snowFine) {
      this.snowFine.emitRate = Math.round((125 - 115 * c) * snowCutsceneMult);
      this.snowFine.direction1.x = -1.8 + gust;
      this.snowFine.direction2.x = -0.3 + gust;
    }
    if (this.snowHeavy) {
      this.snowHeavy.emitRate = Math.round((45 - 42 * c) * snowCutsceneMult);
      this.snowHeavy.direction1.x = -1.0 + gust * 0.6;
    }

    // Animate low-hanging billowing valley fog layers + 3D billboard cloud banks (visible even when map is tilted flat!)
    this.fogDriftOffset += dt * 0.22;
    if (this.fogMeshLow && this.fogMeshHigh) {
      const windX = Math.sin(this.fogDriftOffset * 0.6) * 0.55;
      const windZ = Math.cos(this.fogDriftOffset * 0.45) * 0.45;
      this.fogMeshLow.position.x = windX;
      this.fogMeshLow.position.z = windZ;
      this.fogMeshHigh.position.x = -windX * 1.4;
      this.fogMeshHigh.position.z = windZ * 1.2;
      if (this.fogMeshHigh.material) this.fogMeshHigh.material.alpha = 0.52 - 0.32 * c;
      if (this.fogMeshLow.material) this.fogMeshLow.material.alpha = 0.78 - 0.24 * c;
    }

    // Gently bob & drift hovering 3D billboard fog clouds (higher above treetops & valleys!)
    if (this.fogSprites.length > 0) {
      const now = performance.now() * 0.00055;
      for (let i = 0; i < this.fogSprites.length; i++) {
        const rec = this.fogSprites[i];
        rec.sprite.position.x = rec.baseX + Math.sin(now + rec.phase) * 0.95;
        rec.sprite.position.z = rec.baseZ + Math.cos(now * 0.8 + rec.phase) * 0.72;
        rec.sprite.position.y = rec.baseY + Math.sin(now * 1.2 + rec.phase) * 0.18;
        const weatherFade = rec.isAmbient ? Math.max(0.0, 1 - c * 1.15) : (1 - c * 0.28);
        rec.sprite.color.a = rec.baseAlpha * weatherFade;
      }
    }

    // Smoothly scroll flowing river water ripples southward!
    if (this.waterTex) {
      this.waterTex.vOffset += dt * 0.09;
      this.waterTex.uOffset = Math.sin(performance.now() * 0.0004) * 0.04;
    }
  }

  bindInputs() {
    window.addEventListener('keydown', (e) => {
      if (this.inCutscene) return;
      if (e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT') return;
      const modalOpen = !document.getElementById('briefing-modal')?.classList.contains('hidden') ||
                        !document.getElementById('victory-modal')?.classList.contains('hidden');
      if (modalOpen) return;
      const k = e.key.toLowerCase();
      this.keysPressed.add(k);
      if (k === 'r') this.resetCamera();
    });
    window.addEventListener('keyup', (e) => {
      this.keysPressed.delete(e.key.toLowerCase());
    });

    let pointerDownPos = null;
    this.scene.onPointerObservable.add((pointerInfo) => {
      const evt = pointerInfo.event;
      if (pointerInfo.type === BABYLON.PointerEventTypes.POINTERDOWN && evt.button === 0) {
        pointerDownPos = { x: evt.clientX, y: evt.clientY };
      } else if (pointerInfo.type === BABYLON.PointerEventTypes.POINTERUP && evt.button === 0 && pointerDownPos) {
        const moved = Math.hypot(evt.clientX - pointerDownPos.x, evt.clientY - pointerDownPos.y);
        pointerDownPos = null;
        if (moved < 8) this.handleCanvasClick();
      } else if (pointerInfo.type === BABYLON.PointerEventTypes.POINTERMOVE) {
        this.handleCanvasHover();
      }
    });
  }

  worldToGrid(wx, wz) {
    if (!this.state) return null;
    const halfW = (this.state.width - 1) * TILE_SIZE * 0.5;
    const halfH = (this.state.height - 1) * TILE_SIZE * 0.5;
    const gx = Math.round((wx + halfW) / TILE_SIZE);
    const gy = Math.round((halfH - wz) / TILE_SIZE);
    if (!this.state.inBounds(gx, gy)) return null;
    return { x: gx, y: gy };
  }

  pickGridCoord() {
    const pick = this.scene.pick(
      this.scene.pointerX,
      this.scene.pointerY,
      (mesh) => mesh === this.terrainMesh || (mesh.metadata && mesh.metadata.unitId)
    );
    if (!pick || !pick.hit || !pick.pickedMesh) return null;
    if (pick.pickedMesh.metadata && pick.pickedMesh.metadata.unitId && this.state) {
      const u = this.state.getUnitById(pick.pickedMesh.metadata.unitId);
      if (u && u.hp > 0 && this.state.isUnitVisibleTo(u, this.state.playerFaction)) {
        return { x: u.x, y: u.y, unitId: u.id };
      }
    }
    if (pick.pickedPoint) {
      const g = this.worldToGrid(pick.pickedPoint.x, pick.pickedPoint.z);
      if (g) return { x: g.x, y: g.y, unitId: null };
    }
    return null;
  }

  handleCanvasClick() {
    if (this.inCutscene) return;
    const picked = this.pickGridCoord();
    if (picked && this.callbacks.onTileClick) {
      this.callbacks.onTileClick(picked.x, picked.y);
    }
  }

  handleCanvasHover() {
    if (this.inCutscene) return;
    const picked = this.pickGridCoord();
    if (!picked || !this.state) {
      this.hoverMesh.setEnabled(false);
      if (this.callbacks.onTileHover) this.callbacks.onTileHover(null);
      return;
    }
    const world = this.gridToWorld(picked.x, picked.y);
    const elev = this.sampleUnitHeight(world.x, world.z);
    this.hoverMesh.position.set(world.x, elev + 0.14, world.z);
    this.hoverMesh.setEnabled(true);
    if (this.callbacks.onTileHover) this.callbacks.onTileHover(picked);
  }

  // FIXED CAMERA PANNING: A moves LEFT, D moves RIGHT, W moves UP/FORWARD, S moves DOWN/BACK!
  updateCameraPan(dt) {
    const cam = this.camera;
    if (!cam) return;

    if (this.cameraTargetGoal) {
      cam.target = BABYLON.Vector3.Lerp(cam.target, this.cameraTargetGoal, Math.min(1, dt * 6));
      if (BABYLON.Vector3.Distance(cam.target, this.cameraTargetGoal) < 0.12) {
        this.cameraTargetGoal = null;
      }
    }

    const speed = cam.radius * 0.78 * dt;
    let dx = 0;
    let dz = 0;
    if (this.keysPressed.has('w') || this.keysPressed.has('arrowup')) dz += 1;
    if (this.keysPressed.has('s') || this.keysPressed.has('arrowdown')) dz -= 1;
    if (this.keysPressed.has('a') || this.keysPressed.has('arrowleft')) dx -= 1;
    if (this.keysPressed.has('d') || this.keysPressed.has('arrowright')) dx += 1;

    if (dx !== 0 || dz !== 0) {
      this.cameraTargetGoal = null;
      const forward = new BABYLON.Vector3(Math.cos(cam.alpha), 0, Math.sin(cam.alpha)).scale(-1);
      // Left-handed Babylon cross(Up, Forward) = (forward.z, 0, -forward.x) -> +X when looking +Z!
      const right = new BABYLON.Vector3(forward.z, 0, -forward.x);
      const move = forward.scale(dz).add(right.scale(dx)).normalize().scale(speed);
      cam.target.addInPlace(move);

      const maxX = ((this.state ? this.state.width : 36) * TILE_SIZE) * 0.52;
      const maxZ = ((this.state ? this.state.height : 24) * TILE_SIZE) * 0.52;
      cam.target.x = Math.max(-maxX, Math.min(maxX, cam.target.x));
      cam.target.z = Math.max(-maxZ, Math.min(maxZ, cam.target.z));
    }
  }

  resetCamera(faction = null) {
    this.cameraTargetGoal = null;
    if (faction === FACTIONS.GERMANY) {
      const w = this.gridToWorld(26, 11);
      this.camera.target = new BABYLON.Vector3(w.x, 0, w.z);
    } else if (faction === FACTIONS.ALLIES) {
      const w = this.gridToWorld(15, 11);
      this.camera.target = new BABYLON.Vector3(w.x, 0, w.z);
    } else {
      this.camera.target = new BABYLON.Vector3(0, 0, 0);
    }
    this.camera.alpha = -Math.PI / 2;
    this.camera.beta = 0.85;
    this.camera.radius = 44;
  }

  focusOnTile(gx, gy) {
    const w = this.gridToWorld(gx, gy);
    this.cameraTargetGoal = new BABYLON.Vector3(w.x, 0, w.z);
  }

  gridToWorld(gx, gy) {
    const halfW = ((this.state ? this.state.width : 36) - 1) * TILE_SIZE * 0.5;
    const halfH = ((this.state ? this.state.height : 24) - 1) * TILE_SIZE * 0.5;
    return {
      x: gx * TILE_SIZE - halfW,
      z: halfH - gy * TILE_SIZE,
    };
  }

  sampleTerrainHeight(wx, wz) {
    if (!this.state) return 0.15;
    const halfW = (this.state.width - 1) * TILE_SIZE * 0.5;
    const halfH = (this.state.height - 1) * TILE_SIZE * 0.5;
    const fx = Math.max(0, Math.min(this.state.width - 1.001, (wx + halfW) / TILE_SIZE));
    const fy = Math.max(0, Math.min(this.state.height - 1.001, (halfH - wz) / TILE_SIZE));
    const x0 = Math.floor(fx);
    const y0 = Math.floor(fy);
    const x1 = Math.min(this.state.width - 1, x0 + 1);
    const y1 = Math.min(this.state.height - 1, y0 + 1);
    const tx = fx - x0;
    const ty = fy - y0;

    const getH = (gx, gy) => {
      const t = this.state.getTile(gx, gy);
      if (!t) return 0.15;
      switch (t.terrain) {
        case TERRAIN.MOUNTAIN: return 1.15;
        case TERRAIN.FOREST: {
          // Organic foothill swell if bordering a mountain!
          let boost = 0;
          for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
            const nt = this.state.getTile(gx + dx, gy + dy);
            if (nt && nt.terrain === TERRAIN.MOUNTAIN) boost = Math.max(boost, 0.24);
          }
          return 0.28 + boost;
        }
        case TERRAIN.PLAINS: {
          let boost = 0;
          for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
            const nt = this.state.getTile(gx + dx, gy + dy);
            if (nt && nt.terrain === TERRAIN.MOUNTAIN) boost = Math.max(boost, 0.22);
          }
          return 0.16 + boost;
        }
        case TERRAIN.ROAD: return 0.09;
        // Keep riverbed recessed below waterPlane (-0.11) under ALL bridges so icy water flows cleanly under arches & pontoons!
        case TERRAIN.RIVER:
        case TERRAIN.BRIDGE:
        case TERRAIN.FOOTBRIDGE:
        case TERRAIN.PONTOON:
          return -0.26;
        case TERRAIN.TOWN: return 0.16;
        case TERRAIN.DEPOT: return 0.16;
        default: return 0.16;
      }
    };

    const h00 = getH(x0, y0);
    const h10 = getH(x1, y0);
    const h01 = getH(x0, y1);
    const h11 = getH(x1, y1);

    const sx = tx * tx * (3 - 2 * tx);
    const sz = ty * ty * (3 - 2 * ty);
    const top = h00 + (h10 - h00) * sx;
    const bot = h01 + (h11 - h01) * sx;
    let h = top + (bot - top) * sz;
    h += Math.sin(wx * 0.31 + wz * 0.21) * 0.035 + Math.cos(wx * 0.18 - wz * 0.37) * 0.025;
    return h;
  }

  // Surface elevation for units, highlights & hover reticle (steps onto bridge decks & mountain saddles cleanly!)
  sampleUnitHeight(wx, wz) {
    const g = this.worldToGrid(wx, wz);
    if (g && this.state) {
      const t = this.state.getTile(g.x, g.y);
      if (t) {
        if (t.terrain === TERRAIN.BRIDGE) return 0.30;
        if (t.terrain === TERRAIN.FOOTBRIDGE) return 0.20;
        if (t.terrain === TERRAIN.PONTOON) return 0.18;
        if (t.terrain === TERRAIN.MOUNTAIN) return this.sampleTerrainHeight(wx, wz) + 0.56;
      }
    }
    return this.sampleTerrainHeight(wx, wz);
  }

  clearBoard() {
    if (this.terrainMat) {
      if (this.terrainMat.diffuseTexture) this.terrainMat.diffuseTexture.dispose();
      if (this.terrainMat.bumpTexture) this.terrainMat.bumpTexture.dispose();
      this.terrainMat.dispose();
      this.terrainMat = null;
    }
    if (this.waterMat) {
      if (this.waterMat.bumpTexture) this.waterMat.bumpTexture.dispose();
      this.waterMat.dispose();
      this.waterMat = null;
    }
    if (this.waterTex) {
      this.waterTex.dispose();
      this.waterTex = null;
    }
    if (this.fogMeshLow && this.fogMeshLow.material) this.fogMeshLow.material.dispose();
    if (this.fogMeshHigh && this.fogMeshHigh.material) this.fogMeshHigh.material.dispose();
    if (this.fogTexture) {
      this.fogTexture.dispose();
      this.fogTexture = null;
    }
    if (this.boardRoot) this.boardRoot.dispose();
    // Keep fogSpriteManager & pooled sprites alive across board rebuilds — just hide them!
    if (this._fogSpritePool) {
      for (let i = 0; i < this._fogSpritePool.length; i++) {
        this._fogSpritePool[i].isVisible = false;
      }
    }
    this.fogSprites = [];
    this.bridgeMeshes.clear();
    this.blownPierMeshes.clear();
    this.pontoonJobMeshes.clear();
    this.tileFlags.clear();
    this.highlightMeshes.clear();
    this.clearOrderLines();
    this.treadMarks.forEach((t) => t.mesh.dispose());
    this.treadMarks = [];
    // Recycle pooled smoke puffs & wrecks instead of disposing them
    this.smokePuffs.forEach((p) => { p.mesh.setEnabled(false); p.active = false; });
    this.smokePuffs = [];
    this.wrecks.forEach((w) => { w.setEnabled(false); });
    this.wrecks = [];
    this._fogSig = '';
    this.floatingTexts.forEach((ft) => ft.el.remove());
    this.floatingTexts = [];
    this.unitNodes.forEach((n) => {
      if (n.root) n.root.dispose();
      if (n.labelEl) n.labelEl.remove();
    });
    this.unitNodes.clear();
    this.landmarkLabels.forEach((l) => l.el.remove());
    this.landmarkLabels.clear();
    this.overlayContainer.innerHTML = '';
  }

  buildFromState(state) {
    this.state = state;
    this.clearBoard();
    this.applyWeather(state.weather);

    const scene = this.scene;
    this.boardRoot = new BABYLON.TransformNode('boardRoot', scene);

    const mapW = state.width * TILE_SIZE;
    const mapH = state.height * TILE_SIZE;

    // ===== 1) CONTINUOUS SCULPTED HEIGHTMAP TERRAIN =====
    const terrain = BABYLON.MeshBuilder.CreateGround(
      'ardennesTerrain',
      { width: mapW, height: mapH, subdivisionsX: 144, subdivisionsY: 96, updatable: true },
      scene
    );
    this.terrainMesh = terrain;
    this.updateTerrainElevation();
    terrain.receiveShadows = true;
    terrain.parent = this.boardRoot;

    this.terrainMat = new BABYLON.StandardMaterial('terrainMat', scene);
    this.terrainMat.specularColor = new BABYLON.Color3(0.28, 0.32, 0.38);
    this.terrainMat.specularPower = 34;
    this.terrainMat.bumpTexture = this.createSnowNoiseBumpTexture();
    this.terrainMat.bumpTexture.level = 0.42;
    terrain.material = this.terrainMat;
    this.repaintTerrainTexture();

    // ===== 2) REALISTIC FLOWING ICY WINTER WATER PLANE =====
    const waterPlane = BABYLON.MeshBuilder.CreateGround('riverWater', { width: mapW, height: mapH }, scene);
    waterPlane.position.y = -0.11;
    const waterTex = this.createFlowingWaterTexture();
    this.waterTex = waterTex;
    const waterMat = new BABYLON.StandardMaterial('waterMat', scene);
    waterMat.diffuseTexture = waterTex;
    waterMat.bumpTexture = this.createSnowNoiseBumpTexture();
    waterMat.bumpTexture.level = 0.28;
    waterMat.bumpTexture.uScale = 22;
    waterMat.bumpTexture.vScale = 18;
    waterMat.diffuseColor = new BABYLON.Color3(0.45, 0.64, 0.78);
    waterMat.specularColor = new BABYLON.Color3(0.85, 0.93, 1.0);
    waterMat.specularPower = 96;
    waterMat.alpha = 0.90;
    waterPlane.material = waterMat;
    waterPlane.receiveShadows = true;
    waterPlane.isPickable = false;
    waterPlane.parent = this.boardRoot;
    this.waterMat = waterMat;

    // ===== 3) HIGHER RISING LOW-HANGING VOLUMETRIC WINTER FOG LAYERS =====
    const fogTex = new BABYLON.DynamicTexture('fogTex', { width: state.width * 8, height: state.height * 8 }, scene, true);
    fogTex.hasAlpha = true;
    this.fogTexture = fogTex;

    const createMistLayer = (name, yOffset, alpha) => {
      const mesh = BABYLON.MeshBuilder.CreateGround(
        name,
        { width: mapW * 1.02, height: mapH * 1.02, subdivisionsX: 54, subdivisionsY: 36, updatable: true },
        scene
      );
      const pos = mesh.getVerticesData(BABYLON.VertexBuffer.PositionKind);
      for (let i = 0; i < pos.length; i += 3) {
        pos[i + 1] = this.sampleTerrainHeight(pos[i], pos[i + 2]) + yOffset + Math.sin(pos[i] * 0.25 + pos[i + 2] * 0.2) * 0.18;
      }
      mesh.updateVerticesData(BABYLON.VertexBuffer.PositionKind, pos);
      const mat = new BABYLON.StandardMaterial(`${name}_mat`, scene);
      mat.diffuseTexture = fogTex;
      mat.opacityTexture = fogTex;
      mat.emissiveColor = new BABYLON.Color3(0.78, 0.84, 0.90);
      mat.diffuseColor = new BABYLON.Color3(0.86, 0.91, 0.96);
      mat.disableLighting = true;
      mat.backFaceCulling = false;
      mat.alpha = alpha;
      mesh.material = mat;
      mesh.isPickable = false;
      mesh.parent = this.boardRoot;
      return mesh;
    };

    this.fogMeshLow = createMistLayer('fogMistLow', 0.78, 0.76);
    this.fogMeshHigh = createMistLayer('fogMistHigh', 1.85, 0.52);

    // Shared detailed environment materials
    this.sharedMats = {
      trunk: this.makeMat('trunkMat', 0.28, 0.18, 0.11),
      pine: this.makeMat('pineMat', 0.09, 0.25, 0.15),
      pineDark: this.makeMat('pineDarkMat', 0.06, 0.19, 0.12),
      snow: this.makeMat('snowCapMat', 0.92, 0.95, 0.99),
      rock: this.makeMat('rockMat', 0.43, 0.39, 0.36),
      stoneBridge: this.makeMat('stoneBrMat', 0.46, 0.43, 0.39),
      ironTruss: this.makeMat('ironTrussMat', 0.22, 0.24, 0.26),
      pontoonWood: this.makeMat('pontWoodMat', 0.56, 0.42, 0.25),
      pontoonFloat: this.makeMat('pontFloatMat', 0.28, 0.34, 0.24),
      wall: this.makeMat('wallMat', 0.80, 0.76, 0.69),
      timber: this.makeMat('timberMat', 0.32, 0.21, 0.13),
      roof: this.makeMat('roofMat', 0.46, 0.22, 0.19),
      slateRoof: this.makeMat('slateRoofMat', 0.24, 0.28, 0.34),
      windowGlow: this.makeEmissiveMat('winGlowMat', 0.98, 0.76, 0.34),
      concrete: this.makeMat('concMat', 0.54, 0.55, 0.56),
      fuelTank: this.makeMat('fuelTankMat', 0.82, 0.60, 0.18, 0.45),
      fuelRed: this.makeMat('fuelRedMat', 0.74, 0.20, 0.16),
      sandbag: this.makeMat('sandbagMat', 0.64, 0.57, 0.44),
    };

    const makeHlMat = (name, r, g, b, alpha) => {
      const m = new BABYLON.StandardMaterial(name, scene);
      m.emissiveColor = new BABYLON.Color3(r, g, b);
      m.diffuseColor = new BABYLON.Color3(r, g, b);
      m.disableLighting = true;
      m.backFaceCulling = false;
      m.alpha = alpha;
      return m;
    };
    this.highlightMats = {
      selected: makeHlMat('hlMatSelected', 1.0, 0.82, 0.14, 0.65),
      move: makeHlMat('hlMatMove', 0.12, 0.68, 1.0, 0.52),
      vacate: makeHlMat('hlMatVacate', 0.35, 0.92, 0.82, 0.58),
      setup: makeHlMat('hlMatSetup', 0.14, 0.88, 0.64, 0.52),
      attack: makeHlMat('hlMatAttack', 1.0, 0.18, 0.18, 0.66),
      airstrike: makeHlMat('hlMatAir', 1.0, 0.52, 0.12, 0.72),
    };

    // ===== 4) TILE HIGHLIGHTS & 3D LANDSCAPE PROPS =====
    this._forestInstances = { trees: [], rocks: [] };
    for (let y = 0; y < state.height; y++) {
      for (let x = 0; x < state.width; x++) {
        const tile = state.getTile(x, y);
        const world = this.gridToWorld(x, y);
        const elev = this.sampleTerrainHeight(world.x, world.z);

        const hl = BABYLON.MeshBuilder.CreateGround(`hl_${x}_${y}`, { width: TILE_SIZE * 0.90, height: TILE_SIZE * 0.90 }, scene);
        hl.position.set(world.x, this.sampleUnitHeight(world.x, world.z) + 0.12, world.z);
        hl.parent = this.boardRoot;
        hl.isPickable = false;
        hl.setEnabled(false);
        this.highlightMeshes.set(`${x},${y}`, hl);

        const seed = (x * 73 + y * 137) % 100;
        if (tile.terrain === TERRAIN.FOREST) {
          this.addForestProps(world, seed);
        } else if (tile.terrain === TERRAIN.MOUNTAIN) {
          this.addMountainProps(world, elev, seed);
        } else if (tile.terrain === TERRAIN.RIVER) {
          this.addRiverIceFloes(world, seed);
        } else if (tile.terrain === TERRAIN.BRIDGE) {
          this.addBridgeMesh(x, y, TERRAIN.BRIDGE, tile.bridgeStyle || 'stone_arch');
        } else if (tile.terrain === TERRAIN.FOOTBRIDGE) {
          this.addBridgeMesh(x, y, TERRAIN.FOOTBRIDGE, 'footbridge');
        } else if (tile.terrain === TERRAIN.PONTOON) {
          this.addBridgeMesh(x, y, TERRAIN.PONTOON, 'pontoon');
        }

        if (tile.terrain === TERRAIN.TOWN || tile.terrain === TERRAIN.DEPOT || tile.landmark) {
          const flagMat = this.addLandmarkProps(tile, world, elev);
          if (flagMat) this.tileFlags.set(`${x},${y}`, flagMat);
          if (tile.landmark) this.createLandmarkLabel(tile, world, elev);
        }
      }
    }

    // Build all ~1,000 snow-capped Ardennes pine trees & woodland rocks as 6 GPU Thin-Instanced meshes (6 draw calls total!)
    this.buildInstancedForestProps(this._forestInstances);
    this._forestInstances = null;

    // ===== 5) BUILD ALL 3D UNITS =====
    for (const u of state.getLivingUnits()) {
      this.createUnitMesh(u);
    }

    this.refreshFogOfWar();
    this.refreshAllUnits();
    this.resetCamera(state.playerFaction);
  }

  makeMat(name, r, g, b, spec = 0.12) {
    const m = new BABYLON.StandardMaterial(name, this.scene);
    m.diffuseColor = new BABYLON.Color3(r, g, b);
    m.specularColor = new BABYLON.Color3(spec, spec, spec);
    return m;
  }

  setupFilmicPipeline() {
    try {
      const pipeline = new BABYLON.DefaultRenderingPipeline('ueFilmicPipeline', true, this.scene, [this.camera]);
      // Use FXAA without 4x MSAA on the HDR pipeline — avoids 4x GPU fillrate spikes during camera sweeps
      pipeline.samples = 1;
      pipeline.fxaaEnabled = true;

      // ACES Filmic Tone Mapping & Color Grading (Band of Brothers winter look!)
      pipeline.imageProcessingEnabled = true;
      pipeline.imageProcessing.toneMappingEnabled = true;
      pipeline.imageProcessing.toneMappingType = BABYLON.ImageProcessingConfiguration.TONEMAPPING_ACES;
      pipeline.imageProcessing.exposure = 1.08;
      pipeline.imageProcessing.contrast = 1.16;

      // Subtle cinematic vignette
      pipeline.imageProcessing.vignetteEnabled = true;
      pipeline.imageProcessing.vignetteWeight = 1.45;
      pipeline.imageProcessing.vignetteStretch = 0.45;
      pipeline.imageProcessing.vignetteColor = new BABYLON.Color4(0.03, 0.05, 0.09, 0);

      // Crisp Unreal-style Bloom (makes muzzle flashes, HVAR rockets, explosions & cottage windows pop!)
      pipeline.bloomEnabled = true;
      pipeline.bloomThreshold = 0.78;
      pipeline.bloomWeight = 0.42;
      pipeline.bloomKernel = 48;
      pipeline.bloomScale = 0.5;

      // Edge sharpening for crisp tank & landscape clarity
      pipeline.sharpenEnabled = true;
      pipeline.sharpen.edgeAmount = 0.22;
      pipeline.sharpen.colorAmount = 1.0;

      this.pipeline = pipeline;
    } catch (e) {
      // Fallback gracefully if WebGL driver lacks HDR float textures
      this.pipeline = null;
    }
  }

  setCinematicGrading(active) {
    if (!this.pipeline) return;
    // Only adjust lightweight uniform parameters — never toggle pipeline stages (e.g. chromaticAberrationEnabled)
    // mid-cutscene, which triggers a full WebGL shader recompile and causes severe choppiness/stalls.
    this.pipeline.imageProcessing.vignetteWeight = active ? 2.35 : 1.45;
    this.pipeline.imageProcessing.contrast = active ? 1.23 : 1.16;
    this.pipeline.bloomWeight = active ? 0.56 : 0.42;
  }

  createWinterSkyDome() {
    const sky = BABYLON.MeshBuilder.CreateSphere('winterSkyDome', { diameter: 240, segments: 24, sideOrientation: BABYLON.Mesh.BACKSIDE }, this.scene);
    const dt = new BABYLON.DynamicTexture('skyGradTex', { width: 64, height: 256 }, this.scene, false);
    const ctx = dt.getContext();
    const grad = ctx.createLinearGradient(0, 0, 0, 256);
    grad.addColorStop(0.0, '#445d78');   // Cold steel-blue winter zenith
    grad.addColorStop(0.45, '#7a94ad');  // Mid-altitude overcast winter sky
    grad.addColorStop(0.68, '#b6c7d8');  // Misty silver-blue horizon haze
    grad.addColorStop(0.85, '#c9d2da');  // Subtle warm frost horizon glow
    grad.addColorStop(1.0, '#5a6b7c');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 64, 256);
    dt.update();

    const mat = new BABYLON.StandardMaterial('skyDomeMat', this.scene);
    mat.emissiveTexture = dt;
    mat.disableLighting = true;
    mat.fogEnabled = false;
    sky.material = mat;
    sky.isPickable = false;
    sky.infiniteDistance = true;
    this.skyDome = sky;
  }

  createFlowingWaterTexture() {
    const dt = new BABYLON.DynamicTexture('waterFlowTex', 256, this.scene, true);
    const ctx = dt.getContext();
    ctx.fillStyle = '#1d4464';
    ctx.fillRect(0, 0, 256, 256);
    // Layered dark current streaks & icy silver water ripples
    for (let i = 0; i < 420; i++) {
      const x = Math.random() * 256;
      const y = Math.random() * 256;
      const w = 3 + Math.random() * 10;
      const h = 14 + Math.random() * 44;
      const light = Math.random() > 0.45;
      ctx.fillStyle = light ? 'rgba(155, 205, 235, 0.16)' : 'rgba(10, 26, 44, 0.22)';
      ctx.fillRect(x, y, w, h);
    }
    dt.uScale = 18;
    dt.vScale = 14;
    dt.update();
    return dt;
  }

  createSnowNoiseBumpTexture() {
    const dt = new BABYLON.DynamicTexture('snowBump', 256, this.scene, true);
    const ctx = dt.getContext();
    ctx.fillStyle = '#8080ff';
    ctx.fillRect(0, 0, 256, 256);
    for (let i = 0; i < 4200; i++) {
      const x = Math.random() * 256;
      const y = Math.random() * 256;
      const r = 110 + Math.floor(Math.random() * 36);
      const g = 110 + Math.floor(Math.random() * 36);
      ctx.fillStyle = `rgb(${r},${g},245)`;
      ctx.fillRect(x, y, 2 + Math.random() * 4, 2 + Math.random() * 3);
    }
    dt.uScale = 14;
    dt.vScale = 10;
    dt.update();
    return dt;
  }

  makeEmissiveMat(name, r, g, b) {
    const m = new BABYLON.StandardMaterial(name, this.scene);
    m.emissiveColor = new BABYLON.Color3(r, g, b);
    m.diffuseColor = new BABYLON.Color3(r, g, b);
    m.disableLighting = true;
    return m;
  }

  updateTerrainElevation() {
    if (!this.terrainMesh) return;
    const positions = this.terrainMesh.getVerticesData(BABYLON.VertexBuffer.PositionKind);
    for (let i = 0; i < positions.length; i += 3) {
      positions[i + 1] = this.sampleTerrainHeight(positions[i], positions[i + 2]);
    }
    this.terrainMesh.updateVerticesData(BABYLON.VertexBuffer.PositionKind, positions);
    this.terrainMesh.createNormals(true);
  }

  repaintTerrainTexture() {
    if (!this.state || !this.terrainMat) return;
    if (this.terrainMat.diffuseTexture) this.terrainMat.diffuseTexture.dispose();
    this.terrainMat.diffuseTexture = this.paintTerrainTexture(this.state, 1536, 1024);
  }

  // Fast localized canvas patch when a bridge is blown (avoids allocating a new 1536x1024 texture & 9,500 noise rects!)
  patchBlownBridgeTerrain(gx, gy) {
    if (!this.state || !this.terrainMat || !this.terrainMat.diffuseTexture) return;
    const dt = this.terrainMat.diffuseTexture;
    const size = dt.getSize();
    const ctx = dt.getContext();
    const cellW = size.width / this.state.width;
    const cellH = size.height / this.state.height;
    const cx = (gx + 0.5) * cellW;
    const cy = (gy + 0.5) * cellH;

    // Overpaint the severed crossing cleanly as icy river water on the existing DynamicTexture
    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, Math.max(cellW, cellH) * 0.44, 0, Math.PI * 2);
    ctx.fillStyle = '#173652';
    ctx.fill();
    ctx.beginPath();
    ctx.arc(cx, cy, Math.max(cellW, cellH) * 0.22, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(56, 108, 148, 0.45)';
    ctx.fill();
    ctx.restore();
    dt.update();
  }

  // Realistic procedural European winter terrain texture (macadam muddy roads with wheel ruts, snowy banks, icy river edges)
  paintTerrainTexture(state, tw, th) {
    const dt = new BABYLON.DynamicTexture('terrainTex', { width: tw, height: th }, this.scene, true);
    const ctx = dt.getContext();
    const cellW = tw / state.width;
    const cellH = th / state.height;

    // Base winter snow ground
    ctx.fillStyle = '#cad8e4';
    ctx.fillRect(0, 0, tw, th);

    // 1) Soft terrain biome fills
    for (let y = 0; y < state.height; y++) {
      for (let x = 0; x < state.width; x++) {
        const t = state.getTile(x, y);
        const cx = (x + 0.5) * cellW;
        const cy = (y + 0.5) * cellH;
        const r = Math.max(cellW, cellH) * 0.88;

        let inner = '#cddae6';
        let outer = 'rgba(205,218,230,0)';
        if (t.terrain === TERRAIN.FOREST) {
          inner = 'rgba(29, 60, 40, 0.94)';
          outer = 'rgba(29, 60, 40, 0)';
        } else if (t.terrain === TERRAIN.MOUNTAIN) {
          // Soft wide snow-dusted scree foothill blend (no hard brown square edge!)
          const mr = Math.max(cellW, cellH) * 1.48;
          const mGrad = ctx.createRadialGradient(cx, cy, mr * 0.18, cx, cy, mr);
          mGrad.addColorStop(0, 'rgba(130, 126, 122, 0.78)');
          mGrad.addColorStop(0.52, 'rgba(168, 174, 180, 0.45)');
          mGrad.addColorStop(1, 'rgba(202, 216, 228, 0)');
          ctx.fillStyle = mGrad;
          ctx.fillRect(cx - mr, cy - mr, mr * 2, mr * 2);
          continue;
        } else if (t.terrain === TERRAIN.RIVER || t.terrain === TERRAIN.BRIDGE || t.terrain === TERRAIN.FOOTBRIDGE || t.terrain === TERRAIN.PONTOON) {
          // Rivers AND all river bridges paint the icy river channel underneath!
          inner = 'rgba(26, 78, 132, 0.98)';
          outer = 'rgba(54, 112, 168, 0)';
        } else if (t.terrain === TERRAIN.TOWN) {
          inner = 'rgba(146, 132, 116, 0.92)';
          outer = 'rgba(146, 132, 116, 0)';
        } else if (t.terrain === TERRAIN.DEPOT) {
          inner = 'rgba(154, 126, 72, 0.90)';
          outer = 'rgba(154, 126, 72, 0)';
        }
        const grad = ctx.createRadialGradient(cx, cy, r * 0.25, cx, cy, r);
        grad.addColorStop(0, inner);
        grad.addColorStop(1, outer);
        ctx.fillStyle = grad;
        ctx.fillRect(cx - r, cy - r, r * 2, r * 2);
      }
    }

    // 2) Realistic multi-layered river channel (snow bank -> wet dark rocky bank -> deep slate-teal riverbed!)
    const isWaterTile = (gx, gy) => {
      const t = state.getTile(gx, gy);
      return t && (t.terrain === TERRAIN.RIVER || t.terrain === TERRAIN.BRIDGE || t.terrain === TERRAIN.FOOTBRIDGE || t.terrain === TERRAIN.PONTOON);
    };
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    const drawRiverRibbon = (width, color) => {
      ctx.strokeStyle = color;
      ctx.lineWidth = width;
      ctx.beginPath();
      for (let y = 0; y < state.height; y++) {
        for (let x = 0; x < state.width; x++) {
          if (!isWaterTile(x, y)) continue;
          const cx = (x + 0.5) * cellW;
          const cy = (y + 0.5) * cellH;
          if (isWaterTile(x + 1, y)) { ctx.moveTo(cx, cy); ctx.lineTo((x + 1.5) * cellW, cy); }
          if (isWaterTile(x, y + 1)) { ctx.moveTo(cx, cy); ctx.lineTo(cx, (y + 1.5) * cellH); }
        }
      }
      ctx.stroke();
    };
    drawRiverRibbon(cellW * 0.96, 'rgba(216, 228, 238, 0.72)'); // Frosted snow-bank ridge
    drawRiverRibbon(cellW * 0.76, 'rgba(64, 58, 52, 0.85)');    // Dark wet rocky/muddy shoreline bank
    drawRiverRibbon(cellW * 0.58, '#173652');                     // Deep icy slate-blue river bed
    drawRiverRibbon(cellW * 0.28, 'rgba(56, 108, 148, 0.45)');    // Subtle mid-stream current sheen

    // 3) Organic winter ground noise & snow drifts (cached ONCE on an offscreen canvas — zero 9,500 fillRects on repaints!)
    if (!this._snowNoiseCanvas || this._snowNoiseCanvas.width !== tw || this._snowNoiseCanvas.height !== th) {
      const nc = document.createElement('canvas');
      nc.width = tw;
      nc.height = th;
      const nctx = nc.getContext('2d');
      for (let i = 0; i < 9500; i++) {
        const gx = Math.random() * tw;
        const gy = Math.random() * th;
        const light = Math.random() > 0.48;
        nctx.fillStyle = light ? 'rgba(255,255,255,0.09)' : 'rgba(22,32,42,0.06)';
        nctx.fillRect(gx, gy, 3 + Math.random() * 6, 2 + Math.random() * 4);
      }
      this._snowNoiseCanvas = nc;
    }
    ctx.drawImage(this._snowNoiseCanvas, 0, 0);

    // 4) Realistic European Winter Roads (snow-banked shoulders, muddy gravel bed, dark twin wheel-rut tracks!)
    const isRoadSurface = (gx, gy) => {
      const t = state.getTile(gx, gy);
      return t && (t.terrain === TERRAIN.ROAD || t.terrain === TERRAIN.BRIDGE || t.terrain === TERRAIN.PONTOON || t.terrain === TERRAIN.TOWN || t.terrain === TERRAIN.DEPOT);
    };
    const drawRoadSegments = (width, color, offset = 0) => {
      ctx.strokeStyle = color;
      ctx.lineWidth = width;
      ctx.beginPath();
      for (let y = 0; y < state.height; y++) {
        for (let x = 0; x < state.width; x++) {
          if (!isRoadSurface(x, y)) continue;
          const tHere = state.getTile(x, y);
          // Do not paint road texture directly over open water (the 3D bridge deck handles crossings!)
          const cx = (x + 0.5) * cellW;
          const cy = (y + 0.5) * cellH;
          if (isRoadSurface(x + 1, y)) {
            const tNext = state.getTile(x + 1, y);
            if (!(tHere.terrain === TERRAIN.RIVER || tNext.terrain === TERRAIN.RIVER)) {
              ctx.moveTo(cx, cy + offset);
              ctx.lineTo((x + 1.5) * cellW, cy + offset);
            }
          }
          if (isRoadSurface(x, y + 1)) {
            const tNext = state.getTile(x, y + 1);
            if (!(tHere.terrain === TERRAIN.RIVER || tNext.terrain === TERRAIN.RIVER)) {
              ctx.moveTo(cx + offset, cy);
              ctx.lineTo(cx + offset, (y + 1.5) * cellH);
            }
          }
        }
      }
      ctx.stroke();
    };
    // Snow-plowed shoulder bank -> muddy dark verge -> worn macadam/cobble road -> twin armored track ruts!
    drawRoadSegments(cellW * 0.56, 'rgba(232, 240, 248, 0.55)');
    drawRoadSegments(cellW * 0.42, '#433c36');
    drawRoadSegments(cellW * 0.30, '#5a5b5e');
    drawRoadSegments(cellW * 0.06, '#33312f', -cellW * 0.08);
    drawRoadSegments(cellW * 0.06, '#33312f', cellW * 0.08);
    drawRoadSegments(cellW * 0.06, 'rgba(186, 194, 200, 0.35)', 0); // Thin slush strip in center!

    // 5) Subtle tactical grid lines
    ctx.strokeStyle = 'rgba(20, 32, 48, 0.11)';
    ctx.lineWidth = 1;
    for (let x = 0; x <= state.width; x++) {
      ctx.beginPath(); ctx.moveTo(x * cellW, 0); ctx.lineTo(x * cellW, th); ctx.stroke();
    }
    for (let y = 0; y <= state.height; y++) {
      ctx.beginPath(); ctx.moveTo(0, y * cellH); ctx.lineTo(tw, y * cellH); ctx.stroke();
    }

    dt.update();
    return dt;
  }

  createFogCloudDataUrl() {
    const c = document.createElement('canvas');
    c.width = 128;
    c.height = 128;
    const ctx = c.getContext('2d');
    ctx.clearRect(0, 0, 128, 128);
    // Multi-lobed soft hovering winter mist bank
    const puffs = [
      [64, 68, 46, 0.55],
      [42, 72, 34, 0.45],
      [88, 70, 36, 0.45],
      [56, 54, 34, 0.42],
      [76, 58, 30, 0.38],
    ];
    for (const [px, py, r, a] of puffs) {
      const g = ctx.createRadialGradient(px, py, 2, px, py, r);
      g.addColorStop(0, `rgba(226, 236, 246, ${a})`);
      g.addColorStop(0.55, `rgba(208, 222, 236, ${a * 0.52})`);
      g.addColorStop(1, 'rgba(195, 212, 228, 0)');
      ctx.fillStyle = g;
      ctx.fillRect(px - r, py - r, r * 2, r * 2);
    }
    return c.toDataURL('image/png');
  }

  // Pre-allocate SpriteManager + fixed pool of 510 fog sprites ONCE (never dispose/recreate in refreshFogOfWar!)
  initFogSpritePool() {
    if (this.fogSpriteManager && this._fogSpritePool) return;
    if (!this.fogCloudUrl) this.fogCloudUrl = this.createFogCloudDataUrl();
    this.fogSpriteManager = new BABYLON.SpriteManager('fogCloudMgr', this.fogCloudUrl, 520, { width: 128, height: 128 }, this.scene);
    this.fogSpriteManager.isPickable = false;
    this._fogSpritePool = [];
    for (let i = 0; i < 510; i++) {
      const sp = new BABYLON.Sprite(`fg_pool_${i}`, this.fogSpriteManager);
      sp.isVisible = false;
      sp.color = new BABYLON.Color4(0.88, 0.93, 0.98, 0);
      this._fogSpritePool.push(sp);
    }
  }

  // Low-hanging misty cloud Fog of War + 3D Hovering Billboard Mist Banks (updates pooled sprites in place!)
  refreshFogOfWar() {
    if (!this.fogTexture || !this.state) return;
    this.initFogSpritePool();

    const sig = `${this.state.visibleTiles.size}:${this.state.exploredTiles.size}:${this.state.playerFaction}:${Array.from(this.state.visibleTiles).slice(0, 8).join('|')}`;
    if (sig === this._fogSig && this.fogSprites.length > 0) return;
    this._fogSig = sig;

    const w = this.fogTexture.getSize().width;
    const h = this.fogTexture.getSize().height;
    const ctx = this.fogTexture.getContext();
    ctx.clearRect(0, 0, w, h);

    const cw = w / this.state.width;
    const ch = h / this.state.height;
    const pool = this._fogSpritePool;
    const showSprites = !this.inCutscene || this.cutsceneAllowsWeather;
    let spriteIdx = 0;
    this.fogSprites = [];

    for (let y = 0; y < this.state.height; y++) {
      for (let x = 0; x < this.state.width; x++) {
        const key = `${x},${y}`;
        const isVis = this.state.visibleTiles.has(key);
        const isExp = this.state.exploredTiles.has(key);

        if (!isVis) {
          const cx = (x + 0.5) * cw;
          const cy = (y + 0.5) * ch;
          const rad = Math.max(cw, ch) * 1.18;
          const grad = ctx.createRadialGradient(cx, cy, rad * 0.15, cx, cy, rad);
          if (isExp) {
            grad.addColorStop(0, 'rgba(206, 218, 232, 0.38)');
            grad.addColorStop(0.65, 'rgba(196, 210, 226, 0.20)');
            grad.addColorStop(1, 'rgba(196, 210, 226, 0)');
          } else {
            grad.addColorStop(0, 'rgba(218, 228, 240, 0.78)');
            grad.addColorStop(0.6, 'rgba(198, 212, 228, 0.54)');
            grad.addColorStop(1, 'rgba(190, 206, 224, 0)');
          }
          ctx.fillStyle = grad;
          ctx.fillRect(cx - rad, cy - rad, rad * 2, rad * 2);

          if ((x + y) % 2 === 0 && spriteIdx < 440) {
            const world = this.gridToWorld(x, y);
            const elev = this.sampleTerrainHeight(world.x, world.z);
            const sp = pool[spriteIdx++];
            const baseY = elev + 1.65 + ((x * 19 + y * 31) % 10) * 0.13;
            sp.position.set(world.x, baseY, world.z);
            sp.width = isExp ? 4.8 : 6.2;
            sp.height = isExp ? 2.9 : 4.0;
            const alpha = isExp ? 0.36 : 0.72;
            sp.color.set(0.88, 0.93, 0.98, alpha);
            sp.isVisible = showSprites;
            this.fogSprites.push({
              sprite: sp,
              baseX: world.x,
              baseY,
              baseZ: world.z,
              baseAlpha: alpha,
              phase: (x * 0.7 + y * 1.1) % 6.28,
              isAmbient: false,
            });
          }
        } else if ((x * 5 + y * 7) % 11 === 0 && spriteIdx < pool.length) {
          const tile = this.state.getTile(x, y);
          if (tile && (tile.terrain === TERRAIN.RIVER || tile.terrain === TERRAIN.FOREST)) {
            const world = this.gridToWorld(x, y);
            const elev = this.sampleTerrainHeight(world.x, world.z);
            const sp = pool[spriteIdx++];
            const baseY = elev + 1.35;
            sp.position.set(world.x, baseY, world.z);
            sp.width = 5.0;
            sp.height = 2.5;
            const alpha = 0.30 * (1 - this.weatherLerp.current);
            sp.color.set(0.90, 0.94, 0.98, alpha);
            sp.isVisible = showSprites;
            this.fogSprites.push({
              sprite: sp,
              baseX: world.x,
              baseY,
              baseZ: world.z,
              baseAlpha: 0.30,
              phase: (x * 1.3 + y * 0.9) % 6.28,
              isAmbient: true,
            });
          }
        }
      }
    }
    // Hide all unused pooled sprites in place (zero dispose!)
    for (let i = spriteIdx; i < pool.length; i++) {
      pool[i].isVisible = false;
    }
    this.fogTexture.update();
  }

  // ==================== REALISTIC LANDSCAPING: FORESTS, SCULPTED MOUNTAINS, RIVER ICE, 4 BRIDGE DESIGNS ====================
  addRiverIceFloes(world, seed) {
    if (seed % 3 !== 0) return;
    const floe = BABYLON.MeshBuilder.CreateCylinder(
      `ice_${seed}`,
      { diameter: 0.36 + (seed % 4) * 0.10, height: 0.04, tessellation: 6 },
      this.scene
    );
    floe.position.set(world.x + ((seed % 7) - 3) * 0.14, -0.075, world.z + ((seed % 5) - 2) * 0.16);
    floe.rotation.y = seed * 0.4;
    floe.material = this.sharedMats.snow;
    floe.isPickable = false;
    floe.parent = this.boardRoot;
  }

  addForestProps(world, seed) {
    const offsets = [
      [-0.62, -0.54, 1.10],
      [0.58, -0.46, 0.88],
      [-0.50, 0.58, 0.96],
      [0.54, 0.52, 0.82],
    ];
    for (let i = 0; i < offsets.length; i++) {
      const [ox, oz, scale] = offsets[i];
      const jx = (((seed + i * 29) % 10) - 5) * 0.035;
      const jz = (((seed + i * 43) % 10) - 5) * 0.035;
      const tx = world.x + ox + jx;
      const tz = world.z + oz + jz;
      const te = this.sampleTerrainHeight(tx, tz);
      const leanX = (((seed + i * 13) % 7) - 3) * 0.02;
      const leanZ = (((seed + i * 17) % 7) - 3) * 0.02;
      const yaw = ((seed + i * 37) % 628) * 0.01;
      this._forestInstances.trees.push({ tx, te, tz, leanX, yaw, leanZ, scale });
    }

    // Occasional snow-dusted woodland boulder
    if (seed % 4 === 0) {
      const rx = world.x + 0.08;
      const rz = world.z - 0.12;
      const re = this.sampleTerrainHeight(world.x, world.z) + 0.06;
      this._forestInstances.rocks.push({ rx, re, rz, yaw: (seed % 628) * 0.01 });
    }
  }

  // Batch all snow-capped Ardennes pine trees & boulders into 6 GPU Thin-Instanced meshes (~5,000 meshes -> 6 draw calls!)
  buildInstancedForestProps(instData) {
    if (!instData) return;
    const m = this.sharedMats;
    const scene = this.scene;
    const trees = instData.trees;
    const rocks = instData.rocks;

    if (trees.length > 0) {
      const n = trees.length;
      const trunkMesh = BABYLON.MeshBuilder.CreateCylinder('inst_tree_trunk', { diameterTop: 0.07, diameterBottom: 0.13, height: 0.42, tessellation: 6 }, scene);
      trunkMesh.material = m.trunk;
      const bough0 = BABYLON.MeshBuilder.CreateCylinder('inst_tree_b0', { diameterTop: 0.22, diameterBottom: 0.66, height: 0.44, tessellation: 6 }, scene);
      bough0.material = m.pineDark;
      const bough1 = BABYLON.MeshBuilder.CreateCylinder('inst_tree_b1', { diameterTop: 0.15, diameterBottom: 0.54, height: 0.38, tessellation: 7 }, scene);
      bough1.material = m.pine;
      const bough2 = BABYLON.MeshBuilder.CreateCylinder('inst_tree_b2', { diameterTop: 0.08, diameterBottom: 0.40, height: 0.34, tessellation: 6 }, scene);
      bough2.material = m.pineDark;
      const snowCap = BABYLON.MeshBuilder.CreateCylinder('inst_tree_snow', { diameterTop: 0.02, diameterBottom: 0.26, height: 0.25, tessellation: 7 }, scene);
      snowCap.material = m.snow;

      const masters = [
        { mesh: trunkMesh, yOff: 0.21, xOff: 0, rotY: 0 },
        { mesh: bough0, yOff: 0.42, xOff: 0.015, rotY: 0.0 },
        { mesh: bough1, yOff: 0.68, xOff: -0.015, rotY: 0.7 },
        { mesh: bough2, yOff: 0.92, xOff: 0.015, rotY: 1.4 },
        { mesh: snowCap, yOff: 1.10, xOff: -0.015, rotY: 2.1 },
      ];

      const buffers = masters.map(() => new Float32Array(n * 16));
      const rootMat = new BABYLON.Matrix();
      const localMat = new BABYLON.Matrix();
      const finalMat = new BABYLON.Matrix();
      const scaleVec = new BABYLON.Vector3();
      const posVec = new BABYLON.Vector3();
      const quat = new BABYLON.Quaternion();
      const localQuat = new BABYLON.Quaternion();
      const oneVec = new BABYLON.Vector3(1, 1, 1);

      for (let i = 0; i < n; i++) {
        const t = trees[i];
        scaleVec.set(t.scale, t.scale, t.scale);
        posVec.set(t.tx, t.te, t.tz);
        BABYLON.Quaternion.FromEulerAnglesToRef(t.leanX, t.yaw, t.leanZ, quat);
        BABYLON.Matrix.ComposeToRef(scaleVec, quat, posVec, rootMat);

        for (let mi = 0; mi < masters.length; mi++) {
          const ms = masters[mi];
          BABYLON.Quaternion.FromEulerAnglesToRef(0, ms.rotY, 0, localQuat);
          posVec.set(ms.xOff, ms.yOff, 0);
          BABYLON.Matrix.ComposeToRef(oneVec, localQuat, posVec, localMat);
          localMat.multiplyToRef(rootMat, finalMat);
          finalMat.copyToArray(buffers[mi], i * 16);
        }
      }

      for (let mi = 0; mi < masters.length; mi++) {
        const mesh = masters[mi].mesh;
        mesh.isPickable = false;
        mesh.receiveShadows = false;
        mesh.parent = this.boardRoot;
        mesh.thinInstanceSetBuffer('matrix', buffers[mi], 16, true);
        mesh.thinInstanceRefreshBoundingInfo(true);
      }
      // Single instanced shadow caster covers all ~1,000 pine trees in 1 shadow draw call!
      this.shadowGenerator.addShadowCaster(bough0);
    }

    if (rocks.length > 0) {
      const rn = rocks.length;
      const rockMesh = BABYLON.MeshBuilder.CreatePolyhedron('inst_forest_rock', { type: 1, size: 0.16 }, scene);
      rockMesh.material = m.rock;
      rockMesh.isPickable = false;
      rockMesh.receiveShadows = false;
      rockMesh.parent = this.boardRoot;

      const rBuf = new Float32Array(rn * 16);
      const rMat = new BABYLON.Matrix();
      const rScale = new BABYLON.Vector3(1.4, 0.75, 1.1);
      const rPos = new BABYLON.Vector3();
      const rQuat = new BABYLON.Quaternion();
      for (let i = 0; i < rn; i++) {
        const r = rocks[i];
        rPos.set(r.rx, r.re, r.rz);
        BABYLON.Quaternion.FromEulerAnglesToRef(0, r.yaw, 0, rQuat);
        BABYLON.Matrix.ComposeToRef(rScale, rQuat, rPos, rMat);
        rMat.copyToArray(rBuf, i * 16);
      }
      rockMesh.thinInstanceSetBuffer('matrix', rBuf, 16, true);
      rockMesh.thinInstanceRefreshBoundingInfo(true);
    }
  }

  // Seamlessly ground-snapped sculpted rocky 3D alpine mountain ridges (ZERO floating skirts, ZERO Z-fighting!)
  addMountainProps(world, elev, seed) {
    const scene = this.scene;
    const createSeamlessCrag = (name, rx, rz, radius, maxHeight, rotSeed, skirtSink, castShadow) => {
      const mesh = BABYLON.MeshBuilder.CreateGround(
        name,
        { width: radius * 2, height: radius * 2, subdivisions: 10, updatable: true },
        scene
      );
      const pos = mesh.getVerticesData(BABYLON.VertexBuffer.PositionKind);
      const colors = [];

      for (let i = 0; i < pos.length; i += 3) {
        const vx = pos[i];
        const vz = pos[i + 2];
        const dist = Math.min(1, Math.hypot(vx, vz) / radius);
        const smooth = Math.pow(Math.max(0, 1 - dist * dist), 1.75);

        const angle = Math.atan2(vz, vx) + rotSeed;
        const ridge1 = Math.abs(Math.sin(angle * 2.0 + rotSeed));
        const ridge2 = Math.abs(Math.cos(vx * 1.9 - vz * 1.6 + rotSeed));
        const crag = (0.48 + 0.34 * ridge1 + 0.22 * ridge2) * smooth;

        // Snap EVERY vertex to actual underlying neighbor terrain height so outer rim tucks invisibly beneath snow/roads!
        const localGround = this.sampleTerrainHeight(rx + vx, rz + vz);
        pos[i + 1] = localGround + crag * maxHeight - (1 - smooth) * skirtSink;

        const normH = Math.max(0, crag);
        const snowLine = 0.48 + 0.14 * Math.sin(angle * 3.0);

        if (dist > 0.56) {
          const edgeBlend = Math.min(1, (dist - 0.56) / 0.34);
          const rockR = 0.44, rockG = 0.44, rockB = 0.46;
          const snowR = 0.79, snowG = 0.84, snowB = 0.89;
          colors.push(
            rockR + (snowR - rockR) * edgeBlend,
            rockG + (snowG - rockG) * edgeBlend,
            rockB + (snowB - rockB) * edgeBlend,
            1
          );
        } else if (normH > snowLine) {
          const mix = Math.min(1, (normH - snowLine) / 0.28);
          colors.push(0.56 + 0.39 * mix, 0.58 + 0.38 * mix, 0.62 + 0.37 * mix, 1);
        } else {
          const shade = 0.32 + ridge2 * 0.15;
          colors.push(shade, shade * 0.96, shade * 0.94, 1);
        }
      }

      mesh.updateVerticesData(BABYLON.VertexBuffer.PositionKind, pos);
      mesh.setVerticesData(BABYLON.VertexBuffer.ColorKind, colors);
      mesh.createNormals(true);
      mesh.position.set(rx, 0, rz);

      if (!this.mountainMat) {
        const mm = new BABYLON.StandardMaterial('mtnVertexMat', scene);
        mm.specularColor = new BABYLON.Color3(0.20, 0.22, 0.26);
        mm.specularPower = 26;
        this.mountainMat = mm;
      }
      mesh.material = this.mountainMat;
      mesh.receiveShadows = true;
      mesh.isPickable = false;
      mesh.parent = this.boardRoot;
      if (castShadow) this.shadowGenerator.addShadowCaster(mesh);
      return mesh;
    };

    // Main jagged massif + slightly deeper-sunk shoulder (zero coplanar Z-fighting!)
    createSeamlessCrag(`mtnA_${seed}`, world.x - 0.08, world.z + 0.06, 1.52, 1.25 + (seed % 4) * 0.12, seed * 0.37, 0.08, true);
    createSeamlessCrag(`mtnB_${seed}`, world.x + 0.48, world.z - 0.36, 1.10, 0.82 + (seed % 3) * 0.10, seed * 0.81 + 1.2, 0.13, false);

    // Subtle snow-dusted scree boulders & a small foothill pine to knit mountains into adjacent woods
    for (let b = 0; b < 2; b++) {
      const boulder = BABYLON.MeshBuilder.CreatePolyhedron(`mb_${seed}_${b}`, { type: 1, size: 0.15 + b * 0.05 }, scene);
      const ang = seed + b * 2.4;
      const bx = world.x + Math.cos(ang) * 0.88;
      const bz = world.z + Math.sin(ang) * 0.82;
      boulder.position.set(bx, this.sampleTerrainHeight(bx, bz) + 0.05, bz);
      boulder.scaling.set(1.3, 0.7, 1.0);
      boulder.rotation.set(b * 0.5, ang, 0.2);
      boulder.material = this.sharedMats.rock;
      boulder.isPickable = false;
      boulder.parent = this.boardRoot;
    }
    if (seed % 2 === 0) {
      const px = world.x - 0.82;
      const pz = world.z - 0.72;
      const pe = this.sampleTerrainHeight(px, pz);
      const pine = BABYLON.MeshBuilder.CreateCylinder(`mp_${seed}`, { diameterTop: 0.03, diameterBottom: 0.36, height: 0.52, tessellation: 6 }, scene);
      pine.position.set(px, pe + 0.24, pz);
      pine.material = this.sharedMats.pineDark;
      pine.isPickable = false;
      pine.parent = this.boardRoot;
    }
  }

  // 4 Distinct Historical Bridge Architectures + Engineer Pontoon Bridge (ALL strictly over river!)
  // Styles: 'big_steel' (Meuse Heavy Truss), 'stone_arch' (Old Masonry Arch), 'timber_road' (Rural Trestle), 'footbridge' (Infantry-Only), 'pontoon'
  addBridgeMesh(x, y, kind = TERRAIN.BRIDGE, style = 'stone_arch') {
    const key = `${x},${y}`;
    if (this.bridgeMeshes.has(key)) {
      this.bridgeMeshes.get(key).root.dispose();
      this.bridgeMeshes.delete(key);
    }

    const scene = this.scene;
    const m = this.sharedMats;
    const world = this.gridToWorld(x, y);
    const root = new BABYLON.TransformNode(`brRoot_${x}_${y}`, scene);
    root.position.set(world.x, 0, world.z);
    root.parent = this.boardRoot;

    const up = this.state.getTile(x, y - 1);
    const dn = this.state.getTile(x, y + 1);
    const isWater = (t) => t && (t.terrain === TERRAIN.RIVER || t.terrain === TERRAIN.BRIDGE || t.terrain === TERRAIN.FOOTBRIDGE || t.terrain === TERRAIN.PONTOON);
    const riverRunsNS = isWater(up) || isWater(dn);
    if (!riverRunsNS) root.rotation.y = Math.PI / 2;

    if (kind === TERRAIN.BRIDGE && style === 'big_steel') {
      // ===== 1) BIG STEEL WARREN TRUSS BRIDGE (Meuse Crossings: Huy, Namur, Dinant) =====
      for (const px of [-0.82, 0.82]) {
        const pier = BABYLON.MeshBuilder.CreateBox(`spier_${x}_${y}_${px}`, { width: 0.42, height: 0.72, depth: 1.72 }, scene);
        pier.position.set(px, -0.06, 0);
        pier.material = m.concrete;
        pier.isPickable = false;
        pier.parent = root;
      }
      const deck = BABYLON.MeshBuilder.CreateBox(`sdeck_${x}_${y}`, { width: TILE_SIZE * 1.12, height: 0.16, depth: 1.56 }, scene);
      deck.position.set(0, 0.24, 0);
      deck.material = m.ironTruss;
      deck.isPickable = false;
      deck.parent = root;
      this.shadowGenerator.addShadowCaster(deck);

      // Tall overhead steel truss superstructure with vertical columns, top chords & X-bracing!
      for (const side of [-0.74, 0.74]) {
        const topChord = BABYLON.MeshBuilder.CreateBox(`stc_${x}_${y}_${side}`, { width: TILE_SIZE * 0.96, height: 0.10, depth: 0.10 }, scene);
        topChord.position.set(0, 1.18, side);
        topChord.material = m.ironTruss;
        topChord.isPickable = false;
        topChord.parent = root;

        for (const px of [-0.95, -0.48, 0, 0.48, 0.95]) {
          const col = BABYLON.MeshBuilder.CreateBox(`scol_${x}_${y}_${side}_${px}`, { width: 0.09, height: 0.96, depth: 0.09 }, scene);
          col.position.set(px, 0.72, side);
          col.material = m.ironTruss;
          col.isPickable = false;
          col.parent = root;
          this.shadowGenerator.addShadowCaster(col);
        }
        // Diagonal Warren truss struts
        for (const [cx, ang] of [[-0.71, 0.46], [-0.24, -0.46], [0.24, 0.46], [0.71, -0.46]]) {
          const diag = BABYLON.MeshBuilder.CreateBox(`sdg_${x}_${y}_${side}_${cx}`, { width: 0.065, height: 1.04, depth: 0.065 }, scene);
          diag.position.set(cx, 0.72, side);
          diag.rotation.z = ang;
          diag.material = m.ironTruss;
          diag.isPickable = false;
          diag.parent = root;
        }
      }
      // Overhead cross-beams connecting left & right trusses!
      for (const px of [-0.48, 0, 0.48]) {
        const cross = BABYLON.MeshBuilder.CreateBox(`scrs_${x}_${y}_${px}`, { width: 0.09, height: 0.08, depth: 1.54 }, scene);
        cross.position.set(px, 1.18, 0);
        cross.material = m.ironTruss;
        cross.isPickable = false;
        cross.parent = root;
      }
    } else if (kind === TERRAIN.BRIDGE && style === 'stone_arch') {
      // ===== 2) HISTORIC EUROPEAN STONE ARCH BRIDGE (Malmedy, St. Vith, Dasburg) =====
      // Heavy center & end masonry piers
      for (const px of [-0.88, 0, 0.88]) {
        const pier = BABYLON.MeshBuilder.CreateBox(`apier_${x}_${y}_${px}`, { width: 0.34, height: 0.62, depth: 1.54 }, scene);
        pier.position.set(px, -0.04, 0);
        pier.material = m.stoneBridge;
        pier.isPickable = false;
        pier.parent = root;
      }
      // Twin curved masonry arch ribs underneath the deck
      for (const ax of [-0.44, 0.44]) {
        const arch = BABYLON.MeshBuilder.CreateTorus(`arch_${x}_${y}_${ax}`, { diameter: 0.86, thickness: 0.16, tessellation: 14 }, scene);
        arch.rotation.x = Math.PI / 2;
        arch.position.set(ax, 0.02, 0);
        arch.scaling.set(1.0, 0.55, 1.65);
        arch.material = m.stoneBridge;
        arch.isPickable = false;
        arch.parent = root;
      }
      const deck = BABYLON.MeshBuilder.CreateBox(`adeck_${x}_${y}`, { width: TILE_SIZE * 1.06, height: 0.16, depth: 1.44 }, scene);
      deck.position.set(0, 0.24, 0);
      deck.material = m.stoneBridge;
      deck.isPickable = false;
      deck.parent = root;
      this.shadowGenerator.addShadowCaster(deck);

      // Thick stone parapet walls with snow caps & stone corner bollards
      for (const side of [-0.66, 0.66]) {
        const wall = BABYLON.MeshBuilder.CreateBox(`aw_${x}_${y}_${side}`, { width: TILE_SIZE * 1.02, height: 0.28, depth: 0.15 }, scene);
        wall.position.set(0, 0.44, side);
        wall.material = m.stoneBridge;
        wall.isPickable = false;
        wall.parent = root;

        const snowTop = BABYLON.MeshBuilder.CreateBox(`asw_${x}_${y}_${side}`, { width: TILE_SIZE * 1.02, height: 0.05, depth: 0.16 }, scene);
        snowTop.position.set(0, 0.60, side);
        snowTop.material = m.snow;
        snowTop.isPickable = false;
        snowTop.parent = root;
      }
    } else if (kind === TERRAIN.BRIDGE) {
      // ===== 3) RURAL TIMBER-TRESTLE ROAD BRIDGE (Trois-Ponts, La Roche, Losheim, Echternach) =====
      for (const px of [-0.74, 0, 0.74]) {
        for (const pz of [-0.52, 0.52]) {
          const piling = BABYLON.MeshBuilder.CreateCylinder(`tp_${x}_${y}_${px}_${pz}`, { diameter: 0.16, height: 0.68, tessellation: 8 }, scene);
          piling.position.set(px, -0.04, pz);
          piling.material = m.timber;
          piling.isPickable = false;
          piling.parent = root;
        }
      }
      const deck = BABYLON.MeshBuilder.CreateBox(`tdeck_${x}_${y}`, { width: TILE_SIZE * 1.04, height: 0.12, depth: 1.32 }, scene);
      deck.position.set(0, 0.22, 0);
      deck.material = m.pontoonWood;
      deck.isPickable = false;
      deck.parent = root;
      this.shadowGenerator.addShadowCaster(deck);

      for (const side of [-0.62, 0.62]) {
        const rail = BABYLON.MeshBuilder.CreateBox(`tr_${x}_${y}_${side}`, { width: TILE_SIZE * 1.0, height: 0.07, depth: 0.08 }, scene);
        rail.position.set(0, 0.50, side);
        rail.material = m.timber;
        rail.isPickable = false;
        rail.parent = root;
        for (const px of [-0.88, -0.30, 0.30, 0.88]) {
          const post = BABYLON.MeshBuilder.CreateBox(`tpost_${x}_${y}_${side}_${px}`, { width: 0.08, height: 0.32, depth: 0.08 }, scene);
          post.position.set(px, 0.38, side);
          post.material = m.timber;
          post.isPickable = false;
          post.parent = root;
        }
      }
    } else if (kind === TERRAIN.FOOTBRIDGE) {
      // ===== 4) INFANTRY-ONLY NARROW WOODEN FOOTBRIDGE (Men on foot ONLY — no armor/trucks!) =====
      for (const px of [-0.76, 0, 0.76]) {
        for (const pz of [-0.24, 0.24]) {
          const post = BABYLON.MeshBuilder.CreateCylinder(`fp_${x}_${y}_${px}_${pz}`, { diameter: 0.09, height: 0.92, tessellation: 6 }, scene);
          post.position.set(px, 0.12, pz);
          post.material = m.timber;
          post.isPickable = false;
          post.parent = root;
        }
      }
      // Narrow wooden plank walkway
      const walkway = BABYLON.MeshBuilder.CreateBox(`fw_${x}_${y}`, { width: TILE_SIZE * 1.04, height: 0.07, depth: 0.56 }, scene);
      walkway.position.set(0, 0.16, 0);
      walkway.material = m.pontoonWood;
      walkway.isPickable = false;
      walkway.parent = root;
      this.shadowGenerator.addShadowCaster(walkway);

      // Thin rope/cable handrails along both sides
      for (const side of [-0.26, 0.26]) {
        const rope = BABYLON.MeshBuilder.CreateCylinder(`fr_${x}_${y}_${side}`, { diameter: 0.035, height: TILE_SIZE * 0.96, tessellation: 6 }, scene);
        rope.rotation.z = Math.PI / 2;
        rope.position.set(0, 0.50, side);
        rope.material = m.sandbag;
        rope.isPickable = false;
        rope.parent = root;
      }
    } else if (kind === TERRAIN.PONTOON) {
      // ===== 5) ENGINEER FLOATING PONTOON BRIDGE =====
      for (const px of [-0.68, 0, 0.68]) {
        const boat = BABYLON.MeshBuilder.CreateCylinder(`pf_${x}_${y}_${px}`, { diameter: 0.34, height: 1.56, tessellation: 10 }, scene);
        boat.rotation.x = Math.PI / 2;
        boat.position.set(px, -0.04, 0);
        boat.material = m.pontoonFloat;
        boat.isPickable = false;
        boat.parent = root;
      }
      const plankDeck = BABYLON.MeshBuilder.CreateBox(`pd_${x}_${y}`, { width: TILE_SIZE * 1.02, height: 0.10, depth: 1.24 }, scene);
      plankDeck.position.set(0, 0.12, 0);
      plankDeck.material = m.pontoonWood;
      plankDeck.isPickable = false;
      plankDeck.parent = root;
      this.shadowGenerator.addShadowCaster(plankDeck);

      for (const side of [-0.56, 0.56]) {
        const curb = BABYLON.MeshBuilder.CreateBox(`pc_${x}_${y}_${side}`, { width: TILE_SIZE * 0.98, height: 0.10, depth: 0.09 }, scene);
        curb.position.set(0, 0.20, side);
        curb.material = m.timber;
        curb.isPickable = false;
        curb.parent = root;
      }
    }

    this.bridgeMeshes.set(key, { root, kind, style });
  }

  // Called when a bridge is blown: removes bridge, leaves sunken piers, and rebuilds terrain (optionally deferred until after cutscene!)
  markBridgeBlown(gx, gy, deferTerrainRebuild = false) {
    const key = `${gx},${gy}`;
    if (this.bridgeMeshes.has(key)) {
      this.bridgeMeshes.get(key).root.dispose();
      this.bridgeMeshes.delete(key);
    }
    if (!deferTerrainRebuild) {
      this.updateTerrainElevation();
      this.repaintTerrainTexture();
    }

    const world = this.gridToWorld(gx, gy);
    const mat = this.sharedMats.rock;
    const stubs = [];
    for (const px of [-0.68, 0.68]) {
      const stub = BABYLON.MeshBuilder.CreateBox(`rb_${gx}_${gy}_${px}`, { width: 0.34, height: 0.22, depth: 0.85 }, this.scene);
      stub.position.set(world.x + px, -0.02, world.z);
      stub.rotation.set(0.18, px * 0.4, 0.22);
      stub.material = mat;
      stub.isPickable = false;
      stub.parent = this.boardRoot;
      stubs.push(stub);
    }
    this.blownPierMeshes.set(key, stubs);
    const hl = this.highlightMeshes.get(key);
    if (hl) hl.position.y = this.sampleUnitHeight(world.x, world.z) + 0.12;
  }

  refreshPontoonVisuals() {
    if (!this.state) return;
    this.pontoonJobMeshes.forEach((m) => m.dispose());
    this.pontoonJobMeshes.clear();

    let terrainDirty = false;
    for (let y = 0; y < this.state.height; y++) {
      for (let x = 0; x < this.state.width; x++) {
        const tile = this.state.getTile(x, y);
        const key = `${x},${y}`;
        const existing = this.bridgeMeshes.get(key);

        if (tile.terrain === TERRAIN.PONTOON && (!existing || existing.kind !== TERRAIN.PONTOON)) {
          if (this.blownPierMeshes.has(key)) {
            this.blownPierMeshes.get(key).forEach((s) => s.dispose());
            this.blownPierMeshes.delete(key);
          }
          this.addBridgeMesh(x, y, TERRAIN.PONTOON, 'pontoon');
          terrainDirty = true;
          const hl = this.highlightMeshes.get(key);
          const w = this.gridToWorld(x, y);
          if (hl) hl.position.y = this.sampleUnitHeight(w.x, w.z) + 0.12;
        } else if (tile.terrain === TERRAIN.RIVER && existing) {
          existing.root.dispose();
          this.bridgeMeshes.delete(key);
          terrainDirty = true;
          const hl = this.highlightMeshes.get(key);
          const w = this.gridToWorld(x, y);
          if (hl) hl.position.y = this.sampleUnitHeight(w.x, w.z) + 0.12;
        }

        if (tile.pontoonJob) {
          const w = this.gridToWorld(x, y);
          const marker = BABYLON.MeshBuilder.CreateBox(`pjob_${x}_${y}`, { width: 1.2, height: 0.16, depth: 0.72 }, this.scene);
          marker.position.set(w.x, 0.04, w.z);
          marker.material = this.sharedMats.pontoonWood;
          marker.isPickable = false;
          marker.parent = this.boardRoot;
          this.pontoonJobMeshes.set(key, marker);
        }
      }
    }
    if (terrainDirty) this.repaintTerrainTexture();
  }

  // Detailed European Ardennes Towns (half-timbered cottages, church spire, chimneys, glowing windows) & Realistic Fuel Depots!
  addLandmarkProps(tile, world, elev) {
    const scene = this.scene;
    const m = this.sharedMats;

    if (tile.terrain === TERRAIN.TOWN) {
      const isMajor = tile.landmark && tile.landmark.vp >= 3;
      const houses = [
        [-0.68, -0.62, 0.46, 0.42, 0.40, m.roof],
        [0.64, -0.60, 0.44, 0.54, 0.38, m.slateRoof],
        [-0.64, 0.62, 0.40, 0.36, 0.44, m.roof],
      ];
      houses.forEach(([ox, oz, w, h, d, rMat], idx) => {
        const bx = world.x + ox;
        const bz = world.z + oz;
        const be = this.sampleTerrainHeight(bx, bz);
        const b = BABYLON.MeshBuilder.CreateBox(`h_${tile.x}_${tile.y}_${idx}`, { width: w, height: h, depth: d }, scene);
        b.position.set(bx, be + h / 2, bz);
        b.material = m.wall;
        b.isPickable = false;
        b.parent = this.boardRoot;
        this.shadowGenerator.addShadowCaster(b);

        // Glowing warm cottage window
        const win = BABYLON.MeshBuilder.CreateBox(`hw_${tile.x}_${tile.y}_${idx}`, { width: w * 0.36, height: 0.11, depth: d + 0.02 }, scene);
        win.position.set(bx, be + h * 0.55, bz);
        win.material = m.windowGlow;
        win.isPickable = false;
        win.parent = this.boardRoot;

        // Pitched slate/terracotta roof + snow dusting cap
        const roof = BABYLON.MeshBuilder.CreateCylinder(
          `rf_${tile.x}_${tile.y}_${idx}`,
          { diameterTop: 0.04, diameterBottom: Math.max(w, d) * 1.32, height: 0.28, tessellation: 4 },
          scene
        );
        roof.position.set(bx, be + h + 0.14, bz);
        roof.rotation.y = Math.PI / 4;
        roof.material = rMat;
        roof.isPickable = false;
        roof.parent = this.boardRoot;

        const snowRoof = BABYLON.MeshBuilder.CreateCylinder(
          `srf_${tile.x}_${tile.y}_${idx}`,
          { diameterTop: 0.03, diameterBottom: Math.max(w, d) * 0.92, height: 0.14, tessellation: 4 },
          scene
        );
        snowRoof.position.set(bx, be + h + 0.22, bz);
        snowRoof.rotation.y = Math.PI / 4;
        snowRoof.material = m.snow;
        snowRoof.isPickable = false;
        snowRoof.parent = this.boardRoot;
      });

      // Village Church Steeple on major crossroads (Bastogne, St. Vith, Huy, Namur)
      if (isMajor) {
        const cx = world.x + 0.66;
        const cz = world.z + 0.62;
        const ce = this.sampleTerrainHeight(cx, cz);
        const tower = BABYLON.MeshBuilder.CreateBox(`ch_${tile.x}_${tile.y}`, { width: 0.30, height: 0.85, depth: 0.30 }, scene);
        tower.position.set(cx, ce + 0.42, cz);
        tower.material = m.wall;
        tower.isPickable = false;
        tower.parent = this.boardRoot;
        this.shadowGenerator.addShadowCaster(tower);

        const spire = BABYLON.MeshBuilder.CreateCylinder(`sp_${tile.x}_${tile.y}`, { diameterTop: 0.02, diameterBottom: 0.34, height: 0.52, tessellation: 4 }, scene);
        spire.position.set(cx, ce + 1.10, cz);
        spire.rotation.y = Math.PI / 4;
        spire.material = m.slateRoof;
        spire.isPickable = false;
        spire.parent = this.boardRoot;
      }
    } else if (tile.terrain === TERRAIN.DEPOT) {
      // Concrete foundation pad
      const pad = BABYLON.MeshBuilder.CreateBox(`dpad_${tile.x}_${tile.y}`, { width: 1.95, height: 0.06, depth: 1.95 }, scene);
      pad.position.set(world.x, elev + 0.03, world.z);
      pad.material = m.concrete;
      pad.isPickable = false;
      pad.parent = this.boardRoot;

      // Dual horizontal pressurized fuel storage tanks on steel saddles
      for (const oz of [-0.66, -0.22]) {
        const tank = BABYLON.MeshBuilder.CreateCylinder(`ft_${tile.x}_${tile.y}_${oz}`, { diameter: 0.34, height: 0.92, tessellation: 14 }, scene);
        tank.rotation.z = Math.PI / 2;
        tank.position.set(world.x - 0.48, elev + 0.24, world.z + oz);
        tank.material = m.fuelTank;
        tank.isPickable = false;
        tank.parent = this.boardRoot;
        this.shadowGenerator.addShadowCaster(tank);
      }

      // Stacked olive/red fuel barrel clusters
      for (const [bx, bz, bm] of [[0.62, -0.60, m.fuelRed], [0.76, -0.60, m.fuelTank], [0.69, -0.46, m.fuelRed]]) {
        const drum = BABYLON.MeshBuilder.CreateCylinder(`dr_${tile.x}_${tile.y}_${bx}_${bz}`, { diameter: 0.14, height: 0.22, tessellation: 10 }, scene);
        drum.position.set(world.x + bx, elev + 0.14, world.z + bz);
        drum.material = bm;
        drum.isPickable = false;
        drum.parent = this.boardRoot;
      }

      // Pump shack & sandbag revetment
      const shack = BABYLON.MeshBuilder.CreateBox(`shk_${tile.x}_${tile.y}`, { width: 0.46, height: 0.34, depth: 0.38 }, scene);
      shack.position.set(world.x - 0.62, elev + 0.20, world.z + 0.62);
      shack.material = m.timber;
      shack.isPickable = false;
      shack.parent = this.boardRoot;

      const sRoof = BABYLON.MeshBuilder.CreateBox(`shkr_${tile.x}_${tile.y}`, { width: 0.54, height: 0.08, depth: 0.46 }, scene);
      sRoof.position.set(world.x - 0.62, elev + 0.40, world.z + 0.62);
      sRoof.material = m.snow;
      sRoof.isPickable = false;
      sRoof.parent = this.boardRoot;
    }

    if (tile.landmark) {
      const pole = BABYLON.MeshBuilder.CreateCylinder(`pole_${tile.x}_${tile.y}`, { diameter: 0.055, height: 1.32, tessellation: 6 }, scene);
      pole.position.set(world.x + 0.74, elev + 0.66, world.z + 0.70);
      pole.isPickable = false;
      pole.parent = this.boardRoot;

      const flag = BABYLON.MeshBuilder.CreateBox(`flag_${tile.x}_${tile.y}`, { width: 0.48, height: 0.27, depth: 0.04 }, scene);
      flag.position.set(world.x + 0.96, elev + 1.14, world.z + 0.70);
      const flagMat = new BABYLON.StandardMaterial(`flagMat_${tile.x}_${tile.y}`, scene);
      this.applyFlagColor(flagMat, tile.landmark.owner);
      flag.material = flagMat;
      flag.isPickable = false;
      flag.parent = this.boardRoot;
      return flagMat;
    }
    return null;
  }

  applyFlagColor(mat, owner) {
    if (owner === FACTIONS.GERMANY) {
      mat.diffuseColor = new BABYLON.Color3(0.84, 0.22, 0.20);
      mat.emissiveColor = new BABYLON.Color3(0.32, 0.06, 0.05);
    } else {
      mat.diffuseColor = new BABYLON.Color3(0.18, 0.56, 0.94);
      mat.emissiveColor = new BABYLON.Color3(0.05, 0.18, 0.35);
    }
  }

  createLandmarkLabel(tile, world, elev) {
    const lm = tile.landmark;
    const el = document.createElement('div');
    el.className = `map-landmark-label ${lm.owner} ${lm.isDepot ? 'depot' : ''}`;
    el.innerHTML = `${lm.isDepot ? '⛽ ' : '★ '}${lm.name}`;
    this.overlayContainer.appendChild(el);
    this.landmarkLabels.set(`${tile.x},${tile.y}`, {
      el,
      worldPos: new BABYLON.Vector3(world.x, elev + 0.25, world.z - TILE_SIZE * 0.48),
      landmark: lm,
    });
  }

  refreshLandmarkVisuals() {
    for (const [key, flagMat] of this.tileFlags.entries()) {
      const [x, y] = key.split(',').map(Number);
      const tile = this.state.getTile(x, y);
      if (tile && tile.landmark) this.applyFlagColor(flagMat, tile.landmark.owner);
      const lbl = this.landmarkLabels.get(key);
      if (lbl && tile && tile.landmark) {
        lbl.el.className = `map-landmark-label ${tile.landmark.owner} ${tile.landmark.isDepot ? 'depot' : ''}`;
      }
    }
  }

  // ==================== HIGH-DETAIL PROCEDURAL 3D WW2 MILITARY MODELS ====================
  createUnitMesh(unit) {
    if (this.unitNodes.has(unit.id)) return;
    const scene = this.scene;
    const root = new BABYLON.TransformNode(`unit_${unit.id}`, scene);
    const isGer = unit.faction === FACTIONS.GERMANY;

    const primaryMat = new BABYLON.StandardMaterial(`uPri_${unit.id}`, scene);
    primaryMat.diffuseColor = isGer
      ? new BABYLON.Color3(0.42, 0.45, 0.48) // Winter-dusted Panzergrau / Feldgrau
      : new BABYLON.Color3(0.30, 0.40, 0.24); // U.S. Olive Drab
    primaryMat.specularColor = new BABYLON.Color3(0.28, 0.28, 0.26);

    const camoMat = new BABYLON.StandardMaterial(`uCamo_${unit.id}`, scene);
    camoMat.diffuseColor = isGer
      ? new BABYLON.Color3(0.68, 0.67, 0.62) // Winter whitewash/dunkelgelb trim
      : new BABYLON.Color3(0.24, 0.32, 0.20);

    const darkMat = new BABYLON.StandardMaterial(`uDrk_${unit.id}`, scene);
    darkMat.diffuseColor = new BABYLON.Color3(0.13, 0.14, 0.15);

    const steelMat = new BABYLON.StandardMaterial(`uStl_${unit.id}`, scene);
    steelMat.diffuseColor = new BABYLON.Color3(0.26, 0.28, 0.30);
    steelMat.specularColor = new BABYLON.Color3(0.45, 0.45, 0.48);

    const accentMat = new BABYLON.StandardMaterial(`uAcc_${unit.id}`, scene);
    accentMat.diffuseColor = isGer ? new BABYLON.Color3(0.86, 0.24, 0.22) : new BABYLON.Color3(0.92, 0.94, 0.96);

    const tagChild = (m, parent = root) => {
      m.parent = parent;
      m.metadata = { unitId: unit.id };
      this.shadowGenerator.addShadowCaster(m);
      return m;
    };

    const statusRing = BABYLON.MeshBuilder.CreateTorus(`ring_${unit.id}`, { diameter: 1.56, thickness: 0.08, tessellation: 24 }, scene);
    statusRing.position.y = 0.06;
    const ringMat = new BABYLON.StandardMaterial(`ringMat_${unit.id}`, scene);
    statusRing.material = ringMat;
    statusRing.parent = root;
    statusRing.isPickable = false;

    // Animated outer beacon halo ring for undeployed / unordered player units!
    const pulseRing = BABYLON.MeshBuilder.CreateTorus(`pring_${unit.id}`, { diameter: 1.72, thickness: 0.055, tessellation: 28 }, scene);
    pulseRing.position.y = 0.07;
    const pulseRingMat = new BABYLON.StandardMaterial(`pringMat_${unit.id}`, scene);
    pulseRingMat.emissiveColor = isGer ? new BABYLON.Color3(1.0, 0.45, 0.35) : new BABYLON.Color3(0.35, 0.82, 1.0);
    pulseRingMat.diffuseColor = pulseRingMat.emissiveColor;
    pulseRingMat.disableLighting = true;
    pulseRingMat.alpha = 0.0;
    pulseRing.material = pulseRingMat;
    pulseRing.parent = root;
    pulseRing.isPickable = false;

    let turretNode = null;

    if (unit.type === UNIT_TYPES.HEAVY_TANK || unit.type === UNIT_TYPES.MEDIUM_TANK) {
      const isHeavy = unit.type === UNIT_TYPES.HEAVY_TANK;
      const s = isHeavy ? 1.12 : 0.96;

      // Armored Tracks + Interleaved Road Wheels + Side Skirts
      for (const side of [-0.42 * s, 0.42 * s]) {
        const tread = BABYLON.MeshBuilder.CreateBox(`trd_${unit.id}_${side}`, { width: 1.24 * s, height: 0.22 * s, depth: 0.20 * s }, scene);
        tread.position.set(0, 0.13 * s, side);
        tread.material = darkMat;
        tagChild(tread);

        // Road wheels along track
        for (const wx of [-0.44, -0.22, 0, 0.22, 0.44]) {
          const wh = BABYLON.MeshBuilder.CreateCylinder(`rw_${unit.id}_${side}_${wx}`, { diameter: 0.18 * s, height: 0.23 * s, tessellation: 10 }, scene);
          wh.rotation.x = Math.PI / 2;
          wh.position.set(wx * s, 0.12 * s, side);
          wh.material = steelMat;
          tagChild(wh);
        }

        // Armored Schürzen / Fender skirt
        const skirt = BABYLON.MeshBuilder.CreateBox(`sk_${unit.id}_${side}`, { width: 1.26 * s, height: 0.11 * s, depth: 0.05 * s }, scene);
        skirt.position.set(0, 0.25 * s, side + (side > 0 ? 0.10 * s : -0.10 * s));
        skirt.material = camoMat;
        tagChild(skirt);
      }

      // Main Lower & Sloped Upper Glacis Hull
      const hull = BABYLON.MeshBuilder.CreateBox(`hull_${unit.id}`, { width: 1.16 * s, height: 0.25 * s, depth: 0.68 * s }, scene);
      hull.position.set(-0.04 * s, 0.26 * s, 0);
      hull.material = primaryMat;
      tagChild(hull);

      const glacis = BABYLON.MeshBuilder.CreateBox(`gl_${unit.id}`, { width: 0.34 * s, height: 0.22 * s, depth: 0.66 * s }, scene);
      glacis.position.set(0.56 * s, 0.24 * s, 0);
      glacis.rotation.z = -0.46; // Authentic sloped front armor!
      glacis.material = primaryMat;
      tagChild(glacis);

      // Rear engine louver deck + twin exhaust pipes
      const engDeck = BABYLON.MeshBuilder.CreateBox(`ed_${unit.id}`, { width: 0.34 * s, height: 0.05 * s, depth: 0.50 * s }, scene);
      engDeck.position.set(-0.38 * s, 0.40 * s, 0);
      engDeck.material = darkMat;
      tagChild(engDeck);

      const emblem = BABYLON.MeshBuilder.CreateBox(`emb_${unit.id}`, { width: 0.18 * s, height: 0.02, depth: 0.18 * s }, scene);
      emblem.position.set(-0.36 * s, 0.43 * s, 0);
      emblem.material = accentMat;
      tagChild(emblem);

      // Detailed Rotating Turret + Gun Mantlet + Muzzle Brake + Cupola + Whip Antenna
      turretNode = new BABYLON.TransformNode(`turret_${unit.id}`, scene);
      turretNode.parent = root;
      turretNode.position.set(0.06 * s, 0.46 * s, 0);

      const tBody = isGer
        ? BABYLON.MeshBuilder.CreateBox(`tb_${unit.id}`, { width: 0.66 * s, height: 0.24 * s, depth: 0.50 * s }, scene)
        : BABYLON.MeshBuilder.CreateCylinder(`tb_${unit.id}`, { diameterTop: 0.48 * s, diameterBottom: 0.58 * s, height: 0.25 * s, tessellation: 10 }, scene);
      tBody.material = primaryMat;
      tagChild(tBody, turretNode);

      const mantlet = BABYLON.MeshBuilder.CreateBox(`mnt_${unit.id}`, { width: 0.14 * s, height: 0.18 * s, depth: 0.32 * s }, scene);
      mantlet.position.set(0.32 * s, 0.0, 0);
      mantlet.material = steelMat;
      tagChild(mantlet, turretNode);

      const barrelLen = isHeavy ? 1.08 : 0.80;
      const barrel = BABYLON.MeshBuilder.CreateCylinder(`bar_${unit.id}`, { diameterTop: 0.065 * s, diameterBottom: 0.095 * s, height: barrelLen * s, tessellation: 10 }, scene);
      barrel.rotation.z = Math.PI / 2;
      barrel.position.set((0.32 + barrelLen * 0.5) * s, 0.01, 0);
      barrel.material = steelMat;
      tagChild(barrel, turretNode);

      // Slotted Muzzle Brake!
      const muzzle = BABYLON.MeshBuilder.CreateBox(`mzl_${unit.id}`, { width: 0.13 * s, height: 0.11 * s, depth: 0.12 * s }, scene);
      muzzle.position.set((0.32 + barrelLen) * s, 0.01, 0);
      muzzle.material = darkMat;
      tagChild(muzzle, turretNode);

      const cupola = BABYLON.MeshBuilder.CreateCylinder(`cup_${unit.id}`, { diameter: 0.18 * s, height: 0.09 * s, tessellation: 10 }, scene);
      cupola.position.set(-0.12 * s, 0.15 * s, 0.09 * s);
      cupola.material = camoMat;
      tagChild(cupola, turretNode);

      const antenna = BABYLON.MeshBuilder.CreateCylinder(`ant_${unit.id}`, { diameter: 0.016, height: 0.62 * s, tessellation: 4 }, scene);
      antenna.position.set(-0.26 * s, 0.34 * s, -0.16 * s);
      antenna.material = darkMat;
      tagChild(antenna, turretNode);
    } else if (unit.type === UNIT_TYPES.INFANTRY || unit.type === UNIT_TYPES.AIRBORNE || unit.type === UNIT_TYPES.ENGINEER) {
      const isElite = unit.type === UNIT_TYPES.AIRBORNE;
      const isEng = unit.type === UNIT_TYPES.ENGINEER;
      const plinth = BABYLON.MeshBuilder.CreateCylinder(`pl_${unit.id}`, { diameter: 1.24, height: 0.09, tessellation: 18 }, scene);
      plinth.position.y = 0.06;
      plinth.material = darkMat;
      tagChild(plinth);

      // 4-man winter fireteam (boots, winter greatcoat, pack, distinct helmet, rifle!)
      const squadPos = [[0.28, -0.18], [0.28, 0.18], [-0.22, -0.26], [-0.22, 0.26]];
      squadPos.forEach(([sx, sz], i) => {
        const coat = BABYLON.MeshBuilder.CreateCylinder(`sb_${unit.id}_${i}`, { diameterTop: 0.15, diameterBottom: 0.22, height: 0.42, tessellation: 8 }, scene);
        coat.position.set(sx, 0.30, sz);
        coat.material = primaryMat;
        tagChild(coat);

        const pack = BABYLON.MeshBuilder.CreateBox(`pk_${unit.id}_${i}`, { width: 0.09, height: 0.18, depth: 0.14 }, scene);
        pack.position.set(sx - 0.10, 0.35, sz);
        pack.material = isEng ? this.sharedMats.fuelTank : camoMat;
        tagChild(pack);

        const head = BABYLON.MeshBuilder.CreateSphere(`hd_${unit.id}_${i}`, { diameter: 0.16, segments: 8 }, scene);
        head.position.set(sx, 0.56, sz);
        head.material = this.sharedMats.sandbag;
        tagChild(head);

        const helm = BABYLON.MeshBuilder.CreateSphere(`sh_${unit.id}_${i}`, { diameterX: 0.21, diameterY: 0.14, diameterZ: 0.21, segments: 8 }, scene);
        helm.position.set(sx, 0.61, sz);
        helm.material = isElite ? accentMat : isEng ? this.sharedMats.pontoonWood : steelMat;
        tagChild(helm);

        const rifle = BABYLON.MeshBuilder.CreateBox(`sr_${unit.id}_${i}`, { width: 0.44, height: 0.04, depth: 0.04 }, scene);
        rifle.position.set(sx + 0.15, 0.40, sz + 0.09);
        rifle.material = darkMat;
        tagChild(rifle);
      });

      // Engineers carry visible pontoon bridge timber / pioneer gear on plinth!
      if (isEng) {
        const beam = BABYLON.MeshBuilder.CreateBox(`engb_${unit.id}`, { width: 0.72, height: 0.10, depth: 0.16 }, scene);
        beam.position.set(0, 0.15, 0);
        beam.material = this.sharedMats.pontoonWood;
        tagChild(beam);
      }
    } else if (unit.type === UNIT_TYPES.ARTILLERY) {
      // Split-trail gun carriage, heavy rubber tires, sloped gun shield, breech & ammo crates!
      for (const side of [-0.40, 0.40]) {
        const wheel = BABYLON.MeshBuilder.CreateCylinder(`wh_${unit.id}_${side}`, { diameter: 0.42, height: 0.11, tessellation: 14 }, scene);
        wheel.rotation.x = Math.PI / 2;
        wheel.position.set(0.12, 0.22, side);
        wheel.material = darkMat;
        tagChild(wheel);

        const hub = BABYLON.MeshBuilder.CreateCylinder(`hb_${unit.id}_${side}`, { diameter: 0.20, height: 0.13, tessellation: 10 }, scene);
        hub.rotation.x = Math.PI / 2;
        hub.position.set(0.12, 0.22, side);
        hub.material = primaryMat;
        tagChild(hub);

        // Split trail legs angled rearward
        const leg = BABYLON.MeshBuilder.CreateBox(`trl_${unit.id}_${side}`, { width: 0.84, height: 0.09, depth: 0.10 }, scene);
        leg.position.set(-0.30, 0.12, side * 0.62);
        leg.rotation.y = side > 0 ? -0.26 : 0.26;
        leg.material = primaryMat;
        tagChild(leg);
      }
      const shield = BABYLON.MeshBuilder.CreateBox(`shd_${unit.id}`, { width: 0.09, height: 0.48, depth: 0.72 }, scene);
      shield.position.set(0.22, 0.36, 0);
      shield.rotation.z = 0.22;
      shield.material = primaryMat;
      tagChild(shield);

      const crate = BABYLON.MeshBuilder.CreateBox(`cr_${unit.id}`, { width: 0.26, height: 0.16, depth: 0.22 }, scene);
      crate.position.set(-0.32, 0.12, 0);
      crate.material = this.sharedMats.pontoonWood;
      tagChild(crate);

      turretNode = new BABYLON.TransformNode(`artT_${unit.id}`, scene);
      turretNode.parent = root;
      turretNode.position.set(0.14, 0.40, 0);
      const gun = BABYLON.MeshBuilder.CreateCylinder(`agun_${unit.id}`, { diameterTop: 0.09, diameterBottom: 0.14, height: 1.08, tessellation: 10 }, scene);
      gun.rotation.z = Math.PI / 2 - 0.36;
      gun.position.set(0.36, 0.18, 0);
      gun.material = steelMat;
      tagChild(gun, turretNode);
    } else if (unit.type === UNIT_TYPES.RECON) {
      // Detailed 6/8-wheel Armored Car (Sd.Kfz. 234 Puma / M8 Greyhound)
      const body = BABYLON.MeshBuilder.CreateBox(`rcb_${unit.id}`, { width: 1.12, height: 0.24, depth: 0.56 }, scene);
      body.position.set(0, 0.27, 0);
      body.material = primaryMat;
      tagChild(body);

      const nose = BABYLON.MeshBuilder.CreateBox(`rcn_${unit.id}`, { width: 0.30, height: 0.20, depth: 0.52 }, scene);
      nose.position.set(0.60, 0.25, 0);
      nose.rotation.z = -0.48;
      nose.material = camoMat;
      tagChild(nose);

      for (const wx of [-0.40, -0.05, 0.32]) {
        for (const wz of [-0.31, 0.31]) {
          const w = BABYLON.MeshBuilder.CreateCylinder(`rw_${unit.id}_${wx}_${wz}`, { diameter: 0.26, height: 0.09, tessellation: 12 }, scene);
          w.rotation.x = Math.PI / 2;
          w.position.set(wx, 0.14, wz);
          w.material = darkMat;
          tagChild(w);
        }
      }
      turretNode = new BABYLON.TransformNode(`rcT_${unit.id}`, scene);
      turretNode.parent = root;
      turretNode.position.set(0.06, 0.44, 0);
      const t = BABYLON.MeshBuilder.CreateCylinder(`rctb_${unit.id}`, { diameterTop: 0.38, diameterBottom: 0.46, height: 0.18, tessellation: 8 }, scene);
      t.material = primaryMat;
      tagChild(t, turretNode);
      const gun = BABYLON.MeshBuilder.CreateCylinder(`rcg_${unit.id}`, { diameter: 0.055, height: 0.62, tessellation: 8 }, scene);
      gun.rotation.z = Math.PI / 2;
      gun.position.set(0.36, 0, 0);
      gun.material = steelMat;
      tagChild(gun, turretNode);
      const ant = BABYLON.MeshBuilder.CreateCylinder(`rcant_${unit.id}`, { diameter: 0.015, height: 0.65, tessellation: 4 }, scene);
      ant.position.set(-0.18, 0.34, -0.14);
      ant.material = darkMat;
      tagChild(ant, turretNode);
    } else if (unit.type === UNIT_TYPES.SUPPLY) {
      // Detailed WWII Fuel Tanker Truck (Opel Blitz / GMC CCKW Red Ball Express)
      const chassis = BABYLON.MeshBuilder.CreateBox(`chs_${unit.id}`, { width: 1.24, height: 0.10, depth: 0.50 }, scene);
      chassis.position.set(0, 0.18, 0);
      chassis.material = darkMat;
      tagChild(chassis);

      // Hood & Radiator Grille
      const hood = BABYLON.MeshBuilder.CreateBox(`hd_${unit.id}`, { width: 0.34, height: 0.24, depth: 0.44 }, scene);
      hood.position.set(0.52, 0.30, 0);
      hood.material = primaryMat;
      tagChild(hood);

      // Driver Cab + Dark Glass Windshield
      const cab = BABYLON.MeshBuilder.CreateBox(`cab_${unit.id}`, { width: 0.32, height: 0.40, depth: 0.52 }, scene);
      cab.position.set(0.24, 0.38, 0);
      cab.material = primaryMat;
      tagChild(cab);

      const glass = BABYLON.MeshBuilder.CreateBox(`gl_${unit.id}`, { width: 0.05, height: 0.14, depth: 0.44 }, scene);
      glass.position.set(0.40, 0.44, 0);
      glass.material = steelMat;
      tagChild(glass);

      // Strapped Pressurized Cylindrical Fuel Cistern + Top Fill Hatches
      const tanker = BABYLON.MeshBuilder.CreateCylinder(`tnk_${unit.id}`, { diameter: 0.48, height: 0.78, tessellation: 14 }, scene);
      tanker.rotation.z = Math.PI / 2;
      tanker.position.set(-0.28, 0.42, 0);
      tanker.material = this.sharedMats.fuelTank;
      tagChild(tanker);

      for (const sx of [-0.46, -0.12]) {
        const strap = BABYLON.MeshBuilder.CreateCylinder(`stp_${unit.id}_${sx}`, { diameter: 0.50, height: 0.05, tessellation: 14 }, scene);
        strap.rotation.z = Math.PI / 2;
        strap.position.set(sx, 0.42, 0);
        strap.material = darkMat;
        tagChild(strap);
      }

      // 6 Tires (Front axle + dual rear axles)
      for (const wx of [-0.48, -0.18, 0.46]) {
        for (const wz of [-0.29, 0.29]) {
          const w = BABYLON.MeshBuilder.CreateCylinder(`sw_${unit.id}_${wx}_${wz}`, { diameter: 0.25, height: 0.10, tessellation: 12 }, scene);
          w.rotation.x = Math.PI / 2;
          w.position.set(wx, 0.14, wz);
          w.material = darkMat;
          tagChild(w);
        }
      }
    }

    const world = this.gridToWorld(unit.x, unit.y);
    const elev = this.sampleUnitHeight(world.x, world.z);
    root.position.set(world.x, elev, world.z);
    root.rotation.y = -unit.facing;

    const labelEl = document.createElement('div');
    labelEl.className = `unit-badge ${unit.faction}`;
    // Allow clicking directly on a floating unit badge to select/target that unit cleanly!
    labelEl.addEventListener('click', (e) => {
      e.stopPropagation();
      if (this.callbacks.onTileClick && unit.hp > 0) {
        this.callbacks.onTileClick(unit.x, unit.y);
      }
    });
    this.overlayContainer.appendChild(labelEl);

    this.unitNodes.set(unit.id, {
      unit,
      root,
      turret: turretNode,
      statusRing,
      ringMat,
      pulseRing,
      pulseRingMat,
      labelEl,
      smokeTimer: Math.random() * 0.5,
      phaseOffset: Math.random() * Math.PI * 2,
    });
    this.refreshUnitBadge(unit.id);
  }

  refreshUnitBadge(unitId) {
    const rec = this.unitNodes.get(unitId);
    if (!rec || !this.state) return;
    const u = rec.unit;
    const visible = u.hp > 0 && this.state.isUnitVisibleTo(u, this.state.playerFaction);

    if (u.hp <= 0 || !visible) {
      rec.root.setEnabled(false);
      rec.labelEl.style.display = 'none';
      return;
    }
    rec.root.setEnabled(true);

    const stats = UNIT_STATS[u.type];
    const hpPct = Math.max(0, Math.round((u.hp / u.maxHp) * 100));
    const fuelPct = stats.usesFuel ? Math.max(0, Math.round((u.fuel / u.maxFuel) * 100)) : null;
    const isDry = stats.usesFuel && u.fuel <= 0;
    const isLowFuel = stats.usesFuel && !isDry && fuelPct <= 25;
    const isDone = u.moved && u.attacked;

    const tags = [];
    if (stats.canResupply) {
      tags.push(
        u.resupplyCharges > 0
          ? `<span class="ub-tag fuel-tag">${u.resupplyCharges}/${u.maxResupplyCharges}</span>`
          : `<span class="ub-tag dry-tag">EMPTY</span>`
      );
    }
    if (u.pontoonJob) tags.push(`<span class="ub-tag ow-tag">🌉${u.pontoonJob.turnsLeft}T</span>`);
    if (u.overwatch) tags.push('<span class="ub-tag ow-tag">OW</span>');
    if (u.isPillbox) tags.push('<span class="ub-tag pb-tag">PB</span>');
    if (u.breakdownTurns > 0) tags.push('<span class="ub-tag dry-tag">⚙</span>');
    if (!u.supplied && stats.usesFuel) tags.push('<span class="ub-tag cut-tag">CUT</span>');
    if (isDry && !u.isPillbox) tags.push('<span class="ub-tag dry-tag">DRY</span>');

    rec.labelEl.className = `unit-badge ${u.faction} ${isDone ? 'done' : ''} ${isDry || isLowFuel ? 'dry' : ''}`;
    rec.labelEl.innerHTML = `
      <div class="ub-top"><span class="ub-icon role-${u.type}" title="${stats.name}">${stats.icon}</span>${tags.join('')}</div>
      <div class="ub-bar hp"><div style="width:${hpPct}%"></div></div>
      ${fuelPct !== null ? `<div class="ub-bar fuel ${isLowFuel || isDry ? 'warn' : ''}"><div style="width:${fuelPct}%"></div></div>` : ''}
    `;

    const isGer = u.faction === FACTIONS.GERMANY;
    if (u.overwatch || u.pontoonJob) {
      rec.ringMat.diffuseColor = new BABYLON.Color3(0.22, 0.92, 0.72);
      rec.ringMat.emissiveColor = new BABYLON.Color3(0.06, 0.42, 0.30);
    } else if (isDry || isLowFuel || u.breakdownTurns > 0 || (stats.canResupply && u.resupplyCharges === 0)) {
      rec.ringMat.diffuseColor = new BABYLON.Color3(1.0, 0.62, 0.10);
      rec.ringMat.emissiveColor = new BABYLON.Color3(0.58, 0.28, 0.0);
    } else if (isDone) {
      rec.ringMat.diffuseColor = new BABYLON.Color3(0.35, 0.38, 0.42);
      rec.ringMat.emissiveColor = new BABYLON.Color3(0.05, 0.05, 0.05);
    } else {
      rec.ringMat.diffuseColor = isGer ? new BABYLON.Color3(0.92, 0.28, 0.24) : new BABYLON.Color3(0.24, 0.66, 1.0);
      rec.ringMat.emissiveColor = isGer ? new BABYLON.Color3(0.35, 0.07, 0.06) : new BABYLON.Color3(0.06, 0.20, 0.36);
    }
  }

  refreshAllUnits() {
    this.refreshFogOfWar();
    this.refreshPontoonVisuals();
    for (const u of this.state.getLivingUnits()) {
      if (!this.unitNodes.has(u.id)) this.createUnitMesh(u);
    }
    for (const id of this.unitNodes.keys()) {
      this.refreshUnitBadge(id);
    }
    this.refreshLandmarkVisuals();
  }

  setHighlights({ selectedUnit = null, moveTiles = null, attackTargets = [], isSetup = false, airStrikeMode = false, plannedDest = null }) {
    for (const hl of this.highlightMeshes.values()) hl.setEnabled(false);
    const apply = (x, y, mat) => {
      const hl = this.highlightMeshes.get(`${x},${y}`);
      if (hl && mat) {
        hl.material = mat;
        hl.setEnabled(true);
      }
    };
    if (moveTiles) {
      for (const t of moveTiles.values()) {
        const mat = isSetup
          ? this.highlightMats.setup
          : t.willWaitForVacate
            ? this.highlightMats.vacate
            : this.highlightMats.move;
        apply(t.x, t.y, mat);
      }
    }
    if (selectedUnit) apply(selectedUnit.x, selectedUnit.y, this.highlightMats.selected);
    if (plannedDest) apply(plannedDest.x, plannedDest.y, this.highlightMats.vacate);
    const atkMat = airStrikeMode ? this.highlightMats.airstrike : this.highlightMats.attack;
    for (const target of attackTargets) apply(target.x, target.y, atkMat);
  }

  // ==================== WEGO PLANNED ORDER LINES ====================
  clearOrderLines() {
    this.orderLines.forEach((m) => m.dispose());
    this.orderLines = [];
  }

  refreshOrderLines(plannedOrders) {
    this.clearOrderLines();
    if (!plannedOrders || plannedOrders.size === 0 || !this.state) return;
    for (const order of plannedOrders.values()) {
      if (order.movePath && order.movePath.length >= 2) {
        const pts = order.movePath.map((p) => {
          const w = this.gridToWorld(p.x, p.y);
          return new BABYLON.Vector3(w.x, this.sampleTerrainHeight(w.x, w.z) + 0.34, w.z);
        });
        const line = BABYLON.MeshBuilder.CreateLines('ordMove', { points: pts }, this.scene);
        line.color = new BABYLON.Color3(0.20, 0.90, 1.0);
        line.isPickable = false;
        this.orderLines.push(line);
      }
      if (order.attackTargetId) {
        const atkU = this.state.getUnitById(order.unitId);
        const defU = this.state.getUnitById(order.attackTargetId);
        if (atkU && defU && atkU.hp > 0 && defU.hp > 0) {
          const s = order.movePath && order.movePath.length > 0 ? order.movePath[order.movePath.length - 1] : atkU;
          const ws = this.gridToWorld(s.x, s.y);
          const wd = this.gridToWorld(defU.x, defU.y);
          const pts = [
            new BABYLON.Vector3(ws.x, this.sampleTerrainHeight(ws.x, ws.z) + 0.48, ws.z),
            new BABYLON.Vector3(wd.x, this.sampleTerrainHeight(wd.x, wd.z) + 0.48, wd.z),
          ];
          const line = BABYLON.MeshBuilder.CreateLines('ordAtk', { points: pts }, this.scene);
          line.color = new BABYLON.Color3(1.0, 0.28, 0.22);
          line.isPickable = false;
          this.orderLines.push(line);
        }
      }
    }
  }

  // ==================== DIEGETIC SMOKE, TREADS & VFX (ZERO PER-SPAWN MATERIAL ALLOCATION) ====================
  getSharedVfxMats() {
    if (this._vfxMats) return this._vfxMats;
    const mkSmoke = (name, d, alpha) => {
      const m = new BABYLON.StandardMaterial(name, this.scene);
      m.diffuseColor = new BABYLON.Color3(d, d, d);
      m.emissiveColor = new BABYLON.Color3(d * 0.42, d * 0.38, d * 0.35);
      m.alpha = alpha;
      m.disableLighting = true;
      return m;
    };
    const mkEmissive = (name, r, g, b, alpha = 1.0) => {
      const m = new BABYLON.StandardMaterial(name, this.scene);
      m.emissiveColor = new BABYLON.Color3(r, g, b);
      m.diffuseColor = new BABYLON.Color3(r, g, b);
      m.disableLighting = true;
      m.alpha = alpha;
      return m;
    };
    const wreckMat = new BABYLON.StandardMaterial('vfxWreckMat', this.scene);
    wreckMat.diffuseColor = new BABYLON.Color3(0.08, 0.08, 0.09);
    wreckMat.specularColor = new BABYLON.Color3(0.05, 0.05, 0.05);

    this._vfxMats = {
      smokeDark: mkSmoke('vfxSmokeDark', 0.09, 0.62),
      smokeMed: mkSmoke('vfxSmokeMed', 0.22, 0.54),
      smokeLight: mkSmoke('vfxSmokeLight', 0.88, 0.48),
      explosion: mkEmissive('vfxExpMat', 1.0, 0.54, 0.14, 0.92),
      muzzleFlash: mkEmissive('vfxMfMat', 1.0, 0.88, 0.35, 1.0),
      shell: mkEmissive('vfxShellMat', 1.0, 0.80, 0.22, 1.0),
      wreck: wreckMat,
    };
    return this._vfxMats;
  }

  // Pre-allocate reusable VFX mesh pools ONCE at startup (zero mid-game or mid-cutscene mesh creation/disposal!)
  initVfxPools() {
    if (this._vfxPools) return;
    const mats = this.getSharedVfxMats();
    const mkPool = (prefix, count, diameter, segments, mat) => {
      const items = [];
      for (let i = 0; i < count; i++) {
        const mesh = BABYLON.MeshBuilder.CreateSphere(`${prefix}_${i}`, { diameter, segments }, this.scene);
        mesh.material = mat;
        mesh.isPickable = false;
        mesh.receiveShadows = false;
        mesh.setEnabled(false);
        items.push({ mesh, active: false, age: 0, life: 1, vy: 0.5, baseScale: 1 });
      }
      return items;
    };
    const wreckPool = [];
    for (let i = 0; i < 28; i++) {
      const hulk = BABYLON.MeshBuilder.CreateBox(`pool_wreck_${i}`, { width: 0.95, height: 0.34, depth: 0.62 }, this.scene);
      hulk.material = mats.wreck;
      hulk.isPickable = false;
      hulk.receiveShadows = false;
      hulk.setEnabled(false);
      wreckPool.push(hulk);
    }

    this._vfxPools = {
      smoke: mkPool('pool_smk', 24, 1.0, 4, mats.smokeDark),
      smokeCursor: 0,
      explosions: mkPool('pool_exp', 8, 0.9, 6, mats.explosion),
      expCursor: 0,
      muzzles: mkPool('pool_mf', 6, 0.52, 5, mats.muzzleFlash),
      mfCursor: 0,
      shells: mkPool('pool_shl', 4, 0.24, 5, mats.shell),
      shlCursor: 0,
      wrecks: wreckPool,
      wreckCursor: 0,
    };

    // Force-compile all VFX shaders at startup so no WebGL shader compiles mid-cutscene or mid-combat!
    this.scene.executeWhenReady(() => {
      const pairs = [
        [mats.smokeDark, this._vfxPools.smoke[0].mesh],
        [mats.smokeMed, this._vfxPools.smoke[0].mesh],
        [mats.smokeLight, this._vfxPools.smoke[0].mesh],
        [mats.explosion, this._vfxPools.explosions[0].mesh],
        [mats.muzzleFlash, this._vfxPools.muzzles[0].mesh],
        [mats.shell, this._vfxPools.shells[0].mesh],
        [mats.wreck, this._vfxPools.wrecks[0]],
      ];
      for (const [mat, mesh] of pairs) {
        try { mat.forceCompilation(mesh); } catch (_) { /* ignore */ }
      }
    });
  }

  spawnSmokePuff(pos, size = 0.28, darkness = 0.14, life = 1.6) {
    if (!this._vfxPools) this.initVfxPools();
    const mats = this.getSharedVfxMats();
    const pool = this._vfxPools.smoke;
    // Acquire next pooled slot (round-robin reuse; zero allocation!)
    let slot = null;
    for (let i = 0; i < pool.length; i++) {
      const idx = (this._vfxPools.smokeCursor + i) % pool.length;
      if (!pool[idx].active) {
        slot = pool[idx];
        this._vfxPools.smokeCursor = (idx + 1) % pool.length;
        break;
      }
    }
    if (!slot) {
      slot = pool[this._vfxPools.smokeCursor];
      this._vfxPools.smokeCursor = (this._vfxPools.smokeCursor + 1) % pool.length;
    }

    const puff = slot.mesh;
    puff.position.copyFrom(pos);
    puff.material = darkness >= 0.6 ? mats.smokeLight : darkness >= 0.16 ? mats.smokeMed : mats.smokeDark;
    puff.scaling.set(size, size, size);
    puff.visibility = 1.0;
    puff.setEnabled(true);

    slot.active = true;
    slot.age = 0;
    slot.life = life;
    slot.vy = 0.55 + Math.random() * 0.35;
    slot.baseScale = size;
    if (!this.smokePuffs.includes(slot)) {
      this.smokePuffs.push(slot);
    }
  }

  stampTreadTrack(wx, wz, yaw) {
    const elev = this.sampleUnitHeight(wx, wz);
    if (!this.sharedTreadMat) {
      const mat = new BABYLON.StandardMaterial('trdMatShared', this.scene);
      mat.diffuseColor = new BABYLON.Color3(0.24, 0.26, 0.28);
      mat.alpha = 0.34;
      mat.disableLighting = true;
      this.sharedTreadMat = mat;
    }
    for (const side of [-0.30, 0.30]) {
      const m = BABYLON.MeshBuilder.CreateGround('treadMark', { width: 0.52, height: 0.12 }, this.scene);
      const sx = -Math.sin(yaw) * side;
      const sz = -Math.cos(yaw) * side;
      m.position.set(wx + sx, elev + 0.04, wz + sz);
      m.rotation.y = yaw;
      m.material = this.sharedTreadMat;
      m.isPickable = false;
      this.treadMarks.push({ mesh: m, age: 0, life: 16 });
    }
    if (this.treadMarks.length > 140) {
      const old = this.treadMarks.shift();
      old.mesh.dispose();
    }
  }

  updateSmokeAndTreads(dt) {
    for (let i = this.smokePuffs.length - 1; i >= 0; i--) {
      const p = this.smokePuffs[i];
      p.age += dt;
      if (!p.active || p.age >= p.life) {
        p.active = false;
        p.mesh.setEnabled(false);
        this.smokePuffs.splice(i, 1);
        continue;
      }
      const k = p.age / p.life;
      p.mesh.position.y += p.vy * dt;
      p.mesh.position.x += Math.sin(p.age * 3) * 0.12 * dt;
      const s = p.baseScale * (1 + k * 2.2);
      p.mesh.scaling.set(s, s, s);
      p.mesh.visibility = Math.max(0, 1 - k);
    }

    for (let i = this.treadMarks.length - 1; i >= 0; i--) {
      const t = this.treadMarks[i];
      t.age += dt;
      if (t.age >= t.life) {
        t.mesh.dispose();
        this.treadMarks.splice(i, 1);
      }
    }
  }

  updateUnitIdleVisuals(dt) {
    const t = performance.now() * 0.0042;
    const st = this.state;
    for (const rec of this.unitNodes.values()) {
      const u = rec.unit;
      if (u.hp <= 0 || !rec.root.isEnabled()) continue;
      const stats = UNIT_STATS[u.type];
      const lowFuel = stats.usesFuel && u.fuel / u.maxFuel <= 0.25 && !u.isPillbox;

      // Determine if this player unit is "undeployed / awaiting orders":
      // - During SETUP: player units still at their starting position (not redeployed yet)
      // - During PLAYER_TURN (WeGo): player units with no planned order yet & not busy on pontoon
      // - During PLAYER_TURN (Turn): player units that haven't moved & attacked yet & not busy on pontoon
      const isPlayerUnit = st && u.faction === st.playerFaction;
      let needsOrders = false;
      if (isPlayerUnit && !u.isPillbox && !u.pontoonJob && u.breakdownTurns === 0) {
        if (st.phase === 'setup') {
          needsOrders = u.x === u.startX && u.y === u.startY;
        } else if (st.phase === 'player') {
          if (st.playMode === 'wego') {
            needsOrders = !st.plannedOrders.has(u.id) && !u.moved;
          } else {
            needsOrders = !u.moved || !u.attacked;
          }
        }
      }

      if (rec.pulseRing && rec.pulseRingMat) {
        if (needsOrders) {
          // Smooth expanding radar-style pulse ring showing unit is ready / not yet deployed!
          const cycle = ((t * 0.55 + rec.phaseOffset) % 1 + 1) % 1;
          const scale = 0.96 + cycle * 0.36;
          rec.pulseRing.setEnabled(true);
          rec.pulseRing.scaling.set(scale, 1, scale);
          rec.pulseRingMat.alpha = (1 - cycle) * 0.82;
          // Gentle breathing pulse on inner statusRing too
          const breathe = 1.0 + Math.sin(t * 2.2 + rec.phaseOffset) * 0.055;
          rec.statusRing.scaling.set(breathe, 1, breathe);
        } else {
          rec.pulseRing.setEnabled(false);
          rec.pulseRingMat.alpha = 0;
        }
      }

      if (lowFuel || u.breakdownTurns > 0) {
        const s = 1 + Math.sin(t * 2.8) * 0.10;
        rec.statusRing.scaling.set(s, 1, s);
        rec.smokeTimer -= dt;
        if (rec.smokeTimer <= 0) {
          rec.smokeTimer = 0.48 + Math.random() * 0.4;
          this.spawnSmokePuff(rec.root.position.add(new BABYLON.Vector3(-0.2, 0.52, 0)), 0.22, 0.18, 1.3);
        }
      } else if (!needsOrders) {
        rec.statusRing.scaling.set(1, 1, 1);
      }
    }
    for (const w of this.wrecks) {
      if (Math.random() < dt * 1.4) {
        this.spawnSmokePuff(w.position.add(new BABYLON.Vector3(0, 0.4, 0)), 0.34, 0.08, 2.2);
      }
    }
  }

  updateProjectedOverlays() {
    if (!this.state) return;
    const width = this.engine.getRenderWidth();
    const height = this.engine.getRenderHeight();
    const transform = this.scene.getTransformMatrix();
    const viewport = this.camera.viewport.toGlobal(width, height);
    const dpr = this.engine.getHardwareScalingLevel();

    const project = (worldPos) => {
      const p = BABYLON.Vector3.Project(worldPos, BABYLON.Matrix.Identity(), transform, viewport);
      if (p.z < 0 || p.z > 1) return null;
      return { x: p.x * dpr, y: p.y * dpr };
    };

    for (const rec of this.unitNodes.values()) {
      if (rec.unit.hp <= 0 || !rec.root.isEnabled()) {
        rec.labelEl.style.display = 'none';
        continue;
      }
      const sp = project(rec.root.position.add(new BABYLON.Vector3(0, 1.08, 0)));
      if (!sp) rec.labelEl.style.display = 'none';
      else {
        rec.labelEl.style.display = 'block';
        rec.labelEl.style.transform = `translate(${sp.x}px, ${sp.y}px) translate(-50%, -100%)`;
      }
    }

    for (const rec of this.landmarkLabels.values()) {
      const sp = project(rec.worldPos);
      if (!sp) rec.el.style.display = 'none';
      else {
        rec.el.style.display = 'block';
        rec.el.style.transform = `translate(${sp.x}px, ${sp.y}px) translate(-50%, -100%)`;
      }
    }

    const now = performance.now();
    this.floatingTexts = this.floatingTexts.filter((ft) => {
      const age = (now - ft.start) / ft.duration;
      if (age >= 1) {
        ft.el.remove();
        return false;
      }
      const sp = project(ft.worldPos.add(new BABYLON.Vector3(0, age * 1.4, 0)));
      if (sp) {
        ft.el.style.opacity = String(1 - age * age);
        ft.el.style.transform = `translate(${sp.x}px, ${sp.y}px) translate(-50%, -50%)`;
      }
      return true;
    });
  }

  spawnFloatingText(gx, gy, text, kind = 'dmg') {
    const w = this.gridToWorld(gx, gy);
    const elev = this.sampleTerrainHeight(w.x, w.z);
    const el = document.createElement('div');
    el.className = `floating-text ${kind}`;
    el.textContent = text;
    this.overlayContainer.appendChild(el);
    this.floatingTexts.push({
      el,
      worldPos: new BABYLON.Vector3(w.x, elev + 1.25, w.z),
      start: performance.now(),
      duration: 1300,
    });
  }

  async animateMove(unitId, path) {
    const rec = this.unitNodes.get(unitId);
    if (!rec || !path || path.length < 2) return;
    const isVeh = UNIT_STATS[rec.unit.type].usesFuel;
    const stepMs = Math.max(85, Math.round(185 / this.animSpeed));

    for (let i = 1; i < path.length; i++) {
      const p0 = path[i - 1];
      const p1 = path[i];
      const w0 = this.gridToWorld(p0.x, p0.y);
      const w1 = this.gridToWorld(p1.x, p1.y);
      const targetYaw = -Math.atan2(p1.y - p0.y, p1.x - p0.x);

      await this.tween(stepMs, (t) => {
        const ease = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
        const cx = w0.x + (w1.x - w0.x) * ease;
        const cz = w0.z + (w1.z - w0.z) * ease;
        const cy = this.sampleUnitHeight(cx, cz);
        rec.root.position.set(cx, cy, cz);
        rec.root.rotation.y = this.lerpAngle(rec.root.rotation.y, targetYaw, Math.min(1, t * 2.5));
      });
      if (isVeh) this.stampTreadTrack((w0.x + w1.x) * 0.5, (w0.z + w1.z) * 0.5, targetYaw);
    }
    this.refreshUnitBadge(unitId);
  }

  async animateCombat(result, options = {}) {
    const atkRec = this.unitNodes.get(result.attacker.id);
    const defRec = this.unitNodes.get(result.defender.id);
    if (!atkRec || !defRec) return;
    const skipDestroyAnim = !!options.skipDestroyAnim;

    const fromPos = atkRec.root.position.clone().add(new BABYLON.Vector3(0, 0.55, 0));
    const toPos = defRec.root.position.clone().add(new BABYLON.Vector3(0, 0.45, 0));
    const aimYaw = -Math.atan2(result.defender.y - result.attacker.y, result.defender.x - result.attacker.x);
    await this.tween(Math.round(140 / this.animSpeed), (t) => {
      atkRec.root.rotation.y = this.lerpAngle(atkRec.root.rotation.y, aimYaw, t);
    });

    this.spawnMuzzleFlash(fromPos);
    const isArt = result.attacker.type === UNIT_TYPES.ARTILLERY;
    await this.fireProjectile(fromPos, toPos, isArt);
    this.spawnExplosion(toPos, result.defenderDestroyed ? 1.5 : 0.9);
    for (let i = 0; i < (isArt ? 4 : 2); i++) {
      this.spawnSmokePuff(toPos.add(new BABYLON.Vector3((Math.random() - 0.5) * 0.6, 0.2, (Math.random() - 0.5) * 0.6)), 0.34, 0.10, 2.2);
    }

    this.spawnFloatingText(
      result.defender.x,
      result.defender.y,
      result.isOverwatch ? `OVERWATCH -${result.damage}!` : `-${result.damage}${result.isCrit ? ' CRIT!' : ''}`,
      result.isCrit ? 'crit' : 'dmg'
    );

    if (result.defenderDestroyed) {
      if (!skipDestroyAnim) {
        this.spawnWreck(defRec.root.position);
        await this.animateDestroy(result.defender.id);
      }
    } else {
      this.refreshUnitBadge(result.defender.id);
    }

    if (result.counterDamage > 0 && !result.defenderDestroyed) {
      defRec.root.rotation.y = -Math.atan2(result.attacker.y - result.defender.y, result.attacker.x - result.defender.x);
      this.spawnMuzzleFlash(toPos);
      await this.fireProjectile(toPos, fromPos, false);
      this.spawnExplosion(fromPos, result.attackerDestroyed ? 1.4 : 0.75);
      this.spawnFloatingText(result.attacker.x, result.attacker.y, `-${result.counterDamage}`, 'dmg');
      if (result.attackerDestroyed && !skipDestroyAnim) {
        this.spawnWreck(atkRec.root.position);
        await this.animateDestroy(result.attacker.id);
      }
    }
    if (!result.attackerDestroyed || !skipDestroyAnim) {
      this.refreshUnitBadge(result.attacker.id);
    }
  }

  spawnMuzzleFlash(pos) {
    if (!this._vfxPools) this.initVfxPools();
    const pool = this._vfxPools.muzzles;
    const slot = pool[this._vfxPools.mfCursor];
    this._vfxPools.mfCursor = (this._vfxPools.mfCursor + 1) % pool.length;
    const flash = slot.mesh;
    flash.position.copyFrom(pos);
    flash.scaling.set(1.2, 1.2, 1.2);
    flash.visibility = 1.0;
    flash.setEnabled(true);
    this.runTween(90, (t) => {
      const s = 1.2 - t * 0.9;
      flash.scaling.set(s, s, s);
      flash.visibility = Math.max(0, 1 - t);
    }, { ignoreSkip: true }).then(() => {
      flash.setEnabled(false);
    });
  }

  spawnWreck(pos) {
    if (!this._vfxPools) this.initVfxPools();
    const pool = this._vfxPools.wrecks;
    const hulk = pool[this._vfxPools.wreckCursor];
    this._vfxPools.wreckCursor = (this._vfxPools.wreckCursor + 1) % pool.length;
    hulk.position.set(pos.x, pos.y + 0.16, pos.z);
    hulk.rotation.set(0.05, Math.random() * Math.PI, 0.08);
    hulk.setEnabled(true);
    if (!this.wrecks.includes(hulk)) {
      this.wrecks.push(hulk);
    }
  }

  async fireProjectile(start, end, highArc = false) {
    if (!this._vfxPools) this.initVfxPools();
    const pool = this._vfxPools.shells;
    const slot = pool[this._vfxPools.shlCursor];
    this._vfxPools.shlCursor = (this._vfxPools.shlCursor + 1) % pool.length;
    const shell = slot.mesh;
    shell.position.copyFrom(start);
    shell.setEnabled(true);

    const arcHeight = highArc ? 3.8 : 0.45;
    const dur = Math.round((highArc ? 400 : 190) / this.animSpeed);
    await this.runTween(dur, (t) => {
      shell.position.x = start.x + (end.x - start.x) * t;
      shell.position.z = start.z + (end.z - start.z) * t;
      shell.position.y = start.y + (end.y - start.y) * t + Math.sin(t * Math.PI) * arcHeight;
    }, { ignoreSkip: true });
    shell.setEnabled(false);
  }

  spawnExplosion(pos, scale = 1.0) {
    if (!this._vfxPools) this.initVfxPools();
    const pool = this._vfxPools.explosions;
    const slot = pool[this._vfxPools.expCursor];
    this._vfxPools.expCursor = (this._vfxPools.expCursor + 1) % pool.length;
    const flash = slot.mesh;
    flash.position.copyFrom(pos);
    flash.scaling.set(0.6 * scale, 0.6 * scale, 0.6 * scale);
    flash.visibility = 1.0;
    flash.setEnabled(true);
    this.runTween(340, (t) => {
      const s = (0.6 + t * 2.1) * scale;
      flash.scaling.set(s, s, s);
      flash.visibility = Math.max(0, 1 - t);
    }, { ignoreSkip: true }).then(() => {
      flash.setEnabled(false);
    });
  }

  async animateDestroy(unitId) {
    const rec = this.unitNodes.get(unitId);
    if (!rec) return;
    await this.tween(280, (t) => {
      const s = Math.max(0.01, 1 - t);
      rec.root.scaling.set(s, s, s);
    });
    rec.root.setEnabled(false);
    rec.labelEl.style.display = 'none';
  }

  lerpAngle(a, b, t) {
    let diff = ((b - a + Math.PI) % (Math.PI * 2)) - Math.PI;
    if (diff < -Math.PI) diff += Math.PI * 2;
    return a + diff * t;
  }

  tween(durationMs, onUpdate) {
    return this.runTween(durationMs, onUpdate, { ignoreSkip: true });
  }
}
