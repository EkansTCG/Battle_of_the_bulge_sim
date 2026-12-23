import { DIFFICULTIES, FACTIONS, FACTION_META, GAME_PHASES, PLAY_MODES, UNIT_STATS } from './constants.js';
import { GameState } from './engine/gameState.js';
import { TacticalAI } from './engine/ai.js';
import { BattleScene3D } from './render/scene3d.js';
import { CutsceneDirector } from './render/cutscenes.js';
import { BattleHUD } from './ui/hud.js';
import { SoundFX } from './audio.js';

class BulgeGameApp {
  constructor() {
    this.state = new GameState('bulge', FACTIONS.GERMANY, 'medium');
    this.ai = new TacticalAI();
    this.sfx = new SoundFX();

    this.selectedUnitId = null;
    this.reachableTiles = new Map();
    this.attackTargets = [];
    this.plannedFromCoord = null; // For WeGo move-then-attack plotting!
    this.hoveredCoord = null;
    this.isAnimating = false;
    this.airStrikeMode = false;
    this.playbackSpeed = 1;
    this.nextUnitCursor = 0;

    const canvas = document.getElementById('renderCanvas');
    const overlay = document.getElementById('world-overlay');

    this.scene3d = new BattleScene3D(canvas, overlay, {
      onTileClick: (x, y) => this.handleTileClick(x, y),
      onTileHover: (coord) => this.handleTileHover(coord),
    });

    this.cutscenes = new CutsceneDirector(this.scene3d, this.sfx);
    // Pre-allocate ALL cutscene meshes & materials ONCE at startup so cutscenes trigger with zero allocation spikes
    this.cutscenes.prewarmPools();

    this.hud = new BattleHUD({
      onSwitchFaction: (faction, keepModalOpen) => this.switchFaction(faction, keepModalOpen),
      onChangeDifficulty: (diff, keepModalOpen) => this.changeDifficulty(diff, keepModalOpen),
      onChangeMode: (mode) => this.changePlayMode(mode),
      onToggleAirStrike: () => this.toggleAirStrikeMode(),
      onSpawnUSTruck: () => this.handleSpawnUSTruck(),
      onRequestAssessment: () => this.handleRequestAssessment(),
      onResumeFromAssess: () => this.handleResumeFromAssess(),
      onStartBattle: () => this.startBattle(),
      onPrimaryAction: () => this.handlePrimaryAction(),
      onNextReadyUnit: () => this.selectNextReadyUnit(),
      onResupplyUnit: (id) => this.handleResupply(id),
      onReloadTruck: (id) => this.handleReloadTruck(id),
      onEntrenchUnit: (id) => this.handleEntrench(id),
      onOverwatchUnit: (id) => this.handleOverwatch(id),
      onPillboxUnit: (id) => this.handlePillbox(id),
      onBlowBridge: (id, bx, by) => this.handleBlowBridge(id, bx, by),
      onBuildPontoon: (id, rx, ry) => this.handleBuildPontoon(id, rx, ry),
      onDismantlePontoon: (id, rx, ry) => this.handleDismantlePontoon(id, rx, ry),
      onSurrenderUnit: (id) => this.handleSurrenderUnit(id),
      onClearUnitOrder: (id) => this.handleClearUnitOrder(id),
      onResetCamera: () => this.scene3d.resetCamera(this.state.playerFaction),
      onToggleMute: () => {
        this.sfx.setMuted(!this.sfx.muted);
        this.hud.setMuteUI(this.sfx.muted);
      },
      onToggleSpeed: () => {
        this.playbackSpeed = this.playbackSpeed === 1 ? 2 : 1;
        this.scene3d.animSpeed = this.playbackSpeed;
        this.hud.setSpeedUI(this.playbackSpeed);
      },
      onRestart: () => this.restartScenario(),
      onSwitchAndRestart: () => {
        const other = this.state.playerFaction === FACTIONS.GERMANY ? FACTIONS.ALLIES : FACTIONS.GERMANY;
        this.switchFaction(other, false);
      },
    });

    this.scene3d.buildFromState(this.state);
    this.sfx.setWeatherAmbience(this.state.weather);
    // Unlock audio context & preload acoustic reverb buffers on the very first interaction (long before any cutscene)
    const preloadAudio = () => this.sfx.ensureContext();
    window.addEventListener('pointerdown', preloadAudio, { once: true });
    window.addEventListener('keydown', preloadAudio, { once: true });
    this.syncUI();
    this.hud.showBriefing(true);
  }

  getSelectedUnit() {
    return this.selectedUnitId ? this.state.getUnitById(this.selectedUnitId) : null;
  }

  clearSelection() {
    this.selectedUnitId = null;
    this.reachableTiles = new Map();
    this.attackTargets = [];
    this.plannedFromCoord = null;
    this.airStrikeMode = false;
    this.scene3d.setHighlights({});
    if (this.hud.el.btnAirStrike) this.hud.el.btnAirStrike.classList.remove('active');
  }

