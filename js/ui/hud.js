import {
  DIFFICULTIES,
  FACTIONS,
  FACTION_META,
  GAME_PHASES,
  PLAY_MODES,
  TERRAIN,
  TERRAIN_META,
  UNIT_STATS,
} from '../constants.js';

export class BattleHUD {
  constructor(callbacks) {
    this.callbacks = callbacks;
    this.el = {
      scenarioTitle: document.getElementById('hud-scenario-title'),
      dateTurn: document.getElementById('hud-date-turn'),
      btnGermany: document.getElementById('btn-faction-germany'),
      btnAllies: document.getElementById('btn-faction-allies'),
      diffButtons: document.querySelectorAll('[data-diff]'),
      modeButtons: document.querySelectorAll('[data-mode]'),
      gerVp: document.getElementById('stat-ger-vp'),
      usaVp: document.getElementById('stat-usa-vp'),
      gerFuel: document.getElementById('stat-ger-fuel'),
      usaFuel: document.getElementById('stat-usa-fuel'),
      weatherText: document.getElementById('weather-text'),
      btnAirStrike: document.getElementById('btn-airstrike'),
      airStrikeCount: document.getElementById('airstrike-count'),
      btnSpawnTruck: document.getElementById('btn-spawn-truck'),
      truckSpawnCount: document.getElementById('truck-spawn-count'),
      btnAssess: document.getElementById('btn-assess-campaign'),
      btnMute: document.getElementById('btn-mute'),
      btnResetCam: document.getElementById('btn-reset-cam'),
      btnBriefing: document.getElementById('btn-open-briefing'),

      setupBanner: document.getElementById('setup-banner'),
      setupAlertCount: document.getElementById('setup-alert-count'),
      btnStartBattle: document.getElementById('btn-start-battle'),

      aiBanner: document.getElementById('ai-banner'),
      aiStatusText: document.getElementById('ai-status-text'),
      btnSpeedToggle: document.getElementById('btn-speed-toggle'),

      toastContainer: document.getElementById('toast-container'),

      unitCard: document.getElementById('unit-card'),
      tileCard: document.getElementById('tile-card'),
      readyCount: document.getElementById('ready-count'),
      btnNextUnit: document.getElementById('btn-next-unit'),
      btnPrimaryAction: document.getElementById('btn-primary-action'),

      terrainLegend: document.getElementById('terrain-legend'),
      combatLog: document.getElementById('combat-log'),
      sidebarToggle: document.getElementById('btn-toggle-sidebar'),
      sidebar: document.getElementById('right-sidebar'),

      briefingModal: document.getElementById('briefing-modal'),
      briefingClose: document.getElementById('btn-launch-scenario'),
      modalFactionGer: document.getElementById('modal-faction-germany'),
      modalFactionUsa: document.getElementById('modal-faction-allies'),
      modalDiffButtons: document.querySelectorAll('[data-modal-diff]'),
      modalDiffDesc: document.getElementById('modal-diff-desc'),

      victoryModal: document.getElementById('victory-modal'),
      victoryRating: document.getElementById('victory-rating-badge'),
      victoryTitle: document.getElementById('victory-title'),
      victoryReason: document.getElementById('victory-reason'),
      victorySummary: document.getElementById('victory-ai-summary'),
      victoryStats: document.getElementById('victory-stats'),
      btnResumeAssess: document.getElementById('btn-resume-assess'),
      btnPlayAgain: document.getElementById('btn-play-again'),
      btnSwitchRematch: document.getElementById('btn-switch-rematch'),
    };

    this.renderTerrainLegend();
    this.bindEvents();
  }

