// Realistic Wartime WWII Sound Engine (Web Audio API — zero external files)
// Built on real acoustic synthesis (NO 1990s arcade beeps or cartoon sine sweeps!):
//  - Procedural Ardennes Valley Convolution Reverb (outdoor winter acoustic echo!)
//  - Waveshaper saturation/distortion for authentic supersonic muzzle cracks & TNT shockwaves
//  - Realistic multi-band TNT/C4 explosions + cracking stone/timber debris + rushing river splash
//  - Realistic Tank 88mm/75mm main gun blast + steel breech clank + metallic armor ricochets
//  - Realistic Infantry firefights with overlapping ballistic cracks + whistling bullets flying past
//  - Dynamic winter snowstorm wind ambience + somber low brass for unit surrenders

export class SoundFX {
  constructor() {
    this.ctx = null;
    this.masterGain = null;
    this.compressor = null;
    this.reverbNode = null;
    this.reverbSend = null;
    this.softClipCurve = null;
    this.noiseBuffer = null;
    this.brownNoiseBuffer = null;

    this.muted = false;
    this.ambienceGain = null;
    this.windFilter1 = null;
    this.windFilter2 = null;
    this.snowHissGain = null;
    this.ambienceStarted = false;
    this.rumbleTimer = null;
    this.weatherMode = 'snow_fog';
  }

  getOut() {
    return this.masterGain || (this.ctx ? this.ctx.destination : null);
  }

  ensureContext() {
    if (this.muted) return null;
    if (!this.ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (AC) {
        this.ctx = new AC();
        this.masterGain = this.ctx.createGain();
        this.masterGain.gain.value = this.muted ? 0 : 0.92;

        this.compressor = this.ctx.createDynamicsCompressor();
        this.compressor.threshold.value = -12;
        this.compressor.knee.value = 16;
        this.compressor.ratio.value = 8;
        this.compressor.attack.value = 0.002;
        this.compressor.release.value = 0.18;

        this.masterGain.connect(this.compressor).connect(this.ctx.destination);

        // Pre-build shared acoustic buffers & outdoor Ardennes valley reverb ONCE!
        this.buildSharedAudioAssets();
      }
    }
    if (this.ctx && this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    if (this.ctx && !this.ambienceStarted) {
      this.startAmbience();
    }
    return this.ctx;
  }

  buildSharedAudioAssets() {
    const ctx = this.ctx;
    const sr = ctx.sampleRate;

    // 1) Waveshaper saturation curve for gritty real-world ballistic transients
    const curve = new Float32Array(1024);
    for (let i = 0; i < 1024; i++) {
      const x = (i * 2) / 1024 - 1;
      curve[i] = Math.tanh(x * 3.8);
    }
    this.softClipCurve = curve;

    // 2) Reusable 1.5-second white noise buffer (zero per-shot buffer allocation!)
    const wBuf = ctx.createBuffer(1, Math.floor(sr * 1.5), sr);
    const wData = wBuf.getChannelData(0);
    for (let i = 0; i < wData.length; i++) wData[i] = Math.random() * 2 - 1;
    this.noiseBuffer = wBuf;

    // 3) Reusable 2.0-second deep brown/red noise buffer for real-world explosion concussion & rumble
    const bBuf = ctx.createBuffer(1, Math.floor(sr * 2.0), sr);
    const bData = bBuf.getChannelData(0);
    let last = 0;
    for (let i = 0; i < bData.length; i++) {
      const white = Math.random() * 2 - 1;
      last = (last + 0.035 * white) / 1.035;
      bData[i] = Math.max(-1, Math.min(1, last * 4.5));
    }
    this.brownNoiseBuffer = bBuf;

    // 4) Procedural outdoor Ardennes valley stereo impulse response (1.0s cold winter echo — fast one-time build!)
    try {
      const irLen = Math.floor(sr * 1.0);
      const irBuf = ctx.createBuffer(2, irLen, sr);
      for (let ch = 0; ch < 2; ch++) {
        const d = irBuf.getChannelData(ch);
        let lp = 0;
        for (let i = 0; i < irLen; i++) {
          const decay = Math.pow(1 - i / irLen, 2.8);
          const raw = (Math.random() * 2 - 1) * decay;
          // Dampen highs over distance like sound echoing off snowy pine ridges
          lp = lp * 0.72 + raw * 0.28;
          d[i] = lp;
        }
      }
      this.reverbNode = ctx.createConvolver();
      this.reverbNode.buffer = irBuf;
      this.reverbSend = ctx.createGain();
      this.reverbSend.gain.value = 0.34;
      this.reverbSend.connect(this.reverbNode).connect(this.masterGain);
    } catch (e) {
      this.reverbSend = null;
    }
  }

  connectWithEcho(node, echoAmount = 0.45) {
    node.connect(this.getOut());
    if (this.reverbSend && echoAmount > 0) {
      const send = this.ctx.createGain();
      send.gain.value = echoAmount;
      node.connect(send).connect(this.reverbSend);
    }
  }

  setMuted(muted) {
    this.muted = muted;
    if (!muted) this.ensureContext();
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(muted ? 0 : 0.92, this.ctx.currentTime, 0.04);
    }
    if (!muted) {
      this.setWeatherAmbience(this.weatherMode);
      if (this.ctx && !this.rumbleTimer) this.scheduleDistantArtillery();
    } else if (this.rumbleTimer) {
      clearInterval(this.rumbleTimer);
      this.rumbleTimer = null;
    }
  }