  selectUnit(unit) {
    if (!unit || unit.hp <= 0) {
      this.clearSelection();
      this.syncUI();
      return;
    }
    this.airStrikeMode = false;
    this.plannedFromCoord = null;
    if (this.hud.el.btnAirStrike) this.hud.el.btnAirStrike.classList.remove('active');
    this.sfx.playClick();
    this.selectedUnitId = unit.id;

    const isMine = unit.faction === this.state.playerFaction;
    const canCommand =
      isMine && (this.state.phase === GAME_PHASES.PLAYER_TURN || this.state.phase === GAME_PHASES.SETUP);

    let plannedDest = null;
    if (canCommand) {
      this.reachableTiles = this.state.getReachableTiles(unit);
      // In WeGo mode, if unit already has a planned move destination, also show attack targets from THAT destination!
      const existingOrder = this.state.playMode === PLAY_MODES.WEGO ? this.state.plannedOrders.get(unit.id) : null;
      if (existingOrder && existingOrder.destX !== undefined) {
        plannedDest = { x: existingOrder.destX, y: existingOrder.destY };
        this.plannedFromCoord = plannedDest;
        this.attackTargets = this.state.getAttackableTargetsFrom(unit, plannedDest.x, plannedDest.y, true);
      } else {
        this.attackTargets = this.state.phase === GAME_PHASES.PLAYER_TURN ? this.state.getAttackableTargets(unit, true) : [];
      }
    } else {
      this.reachableTiles = new Map();
      this.attackTargets = [];
    }

    this.scene3d.setHighlights({
      selectedUnit: unit,
      moveTiles: this.reachableTiles,
      attackTargets: this.attackTargets,
      isSetup: this.state.phase === GAME_PHASES.SETUP,
      plannedDest,
    });
    this.syncUI();
  }

  toggleAirStrikeMode() {
    if (this.isAnimating || !this.state.canCallAirStrike(this.state.playerFaction)) return;
    const nextActive = !this.airStrikeMode;
    this.clearSelection(); // Always clear unit selection & old targets first!
    this.airStrikeMode = nextActive;
    if (this.hud.el.btnAirStrike) this.hud.el.btnAirStrike.classList.toggle('active', this.airStrikeMode);
    if (this.airStrikeMode) {
      const visibleEnemies = this.state
        .getLivingUnits(this.state.aiFaction)
        .filter((e) => this.state.isUnitVisibleTo(e, this.state.playerFaction));
      this.attackTargets = visibleEnemies;
      this.scene3d.setHighlights({ attackTargets: visibleEnemies, airStrikeMode: true });
      this.hud.showToast('✈️ P-47 THUNDERBOLT ON STATION', 'Click any highlighted enemy unit for a 3D dive-bombing strike!', 'capture', 3200);
    }
    this.syncUI();
  }

  changePlayMode(mode) {
    if (this.isAnimating || this.state.playMode === mode) return;
    this.sfx.playClick();
    this.state.playMode = mode;
    this.state.clearAllPlannedOrders();
    this.scene3d.clearOrderLines();
    this.clearSelection();
    this.hud.showToast(
      mode === PLAY_MODES.WEGO ? '⚡ WEGO SIMULTANEOUS MODE' : 'CLASSIC TURN MODE',
      mode === PLAY_MODES.WEGO
        ? 'Plot moves (even into tiles allies will vacate!) + attacks from destination, then click EXECUTE!'
        : 'Move and attack one unit at a time, then end your turn.',
      'info',
      3500
    );
    this.syncUI();
  }

  async handleTileClick(x, y) {
    if (this.isAnimating || this.cutscenes.active) return;
    if (this.state.phase === GAME_PHASES.AI_TURN || this.state.phase === GAME_PHASES.WEGO_EXEC || this.state.phase === GAME_PHASES.GAME_OVER) return;

    const clickedUnit = this.state.getUnitAt(x, y);

    // 0) P-47 Air Strike Targeting -> Triggers 3D Cutscene (or cancels if clicking anything else!)
    if (this.airStrikeMode) {
      if (clickedUnit && clickedUnit.faction === this.state.aiFaction && this.state.isUnitVisibleTo(clickedUnit, this.state.playerFaction)) {
        await this.executeAirStrike(clickedUnit);
      } else {
        this.clearSelection();
        this.syncUI();
      }
      return;
    }

    const selected = this.getSelectedUnit();

    // 1) WeGo order plotting (supports vacating friendly tiles AND Move + Attack in the same turn!)
    if (this.state.phase === GAME_PHASES.PLAYER_TURN && this.state.playMode === PLAY_MODES.WEGO && selected && selected.faction === this.state.playerFaction) {
      // Attack target click (either from current tile OR from planned move destination!)
      if (clickedUnit && clickedUnit.faction !== this.state.playerFaction && this.attackTargets.some((t) => t.id === clickedUnit.id)) {
        const existing = this.state.plannedOrders.get(selected.id) || { unitId: selected.id };
        this.state.setPlannedOrder(selected.id, { ...existing, attackTargetId: clickedUnit.id });
        this.sfx.playClick();
        this.scene3d.refreshOrderLines(this.state.plannedOrders);
        this.scene3d.spawnFloatingText(clickedUnit.x, clickedUnit.y, 'TARGETED', 'recon');
        this.clearSelection();
        this.syncUI();
        return;
      }

      // Move destination click (includes tiles friendly units are vacating this turn!)
      const key = `${x},${y}`;
      if (this.reachableTiles.has(key)) {
        const info = this.reachableTiles.get(key);
        this.state.setPlannedOrder(selected.id, {
          unitId: selected.id,
          destX: x,
          destY: y,
          movePath: info.path,
          attackTargetId: null,
        });
        this.sfx.playClick();
        this.scene3d.refreshOrderLines(this.state.plannedOrders);
        this.scene3d.spawnFloatingText(x, y, info.willWaitForVacate ? 'FOLLOW MOVE' : 'WAYPOINT SET', 'info');

        // Keep unit selected if enemy units will be in attack range FROM this destination!
        const postMoveTargets = this.state.getAttackableTargetsFrom(selected, x, y, true);
        if (postMoveTargets.length > 0) {
          this.plannedFromCoord = { x, y };
          this.attackTargets = postMoveTargets;
          this.scene3d.setHighlights({
            selectedUnit: selected,
            moveTiles: this.reachableTiles,
            attackTargets: postMoveTargets,
            plannedDest: { x, y },
          });
          this.hud.showToast(
            '🎯 ATTACK AVAILABLE FROM DESTINATION',
            `${selected.name} can fire on ${postMoveTargets.length} target(s) after moving — click a red target to queue Move + Attack!`,
            'info',
            2600
          );
          this.syncUI();
          return;
        }

        this.clearSelection();
        this.syncUI();
        return;
      }
    }

    // 2) Turn-based Attack
    if (
      selected &&
      selected.faction === this.state.playerFaction &&
      clickedUnit &&
      clickedUnit.faction !== this.state.playerFaction &&
      this.attackTargets.some((t) => t.id === clickedUnit.id)
    ) {
      await this.executePlayerAttack(selected, clickedUnit);
      return;
    }

    // 3) Turn-based Move (or Pre-Battle Setup Redeploy)
    const key = `${x},${y}`;
    if (selected && selected.faction === this.state.playerFaction && this.reachableTiles.has(key)) {
      if (this.state.phase === GAME_PHASES.SETUP) {
        await this.executeSetupRedeploy(selected, x, y);
      } else {
        await this.executePlayerMove(selected, x, y);
      }
      return;
    }

    // 4) Select visible unit or clear
    if (clickedUnit && this.state.isUnitVisibleTo(clickedUnit, this.state.playerFaction)) {
      this.selectUnit(clickedUnit);
    } else {
      this.clearSelection();
      this.syncUI();
    }
  }

