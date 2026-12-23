import {
  DIFFICULTIES,
  FACTIONS,
  FACTION_META,
  GAME_PHASES,
  PLAY_MODES,
  TERRAIN,
  TERRAIN_META,
  UNIT_STATS,
  UNIT_TYPES,
  WEATHER,
  WEATHER_META,
} from '../constants.js';
import { SCENARIOS } from '../scenarios/bulge.js';

export class GameState {
  constructor(scenarioId = 'bulge', playerFaction = FACTIONS.GERMANY, difficultyId = 'medium') {
    this.scenarioId = scenarioId;
    this.scenario = SCENARIOS[scenarioId];
    this.playerFaction = playerFaction;
    this.aiFaction = playerFaction === FACTIONS.GERMANY ? FACTIONS.ALLIES : FACTIONS.GERMANY;
    this.difficultyId = difficultyId;
    this.difficulty = DIFFICULTIES[difficultyId];

    this.playMode = PLAY_MODES.WEGO; // Default to WeGo or Turn cleanly switchable
    this.tiles = [];
    this.units = [];
    this.turn = 1;
    this.phase = GAME_PHASES.SETUP;
    this.activeFaction = playerFaction;
    this.weather = WEATHER.SNOW_FOG;
    this.airStrikesLeft = { [FACTIONS.ALLIES]: 4, [FACTIONS.GERMANY]: 0 };
    this.airStrikeUsedThisTurn = false;
    this.usTrucksSpawned = 0;
    this.truckSpawnSerial = 1;

    this.fuelPool = { ...this.scenario.startingFuelPool };
    this.redeployCount = 0;
    this.aiAlertLevel = 0;
    this.spottedUnitIds = new Set();

    this.visibleTiles = new Set();
    this.exploredTiles = new Set();
    this.knownEnemyIds = new Set();

    this.suppliedTiles = {
      [FACTIONS.GERMANY]: new Set(),
      [FACTIONS.ALLIES]: new Set(),
    };

    // WeGo planned orders: unitId -> { unitId, movePath, destX, destY, attackTargetId }
    this.plannedOrders = new Map();

    this.winner = null;
    this.winReason = '';
    this.campaignAssessment = null; // { rating, ratingClass, headline, summary, bullets }
    this.surrenderedUnits = [];
    this.combatLog = [];

    this.reset(scenarioId, playerFaction, difficultyId);
  }

  reset(scenarioId = this.scenarioId, playerFaction = this.playerFaction, difficultyId = this.difficultyId) {
    this.scenarioId = scenarioId;
    this.scenario = SCENARIOS[scenarioId];
    this.playerFaction = playerFaction;
    this.aiFaction = playerFaction === FACTIONS.GERMANY ? FACTIONS.ALLIES : FACTIONS.GERMANY;
    this.difficultyId = difficultyId;
    this.difficulty = DIFFICULTIES[difficultyId];

    this.width = this.scenario.width;
    this.height = this.scenario.height;
    this.tiles = this.scenario.buildMap();

    this.turn = 1;
    this.phase = GAME_PHASES.SETUP;
    this.activeFaction = this.playerFaction;
    this.weather = WEATHER.SNOW_FOG;
    this.airStrikesLeft = { [FACTIONS.ALLIES]: 4, [FACTIONS.GERMANY]: 0 };
    this.airStrikeUsedThisTurn = false;
    this.usTrucksSpawned = 0;
    this.truckSpawnSerial = 1;

    this.fuelPool = { ...this.scenario.startingFuelPool };
    this.fuelPool[this.aiFaction] += this.difficulty.aiFuelBonus;

    this.redeployCount = 0;
    this.aiAlertLevel = 0;
    this.spottedUnitIds = new Set();
    this.plannedOrders.clear();
    this.surrenderedUnits = [];
    this.winner = null;
    this.winReason = '';
    this.campaignAssessment = null;
    this.combatLog = [];

    this.units = this.scenario.getInitialUnits().map((raw) => this.instantiateUnit(raw));

    this.visibleTiles = new Set();
    this.exploredTiles = new Set();
    this.knownEnemyIds = new Set();
    this.recomputeSupplyLines();
    this.updateVisibility(true);

    this.addLog(
      `Dec 16, 1944 — ${this.scenario.name} (36×24 Theater). Commanding ${FACTION_META[this.playerFaction].name} (${this.difficulty.label}).`,
      'system'
    );
    this.addLog(
      `🌨️ Low-hanging Ardennes snow & valley fog restrict visibility. Skies clear on Dec 23 (Turn 8) to unlock Allied P-47 airstrikes.`,
      'info'
    );
  }

  instantiateUnit(raw) {
    const stats = UNIT_STATS[raw.type];
    const startFuel = stats.usesFuel
      ? Math.round(stats.maxFuel * (raw.fuelRatio !== undefined ? raw.fuelRatio : 1))
      : 0;
    return {
      id: raw.id,
      faction: raw.faction,
      type: raw.type,
      name: raw.name,
      army: raw.army,
      x: raw.x,
      y: raw.y,
      startX: raw.x,
      startY: raw.y,
      lastBankPos: { x: raw.x, y: raw.y },
      hp: stats.maxHp,
      maxHp: stats.maxHp,
      fuel: startFuel,
      maxFuel: stats.maxFuel,
      resupplyCharges: stats.maxResupplyCharges || 0,
      maxResupplyCharges: stats.maxResupplyCharges || 0,
      moved: false,
      attacked: false,
      entrenched: false,
      overwatch: false,
      isPillbox: false,
      breakdownTurns: 0,
      pontoonJob: null, // { x, y, type: 'build'|'dismantle', turnsLeft }
      resuppliedThisTurn: false,
      supplied: true,
      facing: raw.faction === FACTIONS.GERMANY ? Math.PI : 0,
    };
  }

  getDateString() {
    const s = this.scenario.startDate;
    const d = new Date(s.year, s.month, s.day + (this.turn - 1));
    const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    return `${months[d.getMonth()]} ${d.getDate()}, ${d.getFullYear()}`;
  }

  getWeatherMeta() {
    return WEATHER_META[this.weather];
  }

  addLog(text, kind = 'info') {
    this.combatLog.unshift({
      id: Date.now() + Math.random(),
      turn: this.turn,
      phase: this.phase,
      text,
      kind,
    });
    if (this.combatLog.length > 90) this.combatLog.pop();
  }

  inBounds(x, y) {
    return x >= 0 && y >= 0 && x < this.width && y < this.height;
  }

  getTile(x, y) {
    if (!this.inBounds(x, y)) return null;
    return this.tiles[y][x];
  }

  getUnitAt(x, y) {
    return this.units.find((u) => u.hp > 0 && u.x === x && u.y === y) || null;
  }

  getUnitById(id) {
    return this.units.find((u) => u.id === id) || null;
  }

  getLivingUnits(faction = null) {
    return this.units.filter((u) => u.hp > 0 && (!faction || u.faction === faction));
  }

  getStats(unit) {
    return UNIT_STATS[unit.type];
  }

  manhattan(x1, y1, x2, y2) {
    return Math.abs(x1 - x2) + Math.abs(y1 - y2);
  }

  canUnitEnterTile(unit, tile) {
    if (!tile) return false;
    const tMeta = TERRAIN_META[tile.terrain];
    if (!tMeta.passable) return false;
    const stats = this.getStats(unit);
    if (stats.isArmor && !tMeta.armorPassable) return false;
    // Footbridges only support infantry, airborne, and engineers (no vehicles/tanks/artillery/trucks!)
    if (tMeta.infantryOnly && stats.usesFuel) return false;
    return true;
  }

  getTileFuelCost(unit, tile) {
    const stats = this.getStats(unit);
    if (!stats.usesFuel) return 0;
    const tMeta = TERRAIN_META[tile.terrain];
    return Math.max(0.5, Math.round(stats.fuelPerTile * tMeta.fuelMult * 10) / 10);
  }

  // ==================== FOG OF WAR & VISIBILITY ====================
  computeVisibleTilesFor(faction) {
    const visible = new Set();
    const weatherPenalty = this.getWeatherMeta().visionPenalty;

    for (const u of this.getLivingUnits(faction)) {
      const stats = this.getStats(u);
      const sight = Math.max(2, stats.vision - weatherPenalty + (u.entrenched ? 1 : 0));
      for (let dy = -sight; dy <= sight; dy++) {
        for (let dx = -sight; dx <= sight; dx++) {
          if (Math.abs(dx) + Math.abs(dy) > sight) continue;
          const tx = u.x + dx;
          const ty = u.y + dy;
          if (this.inBounds(tx, ty)) visible.add(`${tx},${ty}`);
        }
      }
    }

    for (let y = 0; y < this.height; y++) {
      for (let x = 0; x < this.width; x++) {
        const lm = this.tiles[y][x].landmark;
        if (lm && lm.owner === faction) {
          visible.add(`${x},${y}`);
          for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
            if (this.inBounds(x + dx, y + dy)) visible.add(`${x + dx},${y + dy}`);
          }
        }
      }
    }