  bindEvents() {
    this.el.btnGermany.addEventListener('click', () => this.callbacks.onSwitchFaction(FACTIONS.GERMANY));
    this.el.btnAllies.addEventListener('click', () => this.callbacks.onSwitchFaction(FACTIONS.ALLIES));
    this.el.modalFactionGer.addEventListener('click', () => this.callbacks.onSwitchFaction(FACTIONS.GERMANY, true));
    this.el.modalFactionUsa.addEventListener('click', () => this.callbacks.onSwitchFaction(FACTIONS.ALLIES, true));

    this.el.diffButtons.forEach((btn) => {
      btn.addEventListener('click', () => this.callbacks.onChangeDifficulty(btn.dataset.diff));
    });
    this.el.modeButtons.forEach((btn) => {
      btn.addEventListener('click', () => this.callbacks.onChangeMode(btn.dataset.mode));
    });
    this.el.modalDiffButtons.forEach((btn) => {
      btn.addEventListener('click', () => this.callbacks.onChangeDifficulty(btn.dataset.modalDiff, true));
    });
    if (this.el.btnAirStrike) {
      this.el.btnAirStrike.addEventListener('click', () => this.callbacks.onToggleAirStrike());
    }
    if (this.el.btnSpawnTruck) {
      this.el.btnSpawnTruck.addEventListener('click', () => this.callbacks.onSpawnUSTruck());
    }
    if (this.el.btnAssess) {
      this.el.btnAssess.addEventListener('click', () => this.callbacks.onRequestAssessment());
    }

    this.el.btnStartBattle.addEventListener('click', () => this.callbacks.onStartBattle());
    this.el.btnPrimaryAction.addEventListener('click', () => this.callbacks.onPrimaryAction());
    this.el.btnNextUnit.addEventListener('click', () => this.callbacks.onNextReadyUnit());
    this.el.btnResetCam.addEventListener('click', () => this.callbacks.onResetCamera());
    this.el.btnMute.addEventListener('click', () => this.callbacks.onToggleMute());
    this.el.btnSpeedToggle.addEventListener('click', () => this.callbacks.onToggleSpeed());
    this.el.btnBriefing.addEventListener('click', () => this.showBriefing(true));
    this.el.briefingClose.addEventListener('click', () => this.showBriefing(false));

    this.el.sidebarToggle.addEventListener('click', () => {
      this.el.sidebar.classList.toggle('collapsed');
      this.el.sidebarToggle.textContent = this.el.sidebar.classList.contains('collapsed') ? '◀ Intel' : 'Intel ▶';
    });

    if (this.el.btnResumeAssess) {
      this.el.btnResumeAssess.addEventListener('click', () => {
        this.el.victoryModal.classList.add('hidden');
        this.callbacks.onResumeFromAssess();
      });
    }
    this.el.btnPlayAgain.addEventListener('click', () => {
      this.el.victoryModal.classList.add('hidden');
      this.callbacks.onRestart();
    });
    this.el.btnSwitchRematch.addEventListener('click', () => {
      this.el.victoryModal.classList.add('hidden');
      this.callbacks.onSwitchAndRestart();
    });
  }

  renderTerrainLegend() {
    const order = [
      TERRAIN.ROAD,
      TERRAIN.FOREST,
      TERRAIN.MOUNTAIN,
      TERRAIN.PLAINS,
      TERRAIN.TOWN,
      TERRAIN.DEPOT,
      TERRAIN.RIVER,
      TERRAIN.BRIDGE,
      TERRAIN.FOOTBRIDGE,
      TERRAIN.PONTOON,
    ];
    this.el.terrainLegend.innerHTML = order
      .map((k) => {
        const tm = TERRAIN_META[k];
        const fuelTxt = tm.passable ? `${tm.fuelMult}×⛽` : 'Blocked';
        const defTxt = tm.defenseBonus > 0 ? `+${tm.defenseBonus} Def` : '0 Def';
        return `
          <div class="legend-item" title="${tm.desc}">
            <span class="legend-swatch" style="background:${tm.colorHex}"></span>
            <span class="legend-name">${tm.name}</span>
            <span class="legend-meta">${defTxt} · ${fuelTxt}</span>
          </div>
        `;
      })
      .join('');
  }

  showBriefing(show) {
    this.el.briefingModal.classList.toggle('hidden', !show);
  }

  showToast(title, body, type = 'recon', duration = 4200) {
    const t = document.createElement('div');
    t.className = `toast ${type}`;
    t.innerHTML = `<div class="toast-title">${title}</div><div class="toast-body">${body}</div>`;
    this.el.toastContainer.appendChild(t);
    setTimeout(() => {
      t.classList.add('fade-out');
      setTimeout(() => t.remove(), 350);
    }, duration);
  }

  setAIStatus(text) {
    this.el.aiStatusText.textContent = text;
  }

  setMuteUI(muted) {
    this.el.btnMute.textContent = muted ? '🔇' : '🔊';
  }