  handleTileHover(coord) {
    if (this.isAnimating || this.cutscenes.active) return;
    this.hoveredCoord = coord;
    this.syncTileHoverOnly();
  }

  // Lightweight hover update: only refreshes bottom-center tile/combat card (never resets combat log scroll or unit card!)
  syncTileHoverOnly() {
    const selected = this.getSelectedUnit();
    let combatPreview = null;
    if (
      selected &&
      selected.faction === this.state.playerFaction &&
      this.hoveredCoord &&
      this.state.phase === GAME_PHASES.PLAYER_TURN
    ) {
      const hoveredUnit = this.state.getUnitAt(this.hoveredCoord.x, this.hoveredCoord.y);
      if (hoveredUnit && this.attackTargets.some((t) => t.id === hoveredUnit.id) && !this.airStrikeMode) {
        const savedX = selected.x;
        const savedY = selected.y;
        if (this.plannedFromCoord) {
          selected.x = this.plannedFromCoord.x;
          selected.y = this.plannedFromCoord.y;
        }
        combatPreview = {
          target: hoveredUnit,
          preview: this.state.previewCombat(selected, hoveredUnit),
        };
        selected.x = savedX;
        selected.y = savedY;
      }
    }
    this.hud.renderTileCard(this.state, this.hoveredCoord, selected, combatPreview);
  }

  // Spread post-cutscene board refresh & HUD sync across 2 frames so returning from a cutscene never stalls!
  schedulePostCutsceneSync() {
    return new Promise((resolve) => {
      requestAnimationFrame(() => {
        this.scene3d.refreshAllUnits();
        requestAnimationFrame(() => {
          this.isAnimating = false;
          this.syncUI();
          resolve();
        });
      });
    });
  }

  // ==================== P-47 THUNDERBOLT 3D CUTSCENE AIR STRIKE ====================
  async executeAirStrike(targetUnit) {
    this.isAnimating = true;
    this.clearSelection();

    await this.cutscenes.playAirStrikeCutscene(targetUnit);

    const res = this.state.executeAirStrike(targetUnit.id);
    if (res) {
      this.scene3d.spawnFloatingText(res.target.x, res.target.y, `P-47 -${res.damage}!`, 'crit');
      if (res.destroyed) {
        await this.cutscenes.playUnitDestroyedCutscene(res.target);
      }
    }
    await this.schedulePostCutsceneSync();
  }

  // ==================== PRE-BATTLE REDEPLOYMENT ====================
  async executeSetupRedeploy(unit, destX, destY) {
    this.isAnimating = true;
    const moveRes = this.state.moveUnit(unit.id, destX, destY, true);
    if (!moveRes) {
      this.isAnimating = false;
      return;
    }
    this.sfx.playUnitMove(unit.type);
    this.scene3d.setHighlights({});
    await this.scene3d.animateMove(unit.id, moveRes.path);

    const recon = this.state.evaluateSetupReconDetection(unit);
    const counterMoves = this.ai.planSetupCounterMoves(this.state, unit, recon);
    if (recon.spotted) {
      this.sfx.playRadioStatic();
      const spotterNames = recon.spotters.slice(0, 2).map((s) => s.spotter.name).join(' & ');
      this.state.addLog(`👁️ RECON ALERT: ${spotterNames} spotted ${unit.name} repositioning!`, 'recon');
      this.hud.showToast(
        '👁️ ENEMY RECON SPOTTED YOUR MOVEMENT!',
        `${spotterNames} detected ${unit.name}. ${counterMoves.length > 0 ? 'Enemy forces shifting!' : ''}`,
        'recon'
      );
    }

    this.scene3d.refreshAllUnits();
    this.syncUI();

    for (const cm of counterMoves) {
      const moved = this.state.moveUnitDirect(cm.unitId, cm.destX, cm.destY, cm.path);
      if (moved) {
        this.scene3d.focusOnTile(cm.destX, cm.destY);
        const cmUnit = this.state.getUnitById(cm.unitId);
        this.sfx.playUnitMove(cmUnit ? cmUnit.type : 'medium_tank');
        await this.scene3d.animateMove(cm.unitId, moved.path);
        this.scene3d.spawnFloatingText(cm.destX, cm.destY, 'INTERCEPT!', 'recon');
        this.scene3d.refreshAllUnits();
        this.syncUI();
        await this.delay(200);
      }
    }
    this.isAnimating = false;
    this.selectUnit(unit);
  }