    return visible;
  }

  isUnitVisibleTo(unit, viewerFaction) {
    if (!unit || unit.hp <= 0) return false;
    if (unit.faction === viewerFaction) return true;
    const weatherPenalty = this.getWeatherMeta().visionPenalty;
    const tile = this.getTile(unit.x, unit.y);
    const conceal = tile ? TERRAIN_META[tile.terrain].concealment || 0 : 0;

    for (const u of this.getLivingUnits(viewerFaction)) {
      const stats = this.getStats(u);
      const effectiveSight = Math.max(1, stats.vision - weatherPenalty - Math.min(2, conceal));
      if (this.manhattan(u.x, u.y, unit.x, unit.y) <= effectiveSight) return true;
    }
    return false;
  }

  updateVisibility(silent = false) {
    const newVisible = this.computeVisibleTilesFor(this.playerFaction);
    this.visibleTiles = newVisible;
    for (const k of newVisible) this.exploredTiles.add(k);

    const newlySpotted = [];
    const currentKnown = new Set();
    for (const enemy of this.getLivingUnits(this.aiFaction)) {
      if (this.isUnitVisibleTo(enemy, this.playerFaction)) {
        currentKnown.add(enemy.id);
        if (!this.knownEnemyIds.has(enemy.id)) newlySpotted.push(enemy);
      }
    }
    this.knownEnemyIds = currentKnown;

    if (!silent && newlySpotted.length > 0) {
      for (const e of newlySpotted) {
        this.addLog(`📻 CONTACT: Recon spotted ${e.name} near (${e.x}, ${e.y})!`, 'recon');
      }
    }
    return newlySpotted;
  }

  // ==================== SUPPLY LINE CONNECTIVITY (BFS) ====================
  isSupplyRoadTile(tile) {
    if (!tile) return false;
    return (
      tile.terrain === TERRAIN.ROAD ||
      tile.terrain === TERRAIN.BRIDGE ||
      tile.terrain === TERRAIN.PONTOON ||
      tile.terrain === TERRAIN.TOWN ||
      tile.terrain === TERRAIN.DEPOT
    );
  }

  recomputeSupplyLines() {
    for (const faction of [FACTIONS.GERMANY, FACTIONS.ALLIES]) {
      const visited = new Set();
      const queue = [];

      for (let y = 0; y < this.height; y++) {
        for (let x = 0; x < this.width; x++) {
          const tile = this.tiles[y][x];
          if (!this.isSupplyRoadTile(tile)) continue;
          const occ = this.getUnitAt(x, y);
          if (occ && occ.faction !== faction) continue;

          const isEdgeHub =
            (faction === FACTIONS.ALLIES && x <= 4) ||
            (faction === FACTIONS.GERMANY && x >= this.width - 5);
          const isRearDepot =
            tile.landmark &&
            tile.landmark.isDepot &&
            tile.landmark.owner === faction &&
            ((faction === FACTIONS.ALLIES && x <= 16) || (faction === FACTIONS.GERMANY && x >= 27));

          if (isEdgeHub || isRearDepot) {
            const key = `${x},${y}`;
            if (!visited.has(key)) {
              visited.add(key);
              queue.push({ x, y });
            }
          }
        }
      }

      const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1]];
      while (queue.length > 0) {
        const cur = queue.shift();
        for (const [dx, dy] of dirs) {
          const nx = cur.x + dx;
          const ny = cur.y + dy;
          const key = `${nx},${ny}`;
          if (visited.has(key) || !this.inBounds(nx, ny)) continue;
          const nTile = this.tiles[ny][nx];
          if (!this.isSupplyRoadTile(nTile)) continue;
          const occ = this.getUnitAt(nx, ny);
          if (occ && occ.faction !== faction) continue;
          visited.add(key);
          queue.push({ x: nx, y: ny });
        }
      }

      this.suppliedTiles[faction] = visited;
    }

    for (const u of this.getLivingUnits()) {
      u.supplied = this.checkUnitSupplied(u);
    }
  }

  checkUnitSupplied(unit) {
    const net = this.suppliedTiles[unit.faction];
    if (!net) return false;
    for (const [dx, dy] of [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]]) {
      if (net.has(`${unit.x + dx},${unit.y + dy}`)) return true;
    }
    const trucks = this.getLivingUnits(unit.faction).filter(
      (t) => t.id !== unit.id && UNIT_STATS[t.type].canResupply && t.resupplyCharges > 0
    );
    return trucks.some((t) => this.manhattan(unit.x, unit.y, t.x, t.y) <= 1);
  }

  // ==================== MOVEMENT & PATHFINDING (WITH WEGO VACATING TILES!) ====================
  getSetupRedeployTiles(unit) {
    const result = new Map();
    if (!unit || unit.hp <= 0 || unit.isPillbox) return result;

    const minX = unit.faction === FACTIONS.GERMANY ? 23 : 4;
    const maxX = unit.faction === FACTIONS.GERMANY ? 34 : 24;

    const queue = [{ x: unit.x, y: unit.y, dist: 0, path: [{ x: unit.x, y: unit.y }] }];
    const visited = new Set([`${unit.x},${unit.y}`]);

    while (queue.length > 0) {
      const cur = queue.shift();
      if (cur.dist >= 4) continue;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const nx = cur.x + dx;
        const ny = cur.y + dy;
        const key = `${nx},${ny}`;
        if (visited.has(key) || !this.inBounds(nx, ny)) continue;
        if (nx < minX || nx > maxX) continue;
        if (this.manhattan(nx, ny, unit.startX, unit.startY) > 5) continue;
        const tile = this.getTile(nx, ny);
        if (!this.canUnitEnterTile(unit, tile)) continue;
        const occ = this.getUnitAt(nx, ny);
        if (occ && occ.faction !== unit.faction) continue;
        visited.add(key);
        const nextPath = [...cur.path, { x: nx, y: ny }];
        if (!occ) result.set(key, { x: nx, y: ny, cost: cur.dist + 1, fuelCost: 0, path: nextPath });
        queue.push({ x: nx, y: ny, dist: cur.dist + 1, path: nextPath });
      }
    }
    return result;
  }

  // In WeGo mode, units can target a tile currently occupied by a friendly unit that is scheduled to vacate it!
  getReachableTiles(unit, options = {}) {
    if (this.phase === GAME_PHASES.SETUP) {
      return this.getSetupRedeployTiles(unit);
    }

    const result = new Map();
    if (!unit || unit.hp <= 0 || unit.moved || unit.isPillbox || unit.breakdownTurns > 0) return result;
    const stats = this.getStats(unit);
    if (stats.usesFuel && unit.fuel <= 0.01) return result;

    const allowVacating = options.allowVacating !== undefined
      ? options.allowVacating
      : (this.playMode === PLAY_MODES.WEGO && unit.faction === this.playerFaction);

    const vacatingKeys = new Set();
    const claimedDestKeys = new Set();
    const vacatingByPos = new Map();
    if (allowVacating) {
      for (const [oid, ord] of this.plannedOrders.entries()) {
        if (oid === unit.id) continue;
        const other = this.getUnitById(oid);
        if (!other || other.hp <= 0 || other.faction !== unit.faction) continue;
        if (ord.movePath && ord.movePath.length >= 2 && (ord.destX !== other.x || ord.destY !== other.y)) {
          vacatingKeys.add(`${other.x},${other.y}`);
          claimedDestKeys.add(`${ord.destX},${ord.destY}`);
          vacatingByPos.set(`${other.x},${other.y}`, ord);
        }
      }
    }
    // Prevent 2+ unit swap cycles (e.g. A -> B's tile while B -> A's tile)
    const wouldCreateCycle = (targetKey) => {
      const myKey = `${unit.x},${unit.y}`;
      let curKey = targetKey;
      for (let hops = 0; hops < 12; hops++) {
        const ord = vacatingByPos.get(curKey);
        if (!ord) return false;
        const nextKey = `${ord.destX},${ord.destY}`;
        if (nextKey === myKey) return true;
        curKey = nextKey;
      }
      return false;
    };

    const best = new Map();
    best.set(`${unit.x},${unit.y}`, { moveCost: 0, fuelCost: 0 });
    const frontier = [{ x: unit.x, y: unit.y, moveCost: 0, fuelCost: 0, path: [{ x: unit.x, y: unit.y }] }];

    while (frontier.length > 0) {
      frontier.sort((a, b) => a.moveCost - b.moveCost);
      const cur = frontier.shift();
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const nx = cur.x + dx;
        const ny = cur.y + dy;
        const tile = this.getTile(nx, ny);
        if (!this.canUnitEnterTile(unit, tile)) continue;
        const occ = this.getUnitAt(nx, ny);
        if (occ && occ.faction !== unit.faction) continue;

        const tMeta = TERRAIN_META[tile.terrain];
        const nextMove = cur.moveCost + tMeta.moveCost;
        const nextFuel = cur.fuelCost + this.getTileFuelCost(unit, tile);
        if (nextMove > stats.movePoints + 0.01) continue;
        if (stats.usesFuel && nextFuel > unit.fuel + 0.01) continue;

        const key = `${nx},${ny}`;
        const prev = best.get(key);
        if (prev && prev.moveCost <= nextMove && prev.fuelCost <= nextFuel) continue;

        best.set(key, { moveCost: nextMove, fuelCost: nextFuel });
        const nextPath = [...cur.path, { x: nx, y: ny }];

        // Allowed to end on empty tile OR a friendly tile being vacated this turn (no swap cycles or double-claims!)
        const canEndHere =
          (!occ || (occ.faction === unit.faction && vacatingKeys.has(key) && !wouldCreateCycle(key))) &&
          !claimedDestKeys.has(key);
        if (canEndHere) {
          result.set(key, {
            x: nx,
            y: ny,
            cost: Math.round(nextMove * 10) / 10,
            fuelCost: Math.round(nextFuel * 10) / 10,
            path: nextPath,
            willWaitForVacate: Boolean(occ && vacatingKeys.has(key)),
          });
        }
        frontier.push({ x: nx, y: ny, moveCost: nextMove, fuelCost: nextFuel, path: nextPath });
      }
    }
    return result;
  }

  getAttackableTargetsFrom(unit, fromX, fromY, respectFog = true) {
    if (!unit || unit.hp <= 0 || unit.attacked || this.phase === GAME_PHASES.SETUP) return [];
    const stats = this.getStats(unit);
    if (stats.canResupply) return []; // Fuel trucks don't aggressively attack
    const targets = [];
    for (const enemy of this.getLivingUnits()) {
      if (enemy.faction === unit.faction) continue;
      if (respectFog && unit.faction === this.playerFaction && !this.isUnitVisibleTo(enemy, this.playerFaction)) {
        continue;
      }
      const dist = this.manhattan(fromX, fromY, enemy.x, enemy.y);
      if (dist >= stats.rangeMin && dist <= stats.rangeMax) {
        targets.push(enemy);
      }
    }
    return targets;
  }

  getAttackableTargets(unit, respectFog = true) {
    if (!unit) return [];
    return this.getAttackableTargetsFrom(unit, unit.x, unit.y, respectFog);
  }

  // ==================== OVERWATCH (REACTION FIRE) ====================
  toggleOverwatch(unitId) {
    const u = this.getUnitById(unitId);
    if (!u || u.hp <= 0 || u.attacked) return false;
    u.overwatch = !u.overwatch;
    if (u.overwatch) {
      u.moved = true;
      u.attacked = true;
      this.addLog(`🎯 ${u.name} entered OVERWATCH — will ambush enemies moving into range.`, 'info');
    }
    return u.overwatch;
  }

  getOverwatchShooters(movingUnit) {
    if (!movingUnit || movingUnit.hp <= 0) return [];
    const shooters = [];
    for (const u of this.getLivingUnits()) {
      if (u.faction === movingUnit.faction || !u.overwatch) continue;
      const stats = this.getStats(u);
      const dist = this.manhattan(u.x, u.y, movingUnit.x, movingUnit.y);
      if (dist >= stats.rangeMin && dist <= stats.rangeMax && this.isUnitVisibleTo(movingUnit, u.faction)) {
        shooters.push(u);
      }
    }
    return shooters;
  }

  executeOverwatchFire(shooterId, targetId) {
    const shooter = this.getUnitById(shooterId);
    const target = this.getUnitById(targetId);
    if (!shooter || !target || shooter.hp <= 0 || target.hp <= 0 || !shooter.overwatch) return null;
    shooter.overwatch = false;

    const preview = this.previewCombat(shooter, target);
    const dmg = Math.max(5, Math.round(preview.expectedDmg * (0.9 + Math.random() * 0.2)));
    shooter.facing = Math.atan2(target.y - shooter.y, target.x - shooter.x);
    target.hp = Math.max(0, target.hp - dmg);

    const destroyed = target.hp <= 0;
    if (destroyed) this.cancelUnitPontoonJob(target);
    this.addLog(
      `🎯 OVERWATCH! ${shooter.name} ambushed ${target.name} for ${dmg} dmg${destroyed ? ' (DESTROYED!)' : '!'}`,
      destroyed ? 'destroy' : 'combat'
    );
    this.checkVictoryConditions();
    return {
      attacker: shooter,
      defender: target,
      damage: dmg,
      counterDamage: 0,
      defenderDestroyed: destroyed,
      attackerDestroyed: false,
      isCrit: true,
      isOverwatch: true,
    };
  }

  // ==================== BLOW BRIDGE FROM EITHER BANK ====================
  // Units standing on either riverbank (adjacent to a bridge or pontoon) can blow it!
  // If ANY unit is standing on the bridge when blown, they take blast damage and revert to the side they were last on!
  getBlowableBridges(unit) {
    if (!unit || unit.hp <= 0 || unit.attacked) return [];
    const stats = this.getStats(unit);
    if (stats.canResupply || unit.type === UNIT_TYPES.ARTILLERY) return [];
    const found = [];
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const t = this.getTile(unit.x + dx, unit.y + dy);
      if (t && (t.terrain === TERRAIN.BRIDGE || t.terrain === TERRAIN.FOOTBRIDGE || t.terrain === TERRAIN.PONTOON)) {
        found.push(t);
      }
    }
    return found;
  }

  findRevertBankTile(unit, bx, by) {
    const isSolidLand = (t) =>
      t &&
      t.terrain !== TERRAIN.RIVER &&
      t.terrain !== TERRAIN.BRIDGE &&
      t.terrain !== TERRAIN.FOOTBRIDGE &&
      t.terrain !== TERRAIN.PONTOON &&
      this.canUnitEnterTile(unit, t);

    // 1) Prefer exact lastBankPos if passable & unoccupied
    if (unit.lastBankPos) {
      const lt = this.getTile(unit.lastBankPos.x, unit.lastBankPos.y);
      if (isSolidLand(lt) && !this.getUnitAt(lt.x, lt.y)) {
        return { x: lt.x, y: lt.y };
      }
    }

    // 2) Otherwise search rad 1..3 for same-side bank tiles FIRST so victim always retreats to the side it came from!
    const prefDx = unit.lastBankPos ? Math.sign(unit.lastBankPos.x - bx) : (unit.faction === FACTIONS.GERMANY ? 1 : -1);
    const prefDy = unit.lastBankPos ? Math.sign(unit.lastBankPos.y - by) : 0;

    const sameSideCandidates = [];
    const fallbackCandidates = [];
    for (let rad = 1; rad <= 3; rad++) {
      for (let dy = -rad; dy <= rad; dy++) {
        for (let dx = -rad; dx <= rad; dx++) {
          if (Math.abs(dx) + Math.abs(dy) !== rad) continue;
          const tx = bx + dx;
          const ty = by + dy;
          const t = this.getTile(tx, ty);
          if (!isSolidLand(t) || this.getUnitAt(tx, ty)) continue;
          const isSameSide = (prefDx !== 0 && Math.sign(dx) === prefDx) || (prefDx === 0 && prefDy !== 0 && Math.sign(dy) === prefDy);
          const distToLast = unit.lastBankPos ? this.manhattan(tx, ty, unit.lastBankPos.x, unit.lastBankPos.y) : rad;
          const entry = { x: tx, y: ty, score: -rad * 4 - distToLast };
          if (isSameSide) sameSideCandidates.push(entry);
          else fallbackCandidates.push(entry);
        }
      }
      if (sameSideCandidates.length > 0) break;
    }
    const pool = sameSideCandidates.length > 0 ? sameSideCandidates : fallbackCandidates;
    pool.sort((a, b) => b.score - a.score);
    return pool.length > 0 ? { x: pool[0].x, y: pool[0].y } : null;
  }

  blowBridge(unitId, bx, by) {
    const unit = this.getUnitById(unitId);
    const tile = this.getTile(bx, by);
    if (!unit || !tile || (tile.terrain !== TERRAIN.BRIDGE && tile.terrain !== TERRAIN.FOOTBRIDGE && tile.terrain !== TERRAIN.PONTOON)) return null;
    if (this.manhattan(unit.x, unit.y, bx, by) !== 1) return null;

    // If a unit is on the bridge when blown: it takes blast damage and reverts to the bank side it was last on!
    const caught = this.getUnitAt(bx, by);
    let displacedUnit = null;
    let blastDamage = 0;
    let revertTo = null;
    let destroyedOnBridge = false;

    if (caught) {
      blastDamage = Math.round(caught.maxHp * (0.26 + Math.random() * 0.12));
      // Keep them alive with heavy damage unless already nearly dead, so they visibly fall back to their bank!
      if (caught.hp > 12) {
        blastDamage = Math.min(blastDamage, caught.hp - 5);
      }
      caught.hp = Math.max(0, caught.hp - blastDamage);
      this.cancelUnitPontoonJob(caught);

      if (caught.hp <= 0) {
        destroyedOnBridge = true;
        this.addLog(`💥 ${caught.name} was caught on the collapsing bridge and DESTROYED (-${blastDamage} dmg)!`, 'destroy');
      } else {
        revertTo = this.findRevertBankTile(caught, bx, by);
        if (revertTo) {
          caught.x = revertTo.x;
          caught.y = revertTo.y;
          caught.moved = true;
          displacedUnit = caught;
          this.addLog(
            `💥 ${caught.name} caught in bridge blast (-${blastDamage} dmg) and forced back to riverbank (${revertTo.x}, ${revertTo.y})!`,
            'combat'
          );
        } else {
          // No bank available at all
          caught.hp = 0;
          destroyedOnBridge = true;
          this.addLog(`💥 ${caught.name} had no riverbank to retreat to and was lost in the river!`, 'destroy');
        }
      }
    }

    // Cancel any engineer pontoon job tied to this tile so no engineer stays stuck
    if (tile.pontoonJob && tile.pontoonJob.unitId) {
      const eng = this.getUnitById(tile.pontoonJob.unitId);
      if (eng) this.cancelUnitPontoonJob(eng);
    }

    // Always reverts strictly to TERRAIN.RIVER (never road!)
    tile.terrain = TERRAIN.RIVER;
    tile.bridgeBlown = true;
    tile.pontoonJob = null;
    unit.attacked = true;
    unit.moved = true;
    this.recomputeSupplyLines();
    this.addLog(`💣 ${unit.name} demolished the bridge at (${bx}, ${by}) into the river!`, 'destroy');
    this.checkVictoryConditions();
    return { bx, by, unit, caughtUnit: caught, displacedUnit, blastDamage, revertTo, destroyedOnBridge };
  }

  // ==================== ENGINEER PONTOON BRIDGES (2-TURN BUILD & 2-TURN DISMANTLE) ====================
  getPontoonBuildableRivers(unit) {
    if (!unit || unit.hp <= 0 || unit.attacked || unit.pontoonJob) return [];
    if (!UNIT_STATS[unit.type].isEngineer) return [];
    const found = [];
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const t = this.getTile(unit.x + dx, unit.y + dy);
      if (t && t.terrain === TERRAIN.RIVER && !t.pontoonJob) {
        found.push(t);
      }
    }
    return found;
  }

  getPontoonDismantleTargets(unit) {
    if (!unit || unit.hp <= 0 || unit.attacked || unit.pontoonJob) return [];
    if (!UNIT_STATS[unit.type].isEngineer) return [];
    const found = [];
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const t = this.getTile(unit.x + dx, unit.y + dy);
      if (t && t.terrain === TERRAIN.PONTOON && !t.pontoonJob && !this.getUnitAt(t.x, t.y)) {
        found.push(t);
      }
    }
    return found;
  }

  startBuildPontoon(unitId, rx, ry) {
    const unit = this.getUnitById(unitId);
    const tile = this.getTile(rx, ry);
    if (!unit || unit.hp <= 0 || unit.attacked || unit.pontoonJob || !tile || !UNIT_STATS[unit.type].isEngineer) return false;
    if (tile.terrain !== TERRAIN.RIVER || tile.pontoonJob || this.manhattan(unit.x, unit.y, rx, ry) !== 1) return false;

    const job = { type: 'build', unitId: unit.id, faction: unit.faction, x: rx, y: ry, turnsLeft: 2, totalTurns: 2 };
    tile.pontoonJob = job;
    unit.pontoonJob = job;
    unit.moved = true;
    unit.attacked = true;
    unit.facing = Math.atan2(ry - unit.y, rx - unit.x);
    this.addLog(`🌉 ${unit.name} began building a Pontoon Bridge at (${rx}, ${ry}) — 2 turns until complete.`, 'info');
    return true;
  }

  startDismantlePontoon(unitId, rx, ry) {
    const unit = this.getUnitById(unitId);
    const tile = this.getTile(rx, ry);
    if (!unit || unit.hp <= 0 || unit.attacked || unit.pontoonJob || !tile || !UNIT_STATS[unit.type].isEngineer) return false;
    if (tile.terrain !== TERRAIN.PONTOON || tile.pontoonJob || this.manhattan(unit.x, unit.y, rx, ry) !== 1) return false;
    if (this.getUnitAt(rx, ry)) return false;

    const job = { type: 'dismantle', unitId: unit.id, faction: unit.faction, x: rx, y: ry, turnsLeft: 2, totalTurns: 2 };
    tile.pontoonJob = job;
    unit.pontoonJob = job;
    unit.moved = true;
    unit.attacked = true;
    unit.facing = Math.atan2(ry - unit.y, rx - unit.x);
    this.addLog(`🔧 ${unit.name} began dismantling Pontoon Bridge at (${rx}, ${ry}) — 2 turns remaining.`, 'info');
    return true;
  }

  cancelUnitPontoonJob(unit) {
    if (!unit || !unit.pontoonJob) return;
    const job = unit.pontoonJob;
    const tile = this.getTile(job.x, job.y);
    if (tile && tile.pontoonJob && tile.pontoonJob.unitId === unit.id) {
      tile.pontoonJob = null;
    }
    unit.pontoonJob = null;
  }

  tickPontoonJobs(faction) {
    const completed = [];
    for (const u of this.getLivingUnits(faction)) {
      if (!u.pontoonJob) continue;
      const job = u.pontoonJob;
      const tile = this.getTile(job.x, job.y);
      if (!tile || !tile.pontoonJob || tile.pontoonJob.unitId !== u.id) {
        u.pontoonJob = null;
        continue;
      }
      // If dismantling and an enemy drove onto the pontoon, abort dismantle!
      if (job.type === 'dismantle' && this.getUnitAt(job.x, job.y)) {
        this.addLog(`⚠️ ${u.name}'s pontoon dismantle at (${job.x}, ${job.y}) interrupted by unit on bridge!`, 'recon');
        this.cancelUnitPontoonJob(u);
        continue;
      }

      job.turnsLeft -= 1;
      if (job.turnsLeft > 0) {
        // Engineer stays occupied on the bank for the 2nd turn of work
        u.moved = true;
        u.attacked = true;
        this.addLog(
          `🔧 ${u.name} continuing pontoon ${job.type} at (${job.x}, ${job.y}) (${job.turnsLeft} turn left).`,
          'info'
        );
      } else {
        if (job.type === 'build') {
          tile.terrain = TERRAIN.PONTOON;
          tile.bridgeBlown = false;
          this.addLog(`🌉 PONTOON COMPLETE! ${u.name} opened river crossing at (${job.x}, ${job.y})!`, 'capture');
        } else {
          tile.terrain = TERRAIN.RIVER;
          this.addLog(`🌊 PONTOON DISMANTLED! ${u.name} removed crossing at (${job.x}, ${job.y}).`, 'info');
        }
        tile.pontoonJob = null;
        u.pontoonJob = null;
        completed.push({ x: job.x, y: job.y, type: job.type, unit: u });
      }
    }
    if (completed.length > 0) this.recomputeSupplyLines();
    return completed;
  }

  // ==================== INDIVIDUAL UNIT SURRENDER ====================
  getEnemyFaction(faction) {
    return faction === FACTIONS.GERMANY ? FACTIONS.ALLIES : FACTIONS.GERMANY;
  }

  findNearestEnemy(unit) {
    if (!unit) return null;
    const enemies = this.getLivingUnits(this.getEnemyFaction(unit.faction));
    if (enemies.length === 0) return null;
    let best = null;
    let bestDist = Infinity;
    for (const e of enemies) {
      const d = Math.hypot(e.x - unit.x, e.y - unit.y);
      if (d < bestDist) {
        bestDist = d;
        best = e;
      }
    }
    return best;
  }

  getUnitSurrenderStatus(unit) {
    if (!unit || unit.hp <= 0) return { canSurrender: false, hopeless: false, reason: '' };
    const captor = this.findNearestEnemy(unit);
    if (!captor) return { canSurrender: false, hopeless: false, reason: '' };

    const stats = this.getStats(unit);
    const enemies = this.getLivingUnits(this.getEnemyFaction(unit.faction));
    const allies = this.getLivingUnits(unit.faction);
    const nearEnemies = enemies.filter((e) => this.manhattan(unit.x, unit.y, e.x, e.y) <= 5).length;
    const nearAllies = allies.filter((a) => a.id !== unit.id && this.manhattan(unit.x, unit.y, a.x, a.y) <= 4).length;

    // Check if physically boxed in on all 4 sides
    let openNeighbors = 0;
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const t = this.getTile(unit.x + dx, unit.y + dy);
      if (t && this.canUnitEnterTile(unit, t) && !this.getUnitAt(t.x, t.y)) openNeighbors++;
    }

    let reason = '';
    if (openNeighbors === 0) reason = 'Trapped';
    else if (nearEnemies >= 2 && nearEnemies > nearAllies) reason = 'Outnumbered';
    else if (stats.usesFuel && !unit.supplied) reason = 'Cut Off';
    else if ((stats.usesFuel && unit.fuel <= 0) || unit.isPillbox || unit.breakdownTurns > 0) reason = 'Stranded';
    else if (unit.hp <= unit.maxHp * 0.5) reason = 'Battered';

    return {
      canSurrender: true,
      hopeless: Boolean(reason),
      reason,
      captor,
    };
  }

  surrenderUnit(unitId) {
    const unit = this.getUnitById(unitId);
    if (!unit || unit.hp <= 0) return null;
    const captor = this.findNearestEnemy(unit);
    if (!captor) return null;

    this.cancelUnitPontoonJob(unit);
    this.plannedOrders.delete(unit.id);
    unit.hp = 0;
    unit.surrendered = true;
    unit.overwatch = false;
    this.surrenderedUnits.push({
      unitId: unit.id,
      name: unit.name,
      faction: unit.faction,
      captorName: captor.name,
      turn: this.turn,
    });
    this.recomputeSupplyLines();
    this.updateVisibility(true);
    this.addLog(`🏳️ ${unit.name} raised the white flag and surrendered to ${captor.name}!`, 'destroy');
    this.checkVictoryConditions();
    return { unit, captor };
  }

  // ==================== PILLBOX & ALLIED AIR STRIKES ====================
  convertToPillbox(unitId) {
    const u = this.getUnitById(unitId);
    if (!u || u.hp <= 0 || u.isPillbox) return false;
    const stats = this.getStats(u);
    if (!stats.isArmor || u.fuel > 0) return false;
    u.isPillbox = true;
    u.entrenched = true;
    u.moved = true;
    this.addLog(`🏰 ${u.name} dug in as a stationary Armored Pillbox (+4 Defense, permanent).`, 'info');
    return true;
  }

  canCallAirStrike(faction = this.playerFaction) {
    return (
      faction === FACTIONS.ALLIES &&
      this.getWeatherMeta().airPowerAvailable &&
      this.airStrikesLeft[FACTIONS.ALLIES] > 0 &&
      !this.airStrikeUsedThisTurn
    );
  }

  executeAirStrike(targetUnitId) {
    const target = this.getUnitById(targetUnitId);
    if (!target || target.hp <= 0 || !this.canCallAirStrike(this.playerFaction)) return null;
    this.airStrikesLeft[FACTIONS.ALLIES] -= 1;
    this.airStrikeUsedThisTurn = true;

    const dmg = Math.round(34 + Math.random() * 18);
    target.hp = Math.max(0, target.hp - dmg);
    const destroyed = target.hp <= 0;
    if (destroyed) this.cancelUnitPontoonJob(target);
    this.addLog(
      `✈️ P-47 THUNDERBOLT struck ${target.name} for ${dmg} dmg${destroyed ? ' — DESTROYED!' : '!'}`,
      destroyed ? 'destroy' : 'combat'
    );
    this.checkVictoryConditions();
    return { target, damage: dmg, destroyed };
  }

  // ==================== US FUEL DEPOT TRUCK SPAWNING ====================
  getSpawnableUSDepots() {
    if (this.usTrucksSpawned >= this.scenario.usTruckSpawnLimit) return [];
    if (this.fuelPool[FACTIONS.ALLIES] < this.scenario.usTruckSpawnCost) return [];
    const depots = [];
    for (let y = 0; y < this.height; y++) {
      for (let x = 0; x < this.width; x++) {
        const lm = this.tiles[y][x].landmark;
        if (lm && lm.isDepot && lm.owner === FACTIONS.ALLIES) {
          const spot = this.findOpenSpawnSpotNear(x, y);
          if (spot) depots.push({ depotX: x, depotY: y, name: lm.name, spawnSpot: spot });
        }
      }
    }
    return depots;
  }

  findOpenSpawnSpotNear(cx, cy) {
    const candidates = [
      [0, 0], [1, 0], [-1, 0], [0, 1], [0, -1],
      [1, 1], [-1, 1], [1, -1], [-1, -1],
    ];
    for (const [dx, dy] of candidates) {
      const tx = cx + dx;
      const ty = cy + dy;
      const tile = this.getTile(tx, ty);
      if (!tile) continue;
      if (!this.canUnitEnterTile({ type: UNIT_TYPES.SUPPLY }, tile)) continue;
      if (!this.getUnitAt(tx, ty)) return { x: tx, y: ty };
    }
    return null;
  }

  spawnUSFuelTruck(depotX, depotY) {
    if (this.usTrucksSpawned >= this.scenario.usTruckSpawnLimit) return null;
    if (this.fuelPool[FACTIONS.ALLIES] < this.scenario.usTruckSpawnCost) return null;
    const tile = this.getTile(depotX, depotY);
    if (!tile || !tile.landmark || !tile.landmark.isDepot || tile.landmark.owner !== FACTIONS.ALLIES) return null;
    const spot = this.findOpenSpawnSpotNear(depotX, depotY);
    if (!spot) return null;

    this.fuelPool[FACTIONS.ALLIES] = Math.max(0, Math.round((this.fuelPool[FACTIONS.ALLIES] - this.scenario.usTruckSpawnCost) * 10) / 10);
    this.usTrucksSpawned += 1;
    const id = `usa_sup_spawn_${this.truckSpawnSerial++}`;
    const newUnit = this.instantiateUnit({
      id,
      faction: FACTIONS.ALLIES,
      type: UNIT_TYPES.SUPPLY,
      name: `Red Ball Tanker #${this.usTrucksSpawned + 2}`,
      army: 'U.S. Logistics',
      x: spot.x,
      y: spot.y,
      fuelRatio: 1.0,
    });
    this.units.push(newUnit);
    this.recomputeSupplyLines();
    this.updateVisibility(true);
    this.addLog(
      `🚚 ${tile.landmark.name} dispatched ${newUnit.name} (${this.scenario.usTruckSpawnLimit - this.usTrucksSpawned} dispatches left).`,
      'fuel'
    );
    return newUnit;
  }

  // ==================== SETUP RECON DETECTION ====================
  evaluateSetupReconDetection(movedUnit) {
    const movedStats = this.getStats(movedUnit);
    const tile = this.getTile(movedUnit.x, movedUnit.y);
    const conceal = TERRAIN_META[tile.terrain].concealment || 0;
    const spotters = [];

    for (const enemy of this.getLivingUnits(this.aiFaction)) {
      const eStats = this.getStats(enemy);
      const dist = this.manhattan(movedUnit.x, movedUnit.y, enemy.x, enemy.y);
      const effectiveSpotRange =
        eStats.vision + Math.max(0, movedStats.noise - conceal) + this.difficulty.reconBonus + 1;
      if (dist <= effectiveSpotRange) spotters.push({ spotter: enemy, dist });
    }

    this.redeployCount += 1;
    const spotted = spotters.length > 0;
    if (spotted) {
      this.spottedUnitIds.add(movedUnit.id);
      this.aiAlertLevel += movedStats.isArmor ? 2 : 1;
    } else {
      this.aiAlertLevel += 1;
    }
    return { spotted, spotters, alertLevel: this.aiAlertLevel };
  }

  // ==================== EXECUTE MOVE ====================
  moveUnit(unitId, destX, destY, isSetup = false, forcedPath = null) {
    const unit = this.getUnitById(unitId);
    if (!unit || unit.hp <= 0 || unit.isPillbox) return null;

    // Ensure destination isn't still occupied by another unit at actual execution time
    const occAtDest = this.getUnitAt(destX, destY);
    if (occAtDest && occAtDest.id !== unit.id) return null;

    let info = null;
    if (forcedPath) {
      info = { path: forcedPath, fuelCost: 0 };
      const stats = this.getStats(unit);
      // Validate passability & enemy-blocking for ALL units (including infantry/engineers!)
      for (let i = 1; i < forcedPath.length; i++) {
        const step = forcedPath[i];
        const t = this.getTile(step.x, step.y);
        if (!t || !this.canUnitEnterTile(unit, t)) return null; // Bridge may have been blown!
        const occ = this.getUnitAt(step.x, step.y);
        if (occ && occ.faction !== unit.faction) return null; // Enemy moved onto path!
        if (stats.usesFuel) info.fuelCost += this.getTileFuelCost(unit, t);
      }
      if (stats.usesFuel) {
        info.fuelCost = Math.round(info.fuelCost * 10) / 10;
        if (info.fuelCost > unit.fuel + 0.01) return null;
      }
    } else {
      const reachable = this.getReachableTiles(unit, { allowVacating: false });
      info = reachable.get(`${destX},${destY}`);
    }
    if (!info) return null;

    // Moving cancels any in-progress engineer pontoon job
    if (unit.pontoonJob) this.cancelUnitPontoonJob(unit);

    // Record last solid riverbank tile traversed along the path (so if caught on a blown bridge, unit reverts to the side it came from!)
    if (info.path && info.path.length > 0) {
      for (const step of info.path) {
        const st = this.getTile(step.x, step.y);
        if (st && st.terrain !== TERRAIN.RIVER && st.terrain !== TERRAIN.BRIDGE && st.terrain !== TERRAIN.FOOTBRIDGE && st.terrain !== TERRAIN.PONTOON) {
          unit.lastBankPos = { x: step.x, y: step.y };
        }
      }
    }

    const fromX = unit.x;
    const fromY = unit.y;
    if (destX !== fromX || destY !== fromY) {
      unit.facing = Math.atan2(destY - fromY, destX - fromX);
    }

    unit.x = destX;
    unit.y = destY;
    unit.entrenched = false;
    unit.overwatch = false;

    const events = [];
    if (!isSetup) {
      unit.moved = true;
      const stats = this.getStats(unit);
      if (stats.usesFuel) {
        unit.fuel = Math.max(0, Math.round((unit.fuel - info.fuelCost) * 10) / 10);
        if (unit.fuel <= 0.01) {
          unit.fuel = 0;
          events.push({ type: 'out_of_fuel', unit });
          this.addLog(`⛽ ${unit.name} has RUN OUT OF FUEL and is stranded!`, 'fuel');
        }
      }

      // Breakdown risk for armor off-road in deep forests
      const destTile = this.getTile(destX, destY);
      if (stats.isArmor && destTile.terrain === TERRAIN.FOREST) {
        const risk = unit.type === UNIT_TYPES.HEAVY_TANK ? 0.11 : 0.05;
        if (Math.random() < risk) {
          unit.breakdownTurns = 2; // Immobilizes unit through the entire next active turn!
          events.push({ type: 'breakdown', unit });
          this.addLog(`⚙️ BREAKDOWN: ${unit.name} threw a track in Ardennes Forest (immobilized 1 turn)!`, 'fuel');
        }
      }

      // Landmark / Fuel Depot capture!
      if (destTile.landmark && destTile.landmark.owner !== unit.faction) {
        const lm = destTile.landmark;
        const prevOwner = lm.owner;
        lm.owner = unit.faction;
        events.push({ type: 'capture', landmark: lm, unit, prevOwner });
        let msg = `🚩 ${unit.name} captured ${lm.name}!`;
        if (lm.fuelValue > 0 && !lm.capturedOnce) {
          lm.capturedOnce = true;
          this.fuelPool[unit.faction] += lm.fuelValue;
          if (stats.usesFuel) unit.fuel = unit.maxFuel;
          msg += ` Captured +${lm.fuelValue} Strategic Fuel!`;
        }
        this.addLog(msg, lm.isDepot ? 'fuel' : 'capture');
      }
    }

    this.recomputeSupplyLines();
    const newlySpotted = this.updateVisibility(false);
    if (newlySpotted.length > 0) events.push({ type: 'spotted', units: newlySpotted });

    return {
      unit,
      from: { x: fromX, y: fromY },
      to: { x: destX, y: destY },
      path: info.path,
      fuelSpent: isSetup ? 0 : info.fuelCost,
      events,
    };
  }

  moveUnitDirect(unitId, destX, destY, path) {
    const unit = this.getUnitById(unitId);
    if (!unit || unit.hp <= 0) return null;
    if (this.getUnitAt(destX, destY)) return null;
    // Record last solid riverbank tile traversed along the path
    if (path && path.length > 0) {
      for (const step of path) {
        const st = this.getTile(step.x, step.y);
        if (st && st.terrain !== TERRAIN.RIVER && st.terrain !== TERRAIN.BRIDGE && st.terrain !== TERRAIN.FOOTBRIDGE && st.terrain !== TERRAIN.PONTOON) {
          unit.lastBankPos = { x: step.x, y: step.y };
        }
      }
    }

    const fromX = unit.x;
    const fromY = unit.y;
    unit.facing = Math.atan2(destY - fromY, destX - fromX);
    unit.x = destX;
    unit.y = destY;
    this.recomputeSupplyLines();
    this.updateVisibility(true);
    return {
      unit,
      from: { x: fromX, y: fromY },
      to: { x: destX, y: destY },
      path: path || [{ x: fromX, y: fromY }, { x: destX, y: destY }],
      fuelSpent: 0,
      events: [],
    };
  }

  // ==================== COMBAT ====================
  previewCombat(attacker, defender) {
    const aStats = this.getStats(attacker);
    const dStats = this.getStats(defender);
    const defTile = this.getTile(defender.x, defender.y);
    const defTerrain = TERRAIN_META[defTile.terrain];

    const hpFactor = 0.45 + 0.55 * (attacker.hp / attacker.maxHp);
    let rawAtk = aStats.attack * hpFactor;
    if (aStats.usesFuel && attacker.fuel <= 0 && !attacker.isPillbox) rawAtk *= 0.72;

    const flankers = this.getLivingUnits(attacker.faction).filter(
      (u) => u.id !== attacker.id && this.manhattan(u.x, u.y, defender.x, defender.y) === 1
    ).length;
    if (flankers > 0) rawAtk *= 1 + Math.min(0.3, flankers * 0.15);

    let terrainDef = defTerrain.defenseBonus;
    if (
      aStats.isArmor &&
      !dStats.isArmor &&
      (defTile.terrain === TERRAIN.FOREST || defTile.terrain === TERRAIN.TOWN || defTile.terrain === TERRAIN.MOUNTAIN)
    ) {
      terrainDef += 3;
    }
    if (defender.entrenched) terrainDef += 2.5;
    if (defender.isPillbox) terrainDef += 4.0;

    let totalDef = dStats.defense + terrainDef;
    if (dStats.usesFuel && defender.fuel <= 0 && !defender.isPillbox) totalDef *= 0.8;

    if (attacker.faction === this.aiFaction) rawAtk *= this.difficulty.aiCombatMult;
    const expectedDmg = Math.max(6, Math.round(rawAtk * (1 - Math.min(0.66, totalDef / 38))));

    const dist = this.manhattan(attacker.x, attacker.y, defender.x, defender.y);
    let expectedCounter = 0;
    if (defender.hp - expectedDmg > 0 && dist >= dStats.rangeMin && dist <= dStats.rangeMax) {
      const atkTile = this.getTile(attacker.x, attacker.y);
      const atkTerrainDef = TERRAIN_META[atkTile.terrain].defenseBonus + (attacker.isPillbox ? 4 : 0);
      const survFactor = 0.38 + 0.45 * ((defender.hp - expectedDmg) / defender.maxHp);
      let counterRaw = dStats.attack * survFactor * 0.65;
      if (defender.faction === this.aiFaction) counterRaw *= this.difficulty.aiCombatMult;
      expectedCounter = Math.max(3, Math.round(counterRaw * (1 - Math.min(0.62, (aStats.defense + atkTerrainDef) / 38))));
    }

    return {
      expectedDmg,
      expectedCounter,
      flankBonus: flankers > 0,
      terrainDef,
      outOfFuelPenalty: aStats.usesFuel && attacker.fuel <= 0 && !attacker.isPillbox,
    };
  }

  attackUnit(attackerId, defenderId) {
    const attacker = this.getUnitById(attackerId);
    const defender = this.getUnitById(defenderId);
    if (!attacker || !defender || attacker.hp <= 0 || defender.hp <= 0) return null;
    if (attacker.attacked) return null;

    const aStats = this.getStats(attacker);
    const dist = this.manhattan(attacker.x, attacker.y, defender.x, defender.y);
    if (dist < aStats.rangeMin || dist > aStats.rangeMax) return null;

    const preview = this.previewCombat(attacker, defender);
    const rng1 = 0.88 + Math.random() * 0.24;
    const damage = Math.max(5, Math.round(preview.expectedDmg * rng1));

    attacker.facing = Math.atan2(defender.y - attacker.y, defender.x - attacker.x);
    defender.hp = Math.max(0, defender.hp - damage);
    attacker.attacked = true;
    attacker.moved = true;
    attacker.entrenched = false;
    attacker.overwatch = false;

    if (aStats.usesFuel && attacker.fuel > 0) {
      attacker.fuel = Math.max(0, Math.round((attacker.fuel - 1.0) * 10) / 10);
    }

    let counterDamage = 0;
    const defenderDestroyed = defender.hp <= 0;
    let attackerDestroyed = false;

    if (defenderDestroyed) {
      this.cancelUnitPontoonJob(defender);
    } else if (preview.expectedCounter > 0) {
      const rng2 = 0.88 + Math.random() * 0.24;
      counterDamage = Math.max(2, Math.round(preview.expectedCounter * rng2));
      defender.facing = Math.atan2(attacker.y - defender.y, attacker.x - defender.x);
      attacker.hp = Math.max(0, attacker.hp - counterDamage);
      attackerDestroyed = attacker.hp <= 0;
      if (attackerDestroyed) this.cancelUnitPontoonJob(attacker);
    }

    const luckTag = rng1 > 1.07 ? ' (Critical Hit!)' : rng1 < 0.93 ? ' (Glancing)' : '';
    const flankTag = preview.flankBonus ? ' [Flanked]' : '';
    this.addLog(
      `⚔️ ${attacker.name} engaged ${defender.name} for ${damage} dmg${luckTag}${flankTag}` +
        (counterDamage > 0 ? ` — took ${counterDamage} return fire.` : '.'),
      'combat'
    );
    if (defenderDestroyed) this.addLog(`💥 ${defender.name} was DESTROYED!`, 'destroy');
    if (attackerDestroyed) this.addLog(`💥 ${attacker.name} was DESTROYED by counter-fire!`, 'destroy');

    this.recomputeSupplyLines();
    this.updateVisibility(true);
    this.checkVictoryConditions();

    return {
      attacker,
      defender,
      damage,
      counterDamage,
      defenderDestroyed,
      attackerDestroyed,
      isCrit: rng1 > 1.07,
    };
  }

  // ==================== FUEL TRUCKS: FULL REFUEL + LIMITED CHARGES + DEPOT RELOAD ====================
  getAdjacentRefuelableAllies(truck) {
    if (!truck || truck.hp <= 0 || !UNIT_STATS[truck.type].canResupply) return [];
    return this.getLivingUnits(truck.faction).filter(
      (a) =>
        a.id !== truck.id &&
        UNIT_STATS[a.type].usesFuel &&
        !a.isPillbox &&
        a.fuel < a.maxFuel &&
        this.manhattan(truck.x, truck.y, a.x, a.y) <= 1
    );
  }

  canReloadFuelTruck(truck) {
    if (!truck || truck.hp <= 0 || truck.attacked) return false;
    if (!UNIT_STATS[truck.type].canResupply) return false;
    if (truck.resupplyCharges >= truck.maxResupplyCharges) return false;
    if (this.fuelPool[truck.faction] < 12) return false;
    // Standing on or adjacent to a friendly Fuel Depot
    for (const [dx, dy] of [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const t = this.getTile(truck.x + dx, truck.y + dy);
      if (t && t.landmark && t.landmark.isDepot && t.landmark.owner === truck.faction) return true;
    }
    return false;
  }

  reloadFuelTruck(truckId) {
    const truck = this.getUnitById(truckId);
    if (!this.canReloadFuelTruck(truck)) return false;
    const cost = Math.min(this.fuelPool[truck.faction], 12);
    this.fuelPool[truck.faction] = Math.max(0, Math.round((this.fuelPool[truck.faction] - cost) * 10) / 10);
    truck.resupplyCharges = truck.maxResupplyCharges;
    truck.fuel = truck.maxFuel;
    truck.moved = true;
    truck.attacked = true;
    this.addLog(`🔄 ${truck.name} reloaded full fuel tanks (${truck.resupplyCharges}/${truck.maxResupplyCharges} loads) at depot!`, 'fuel');
    return true;
  }

  // Refuels ALL adjacent mechanized units to 100% FULL regardless of current fuel amount!
  // Consumes 1 supply charge from the truck.
  resupplyAdjacentUnits(supplyUnitId) {
    const truck = this.getUnitById(supplyUnitId);
    if (!truck || truck.hp <= 0 || truck.attacked) return [];
    const stats = this.getStats(truck);
    if (!stats.canResupply || truck.resupplyCharges <= 0) return [];

    const targets = this.getAdjacentRefuelableAllies(truck);
    if (targets.length === 0) return [];

    const recipients = [];
    for (const ally of targets) {
      const gained = Math.round((ally.maxFuel - ally.fuel) * 10) / 10;
      ally.fuel = ally.maxFuel; // Refuels to 100% FULL every time!
      recipients.push({ unit: ally, amount: gained });
    }

    truck.resupplyCharges = Math.max(0, truck.resupplyCharges - 1);
    truck.attacked = true;
    truck.moved = true;
    const names = recipients.map((r) => `${r.unit.name} (FULL ⛽)`).join(', ');
    this.addLog(
      `⛽ ${truck.name} refueled to 100%: ${names} [${truck.resupplyCharges}/${truck.maxResupplyCharges} loads left]`,
      'fuel'
    );
    if (truck.resupplyCharges === 0) {
      this.addLog(`⚠️ ${truck.name} is EMPTY! Return to a friendly Fuel Depot to reload.`, 'fuel');
    }
    return recipients;
  }

  entrenchUnit(unitId) {
    const unit = this.getUnitById(unitId);
    if (!unit || unit.hp <= 0 || unit.attacked) return false;
    unit.entrenched = true;
    unit.moved = true;
    unit.attacked = true;
    this.addLog(`🛡️ ${unit.name} dug in defensive positions (+2.5 Defense).`, 'info');
    return true;
  }

  // ==================== TURN & WEATHER FLOW ====================
  startBattle() {
    if (this.phase !== GAME_PHASES.SETUP) return;
    this.phase = GAME_PHASES.PLAYER_TURN;
    this.activeFaction = this.playerFaction;
    this.resetTurnFlags(this.playerFaction);
    this.recomputeSupplyLines();
    this.updateVisibility(true);
    this.addLog(
      `🔥 OFFENSIVE BEGINS! Turn 1 (${this.getDateString()}) — ${FACTION_META[this.playerFaction].shortName} to command.`,
      'system'
    );
  }

  resetTurnFlags(faction) {
    for (const u of this.getLivingUnits(faction)) {
      u.moved = u.isPillbox;
      u.attacked = false;
      u.resuppliedThisTurn = false;
      if (u.breakdownTurns > 0) {
        u.breakdownTurns -= 1;
        if (u.breakdownTurns === 0) {
          this.addLog(`🔧 ${u.name} field repairs complete — operational again.`, 'info');
        }
      }
    }
    if (faction === this.playerFaction) {
      this.airStrikeUsedThisTurn = false;
    }
  }

  distributeTurnSupply(faction) {
    this.recomputeSupplyLines();
    let depotIncome = 0;
    const friendlyDepots = [];
    for (let y = 0; y < this.height; y++) {
      for (let x = 0; x < this.width; x++) {
        const lm = this.tiles[y][x].landmark;
        if (lm && lm.owner === faction && lm.isDepot && this.suppliedTiles[faction].has(`${x},${y}`)) {
          friendlyDepots.push(lm);
          depotIncome += 4;
        }
      }
    }

    const baseIncome = this.scenario.fuelIncomePerTurn[faction];
    this.fuelPool[faction] += baseIncome + depotIncome;

    // Auto-refuel units standing directly on/adjacent to a friendly Fuel Depot
    const refueled = [];
    const cutOff = [];

    for (const u of this.getLivingUnits(faction)) {
      const stats = this.getStats(u);
      if (!stats.usesFuel || u.isPillbox) continue;
      if (!u.supplied) {
        cutOff.push(u.name);
        continue;
      }
      if (this.fuelPool[faction] <= 0) break;

      const nearDepot = friendlyDepots.some((d) => this.manhattan(u.x, u.y, d.x, d.y) <= 1);
      if (nearDepot) {
        // Reload empty fuel trucks resting at depots too!
        if (stats.canResupply && u.resupplyCharges < u.maxResupplyCharges && this.fuelPool[faction] >= 10) {
          u.resupplyCharges = u.maxResupplyCharges;
          u.fuel = u.maxFuel;
          this.fuelPool[faction] = Math.max(0, Math.round((this.fuelPool[faction] - 10) * 10) / 10);
          refueled.push(u.name);
          continue;
        }
        if (u.fuel < u.maxFuel) {
          const needed = u.maxFuel - u.fuel;
          const grant = Math.min(needed, this.fuelPool[faction]);
          if (grant >= 1) {
            u.fuel = Math.min(u.maxFuel, Math.round((u.fuel + grant) * 10) / 10);
            this.fuelPool[faction] = Math.max(0, Math.round((this.fuelPool[faction] - grant) * 10) / 10);
            u.resuppliedThisTurn = true;
            refueled.push(u.name);
          }
        }
      }
    }

    if (refueled.length > 0 && faction === this.playerFaction) {
      this.addLog(`⛽ Friendly depots resupplied ${refueled.length} unit(s).`, 'fuel');
    }
    if (cutOff.length > 0 && faction === this.playerFaction) {
      this.addLog(`⚠️ SUPPLY CUT: ${cutOff.slice(0, 3).join(', ')}${cutOff.length > 3 ? '...' : ''} cut off from road network!`, 'recon');
    }
  }

  checkWeatherTransition() {
    if (this.turn === 8 && this.weather !== WEATHER.CLEAR_DAY) {
      this.weather = WEATHER.CLEAR_DAY;
      this.addLog(
        `☀️ SKIES CLEARED! Winter daylight breaks over the Ardennes — full visibility & P-47 Thunderbolt airstrikes unlocked!`,
        'system'
      );
      this.updateVisibility(true);
      return true;
    }
    return false;
  }

  beginAITurn() {
    this.phase = GAME_PHASES.AI_TURN;
    this.activeFaction = this.aiFaction;
    this.resetTurnFlags(this.aiFaction);
    this.tickPontoonJobs(this.aiFaction);
    this.distributeTurnSupply(this.aiFaction);
    this.addLog(`🤖 ${FACTION_META[this.aiFaction].shortName} Command is executing orders...`, 'system');
  }

  // Endless turn counter! Never stops at Turn 14.
  endAITurnAndStartNextPlayerTurn() {
    if (this.checkVictoryConditions()) return { weatherCleared: false, completedPontoons: [] };

    this.turn += 1;
    const weatherCleared = this.checkWeatherTransition();
    this.phase = GAME_PHASES.PLAYER_TURN;
    this.activeFaction = this.playerFaction;
    this.resetTurnFlags(this.playerFaction);
    const completedPontoons = this.tickPontoonJobs(this.playerFaction);
    this.distributeTurnSupply(this.playerFaction);
    this.updateVisibility(true);

    // Check if BOTH sides exhausted fuel after turn upkeep
    if (this.checkFuelExhaustionEnd()) {
      return { weatherCleared, completedPontoons };
    }

    this.addLog(
      `📅 Turn ${this.turn} (${this.getDateString()}) — ${FACTION_META[this.playerFaction].shortName} Turn.`,
      'system'
    );
    return { weatherCleared, completedPontoons };
  }

  // ==================== WEGO ORDERS ====================
  setPlannedOrder(unitId, order) {
    this.plannedOrders.set(unitId, order);
  }

  clearPlannedOrder(unitId) {
    const u = this.getUnitById(unitId);
    this.plannedOrders.delete(unitId);
    // Cascade-cancel any dependent WeGo follow-move that was targeting this unit's now-unvacated tile!
    if (u) {
      for (const [oid, ord] of Array.from(this.plannedOrders.entries())) {
        if (ord.destX === u.x && ord.destY === u.y) {
          this.clearPlannedOrder(oid);
        }
      }
    }
  }

  clearAllPlannedOrders() {
    this.plannedOrders.clear();
  }

  // Sort WeGo orders so vacating units move BEFORE units entering their old tiles!
  getOrderedWeGoPlayerOrders() {
    const orders = Array.from(this.plannedOrders.values());
    const posToOrder = new Map();
    for (const o of orders) {
      const u = this.getUnitById(o.unitId);
      if (u && u.hp > 0) posToOrder.set(`${u.x},${u.y}`, o);
    }

    const sorted = [];
    const visited = new Set();
    const visiting = new Set();

    const visit = (ord) => {
      if (visited.has(ord.unitId) || visiting.has(ord.unitId)) return;
      visiting.add(ord.unitId);
      if (ord.movePath && ord.movePath.length >= 2) {
        const destKey = `${ord.destX},${ord.destY}`;
        const blocker = posToOrder.get(destKey);
        if (blocker && blocker.unitId !== ord.unitId) {
          visit(blocker);
        }
      }
      visiting.delete(ord.unitId);
      visited.add(ord.unitId);
      sorted.push(ord);
    };

    for (const o of orders) visit(o);
    return sorted;
  }

  // ==================== SCORING, VICTORY & AI STRATEGIC ASSESSMENT ====================
  getScores() {
    let gerVP = 0;
    let usaVP = 0;
    let gerPoints = 0;
    let usaPoints = 0;
    let totalPoints = 0;
    let gerDepots = 0;
    let usaDepots = 0;

    for (let y = 0; y < this.height; y++) {
      for (let x = 0; x < this.width; x++) {
        const lm = this.tiles[y][x].landmark;
        if (!lm) continue;
        totalPoints++;
        if (lm.owner === FACTIONS.GERMANY) {
          gerVP += lm.vp;
          gerPoints++;
          if (lm.isDepot) gerDepots++;
        } else if (lm.owner === FACTIONS.ALLIES) {
          usaVP += lm.vp;
          usaPoints++;
          if (lm.isDepot) usaDepots++;
        }
      }
    }

    return {
      totalPoints,
      [FACTIONS.GERMANY]: {
        vp: gerVP,
        points: gerPoints,
        depots: gerDepots,
        units: this.getLivingUnits(FACTIONS.GERMANY).length,
        fuelPool: Math.round(this.fuelPool[FACTIONS.GERMANY]),
      },
      [FACTIONS.ALLIES]: {
        vp: usaVP,
        points: usaPoints,
        depots: usaDepots,
        units: this.getLivingUnits(FACTIONS.ALLIES).length,
        fuelPool: Math.round(this.fuelPool[FACTIONS.ALLIES]),
      },
    };
  }

  isFactionOutOfOperationalFuel(faction) {
    const mech = this.getLivingUnits(faction).filter((u) => UNIT_STATS[u.type].usesFuel && !UNIT_STATS[u.type].canResupply && !u.isPillbox);
    const loadedTrucks = this.getLivingUnits(faction).filter((u) => UNIT_STATS[u.type].canResupply && u.resupplyCharges > 0);
    if (loadedTrucks.length > 0) return false;
    if (this.fuelPool[faction] >= 12) return false;
    if (mech.length === 0) return true;
    return mech.every((u) => u.fuel < 2);
  }

  checkFuelExhaustionEnd() {
    if (this.phase === GAME_PHASES.GAME_OVER || this.turn < 4) return false;
    if (this.isFactionOutOfOperationalFuel(FACTIONS.GERMANY) && this.isFactionOutOfOperationalFuel(FACTIONS.ALLIES)) {
      this.concludeWithAIAssessment('Both armies have exhausted their operational fuel reserves across the Ardennes.');
      return true;
    }
    return false;
  }

  checkVictoryConditions() {
    if (this.phase === GAME_PHASES.GAME_OVER) return true;
    const scores = this.getScores();

    // 1) Annihilation
    if (scores[FACTIONS.ALLIES].units === 0) {
      this.concludeWithAIAssessment('All Allied divisions in the Ardennes theater were destroyed!', FACTIONS.GERMANY);
      return true;
    }
    if (scores[FACTIONS.GERMANY].units === 0) {
      this.concludeWithAIAssessment('German Army Group B was completely eliminated!', FACTIONS.ALLIES);
      return true;
    }

    // 2) Capturing ALL strategic objectives!
    if (scores[FACTIONS.GERMANY].points === scores.totalPoints) {
      this.concludeWithAIAssessment(
        `Germany captured all ${scores.totalPoints} strategic objectives from the Siegfried Line to the Meuse!`,
        FACTIONS.GERMANY
      );
      return true;
    }
    if (scores[FACTIONS.ALLIES].points === scores.totalPoints) {
      this.concludeWithAIAssessment(
        `Allies secured all ${scores.totalPoints} strategic objectives and drove the Wehrmacht back past the West Wall!`,
        FACTIONS.ALLIES
      );
      return true;
    }

    return false;
  }

  // AI Strategic Campaign Assessment:
  // Evaluates exact positions, fuel collapse, unit strength, and assigns one of the 5 ratings + detailed explanation!
  concludeWithAIAssessment(triggerReason, decisiveWinner = null) {
    const scores = this.getScores();
    const myFac = this.playerFaction;
    const foeFac = this.aiFaction;

    const myUnits = this.getLivingUnits(myFac);
    const foeUnits = this.getLivingUnits(foeFac);
    const myHp = myUnits.reduce((s, u) => s + u.hp, 0);
    const foeHp = foeUnits.reduce((s, u) => s + u.hp, 0);
    const myArmor = myUnits.filter((u) => UNIT_STATS[u.type].isArmor);
    const foeArmor = foeUnits.filter((u) => UNIT_STATS[u.type].isArmor);
    const myDry = myArmor.filter((u) => u.fuel <= 0).length;
    const foeDry = foeArmor.filter((u) => u.fuel <= 0).length;

    // Inspect key historic towns & river crossings
    const landmarks = [];
    for (let y = 0; y < this.height; y++) {
      for (let x = 0; x < this.width; x++) {
        if (this.tiles[y][x].landmark) landmarks.push(this.tiles[y][x].landmark);
      }
    }
    const myTowns = landmarks.filter((l) => l.owner === myFac).map((l) => l.name);
    const foeTowns = landmarks.filter((l) => l.owner === foeFac).map((l) => l.name);
    const bastogne = landmarks.find((l) => l.name === 'Bastogne');
    const stVith = landmarks.find((l) => l.name === 'St. Vith');
    const meuseHeld = landmarks.filter((l) => (l.name.includes('Huy') || l.name.includes('Namur')) && l.owner === FACTIONS.GERMANY).length;

    // Composite strategic score (-100 to +100 from player perspective)
    const totalVP = scores[FACTIONS.GERMANY].vp + scores[FACTIONS.ALLIES].vp;
    const myVpShare = totalVP > 0 ? scores[myFac].vp / totalVP : 0.5;
    const hpRatio = myHp + foeHp > 0 ? myHp / (myHp + foeHp) : 0.5;
    const depotDelta = scores[myFac].depots - scores[foeFac].depots;

    // Historical handicap: Germany begins with only 4/16 objectives (~18% VP), so holding 50%+ VP is huge for Germany!
    const expectedShare = myFac === FACTIONS.GERMANY ? 0.44 : 0.56;
    let advantage = (myVpShare - expectedShare) * 140 + (hpRatio - 0.5) * 60 + depotDelta * 6;
    if (decisiveWinner === myFac) advantage = 95;
    if (decisiveWinner === foeFac) advantage = -95;

    let rating = 'GRINDING STALEMATE';
    let ratingClass = 'stalemate';
    let winner = myVpShare >= expectedShare ? myFac : foeFac;

    if (advantage >= 48 || decisiveWinner === myFac) {
      rating = 'TOTAL VICTORY';
      ratingClass = 'total-win';
      winner = myFac;
    } else if (advantage >= 16) {
      rating = 'STRATEGIC VICTORY';
      ratingClass = 'strat-win';
      winner = myFac;
    } else if (advantage > -16) {
      rating = 'GRINDING STALEMATE';
      ratingClass = 'stalemate';
    } else if (advantage > -48) {
      rating = 'MINOR DEFEAT';
      ratingClass = 'minor-loss';
      winner = foeFac;
    } else {
      rating = 'TOTAL DEFEAT';
      ratingClass = 'total-loss';
      winner = foeFac;
    }

    // Build rich, specific AI Commander summary explaining positions & WHY that rating occurred
    const keyHoldText = [
      bastogne ? `Bastogne is held by ${FACTION_META[bastogne.owner].shortName}` : null,
      stVith ? `St. Vith is held by ${FACTION_META[stVith.owner].shortName}` : null,
      meuseHeld > 0 ? `German spearheads reached ${meuseHeld} Meuse River crossing(s)` : 'The Meuse River line remained firmly under Allied control',
    ].filter(Boolean).join('. ') + '.';

    const fuelNote =
      myDry > 0 || foeDry > 0
        ? `Fuel attrition took a heavy toll: ${myDry}/${myArmor.length} of your armored battalions and ${foeDry}/${foeArmor.length} enemy armored battalions stalled dry.`
        : `Logistics dictated operational tempo across ${this.turn} turns (${this.getDateString()}).`;

    const surrenderNote =
      this.surrenderedUnits.length > 0
        ? ` ${this.surrenderedUnits.length} surrounded formation(s) laid down arms and surrendered in the field.`
        : '';

    let rationale = '';
    if (rating === 'TOTAL VICTORY') {
      rationale = `Your forces achieved overwhelming operational dominance, controlling ${scores[myFac].points}/${scores.totalPoints} strategic objectives (${scores[myFac].vp} VP) with decisive combat superiority (${myUnits.length} vs ${foeUnits.length} formations).`;
    } else if (rating === 'STRATEGIC VICTORY') {
      rationale = `Although not every objective fell before operations culminated, you secured a commanding share of key crossroads and fuel depots (${scores[myFac].points}/${scores.totalPoints} points, ${scores[myFac].vp} VP) and outlasted the opposing front.`;
    } else if (rating === 'GRINDING STALEMATE') {
      rationale = `Neither army achieved a decisive breakthrough before fuel and winter attrition ground the front to a halt. Objective control (${scores[myFac].points} vs ${scores[foeFac].points}) and surviving combat strength (${myUnits.length} vs ${foeUnits.length} divisions) remain closely contested.`;
    } else if (rating === 'MINOR DEFEAT') {
      rationale = `Enemy counter-maneuvers and supply pressure kept key Ardennes hubs out of reach (${scores[myFac].points}/${scores.totalPoints} objectives held, ${scores[myFac].vp} VP vs ${scores[foeFac].vp} VP), tipping strategic momentum to ${FACTION_META[foeFac].shortName}.`;
    } else {
      rationale = `${FACTION_META[foeFac].name} established decisive control over the theater (${scores[foeFac].points}/${scores.totalPoints} objectives, ${scores[foeFac].vp} VP) and shattered your operational capacity.`;
    }

    this.phase = GAME_PHASES.GAME_OVER;
    this.winner = winner;
    this.winReason = triggerReason;
    this.campaignAssessment = {
      rating,
      ratingClass,
      triggerReason,
      summary: `${rationale} ${keyHoldText} ${fuelNote}${surrenderNote}`,
      myTowns,
      foeTowns,
      myUnitsCount: myUnits.length,
      foeUnitsCount: foeUnits.length,
    };

    this.addLog(`📊 AI CAMPAIGN ASSESSMENT: ${rating} — ${triggerReason}`, 'system');
  }
}