  setWeatherAmbience(weatherId) {
    this.weatherMode = weatherId || 'snow_fog';
    if (!this.ctx || !this.ambienceGain) return;
    const now = this.ctx.currentTime;
    const isClear = this.weatherMode === 'clear_day';
    this.ambienceGain.gain.setTargetAtTime(isClear ? 0.028 : 0.088, now, 1.2);
    if (this.snowHissGain) {
      this.snowHissGain.gain.setTargetAtTime(isClear ? 0.006 : 0.036, now, 1.2);
    }
    if (this.windFilter1) {
      this.windFilter1.frequency.setTargetAtTime(isClear ? 250 : 410, now, 1.2);
    }
  }

  startAmbience() {
    if (!this.ctx || this.ambienceStarted) return;
    this.ambienceStarted = true;
    const ctx = this.ctx;

    const bufLen = ctx.sampleRate * 4;
    const pinkBuf = ctx.createBuffer(1, bufLen, ctx.sampleRate);
    const pData = pinkBuf.getChannelData(0);
    let b0 = 0, b1 = 0, b2 = 0, b3 = 0;
    for (let i = 0; i < bufLen; i++) {
      const white = Math.random() * 2 - 1;
      b0 = 0.99765 * b0 + white * 0.0990460;
      b1 = 0.96300 * b1 + white * 0.2965164;
      b2 = 0.57000 * b2 + white * 1.0526913;
      b3 = 0.1848 * white;
      pData[i] = Math.max(-1, Math.min(1, (b0 + b1 + b2 + b3) * 0.16));
    }

    const windSrc = ctx.createBufferSource();
    windSrc.buffer = pinkBuf;
    windSrc.loop = true;

    const wf1 = ctx.createBiquadFilter();
    wf1.type = 'bandpass';
    wf1.frequency.value = this.weatherMode === 'clear_day' ? 250 : 410;
    wf1.Q.value = 2.4;
    this.windFilter1 = wf1;

    const wf2 = ctx.createBiquadFilter();
    wf2.type = 'bandpass';
    wf2.frequency.value = 175;
    wf2.Q.value = 1.4;
    this.windFilter2 = wf2;

    const lfo1 = ctx.createOscillator();
    const lfo1Gain = ctx.createGain();
    lfo1.frequency.value = 0.12;
    lfo1Gain.gain.value = 205;
    lfo1.connect(lfo1Gain).connect(wf1.frequency);
    lfo1.start();

    const lfo2 = ctx.createOscillator();
    const lfo2Gain = ctx.createGain();
    lfo2.frequency.value = 0.065;
    lfo2Gain.gain.value = 70;
    lfo2.connect(lfo2Gain).connect(wf2.frequency);
    lfo2.start();

    this.ambienceGain = ctx.createGain();
    this.ambienceGain.gain.value = this.weatherMode === 'clear_day' ? 0.028 : 0.088;

    windSrc.connect(wf1).connect(this.ambienceGain).connect(this.getOut());
    windSrc.connect(wf2).connect(this.ambienceGain);
    windSrc.start();

    const hissSrc = ctx.createBufferSource();
    hissSrc.buffer = pinkBuf;
    hissSrc.loop = true;
    const hp = ctx.createBiquadFilter();
    hp.type = 'bandpass';
    hp.frequency.value = 1900;
    hp.Q.value = 0.8;

    const hissLfo = ctx.createOscillator();
    const hissLfoGain = ctx.createGain();
    hissLfo.frequency.value = 0.18;
    hissLfoGain.gain.value = 500;
    hissLfo.connect(hissLfoGain).connect(hp.frequency);
    hissLfo.start();

    this.snowHissGain = ctx.createGain();
    this.snowHissGain.gain.value = this.weatherMode === 'clear_day' ? 0.006 : 0.036;
    hissSrc.connect(hp).connect(this.snowHissGain).connect(this.getOut());
    hissSrc.start();

    this.scheduleDistantArtillery();
  }