  async animateCombatWithDestroyCutscene(res) {
    if (!res) return;
    const hasDestroy = res.defenderDestroyed || res.attackerDestroyed;
    await this.scene3d.animateCombat(res, { skipDestroyAnim: hasDestroy });

    if (res.defenderDestroyed) {
      await this.cutscenes.playUnitDestroyedCutscene(res.defender);
    }
    if (res.attackerDestroyed) {
      await this.cutscenes.playUnitDestroyedCutscene(res.attacker);
    }
  }

  async triggerOverwatchAgainst(movingUnit) {
    const shooters = this.state.getOverwatchShooters(movingUnit);
    for (const shooter of shooters) {
      if (movingUnit.hp <= 0) break;
      const res = this.state.executeOverwatchFire(shooter.id, movingUnit.id);
      if (res) {
        this.sfx.playUnitBattle(shooter.type, movingUnit.type, res.defenderDestroyed, shooter.faction);
        await this.animateCombatWithDestroyCutscene(res);
        this.scene3d.refreshAllUnits();
        this.syncUI();
        await this.delay(180);
      }
    }
  }

  // ==================== PLAYER BATTLE MOVE & ATTACK ====================
  async executePlayerMove(unit, destX, destY) {
    this.isAnimating = true;
    const moveRes = this.state.moveUnit(unit.id, destX, destY, false);
    if (!moveRes) {
      this.isAnimating = false;
      return;
    }

    this.sfx.playUnitMove(unit.type);
    this.scene3d.setHighlights({});
    await this.scene3d.animateMove(unit.id, moveRes.path);
    this.handleMoveEvents(moveRes);
    await this.triggerOverwatchAgainst(unit);

    this.state.checkVictoryConditions();
    this.scene3d.refreshAllUnits();
    this.isAnimating = false;

    // Keep unit selected so player can STILL attack, refuel, blow bridge, or build pontoon after moving!
    if (this.state.phase === GAME_PHASES.PLAYER_TURN && unit.hp > 0) {
      const postTargets = this.state.getAttackableTargets(unit, true);
      const canAct =
        postTargets.length > 0 ||
        UNIT_STATS[unit.type].canResupply ||
        UNIT_STATS[unit.type].isEngineer ||
        this.state.getBlowableBridges(unit).length > 0;
      if (canAct) {
        this.selectUnit(unit);
        return;
      }
    }
    this.clearSelection();
    this.syncUI();
  }

  handleMoveEvents(moveRes) {
    if (moveRes.fuelSpent > 0) {
      this.scene3d.spawnFloatingText(moveRes.to.x, moveRes.to.y, `-${moveRes.fuelSpent}⛽`, 'fuel');
    }
    for (const ev of moveRes.events) {
      if (ev.type === 'capture') {
        this.sfx.playFuel();
        this.hud.showToast(
          `🚩 CAPTURED ${ev.landmark.name.toUpperCase()}!`,
          ev.landmark.isDepot ? `Seized fuel depot! +${ev.landmark.fuelValue} Strategic Fuel.` : `Objective secured (+${ev.landmark.vp} VP).`,
          ev.landmark.isDepot ? 'fuel' : 'capture'
        );
      } else if (ev.type === 'out_of_fuel') {
        this.sfx.playAlert();
        this.hud.showToast('⛽ UNIT OUT OF FUEL!', `${ev.unit.name} is stranded! Dispatch a Fuel Convoy.`, 'fuel');
      } else if (ev.type === 'breakdown') {
        this.sfx.playBreakdown();
        this.scene3d.spawnFloatingText(moveRes.to.x, moveRes.to.y, '⚙ BREAKDOWN!', 'fuel');
      } else if (ev.type === 'spotted') {
        this.sfx.playRadioStatic();
        for (const e of ev.units) this.scene3d.spawnFloatingText(e.x, e.y, 'SPOTTED!', 'recon');
      }
    }
  }

  async executePlayerAttack(attacker, defender) {
    this.isAnimating = true;
    this.scene3d.setHighlights({});
    const res = this.state.attackUnit(attacker.id, defender.id);
    if (!res) {
      this.isAnimating = false;
      return;
    }
    this.sfx.playUnitBattle(attacker.type, defender.type, res.defenderDestroyed, attacker.faction);
    await this.animateCombatWithDestroyCutscene(res);
    this.clearSelection();
    if (res.defenderDestroyed || res.attackerDestroyed) {
      await this.schedulePostCutsceneSync();
    } else {
      this.scene3d.refreshAllUnits();
      this.isAnimating = false;
      this.syncUI();
    }
  }

  // ==================== SPECIAL UNIT ACTIONS ====================
  clearWeGoOrderForImmediateAction(unitId) {
    if (this.state.plannedOrders.has(unitId)) {
      this.state.clearPlannedOrder(unitId);
      this.scene3d.refreshOrderLines(this.state.plannedOrders);
    }
  }