  setSpeedUI(speed) {
    this.el.btnSpeedToggle.textContent = `Speed: ${speed}×`;
  }

  update(state, selectedUnit, hoveredTile, combatPreview) {
    const scores = state.getScores();

    // Endless turn counter (no turn cap!)
    this.el.scenarioTitle.textContent = state.scenario.name.toUpperCase();
    this.el.dateTurn.textContent = `${state.getDateString()} · Turn ${state.turn}`;

    const isGer = state.playerFaction === FACTIONS.GERMANY;
    this.el.btnGermany.classList.toggle('active', isGer);
    this.el.btnAllies.classList.toggle('active', !isGer);
    this.el.modalFactionGer.classList.toggle('active', isGer);
    this.el.modalFactionUsa.classList.toggle('active', !isGer);

    this.el.diffButtons.forEach((b) => b.classList.toggle('active', b.dataset.diff === state.difficultyId));
    this.el.modeButtons.forEach((b) => b.classList.toggle('active', b.dataset.mode === state.playMode));
    this.el.modalDiffButtons.forEach((b) => b.classList.toggle('active', b.dataset.modalDiff === state.difficultyId));
    this.el.modalDiffDesc.textContent = DIFFICULTIES[state.difficultyId].subtitle;

    // Weather, P-47 Air Strike, US Depot Truck Dispatch & Campaign Assess
    const wm = state.getWeatherMeta();
    if (this.el.weatherText) this.el.weatherText.textContent = `${wm.icon} ${wm.label}`;

    if (this.el.btnAirStrike) {
      const showAir = state.playerFaction === FACTIONS.ALLIES && wm.airPowerAvailable && state.phase === GAME_PHASES.PLAYER_TURN;
      this.el.btnAirStrike.classList.toggle('hidden', !showAir);
      this.el.btnAirStrike.disabled = !state.canCallAirStrike(state.playerFaction);
      if (this.el.airStrikeCount) this.el.airStrikeCount.textContent = String(state.airStrikesLeft[FACTIONS.ALLIES]);
    }

    if (this.el.btnSpawnTruck) {
      const showSpawn = state.playerFaction === FACTIONS.ALLIES && (state.phase === GAME_PHASES.PLAYER_TURN || state.phase === GAME_PHASES.SETUP);
      const depots = state.getSpawnableUSDepots();
      const left = state.scenario.usTruckSpawnLimit - state.usTrucksSpawned;
      this.el.btnSpawnTruck.classList.toggle('hidden', !showSpawn);
      this.el.btnSpawnTruck.disabled = depots.length === 0;
      if (this.el.truckSpawnCount) this.el.truckSpawnCount.textContent = String(left);
    }

    if (this.el.btnAssess) {
      this.el.btnAssess.classList.toggle('hidden', state.phase === GAME_PHASES.SETUP || state.phase === GAME_PHASES.GAME_OVER);
    }

    // Strategic Objectives & Fuel Pools
    this.el.gerVp.textContent = `${scores[FACTIONS.GERMANY].points}/${scores.totalPoints} Obj`;
    this.el.usaVp.textContent = `${scores[FACTIONS.ALLIES].points}/${scores.totalPoints} Obj`;
    this.el.gerFuel.textContent = `${scores[FACTIONS.GERMANY].fuelPool} ⛽`;
    this.el.gerFuel.classList.toggle('critical', scores[FACTIONS.GERMANY].fuelPool < 25);
    this.el.usaFuel.textContent = `${scores[FACTIONS.ALLIES].fuelPool} ⛽`;

    // Phase banners
    this.el.setupBanner.classList.toggle('hidden', state.phase !== GAME_PHASES.SETUP);
    this.el.aiBanner.classList.toggle('hidden', state.phase !== GAME_PHASES.AI_TURN && state.phase !== GAME_PHASES.WEGO_EXEC);
    this.el.setupAlertCount.textContent = `Redeployed: ${state.redeployCount} · Enemy Alert: ${
      state.aiAlertLevel === 0 ? 'Low' : state.aiAlertLevel <= 2 ? 'Guarded' : 'HIGH (Spotted!)'
    }`;

    const myUnits = state.getLivingUnits(state.playerFaction);
    const readyUnits = myUnits.filter((u) => !u.moved || !u.attacked);
    this.el.readyCount.textContent =
      state.phase === GAME_PHASES.SETUP
        ? `${myUnits.length} Battlegroups Ready`
        : state.playMode === PLAY_MODES.WEGO
          ? `${state.plannedOrders.size} Orders Plotted · ${myUnits.length} Units`
          : `${readyUnits.length} / ${myUnits.length} Units Ready`;

    if (state.phase === GAME_PHASES.SETUP) {
      this.el.btnPrimaryAction.textContent = '▶ START BATTLE';
      this.el.btnPrimaryAction.className = 'btn-primary start';
      this.el.btnPrimaryAction.disabled = false;
      this.el.btnNextUnit.disabled = false;
    } else if (state.phase === GAME_PHASES.PLAYER_TURN) {
      if (state.playMode === PLAY_MODES.WEGO) {
        this.el.btnPrimaryAction.textContent = `⚡ EXECUTE TURN (${state.plannedOrders.size})`;
        this.el.btnPrimaryAction.className = 'btn-primary end-turn';
      } else {
        this.el.btnPrimaryAction.textContent = 'END TURN ▶';
        this.el.btnPrimaryAction.className = 'btn-primary end-turn';
      }
      this.el.btnPrimaryAction.disabled = false;
      this.el.btnNextUnit.disabled = readyUnits.length === 0;
    } else if (state.phase === GAME_PHASES.WEGO_EXEC) {
      this.el.btnPrimaryAction.textContent = 'EXECUTING...';
      this.el.btnPrimaryAction.className = 'btn-primary disabled';
      this.el.btnPrimaryAction.disabled = true;
      this.el.btnNextUnit.disabled = true;
    } else if (state.phase === GAME_PHASES.GAME_OVER) {
      this.el.btnPrimaryAction.textContent = 'CAMPAIGN ENDED';
      this.el.btnPrimaryAction.className = 'btn-primary disabled';
      this.el.btnPrimaryAction.disabled = true;
      this.el.btnNextUnit.disabled = true;
    } else {
      this.el.btnPrimaryAction.textContent = 'AI TURN...';
      this.el.btnPrimaryAction.className = 'btn-primary disabled';
      this.el.btnPrimaryAction.disabled = true;
      this.el.btnNextUnit.disabled = true;
    }

    this.renderUnitCard(state, selectedUnit);
    this.renderTileCard(state, hoveredTile, selectedUnit, combatPreview);

    this.el.combatLog.innerHTML = state.combatLog
      .slice(0, 30)
      .map((entry) => `<div class="log-entry ${entry.kind}"><span class="log-turn">T${entry.turn}</span> ${entry.text}</div>`)
      .join('');

    // Victory / AI Campaign Assessment Modal
    if (state.phase === GAME_PHASES.GAME_OVER && state.campaignAssessment) {
      const ca = state.campaignAssessment;
      if (this.el.victoryRating) {
        this.el.victoryRating.textContent = ca.rating;
        this.el.victoryRating.className = `rating-badge ${ca.ratingClass}`;
      }
      this.el.victoryTitle.textContent = ca.rating;
      this.el.victoryTitle.className = ca.ratingClass;
      this.el.victoryReason.textContent = ca.triggerReason;
      if (this.el.victorySummary) {
        this.el.victorySummary.innerHTML = `
          <div class="ai-summary-label">🤖 AI COMMANDER AFTER-ACTION ASSESSMENT</div>
          <p>${ca.summary}</p>
        `;
      }
      this.el.victoryStats.innerHTML = `
        <div><strong>Turn Reached:</strong> Turn ${state.turn} (${state.getDateString()})</div>
        <div><strong>Germany:</strong> ${scores[FACTIONS.GERMANY].points}/${scores.totalPoints} Objectives (${scores[FACTIONS.GERMANY].vp} VP) · ${scores[FACTIONS.GERMANY].units} Units · ${scores[FACTIONS.GERMANY].fuelPool} ⛽</div>
        <div><strong>Allies:</strong> ${scores[FACTIONS.ALLIES].points}/${scores.totalPoints} Objectives (${scores[FACTIONS.ALLIES].vp} VP) · ${scores[FACTIONS.ALLIES].units} Units · ${scores[FACTIONS.ALLIES].fuelPool} ⛽</div>
      `;
      if (this.el.btnResumeAssess) {
        this.el.btnResumeAssess.classList.toggle('hidden', !ca.canResume);
      }
      this.el.victoryModal.classList.remove('hidden');
    } else {
      this.el.victoryModal.classList.add('hidden');
    }
  }