  scheduleDistantArtillery() {
    if (this.rumbleTimer) clearInterval(this.rumbleTimer);
    this.rumbleTimer = setInterval(() => {
      if (this.muted || !this.ctx || this.ctx.state !== 'running') return;
      if (Math.random() < 0.45) this.playDistantRumble();
    }, 9000);
  }

  playDistantRumble() {
    if (this.muted || !this.ctx || !this.brownNoiseBuffer) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = this.brownNoiseBuffer;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(105, now);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(0.08, now + 0.25);
    g.gain.exponentialRampToValueAtTime(0.001, now + 1.5);
    src.connect(lp).connect(g).connect(this.getOut());
    src.start(now, Math.random() * 0.5, 1.55);
  }

  playClick() {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(1600, now);
    bp.Q.value = 4.0;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.07, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.032);
    src.connect(bp).connect(g).connect(this.getOut());
    src.start(now, Math.random() * 0.5, 0.035);
  }

  // ==================== REALISTIC MULTI-BAND EXPLOSION (NO ARCADE BEEPS!) ====================
  // Combines: (1) Waveshaped supersonic blast crack, (2) Deep sub-bass pressure concussion,
  // (3) Mid-low dirt/masonry blast body, (4) Outdoor Ardennes valley reverb tail!
  playRealExplosion(intensity = 1.0, delaySec = 0) {
    const ctx = this.ensureContext();
    if (!ctx || !this.noiseBuffer || !this.brownNoiseBuffer) return;
    const t = Math.max(ctx.currentTime, ctx.currentTime + delaySec);

    // Layer 1: Supersonic pressure wave crack (sharp 45ms waveshaped burst)
    const crack = ctx.createBufferSource();
    crack.buffer = this.noiseBuffer;
    const shaper = ctx.createWaveShaper();
    shaper.curve = this.softClipCurve;
    const crackFilter = ctx.createBiquadFilter();
    crackFilter.type = 'bandpass';
    crackFilter.frequency.setValueAtTime(1400, t);
    crackFilter.frequency.exponentialRampToValueAtTime(220, t + 0.14);
    crackFilter.Q.value = 0.7;
    const crackGain = ctx.createGain();
    crackGain.gain.setValueAtTime(0.42 * intensity, t);
    crackGain.gain.exponentialRampToValueAtTime(0.001, t + 0.16);
    crack.connect(shaper).connect(crackFilter).connect(crackGain);
    this.connectWithEcho(crackGain, 0.55);
    crack.start(t, Math.random() * 0.4, 0.18);

    // Layer 2: Deep chest-thumping brown-noise shockwave concussion (1.2s–2.0s)
    const boomDur = 1.05 + intensity * 0.75;
    const boom = ctx.createBufferSource();
    boom.buffer = this.brownNoiseBuffer;
    const boomLp = ctx.createBiquadFilter();
    boomLp.type = 'lowpass';
    boomLp.frequency.setValueAtTime(290 * intensity, t);
    boomLp.frequency.exponentialRampToValueAtTime(42, t + boomDur);
    boomLp.Q.value = 1.2;
    const boomGain = ctx.createGain();
    boomGain.gain.setValueAtTime(0.001, t);
    boomGain.gain.linearRampToValueAtTime(0.68 * intensity, t + 0.018);
    boomGain.gain.exponentialRampToValueAtTime(0.001, t + boomDur);
    boom.connect(boomLp).connect(boomGain);
    this.connectWithEcho(boomGain, 0.70);
    boom.start(t, Math.random() * 0.5, boomDur + 0.05);

    // Layer 3: Subtle sub-bass earth thump (52 Hz -> 22 Hz, buried under noise so it feels physical, never synth!)
    const sub = ctx.createOscillator();
    const subGain = ctx.createGain();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(56, t);
    sub.frequency.exponentialRampToValueAtTime(22, t + 0.42);
    subGain.gain.setValueAtTime(0.32 * intensity, t);
    subGain.gain.exponentialRampToValueAtTime(0.001, t + 0.46);
    sub.connect(subGain).connect(this.getOut());
    sub.start(t);
    sub.stop(t + 0.48);
  }

  // Realistic 88mm / 75mm Tank Main Gun Firing (sharp muzzle blast + breech steel clank + echo)
  playTankMainGun(isHeavy = true, delaySec = 0) {
    const ctx = this.ensureContext();
    if (!ctx || !this.noiseBuffer || !this.brownNoiseBuffer) return;
    const t = Math.max(ctx.currentTime, ctx.currentTime + delaySec);

    // Sharp hyper-velocity muzzle bark (waveshaped high-pressure snap)
    const bark = ctx.createBufferSource();
    bark.buffer = this.noiseBuffer;
    const shaper = ctx.createWaveShaper();
    shaper.curve = this.softClipCurve;
    const hp = ctx.createBiquadFilter();
    hp.type = 'bandpass';
    hp.frequency.setValueAtTime(isHeavy ? 950 : 1250, t);
    hp.frequency.exponentialRampToValueAtTime(160, t + 0.24);
    hp.Q.value = 0.65;
    const barkGain = ctx.createGain();
    barkGain.gain.setValueAtTime(isHeavy ? 0.52 : 0.40, t);
    barkGain.gain.exponentialRampToValueAtTime(0.001, t + 0.28);
    bark.connect(shaper).connect(hp).connect(barkGain);
    this.connectWithEcho(barkGain, 0.65);
    bark.start(t, Math.random() * 0.5, 0.30);

    // Cannon barrel low concussion punch
    const thump = ctx.createBufferSource();
    thump.buffer = this.brownNoiseBuffer;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(isHeavy ? 220 : 280, t);
    lp.frequency.exponentialRampToValueAtTime(48, t + 0.68);
    const tGain = ctx.createGain();
    tGain.gain.setValueAtTime(isHeavy ? 0.55 : 0.42, t);
    tGain.gain.exponentialRampToValueAtTime(0.001, t + 0.72);
    thump.connect(lp).connect(tGain);
    this.connectWithEcho(tGain, 0.55);
    thump.start(t, Math.random() * 0.5, 0.75);

    // Metallic steel breech recoil clank (bandpassed noise transient, NO square wave!)
    this.scheduleSteelClank(t + 0.13, 0.12);
  }

  playCannon(heavy = false, delaySec = 0) {
    this.playRealExplosion(heavy ? 1.15 : 0.72, delaySec);
  }

  // ==================== REALISTIC BALLISTIC GUNSHOTS, WHISTLING BULLETS & ARMOR RICOCHETS ====================
  scheduleBallisticShot(startTime, brightness = 1650, vol = 0.16) {
    const ctx = this.ctx;
    if (!ctx || this.muted || !this.noiseBuffer) return;
    const t = Math.max(ctx.currentTime, startTime);

    // 1) Crisp 12ms supersonic muzzle crack
    const snap = ctx.createBufferSource();
    snap.buffer = this.noiseBuffer;
    const shaper = ctx.createWaveShaper();
    shaper.curve = this.softClipCurve;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(brightness + (Math.random() - 0.5) * 400, t);
    bp.Q.value = 0.9;
    const g = ctx.createGain();
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.068);
    snap.connect(shaper).connect(bp).connect(g);
    this.connectWithEcho(g, 0.36);
    snap.start(t, Math.random() * 0.9, 0.075);

    // 2) Short gunpowder punch body (240 Hz)
    const punch = ctx.createBufferSource();
    punch.buffer = this.brownNoiseBuffer;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(340, t);
    const pg = ctx.createGain();
    pg.gain.setValueAtTime(vol * 0.65, t);
    pg.gain.exponentialRampToValueAtTime(0.001, t + 0.085);
    punch.connect(lp).connect(pg).connect(this.getOut());
    punch.start(t, Math.random() * 0.8, 0.09);
  }

  // Realistic bullet WHIZZING / WHISTLING past in a firefight (Doppler-filtered air tear!)
  scheduleBulletWhiz(startTime) {
    const ctx = this.ctx;
    if (!ctx || this.muted || !this.noiseBuffer) return;
    const t = Math.max(ctx.currentTime, startTime);
    const dur = 0.14 + Math.random() * 0.08;

    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.Q.value = 11.5; // High-Q whistling air resonance!
    const startFreq = 2900 + Math.random() * 1400;
    bp.frequency.setValueAtTime(startFreq, t);
    bp.frequency.exponentialRampToValueAtTime(startFreq * 0.28, t + dur);

    const g = ctx.createGain();
    g.gain.setValueAtTime(0.001, t);
    g.gain.linearRampToValueAtTime(0.09, t + dur * 0.28);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    src.connect(bp).connect(g).connect(this.getOut());
    src.start(t, Math.random() * 0.8, dur + 0.02);
  }

  // Realistic steel armor RICOCHET (sharp steel impact crack + resonant metallic zing off sloped hull!)
  scheduleArmorRicochet(startTime) {
    const ctx = this.ctx;
    if (!ctx || this.muted || !this.noiseBuffer) return;
    const t = Math.max(ctx.currentTime, startTime);

    // Sharp metallic steel strike transient
    const strike = ctx.createBufferSource();
    strike.buffer = this.noiseBuffer;
    const strikeBp = ctx.createBiquadFilter();
    strikeBp.type = 'bandpass';
    strikeBp.frequency.setValueAtTime(4200, t);
    strikeBp.Q.value = 3.5;
    const sg = ctx.createGain();
    sg.gain.setValueAtTime(0.18, t);
    sg.gain.exponentialRampToValueAtTime(0.001, t + 0.025);
    strike.connect(strikeBp).connect(sg).connect(this.getOut());
    strike.start(t, Math.random() * 0.5, 0.03);

    // High-Q resonant filtered noise ricochet whine (sounds like real spinning lead/steel glancing off tank armor!)
    const dur = 0.24 + Math.random() * 0.12;
    const zing = ctx.createBufferSource();
    zing.buffer = this.noiseBuffer;
    const zBp = ctx.createBiquadFilter();
    zBp.type = 'bandpass';
    zBp.Q.value = 28;
    const f0 = 2800 + Math.random() * 1600;
    zBp.frequency.setValueAtTime(f0, t + 0.01);
    zBp.frequency.exponentialRampToValueAtTime(f0 * 0.34, t + dur);
    const zg = ctx.createGain();
    zg.gain.setValueAtTime(0.16, t + 0.01);
    zg.gain.exponentialRampToValueAtTime(0.001, t + dur);
    zing.connect(zBp).connect(zg);
    this.connectWithEcho(zg, 0.45);
    zing.start(t + 0.01, Math.random() * 0.8, dur + 0.02);
  }

  scheduleSteelClank(startTime, vol = 0.10) {
    const ctx = this.ctx;
    if (!ctx || this.muted || !this.noiseBuffer) return;
    const t = Math.max(ctx.currentTime, startTime);
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(1950 + Math.random() * 600, t);
    bp.Q.value = 9.0;
    const g = ctx.createGain();
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.055);
    src.connect(bp).connect(g).connect(this.getOut());
    src.start(t, Math.random() * 0.5, 0.06);
  }

  scheduleDebrisRumble(startTime, count = 14) {
    const ctx = this.ctx;
    if (!ctx || this.muted || !this.noiseBuffer) return;
    const t0 = Math.max(ctx.currentTime, startTime);
    for (let i = 0; i < count; i++) {
      const t = t0 + i * 0.085 + Math.random() * 0.07;
      const src = ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(420 + Math.random() * 1400, t);
      bp.Q.value = 1.6;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.09 * (1 - i / (count * 1.15)), t);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.09);
      src.connect(bp).connect(g).connect(this.getOut());
      src.start(t, Math.random() * 0.8, 0.10);
    }
  }

  // ==================== UNIT-SPECIFIC MOVEMENT AUDIO ====================
  playUnitMove(unitType) {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;

    if (unitType === 'heavy_tank' || unitType === 'medium_tank') {
      const isHeavy = unitType === 'heavy_tank';
      const osc = ctx.createOscillator();
      const lp = ctx.createBiquadFilter();
      const gain = ctx.createGain();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(isHeavy ? 38 : 50, now);
      osc.frequency.linearRampToValueAtTime(isHeavy ? 52 : 66, now + 0.28);
      osc.frequency.linearRampToValueAtTime(isHeavy ? 36 : 46, now + 0.62);
      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(isHeavy ? 140 : 185, now);
      gain.gain.setValueAtTime(0.085, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.65);
      osc.connect(lp).connect(gain).connect(this.getOut());
      osc.start(now);
      osc.stop(now + 0.68);
      for (let i = 0; i < 5; i++) this.scheduleSteelClank(now + 0.06 + i * 0.11, 0.055);
    } else if (unitType === 'supply' || unitType === 'recon' || unitType === 'artillery') {
      const osc = ctx.createOscillator();
      const lp = ctx.createBiquadFilter();
      const g = ctx.createGain();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(72, now);
      osc.frequency.linearRampToValueAtTime(108, now + 0.24);
      osc.frequency.linearRampToValueAtTime(80, now + 0.48);
      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(240, now);
      g.gain.setValueAtTime(0.06, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.50);
      osc.connect(lp).connect(g).connect(this.getOut());
      osc.start(now);
      osc.stop(now + 0.52);
    } else {
      for (let i = 0; i < 4; i++) this.scheduleSnowCrunch(now + i * 0.125);
    }
  }

  playMove(isArmor = true) {
    this.playUnitMove(isArmor ? 'medium_tank' : 'infantry');
  }

  scheduleSnowCrunch(startTime) {
    const ctx = this.ctx;
    if (!ctx || this.muted || !this.noiseBuffer) return;
    const t = Math.max(ctx.currentTime, startTime);
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(2400 + Math.random() * 500, t);
    bp.Q.value = 1.4;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.055, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.065);
    src.connect(bp).connect(g).connect(this.getOut());
    src.start(t, Math.random() * 0.6, 0.07);
  }

  // ==================== REALISTIC UNIT-SPECIFIC BATTLE AUDIO ====================
  playUnitBattle(attackerType, defenderType, defenderDestroyed = false, attackerFaction = 'germany') {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    const targetIsArmor = defenderType === 'heavy_tank' || defenderType === 'medium_tank' || defenderType === 'recon';

    if (attackerType === 'infantry' || attackerType === 'airborne' || attackerType === 'engineer') {
      // ===== INFANTRY FIREFIGHT: BALLISTIC GUNS BLAZING + WHISTLING BULLETS + GRENADE BLASTS =====
      const isGerman = attackerFaction === 'germany';
      const shots = isGerman ? 14 : 10;
      const step = isGerman ? 0.052 : 0.082;
      for (let i = 0; i < shots; i++) {
        const st = now + i * step + Math.random() * 0.025;
        this.scheduleBallisticShot(st, isGerman ? 1850 : 1380, 0.16);
        // Whistling bullets flying overhead!
        if (i % 3 === 1) this.scheduleBulletWhiz(st + 0.04);
        // If shooting at armor, bullets ricochet off steel!
        if (targetIsArmor && i % 3 === 2) this.scheduleArmorRicochet(st + 0.05);
      }
      // Overlapping return-fire rifle shots & whizzes
      for (let i = 0; i < 6; i++) {
        const st = now + 0.22 + i * 0.11 + Math.random() * 0.03;
        this.scheduleBallisticShot(st, 1520, 0.12);
        if (i % 2 === 0) this.scheduleBulletWhiz(st + 0.03);
      }
      // Realistic hand grenade / mortar explosions right inside the firefight
      this.playRealExplosion(0.68, 0.34);
      this.playRealExplosion(defenderDestroyed ? 1.05 : 0.62, 0.78);
    } else if (attackerType === 'heavy_tank' || attackerType === 'medium_tank') {
      // ===== ARMOR ENGAGEMENT: 88mm/75mm MAIN GUN + COAX MG + REAL STEEL RICOCHET SHOTS =====
      const isHeavy = attackerType === 'heavy_tank';
      this.playUnitMove(attackerType);
      this.playTankMainGun(isHeavy, 0);
      // Coaxial MG burst + whistling rounds
      for (let i = 0; i < 8; i++) {
        const st = now + 0.24 + i * 0.064;
        this.scheduleBallisticShot(st, 1680, 0.12);
        if (i % 4 === 1) this.scheduleBulletWhiz(st + 0.04);
      }
      // Realistic armor ricochet & steel impact pings
      this.scheduleArmorRicochet(now + 0.20);
      this.scheduleArmorRicochet(now + 0.46);
      if (targetIsArmor) this.scheduleArmorRicochet(now + 0.66);
      // Shell impact explosion on target
      this.playRealExplosion(defenderDestroyed ? 1.25 : 0.85, 0.28);
    } else if (attackerType === 'artillery') {
      const isNebelwerfer = attackerFaction === 'germany';
      if (isNebelwerfer) {
        for (let i = 0; i < 3; i++) this.scheduleRocketWhoosh(now + i * 0.16);
      } else {
        this.playTankMainGun(true, 0);
        this.playTankMainGun(true, 0.18);
      }
      this.scheduleArtilleryWhistle(now + 0.25);
      this.playRealExplosion(1.15, 0.62);
      this.playRealExplosion(0.90, 0.84);
      this.playRealExplosion(1.10, 1.04);
    } else if (attackerType === 'recon') {
      for (let i = 0; i < 5; i++) {
        this.scheduleBallisticShot(now + i * 0.11, 820, 0.18);
        if (i % 2 === 0) this.scheduleBulletWhiz(now + i * 0.11 + 0.04);
      }
      if (targetIsArmor) {
        this.scheduleArmorRicochet(now + 0.18);
        this.scheduleArmorRicochet(now + 0.42);
      }
      this.playRealExplosion(0.65, 0.38);
    } else {
      for (let i = 0; i < 5; i++) this.scheduleBallisticShot(now + i * 0.09, 1450, 0.13);
    }
  }

  // Dramatic Unit Destruction Cutscene Audio (ammo cook-off explosion + flying steel debris!)
  playUnitDestroyedCinematic(isArmor = true) {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    this.playRealExplosion(isArmor ? 1.35 : 1.05, 0.15);
    if (isArmor) {
      this.scheduleArmorRicochet(now + 0.05);
      this.playRealExplosion(1.15, 0.68); // Secondary ammo rack cook-off!
      this.scheduleDebrisRumble(now + 0.55, 16);
    } else {
      this.scheduleBulletWhiz(now + 0.08);
      this.scheduleDebrisRumble(now + 0.35, 10);
    }
  }

  // Solemn Surrender Cutscene Audio (~7.4s): somber low brass chord + footsteps in snow
  playSurrenderCinematic() {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;

    // Somber minor low brass chord (D2, F2, A2) swelling slowly over the snowy Ardennes
    [73.42, 87.31, 110.0].forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const lp = ctx.createBiquadFilter();
      const g = ctx.createGain();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(freq, now + 0.3);
      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(280, now + 0.3);
      g.gain.setValueAtTime(0.001, now + 0.3);
      g.gain.linearRampToValueAtTime(idx === 0 ? 0.048 : 0.032, now + 2.4);
      g.gain.linearRampToValueAtTime(0.028, now + 5.6);
      g.gain.exponentialRampToValueAtTime(0.001, now + 7.2);
      osc.connect(lp).connect(g);
      this.connectWithEcho(g, 0.75);
      osc.start(now + 0.3);
      osc.stop(now + 7.3);
    });

    // Slow crunching footsteps marching across snow (2.4s -> 5.4s)
    for (let i = 0; i < 10; i++) {
      this.scheduleSnowCrunch(now + 2.4 + i * 0.28);
    }
  }

  scheduleArtilleryWhistle(startTime) {
    const ctx = this.ctx;
    if (!ctx || this.muted || !this.noiseBuffer) return;
    const t = Math.max(ctx.currentTime, startTime);
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.Q.value = 18;
    bp.frequency.setValueAtTime(1250, t);
    bp.frequency.exponentialRampToValueAtTime(420, t + 0.44);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.005, t);
    g.gain.linearRampToValueAtTime(0.11, t + 0.22);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.46);
    src.connect(bp).connect(g).connect(this.getOut());
    src.start(t, Math.random() * 0.5, 0.48);
  }

  scheduleRocketWhoosh(startTime) {
    const ctx = this.ctx;
    if (!ctx || this.muted || !this.noiseBuffer) return;
    const t = Math.max(ctx.currentTime, startTime);
    const dur = 0.55;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(1800, t);
    bp.frequency.exponentialRampToValueAtTime(420, t + dur);
    bp.Q.value = 2.6;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.13, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    src.connect(bp).connect(g).connect(this.getOut());
    src.start(t, Math.random() * 0.5, dur + 0.02);
  }

  // Realistic Bridge Demolition Audio: mechanical plunger click + fuse sizzle -> MASSIVE triple TNT blasts -> collapsing rubble -> icy river splash!
  playBridgeDetonationCinematic() {
    const ctx = this.ensureContext();
    if (!ctx || !this.noiseBuffer) return;
    const now = ctx.currentTime;

    // 1) Mechanical plunger click + burning demolition fuse sizzle (NO 1990s arcade beeps!)
    this.scheduleSteelClank(now + 0.22, 0.14);
    const fuse = ctx.createBufferSource();
    fuse.buffer = this.noiseBuffer;
    const fBp = ctx.createBiquadFilter();
    fBp.type = 'bandpass';
    fBp.frequency.setValueAtTime(3400, now + 0.28);
    fBp.Q.value = 1.4;
    const fg = ctx.createGain();
    fg.gain.setValueAtTime(0.065, now + 0.28);
    fg.gain.exponentialRampToValueAtTime(0.001, now + 1.55);
    fuse.connect(fBp).connect(fg).connect(this.getOut());
    fuse.start(now + 0.28, 0.1, 1.3);

    // 2) Massive sequential TNT pier detonations (1.60s, 1.84s, 2.08s)
    this.playRealExplosion(1.30, 1.60);
    this.playRealExplosion(1.45, 1.84);
    this.playRealExplosion(1.30, 2.08);

    // 3) Collapsing masonry & steel girder rubble (2.1s -> 3.4s)
    this.scheduleDebrisRumble(now + 2.05, 18);

    // 4) Heavy rushing icy river splash (2.15s -> 3.85s)
    const splashStart = now + 2.15;
    const dur = 1.70;
    const splash = ctx.createBufferSource();
    splash.buffer = this.noiseBuffer;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(1450, splashStart);
    bp.frequency.exponentialRampToValueAtTime(260, splashStart + dur);
    bp.Q.value = 0.7;
    const sg = ctx.createGain();
    sg.gain.setValueAtTime(0.001, splashStart);
    sg.gain.linearRampToValueAtTime(0.24, splashStart + 0.14);
    sg.gain.exponentialRampToValueAtTime(0.001, splashStart + dur);
    splash.connect(bp).connect(sg);
    this.connectWithEcho(sg, 0.40);
    splash.start(splashStart, Math.random() * 0.2, dur + 0.05);
  }

  playAirStrikeCinematic() {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;

    const osc1 = ctx.createOscillator();
    const osc2 = ctx.createOscillator();
    const lp = ctx.createBiquadFilter();
    const engGain = ctx.createGain();
    osc1.type = 'sawtooth';
    osc2.type = 'triangle';
    osc1.frequency.setValueAtTime(155, now);
    osc1.frequency.linearRampToValueAtTime(225, now + 2.3);
    osc1.frequency.exponentialRampToValueAtTime(92, now + 4.8);
    osc2.frequency.setValueAtTime(77.5, now);
    osc2.frequency.linearRampToValueAtTime(112.5, now + 2.3);
    osc2.frequency.exponentialRampToValueAtTime(46, now + 4.8);

    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(380, now);
    lp.frequency.linearRampToValueAtTime(780, now + 2.4);
    lp.frequency.exponentialRampToValueAtTime(260, now + 4.8);

    engGain.gain.setValueAtTime(0.005, now);
    engGain.gain.linearRampToValueAtTime(0.11, now + 1.8);
    engGain.gain.linearRampToValueAtTime(0.15, now + 3.0);
    engGain.gain.exponentialRampToValueAtTime(0.001, now + 5.1);

    osc1.connect(lp);
    osc2.connect(lp);
    lp.connect(engGain).connect(this.getOut());
    osc1.start(now);
    osc2.start(now);
    osc1.stop(now + 5.2);
    osc2.stop(now + 5.2);

    for (let i = 0; i < 14; i++) {
      this.scheduleBallisticShot(now + 1.9 + i * 0.085, 1480, 0.14);
      if (i % 3 === 0) this.scheduleBulletWhiz(now + 1.94 + i * 0.085);
    }
    for (let i = 0; i < 4; i++) this.scheduleRocketWhoosh(now + 2.55 + i * 0.14);
    this.playRealExplosion(1.25, 3.55);
    this.playRealExplosion(1.15, 3.76);
    this.playRealExplosion(1.30, 3.98);
  }

  playFogClearingCinematic() {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;

    [130.8, 196.0, 261.6].forEach((freq) => {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, now + 1.4);
      g.gain.setValueAtTime(0.001, now + 1.4);
      g.gain.linearRampToValueAtTime(0.032, now + 3.0);
      g.gain.exponentialRampToValueAtTime(0.001, now + 5.6);
      osc.connect(g);
      this.connectWithEcho(g, 0.65);
      osc.start(now + 1.4);
      osc.stop(now + 5.7);
    });

    for (const detune of [-4, 0, 5]) {
      const osc = ctx.createOscillator();
      const lp = ctx.createBiquadFilter();
      const g = ctx.createGain();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(124 + detune, now + 3.2);
      osc.frequency.exponentialRampToValueAtTime(76 + detune * 0.5, now + 6.2);
      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(340, now + 3.2);
      g.gain.setValueAtTime(0.002, now + 3.2);
      g.gain.linearRampToValueAtTime(0.055, now + 4.7);
      g.gain.exponentialRampToValueAtTime(0.001, now + 6.3);
      osc.connect(lp).connect(g).connect(this.getOut());
      osc.start(now + 3.2);
      osc.stop(now + 6.4);
    }
  }

  playRadioStatic() {
    const ctx = this.ensureContext();
    if (!ctx || !this.noiseBuffer) return;
    const now = ctx.currentTime;
    const noise = ctx.createBufferSource();
    noise.buffer = this.noiseBuffer;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(2200, now);
    bp.Q.value = 3.2;
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.11, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.18);
    noise.connect(bp).connect(gain).connect(this.getOut());
    noise.start(now, Math.random() * 0.4, 0.19);
  }

  playAirStrike() { this.playAirStrikeCinematic(); }

  playBreakdown() {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    this.scheduleSteelClank(now, 0.14);
    this.scheduleSteelClank(now + 0.11, 0.11);
    this.scheduleSteelClank(now + 0.24, 0.08);
  }

  playAlert() {
    const ctx = this.ensureContext();
    if (!ctx) return;
    this.playRadioStatic();
  }

  playFuel() {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(340, now);
    osc.frequency.exponentialRampToValueAtTime(640, now + 0.20);
    gain.gain.setValueAtTime(0.08, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.22);
    osc.connect(gain).connect(this.getOut());
    osc.start(now);
    osc.stop(now + 0.24);
  }
}