  handleResupply(unitId) {
    if (this.isAnimating || this.state.phase !== GAME_PHASES.PLAYER_TURN) return;
    this.clearWeGoOrderForImmediateAction(unitId);
    const recipients = this.state.resupplyAdjacentUnits(unitId);
    if (recipients.length > 0) {
      this.sfx.playFuel();
      for (const r of recipients) this.scene3d.spawnFloatingText(r.unit.x, r.unit.y, `100% FULL ⛽`, 'fuel');
      this.scene3d.refreshAllUnits();
      this.clearSelection();
      this.syncUI();
    }
  }

  handleReloadTruck(unitId) {
    if (this.isAnimating || this.state.phase !== GAME_PHASES.PLAYER_TURN) return;
    this.clearWeGoOrderForImmediateAction(unitId);
    const u = this.state.getUnitById(unitId);
    if (this.state.reloadFuelTruck(unitId)) {
      this.sfx.playFuel();
      this.scene3d.spawnFloatingText(u.x, u.y, `RELOADED 3/3 ⛽`, 'fuel');
      this.scene3d.refreshAllUnits();
      this.clearSelection();
      this.syncUI();
    }
  }

  handleSpawnUSTruck() {
    if (this.isAnimating || this.state.playerFaction !== FACTIONS.ALLIES) return;
    if (this.state.phase !== GAME_PHASES.PLAYER_TURN && this.state.phase !== GAME_PHASES.SETUP) return;
    const depots = this.state.getSpawnableUSDepots();
    if (depots.length === 0) return;
    const chosen = depots[0];
    const truck = this.state.spawnUSFuelTruck(chosen.depotX, chosen.depotY);
    if (truck) {
      this.sfx.playFuel();
      this.scene3d.createUnitMesh(truck);
      this.scene3d.focusOnTile(truck.x, truck.y);
      this.scene3d.spawnFloatingText(truck.x, truck.y, '🚚 NEW FUEL TRUCK', 'fuel');
      this.hud.showToast('🚚 RED BALL EXPRESS DISPATCHED', `${truck.name} rolled out from ${chosen.name}!`, 'fuel', 3000);
      this.scene3d.refreshAllUnits();
      this.syncUI();
    }
  }

  handleEntrench(unitId) {
    if (this.isAnimating || this.state.phase !== GAME_PHASES.PLAYER_TURN) return;
    this.clearWeGoOrderForImmediateAction(unitId);
    const u = this.state.getUnitById(unitId);
    if (this.state.entrenchUnit(unitId)) {
      this.sfx.playClick();
      this.scene3d.spawnFloatingText(u.x, u.y, '🛡 DUG IN', 'info');
      this.scene3d.refreshAllUnits();
      this.clearSelection();
      this.syncUI();
    }
  }

  handleOverwatch(unitId) {
    if (this.isAnimating || this.state.phase !== GAME_PHASES.PLAYER_TURN) return;
    this.clearWeGoOrderForImmediateAction(unitId);
    const u = this.state.getUnitById(unitId);
    const active = this.state.toggleOverwatch(unitId);
    this.sfx.playClick();
    if (active) this.scene3d.spawnFloatingText(u.x, u.y, '🎯 OVERWATCH', 'info');
    this.scene3d.refreshAllUnits();
    this.clearSelection();
    this.syncUI();
  }

  handlePillbox(unitId) {
    if (this.isAnimating || this.state.phase !== GAME_PHASES.PLAYER_TURN) return;
    this.clearWeGoOrderForImmediateAction(unitId);
    const u = this.state.getUnitById(unitId);
    if (this.state.convertToPillbox(unitId)) {
      this.sfx.playClick();
      this.scene3d.spawnFloatingText(u.x, u.y, '🏰 PILLBOX +4 DEF', 'fuel');
      this.scene3d.refreshAllUnits();
      this.clearSelection();
      this.syncUI();
    }
  }

  // Blow Bridge from either bank -> Triggers 3D Detonation Cutscene, reverts tile strictly to RIVER,
  // and if a unit was on the bridge, deals blast damage and forces it back to the bank side it was last on!
  async handleBlowBridge(unitId, bx, by) {
    if (this.isAnimating || this.state.phase !== GAME_PHASES.PLAYER_TURN) return;
    this.clearWeGoOrderForImmediateAction(unitId);
    this.isAnimating = true;
    this.clearSelection();

    let result = null;
    await this.cutscenes.playBridgeDetonationCutscene(bx, by, () => {
      result = this.state.blowBridge(unitId, bx, by);
      if (result) {
        // Defer heavy terrain texture repaint until after the cutscene so explosions stay 60 FPS!
        this.scene3d.markBridgeBlown(bx, by, true);
        if (result.destroyedOnBridge && result.caughtUnit) {
          this.scene3d.animateDestroy(result.caughtUnit.id);
        } else if (result.displacedUnit && result.revertTo) {
          // Animate the damaged unit scrambling back onto the riverbank it last came from!
          this.scene3d.animateMove(result.displacedUnit.id, [
            { x: bx, y: by },
            { x: result.revertTo.x, y: result.revertTo.y },
          ]);
        }
      }
    });

    if (result) {
      // Localized canvas patch on the existing terrain texture (zero 1536x1024 reallocation or 9,500 noise rects!)
      this.scene3d.patchBlownBridgeTerrain(bx, by);
      this.scene3d.spawnFloatingText(bx, by, 'BRIDGE BLOWN!', 'crit');
      if (result.displacedUnit && result.revertTo) {
        this.scene3d.spawnFloatingText(result.revertTo.x, result.revertTo.y, `-${result.blastDamage} BLAST! FORCED BACK`, 'crit');
        this.hud.showToast(
          '💣 BRIDGE DEMOLISHED!',
          `${result.displacedUnit.name} took -${result.blastDamage} blast dmg and fell back to its last riverbank!`,
          'recon'
        );
      } else {
        this.hud.showToast('💣 BRIDGE DEMOLISHED!', 'The river crossing collapsed into the icy water!', 'recon');
      }
    }
    await this.schedulePostCutsceneSync();
  }