  renderUnitCard(state, unit) {
    if (!unit || unit.hp <= 0) {
      this.el.unitCard.innerHTML = `
        <div class="empty-card">
          <div class="empty-title">No Unit Selected</div>
          <div class="empty-sub">Left-click any unit to command, plot WeGo move+attack, or manage fuel.<br>W/A/S/D or Arrows to pan · Right-drag to orbit · Scroll to zoom.</div>
        </div>
      `;
      return;
    }

    const stats = UNIT_STATS[unit.type];
    const isMine = unit.faction === state.playerFaction;
    const labelType = unit.faction === FACTIONS.GERMANY ? stats.gerLabel : stats.usaLabel;
    const hpPct = Math.round((unit.hp / unit.maxHp) * 100);
    const fuelPct = stats.usesFuel ? Math.round((unit.fuel / unit.maxFuel) * 100) : null;
    const isDry = stats.usesFuel && unit.fuel <= 0;

    const adjRefuel = isMine && state.phase === GAME_PHASES.PLAYER_TURN && stats.canResupply && !unit.attacked && unit.resupplyCharges > 0
      ? state.getAdjacentRefuelableAllies(unit)
      : [];
    const canReload = isMine && state.phase === GAME_PHASES.PLAYER_TURN && state.canReloadFuelTruck(unit);
    const canEntrench = isMine && state.phase === GAME_PHASES.PLAYER_TURN && !unit.attacked && !unit.entrenched && !stats.canResupply && !unit.pontoonJob;
    const canOverwatch = isMine && state.phase === GAME_PHASES.PLAYER_TURN && !unit.attacked && !stats.canResupply && !unit.pontoonJob;
    const blowableBridges = isMine && state.phase === GAME_PHASES.PLAYER_TURN ? state.getBlowableBridges(unit) : [];
    const buildRivers = isMine && state.phase === GAME_PHASES.PLAYER_TURN ? state.getPontoonBuildableRivers(unit) : [];
    const dismantlePontoons = isMine && state.phase === GAME_PHASES.PLAYER_TURN ? state.getPontoonDismantleTargets(unit) : [];
    const canPillbox = isMine && state.phase === GAME_PHASES.PLAYER_TURN && stats.isArmor && isDry && !unit.isPillbox;
    const surrenderStatus = isMine && state.phase === GAME_PHASES.PLAYER_TURN
      ? state.getUnitSurrenderStatus(unit)
      : { canSurrender: false, hopeless: false, reason: '' };
    const hasWeGoOrder = isMine && state.playMode === PLAY_MODES.WEGO && state.plannedOrders.has(unit.id);

    this.el.unitCard.innerHTML = `
      <div class="uc-header">
        <div>
          <div class="uc-name">${stats.icon} ${unit.name}</div>
          <div class="uc-sub">${unit.army} · ${labelType} ${unit.entrenched ? '· 🛡 Dug In' : ''} ${unit.overwatch ? '· 🎯 OW' : ''} ${unit.isPillbox ? '· 🏰 Pillbox' : ''}</div>
        </div>
        <span class="uc-faction-pill ${unit.faction}">${FACTION_META[unit.faction].shortName}</span>
      </div>
      <div class="uc-bars">
        <div class="uc-bar-row">
          <span>HP</span>
          <div class="bar-track"><div class="bar-fill hp" style="width:${hpPct}%"></div></div>
          <span class="bar-num">${unit.hp}/${unit.maxHp}</span>
        </div>
        ${
          fuelPct !== null
            ? `<div class="uc-bar-row">
                <span>Fuel</span>
                <div class="bar-track"><div class="bar-fill fuel ${fuelPct <= 25 ? 'warn' : ''}" style="width:${fuelPct}%"></div></div>
                <span class="bar-num ${isDry ? 'txt-danger' : ''}">${Math.round(unit.fuel)}/${unit.maxFuel}</span>
              </div>`
            : `<div class="uc-bar-row"><span>Fuel</span><span class="bar-num muted">On Foot (No Fuel Needed)</span></div>`
        }
        ${
          stats.canResupply
            ? `<div class="uc-bar-row"><span>Loads</span><span class="bar-num ${unit.resupplyCharges === 0 ? 'txt-danger' : ''}">${unit.resupplyCharges} / ${unit.maxResupplyCharges} Full Refuels Left</span></div>`
            : ''
        }
      </div>
      ${stats.canResupply && unit.resupplyCharges === 0 ? `<div class="uc-warning">⛽ TANKER EMPTY! Drive to a friendly Fuel Depot & click Reload.</div>` : ''}
      ${unit.pontoonJob ? `<div class="uc-warning ow-warn">🌉 ${unit.pontoonJob.type === 'build' ? 'Building' : 'Dismantling'} Pontoon Bridge — ${unit.pontoonJob.turnsLeft} turn(s) remaining.</div>` : ''}
      ${isDry && !unit.isPillbox ? `<div class="uc-warning">⛽ OUT OF FUEL! Send a Fuel Truck to refuel to 100%, or dig in as Pillbox.</div>` : ''}
      ${unit.breakdownTurns > 0 ? `<div class="uc-warning">⚙️ MECHANICAL BREAKDOWN — Immobilized for ${unit.breakdownTurns} turn.</div>` : ''}
      ${!unit.supplied && stats.usesFuel ? `<div class="uc-warning cut">⚠️ SUPPLY CUT — Reconnect road or bridge to HQ/depot.</div>` : ''}
      <div class="uc-stats">
        <span>ATK <b>${stats.attack}</b></span>
        <span>DEF <b>${stats.defense}${unit.isPillbox ? '+4' : ''}</b></span>
        <span>MOV <b>${unit.isPillbox ? '0' : stats.movePoints}</b></span>
        <span>RNG <b>${stats.rangeMin}-${stats.rangeMax}</b></span>
        <span>VIS <b>${Math.max(2, stats.vision - state.getWeatherMeta().visionPenalty)}</b></span>
      </div>
      <div class="uc-actions">
        ${adjRefuel.length > 0 ? `<button id="btn-unit-resupply" class="btn-unit-act fuel">⛽ Refuel to 100% (${adjRefuel.length})</button>` : ''}
        ${canReload ? `<button id="btn-unit-reload" class="btn-unit-act fuel">🔄 Reload Tanker</button>` : ''}
        ${buildRivers.length > 0 ? `<button id="btn-unit-build-pontoon" class="btn-unit-act ow">🌉 Build Pontoon (2T)</button>` : ''}
        ${dismantlePontoons.length > 0 ? `<button id="btn-unit-dismantle-pontoon" class="btn-unit-act danger">🔧 Dismantle Pontoon (2T)</button>` : ''}
        ${blowableBridges.length > 0 ? `<button id="btn-unit-blow-bridge" class="btn-unit-act danger">💣 Blow Bridge</button>` : ''}
        ${canOverwatch ? `<button id="btn-unit-overwatch" class="btn-unit-act ow">🎯 ${unit.overwatch ? 'Cancel OW' : 'Overwatch'}</button>` : ''}
        ${canEntrench ? `<button id="btn-unit-entrench" class="btn-unit-act">🛡 Dig In</button>` : ''}
        ${canPillbox ? `<button id="btn-unit-pillbox" class="btn-unit-act fuel">🏰 Pillbox</button>` : ''}
        ${surrenderStatus.canSurrender ? `<button id="btn-unit-surrender" class="btn-unit-act ${surrenderStatus.hopeless ? 'danger' : ''}" title="Surrender this unit to the nearest enemy (${surrenderStatus.captor ? surrenderStatus.captor.name : 'enemy'})">🏳️ Surrender${surrenderStatus.reason ? ` (${surrenderStatus.reason})` : ''}</button>` : ''}
        ${hasWeGoOrder ? `<button id="btn-unit-clear-order" class="btn-unit-act">✖ Cancel Order</button>` : ''}
      </div>
    `;

    const bind = (id, fn) => {
      const el = document.getElementById(id);
      if (el) el.addEventListener('click', fn);
    };
    bind('btn-unit-resupply', () => this.callbacks.onResupplyUnit(unit.id));
    bind('btn-unit-reload', () => this.callbacks.onReloadTruck(unit.id));
    bind('btn-unit-overwatch', () => this.callbacks.onOverwatchUnit(unit.id));
    bind('btn-unit-entrench', () => this.callbacks.onEntrenchUnit(unit.id));
    bind('btn-unit-pillbox', () => this.callbacks.onPillboxUnit(unit.id));
    bind('btn-unit-surrender', () => this.callbacks.onSurrenderUnit(unit.id));
    bind('btn-unit-clear-order', () => this.callbacks.onClearUnitOrder(unit.id));
    if (blowableBridges[0]) bind('btn-unit-blow-bridge', () => this.callbacks.onBlowBridge(unit.id, blowableBridges[0].x, blowableBridges[0].y));
    if (buildRivers[0]) bind('btn-unit-build-pontoon', () => this.callbacks.onBuildPontoon(unit.id, buildRivers[0].x, buildRivers[0].y));
    if (dismantlePontoons[0]) bind('btn-unit-dismantle-pontoon', () => this.callbacks.onDismantlePontoon(unit.id, dismantlePontoons[0].x, dismantlePontoons[0].y));
  }