  handleBuildPontoon(unitId, rx, ry) {
    if (this.isAnimating || this.state.phase !== GAME_PHASES.PLAYER_TURN) return;
    this.clearWeGoOrderForImmediateAction(unitId);
    if (this.state.startBuildPontoon(unitId, rx, ry)) {
      this.sfx.playClick();
      this.scene3d.spawnFloatingText(rx, ry, '🌉 BUILDING (2T)', 'info');
      this.hud.showToast('🌉 PONTOON CONSTRUCTION STARTED', 'Engineers will complete the crossing in 2 turns.', 'info', 3000);
      this.scene3d.refreshAllUnits();
      this.clearSelection();
      this.syncUI();
    }
  }

  handleDismantlePontoon(unitId, rx, ry) {
    if (this.isAnimating || this.state.phase !== GAME_PHASES.PLAYER_TURN) return;
    this.clearWeGoOrderForImmediateAction(unitId);
    if (this.state.startDismantlePontoon(unitId, rx, ry)) {
      this.sfx.playClick();
      this.scene3d.spawnFloatingText(rx, ry, '🔧 DISMANTLING (2T)', 'recon');
      this.hud.showToast('🔧 PONTOON DISMANTLE STARTED', 'Engineers will remove the crossing in 2 turns.', 'info', 3000);
      this.scene3d.refreshAllUnits();
      this.clearSelection();
      this.syncUI();
    }
  }

  async handleSurrenderUnit(unitId) {
    if (this.isAnimating || this.state.phase !== GAME_PHASES.PLAYER_TURN) return;
    const unit = this.state.getUnitById(unitId);
    if (!unit || unit.hp <= 0 || unit.faction !== this.state.playerFaction) return;
    const status = this.state.getUnitSurrenderStatus(unit);
    if (!status.canSurrender || !status.captor) return;

    this.clearWeGoOrderForImmediateAction(unitId);
    this.isAnimating = true;
    this.clearSelection();

    const captor = status.captor;
    await this.cutscenes.playSurrenderCutscene(unit, captor);

    const res = this.state.surrenderUnit(unitId);
    if (res) {
      this.scene3d.spawnFloatingText(captor.x, captor.y, '🏳️ POW CAPTURED', 'info');
      this.hud.showToast(
        '🏳️ UNIT SURRENDERED',
        `${unit.name} laid down its arms and surrendered to ${captor.name}.`,
        'recon',
        4500
      );
    }
    await this.schedulePostCutsceneSync();
  }

  handleClearUnitOrder(unitId) {
    this.state.clearPlannedOrder(unitId);
    this.scene3d.refreshOrderLines(this.state.plannedOrders);
    this.selectUnit(this.state.getUnitById(unitId));
  }

  handleRequestAssessment() {
    if (this.isAnimating || this.state.phase === GAME_PHASES.SETUP || this.state.phase === GAME_PHASES.GAME_OVER) return;
    this._savedPhaseBeforeAssess = this.state.phase;
    this.state.concludeWithAIAssessment('Mid-campaign HQ Theater Evaluation requested (you may Resume Battle or Replay).');
    this.state.campaignAssessment.canResume = true;
    this.syncUI();
  }

  handleResumeFromAssess() {
    if (!this.state.campaignAssessment || !this.state.campaignAssessment.canResume) return;
    this.state.phase = this._savedPhaseBeforeAssess || GAME_PHASES.PLAYER_TURN;
    this.state.winner = null;
    this.state.campaignAssessment = null;
    this.syncUI();
  }

  selectNextReadyUnit() {
    if (this.isAnimating) return;
    const myUnits = this.state
      .getLivingUnits(this.state.playerFaction)
      .filter((u) => {
        if (this.state.phase === GAME_PHASES.SETUP) return true;
        if (this.state.playMode === PLAY_MODES.WEGO) return !this.state.plannedOrders.has(u.id) && !u.pontoonJob && !u.moved;
        return (!u.moved || !u.attacked) && !u.pontoonJob;
      });
    if (myUnits.length === 0) return;
    this.nextUnitCursor = this.nextUnitCursor % myUnits.length;
    const target = myUnits[this.nextUnitCursor++];
    this.scene3d.focusOnTile(target.x, target.y);
    this.selectUnit(target);
  }

  // ==================== TURN & WEGO EXECUTION ====================
  startBattle() {
    if (this.isAnimating || this.state.phase !== GAME_PHASES.SETUP) return;
    this.sfx.playAlert();
    this.clearSelection();
    this.state.startBattle();
    this.hud.showToast('🔥 OPERATION WACHT AM RHEIN BEGINS!', 'Use WeGo or Turn mode. Manage fuel trucks, engineers & river bridges!', 'capture');
    this.scene3d.refreshAllUnits();
    this.syncUI();
  }

  handlePrimaryAction() {
    if (this.isAnimating || this.cutscenes.active) return;
    if (this.state.phase === GAME_PHASES.SETUP) {
      this.startBattle();
    } else if (this.state.phase === GAME_PHASES.PLAYER_TURN) {
      if (this.state.playMode === PLAY_MODES.WEGO) this.runWeGoExecution();
      else this.runAITurn();
    }
  }