  renderTileCard(state, hoveredCoord, selectedUnit, combatPreview) {
    if (combatPreview && combatPreview.target) {
      const p = combatPreview.preview;
      this.el.tileCard.innerHTML = `
        <div class="tc-combat">
          <div class="tc-title danger">⚔️ COMBAT FORECAST vs ${combatPreview.target.name}</div>
          <div class="tc-combat-grid">
            <div>Expected Damage: <b class="txt-good">${p.expectedDmg}</b></div>
            <div>Return Fire: <b class="txt-danger">${p.expectedCounter}</b></div>
            <div>Terrain Defense: <b>+${p.terrainDef}</b></div>
            <div>Modifiers: <b>${[p.flankBonus ? 'Flank +15%' : '', p.outOfFuelPenalty ? 'Dry Tank -28%' : ''].filter(Boolean).join(', ') || 'Standard'}</b></div>
          </div>
          <div class="tc-hint">Click red target tile to engage!</div>
        </div>
      `;
      return;
    }

    if (!hoveredCoord) {
      this.el.tileCard.innerHTML = `
        <div class="empty-card">
          <div class="empty-title">Ardennes 36×24 Strategic Sector</div>
          <div class="empty-sub">Hover over tiles for terrain cover & fuel burn. In WeGo mode, you can move into tiles allies are vacating AND queue an attack from your destination!</div>
        </div>
      `;
      return;
    }

    const tile = state.getTile(hoveredCoord.x, hoveredCoord.y);
    const tm = TERRAIN_META[tile.terrain];
    const lm = tile.landmark;
    let fuelNote = `Fuel Burn: <b>${tm.fuelMult}×</b>`;
    if (selectedUnit && UNIT_STATS[selectedUnit.type].usesFuel && tm.passable) {
      fuelNote = `Step Fuel Cost: <b>${state.getTileFuelCost(selectedUnit, tile)} ⛽</b>`;
    }

    this.el.tileCard.innerHTML = `
      <div class="tc-header">
        <span class="legend-swatch big" style="background:${tm.colorHex}"></span>
        <div>
          <div class="tc-title">${lm ? `${lm.isDepot ? '⛽ ' : '★ '}${lm.name}` : tm.name}</div>
          <div class="tc-sub">${tm.name} (${tile.x}, ${tile.y}) ${lm ? `· Held by ${FACTION_META[lm.owner].shortName} (${lm.vp} VP)` : ''} ${tile.bridgeBlown ? '· 💣 Blown Bridge' : ''}</div>
        </div>
      </div>
      <div class="tc-meta">
        <span>Defense: <b>+${tm.defenseBonus}</b></span>
        <span>Move Cost: <b>${tm.passable ? tm.moveCost : 'Blocked'}</b></span>
        <span>${fuelNote}</span>
      </div>
      <div class="tc-desc">${tm.desc}${tile.pontoonJob ? ` [Engineer ${tile.pontoonJob.type}: ${tile.pontoonJob.turnsLeft}T left]` : ''}</div>
    `;
  }
}