  async runWeGoExecution() {
    if (this.isAnimating) return;
    this.isAnimating = true;
    this.clearSelection();
    this.state.phase = GAME_PHASES.WEGO_EXEC;
    this.hud.setAIStatus('⚡ SIMULTANEOUS EXECUTION: Resolving player & enemy orders...');
    this.syncUI();

    // Sort player moves topologically so vacating units move BEFORE units entering their old tiles!
    const playerOrders = this.state.getOrderedWeGoPlayerOrders();
    this.state.clearAllPlannedOrders();
    this.scene3d.clearOrderLines();

    // Tick AI supply & pontoon jobs and check US AI truck spawning
    this.state.resetTurnFlags(this.state.aiFaction);
    this.state.tickPontoonJobs(this.state.aiFaction);
    this.state.distributeTurnSupply(this.state.aiFaction);
    const aiSpawnDepot = this.ai.maybePlanUSDepotTruckSpawn(this.state);
    if (aiSpawnDepot) {
      const spawned = this.state.spawnUSFuelTruck(aiSpawnDepot.depotX, aiSpawnDepot.depotY);
      if (spawned) this.scene3d.createUnitMesh(spawned);
    }

    const aiOrders = this.ai.planAllOrders(this.state);

    // Phase A: Execute all friendly vacating/chain moves & attacks cleanly interleaved with AI!
    const maxSteps = Math.max(playerOrders.length, aiOrders.length);
    for (let i = 0; i < maxSteps; i++) {
      if (this.state.phase === GAME_PHASES.GAME_OVER) break;

      if (playerOrders[i]) {
        const po = playerOrders[i];
        const u = this.state.getUnitById(po.unitId);
        let moveOk = true;
        if (u && u.hp > 0 && po.movePath) {
          const mRes = this.state.moveUnit(u.id, po.destX, po.destY, false, po.movePath);
          if (mRes) {
            this.scene3d.focusOnTile(po.destX, po.destY);
            this.sfx.playUnitMove(u.type);
            await this.scene3d.animateMove(u.id, mRes.path);
            this.handleMoveEvents(mRes);
            await this.triggerOverwatchAgainst(u);
          } else {
            moveOk = false;
          }
        }
        if (u && u.hp > 0 && moveOk && po.attackTargetId) {
          const t = this.state.getUnitById(po.attackTargetId);
          if (t && t.hp > 0) {
            const cRes = this.state.attackUnit(u.id, t.id);
            if (cRes) {
              this.scene3d.focusOnTile(t.x, t.y);
              this.sfx.playUnitBattle(u.type, t.type, cRes.defenderDestroyed, u.faction);
              await this.animateCombatWithDestroyCutscene(cRes);
            }
          }
        }
      }

      if (aiOrders[i] && this.state.phase !== GAME_PHASES.GAME_OVER) {
        await this.executeSingleAIAction(aiOrders[i]);
      }

      this.scene3d.refreshAllUnits();
      this.syncUI();
    }

    if (this.state.phase !== GAME_PHASES.GAME_OVER) {
      const { weatherCleared } = this.state.endAITurnAndStartNextPlayerTurn();
      this.scene3d.refreshAllUnits();
      if (weatherCleared) await this.notifyWeatherCleared();
    }
    this.isAnimating = false;
    this.syncUI();
  }

  async executeSingleAIAction(action) {
    const unit = this.state.getUnitById(action.unitId);
    if (!unit || unit.hp <= 0) return;

    if (action.type === 'entrench') { this.state.entrenchUnit(unit.id); return; }
    if (action.type === 'overwatch') { this.state.toggleOverwatch(unit.id); return; }
    if (action.type === 'pillbox') { this.state.convertToPillbox(unit.id); return; }
    if (action.type === 'reload_truck') { this.state.reloadFuelTruck(unit.id); return; }
    if (action.type === 'build_pontoon') {
      this.state.startBuildPontoon(unit.id, action.rx, action.ry);
      return;
    }
    if (action.type === 'resupply') {
      const recs = this.state.resupplyAdjacentUnits(unit.id);
      if (recs.length > 0 && this.state.isUnitVisibleTo(unit, this.state.playerFaction)) {
        this.sfx.playFuel();
        recs.forEach((r) => this.scene3d.spawnFloatingText(r.unit.x, r.unit.y, `100% FULL ⛽`, 'fuel'));
      }
      return;
    }
    if (action.type === 'supply_move') {
      const mRes = this.state.moveUnit(unit.id, action.move.x, action.move.y, false);
      if (mRes && this.state.isUnitVisibleTo(unit, this.state.playerFaction)) {
        this.scene3d.focusOnTile(action.move.x, action.move.y);
        this.sfx.playUnitMove(unit.type);
        await this.scene3d.animateMove(unit.id, mRes.path);
      }
      if (action.resupplyAfter) this.state.resupplyAdjacentUnits(unit.id);
      if (action.reloadAfter) this.state.reloadFuelTruck(unit.id);
      return;
    }
    if (action.type === 'act') {
      if (action.move) {
        const mRes = this.state.moveUnit(unit.id, action.move.x, action.move.y, false);
        if (mRes) {
          if (this.state.isUnitVisibleTo(unit, this.state.playerFaction)) {
            this.scene3d.focusOnTile(action.move.x, action.move.y);
            this.sfx.playUnitMove(unit.type);
            await this.scene3d.animateMove(unit.id, mRes.path);
          }
          await this.triggerOverwatchAgainst(unit);
          if (this.state.checkVictoryConditions()) return;
        }
      }
      if (action.attackTargetId && unit.hp > 0) {
        const target = this.state.getUnitById(action.attackTargetId);
        if (target && target.hp > 0) {
          this.scene3d.focusOnTile(target.x, target.y);
          const cRes = this.state.attackUnit(unit.id, target.id);
          if (cRes) {
            this.sfx.playUnitBattle(unit.type, target.type, cRes.defenderDestroyed, unit.faction);
            await this.animateCombatWithDestroyCutscene(cRes);
          }
        }
      }
    }
  }

  async runAITurn() {
    if (this.isAnimating || this.state.phase !== GAME_PHASES.PLAYER_TURN) return;
    this.isAnimating = true;
    this.clearSelection();
    this.state.beginAITurn();
    this.ai.resetTurn();

    const aiSpawnDepot = this.ai.maybePlanUSDepotTruckSpawn(this.state);
    if (aiSpawnDepot) {
      const spawned = this.state.spawnUSFuelTruck(aiSpawnDepot.depotX, aiSpawnDepot.depotY);
      if (spawned) this.scene3d.createUnitMesh(spawned);
    }

    this.scene3d.refreshAllUnits();
    this.syncUI();
    await this.delay(Math.round(350 / this.playbackSpeed));

    while (this.state.phase === GAME_PHASES.AI_TURN) {
      const action = this.ai.planNextUnitAction(this.state);
      if (!action) break;
      if (action.type === 'wait') continue;
      this.hud.setAIStatus(`🤖 ${FACTION_META[this.state.aiFaction].shortName} executing maneuvers...`);
      await this.executeSingleAIAction(action);
      this.scene3d.refreshAllUnits();
      this.syncUI();
      await this.delay(Math.round(140 / this.playbackSpeed));
      if (this.state.phase === GAME_PHASES.GAME_OVER) break;
    }

    if (this.state.phase !== GAME_PHASES.GAME_OVER) {
      const { weatherCleared } = this.state.endAITurnAndStartNextPlayerTurn();
      this.scene3d.refreshAllUnits();
      if (weatherCleared) await this.notifyWeatherCleared();
    }
    this.isAnimating = false;
    this.syncUI();
  }

  // Trigger dramatic 3D Fog Clearing Cutscene on Turn 8 (Dec 23)!
  async notifyWeatherCleared() {
    this.sfx.setWeatherAmbience(this.state.weather);
    await this.cutscenes.playFogClearingCutscene();
    this.scene3d.applyWeather(this.state.weather);
    this.sfx.playAlert();
    this.hud.showToast(
      '☀️ SKIES CLEARED OVER THE ARDENNES!',
      this.state.playerFaction === FACTIONS.ALLIES
        ? 'Crisp daylight restored! P-47 Thunderbolt airstrikes unlocked!'
        : 'Warning: Fog cleared — Allied P-47 fighter-bombers can now strike!',
      'capture',
      5500
    );
  }

  switchFaction(newFaction, fromModal = false) {
    if (this.isAnimating) return;
    if (this.state.playerFaction === newFaction && !fromModal) return;
    this.sfx.playClick();
    this.hoveredCoord = null;
    this.clearSelection();
    this.state.reset(this.state.scenarioId, newFaction, this.state.difficultyId);
    this.sfx.setWeatherAmbience(this.state.weather);
    this.scene3d.buildFromState(this.state);
    this.syncUI();
  }

  changeDifficulty(diffId, fromModal = false) {
    if (this.isAnimating || this.state.difficultyId === diffId) return;
    this.sfx.playClick();
    this.state.difficultyId = diffId;
    this.state.difficulty = DIFFICULTIES[diffId];
    if (this.state.phase === GAME_PHASES.SETUP) {
      this.clearSelection();
      this.state.reset(this.state.scenarioId, this.state.playerFaction, diffId);
      this.scene3d.buildFromState(this.state);
    } else {
      this.state.addLog(`⚙️ Difficulty changed to ${this.state.difficulty.label}.`, 'system');
    }
    this.syncUI();
  }

  restartScenario() {
    if (this.isAnimating) return;
    this.hoveredCoord = null;
    this.clearSelection();
    this.state.reset(this.state.scenarioId, this.state.playerFaction, this.state.difficultyId);
    this.sfx.setWeatherAmbience(this.state.weather);
    this.scene3d.buildFromState(this.state);
    this.syncUI();
  }

  syncUI() {
    if (this.cutscenes && this.cutscenes.active) return;
    const selected = this.getSelectedUnit();
    let combatPreview = null;
    if (
      selected &&
      selected.faction === this.state.playerFaction &&
      this.hoveredCoord &&
      this.state.phase === GAME_PHASES.PLAYER_TURN
    ) {
      const hoveredUnit = this.state.getUnitAt(this.hoveredCoord.x, this.hoveredCoord.y);
      if (hoveredUnit && this.attackTargets.some((t) => t.id === hoveredUnit.id) && !this.airStrikeMode) {
        // Preview combat from planned destination if plotting WeGo move+attack!
        const savedX = selected.x;
        const savedY = selected.y;
        if (this.plannedFromCoord) {
          selected.x = this.plannedFromCoord.x;
          selected.y = this.plannedFromCoord.y;
        }
        combatPreview = {
          target: hoveredUnit,
          preview: this.state.previewCombat(selected, hoveredUnit),
        };
        selected.x = savedX;
        selected.y = savedY;
      }
    }
    this.hud.update(this.state, selected, this.hoveredCoord, combatPreview);
  }

  delay(ms) {
    return new Promise((r) => setTimeout(r, ms));
  }
}

window.addEventListener('DOMContentLoaded', () => {
  window.__bulgeApp = new BulgeGameApp();
});
