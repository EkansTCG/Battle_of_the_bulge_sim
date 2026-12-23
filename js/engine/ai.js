import { FACTIONS, TERRAIN, TERRAIN_META, UNIT_STATS, UNIT_TYPES } from '../constants.js';

export class TacticalAI {
  constructor() {
    this.actedUnitIds = new Set();
  }

  resetTurn() {
    this.actedUnitIds.clear();
  }

  // Called during Pre-Battle SETUP when player moves a unit & enemy spots/detects it
  planSetupCounterMoves(state, playerMovedUnit, reconResult) {
    const diff = state.difficulty;
    const chance = reconResult.spotted ? Math.min(1, diff.aiReactionChance + 0.25) : diff.aiReactionChance * 0.65;
    if (Math.random() > chance) return [];

    const aiUnits = state.getLivingUnits(state.aiFaction);
    const candidates = aiUnits
      .filter((u) => u.type !== UNIT_TYPES.SUPPLY && u.type !== UNIT_TYPES.ARTILLERY)
      .map((u) => ({
        unit: u,
        dist: state.manhattan(u.x, u.y, playerMovedUnit.x, playerMovedUnit.y),
      }))
      .sort((a, b) => a.dist - b.dist);

    const maxMoves = reconResult.spotted ? diff.aiMaxCounterMoves : 1;
    const planned = [];
    const reservedTiles = new Set();

    for (const c of candidates) {
      if (planned.length >= maxMoves) break;
      const unit = c.unit;
      if (c.dist > 13) continue;

      const reachable = state.getSetupRedeployTiles(unit);
      if (reachable.size === 0) continue;

      let bestTile = null;
      let bestScore = -999;

      for (const tileInfo of reachable.values()) {
        const key = `${tileInfo.x},${tileInfo.y}`;
        if (reservedTiles.has(key)) continue;

        const tile = state.getTile(tileInfo.x, tileInfo.y);
        const tMeta = TERRAIN_META[tile.terrain];
        const distToThreat = state.manhattan(tileInfo.x, tileInfo.y, playerMovedUnit.x, playerMovedUnit.y);
        const curDist = state.manhattan(unit.x, unit.y, playerMovedUnit.x, playerMovedUnit.y);

        let score = (curDist - distToThreat) * 5;
        score += tMeta.defenseBonus * 1.4;
        if (tile.terrain === TERRAIN.ROAD || tile.terrain === TERRAIN.TOWN || tile.terrain === TERRAIN.BRIDGE) {
          score += 2.2;
        }
        if (distToThreat >= 2 && distToThreat <= 4) score += 3;
        if (distToThreat < 2 && unit.type === UNIT_TYPES.RECON) score -= 3;

        if (score > bestScore) {
          bestScore = score;
          bestTile = tileInfo;
        }
      }

      if (bestTile && bestScore > 0.5) {
        reservedTiles.add(`${bestTile.x},${bestTile.y}`);
        planned.push({
          unitId: unit.id,
          unitName: unit.name,
          destX: bestTile.x,
          destY: bestTile.y,
          path: bestTile.path,
        });
      }
    }

    return planned;
  }

  // Allied AI may dispatch an additional Red Ball Express fuel truck if depots & fuel allow
  maybePlanUSDepotTruckSpawn(state) {
    if (state.aiFaction !== FACTIONS.ALLIES) return null;
    const activeTrucks = state.getLivingUnits(FACTIONS.ALLIES).filter((u) => u.type === UNIT_TYPES.SUPPLY);
    const desiredTrucks = state.difficultyId === 'hard' ? 4 : 3;
    if (activeTrucks.length >= desiredTrucks) return null;
    const depots = state.getSpawnableUSDepots();
    if (depots.length === 0) return null;
    if (state.fuelPool[FACTIONS.ALLIES] < 60) return null;
    return depots[0];
  }

  planNextUnitAction(state, reservedDestKeys = null) {
    const diff = state.difficulty;
    const aiUnits = state.getLivingUnits(state.aiFaction).filter(
      (u) => !this.actedUnitIds.has(u.id) && (!u.moved || !u.attacked) && !u.pontoonJob
    );
    if (aiUnits.length === 0) return null;

    const typePriority = (u) => {
      if (diff.aiCoordination < 0.5) return Math.random();
      switch (u.type) {
        case UNIT_TYPES.SUPPLY: return 1;
        case UNIT_TYPES.ARTILLERY: return 2;
        case UNIT_TYPES.ENGINEER: return 3;
        case UNIT_TYPES.RECON: return 4;
        case UNIT_TYPES.HEAVY_TANK: return 5;
        case UNIT_TYPES.MEDIUM_TANK: return 6;
        case UNIT_TYPES.AIRBORNE: return 7;
        default: return 8;
      }
    };

    aiUnits.sort((a, b) => typePriority(a) - typePriority(b));
    const unit = aiUnits[0];
    this.actedUnitIds.add(unit.id);

    if (unit.type === UNIT_TYPES.SUPPLY) {
      return this.planSupplyAction(state, unit, reservedDestKeys);
    }

    // Engineers: if adjacent to a river tile where a bridge was blown, start a pontoon bridge!
    if (unit.type === UNIT_TYPES.ENGINEER) {
      const buildables = state.getPontoonBuildableRivers(unit);
      const blownRiver = buildables.find((t) => t.bridgeBlown);
      if (blownRiver) {
        return { type: 'build_pontoon', unitId: unit.id, rx: blownRiver.x, ry: blownRiver.y };
      }
    }

    const stats = state.getStats(unit);
    const enemies = state.getLivingUnits(state.playerFaction);
    if (enemies.length === 0) return { type: 'wait', unitId: unit.id };

    const objectives = this.getStrategicObjectives(state, unit.faction);
    const reachable = state.getReachableTiles(unit, { allowVacating: false });
    const candidates = [
      { x: unit.x, y: unit.y, path: [{ x: unit.x, y: unit.y }], fuelCost: 0, isStay: true },
      ...Array.from(reachable.values())
        .filter((r) => !reservedDestKeys || !reservedDestKeys.has(`${r.x},${r.y}`))
        .map((r) => ({ ...r, isStay: false })),
    ];

    const scoredOptions = [];
    for (const pos of candidates) {
      const tile = state.getTile(pos.x, pos.y);
      const tMeta = TERRAIN_META[tile.terrain];
      let posScore = 0;

      if (tile.landmark) {
        if (tile.landmark.owner !== unit.faction) {
          posScore += 34 + tile.landmark.vp * 8;
          if (tile.landmark.isDepot) posScore += unit.faction === FACTIONS.GERMANY ? 36 : 18;
        } else {
          const nearestEnemy = Math.min(...enemies.map((e) => state.manhattan(pos.x, pos.y, e.x, e.y)));
          if (nearestEnemy <= 6) posScore += 10 + tile.landmark.vp * 3;
        }
      }

      let bestObjPull = -999;
      for (const obj of objectives) {
        const dist = state.manhattan(pos.x, pos.y, obj.x, obj.y);
        const pull = obj.weight - dist * 1.9;
        if (pull > bestObjPull) bestObjPull = pull;
      }
      posScore += bestObjPull * 0.65;

      posScore += tMeta.defenseBonus * (stats.isArmor ? 1.1 : 2.3);
      if (stats.usesFuel) {
        const fuelScarcity = state.fuelPool[unit.faction] < 45 || unit.fuel < stats.maxFuel * 0.45 ? 2.0 : 0.7;
        posScore -= pos.fuelCost * 0.55 * fuelScarcity;

        if (unit.fuel < stats.maxFuel * 0.30) {
          const supplyPoints = this.getFriendlySupplyPoints(state, unit.faction);
          if (supplyPoints.length > 0) {
            const minSupplyDist = Math.min(...supplyPoints.map((p) => state.manhattan(pos.x, pos.y, p.x, p.y)));
            posScore += (12 - minSupplyDist) * 3.2;
          }
        }
      }

      if (unit.type === UNIT_TYPES.ARTILLERY) {
        const minEnemyDist = Math.min(...enemies.map((e) => state.manhattan(pos.x, pos.y, e.x, e.y)));
        if (minEnemyDist === 1) posScore -= 24;
        else if (minEnemyDist >= 2 && minEnemyDist <= 4) posScore += 10;
      }

      let bestTarget = null;
      let bestAttackScore = 0;

      for (const enemy of enemies) {
        const dist = state.manhattan(pos.x, pos.y, enemy.x, enemy.y);
        if (dist < stats.rangeMin || dist > stats.rangeMax) continue;

        const savedX = unit.x;
        const savedY = unit.y;
        unit.x = pos.x;
        unit.y = pos.y;
        const preview = state.previewCombat(unit, enemy);
        unit.x = savedX;
        unit.y = savedY;

        let atkScore = preview.expectedDmg * 1.15 - preview.expectedCounter * (1.0 / diff.aiAggression);
        if (preview.expectedDmg >= enemy.hp) atkScore += 32;
        if (preview.flankBonus) atkScore += 8;
        if (enemy.type === UNIT_TYPES.ARTILLERY || enemy.type === UNIT_TYPES.SUPPLY) atkScore += 9;
        if (UNIT_STATS[enemy.type].usesFuel && enemy.fuel <= 0) atkScore += 8;

        if (atkScore > bestAttackScore) {
          bestAttackScore = atkScore;
          bestTarget = enemy;
        }
      }

      scoredOptions.push({
        pos,
        target: bestTarget,
        attackScore: bestAttackScore,
        totalScore: posScore + bestAttackScore,
      });
    }

    scoredOptions.sort((a, b) => b.totalScore - a.totalScore);
    let chosen = scoredOptions[0];
    if (scoredOptions.length > 2 && Math.random() < diff.aiMistakeChance) {
      chosen = scoredOptions[Math.min(scoredOptions.length - 1, 1 + Math.floor(Math.random() * 2))];
    }

    if (!chosen) return { type: 'wait', unitId: unit.id };

    const willMove = !chosen.pos.isStay;
    const willAttack = Boolean(chosen.target && chosen.attackScore > -4);

    if (willMove && reservedDestKeys) {
      reservedDestKeys.add(`${chosen.pos.x},${chosen.pos.y}`);
    }

    if (!willMove && !willAttack) {
      const curTile = state.getTile(unit.x, unit.y);
      const nearestEnemy = Math.min(...enemies.map((e) => state.manhattan(unit.x, unit.y, e.x, e.y)));
      if (nearestEnemy <= stats.rangeMax + 3 && !unit.overwatch && !stats.canResupply) {
        if (Math.random() < 0.5) return { type: 'overwatch', unitId: unit.id };
      }
      if (
        !stats.isArmor &&
        (curTile.terrain === TERRAIN.TOWN ||
          curTile.terrain === TERRAIN.FOREST ||
          curTile.terrain === TERRAIN.MOUNTAIN) &&
        !unit.entrenched
      ) {
        return { type: 'entrench', unitId: unit.id };
      }
      if (stats.isArmor && unit.fuel <= 0 && !unit.isPillbox && nearestEnemy <= 4) {
        return { type: 'pillbox', unitId: unit.id };
      }
      return { type: 'wait', unitId: unit.id };
    }

    return {
      type: 'act',
      unitId: unit.id,
      move: willMove ? { x: chosen.pos.x, y: chosen.pos.y, path: chosen.pos.path } : null,
      attackTargetId: willAttack ? chosen.target.id : null,
    };
  }

  planSupplyAction(state, truck, reservedDestKeys) {
    // If out of supply charges, head back to a friendly Fuel Depot to reload!
    if (truck.resupplyCharges <= 0) {
      if (state.canReloadFuelTruck(truck)) {
        return { type: 'reload_truck', unitId: truck.id };
      }
      const depots = this.getFriendlyDepots(state, truck.faction);
      if (depots.length === 0) return { type: 'wait', unitId: truck.id };
      const targetDepot = depots.sort(
        (a, b) => state.manhattan(truck.x, truck.y, a.x, a.y) - state.manhattan(truck.x, truck.y, b.x, b.y)
      )[0];
      return this.moveTruckToward(state, truck, targetDepot.x, targetDepot.y, false, reservedDestKeys);
    }

    // Find lowest-fuel mechanized allies
    const lowFuelAllies = state
      .getLivingUnits(truck.faction)
      .filter((u) => u.id !== truck.id && UNIT_STATS[u.type].usesFuel && !u.isPillbox && u.fuel < u.maxFuel * 0.72)
      .sort((a, b) => a.fuel / a.maxFuel - b.fuel / b.maxFuel);

    if (lowFuelAllies.length === 0) return { type: 'wait', unitId: truck.id };

    const adjLow = lowFuelAllies.find((a) => state.manhattan(truck.x, truck.y, a.x, a.y) <= 1);
    if (adjLow) return { type: 'resupply', unitId: truck.id };

    return this.moveTruckToward(state, truck, lowFuelAllies[0].x, lowFuelAllies[0].y, true, reservedDestKeys);
  }

  moveTruckToward(state, truck, tx, ty, resupplyAfter, reservedDestKeys) {
    // If already adjacent to target (e.g. waiting at depot for fuel pool), stay put instead of driving in circles!
    const curDist = state.manhattan(truck.x, truck.y, tx, ty);
    if (curDist <= 1) return { type: 'wait', unitId: truck.id };

    const enemies = state.getLivingUnits(state.playerFaction);
    const reachable = state.getReachableTiles(truck, { allowVacating: false });
    let bestPos = null;
    let bestScore = (16 - curDist) * 4; // Must strictly improve upon staying put!

    for (const pos of reachable.values()) {
      if (reservedDestKeys && reservedDestKeys.has(`${pos.x},${pos.y}`)) continue;
      const dist = state.manhattan(pos.x, pos.y, tx, ty);
      const minEnemyDist =
        enemies.length > 0 ? Math.min(...enemies.map((e) => state.manhattan(pos.x, pos.y, e.x, e.y))) : 10;
      let score = (16 - dist) * 4;
      if (dist <= 1) score += 20;
      if (minEnemyDist <= 1) score -= 35;
      else if (minEnemyDist === 2) score -= 10;
      if (score > bestScore) {
        bestScore = score;
        bestPos = pos;
      }
    }

    if (bestPos) {
      if (reservedDestKeys) reservedDestKeys.add(`${bestPos.x},${bestPos.y}`);
      const canActAfter = state.manhattan(bestPos.x, bestPos.y, tx, ty) <= 1;
      return {
        type: 'supply_move',
        unitId: truck.id,
        move: { x: bestPos.x, y: bestPos.y, path: bestPos.path },
        resupplyAfter: resupplyAfter && canActAfter,
        reloadAfter: !resupplyAfter && canActAfter,
      };
    }
    return { type: 'wait', unitId: truck.id };
  }

  getStrategicObjectives(state, faction) {
    const objs = [];
    for (let y = 0; y < state.height; y++) {
      for (let x = 0; x < state.width; x++) {
        const lm = state.tiles[y][x].landmark;
        if (!lm) continue;
        if (lm.owner !== faction) {
          let w = 22 + lm.vp * 6;
          if (lm.isDepot && faction === FACTIONS.GERMANY) w += 24;
          objs.push({ x, y, weight: w });
        } else {
          objs.push({ x, y, weight: 8 + lm.vp * 3 });
        }
      }
    }
    return objs;
  }

  planAllOrders(state) {
    this.resetTurn();
    const orders = [];
    const reserved = new Set();
    for (let safety = 0; safety < 60; safety++) {
      const act = this.planNextUnitAction(state, reserved);
      if (!act) break;
      if (act.type !== 'wait') orders.push(act);
    }
    return orders;
  }

  getFriendlyDepots(state, faction) {
    const pts = [];
    for (let y = 0; y < state.height; y++) {
      for (let x = 0; x < state.width; x++) {
        const lm = state.tiles[y][x].landmark;
        if (lm && lm.owner === faction && lm.isDepot) pts.push({ x, y });
      }
    }
    return pts;
  }

  getFriendlySupplyPoints(state, faction) {
    const pts = this.getFriendlyDepots(state, faction);
    for (const u of state.getLivingUnits(faction)) {
      if (u.type === UNIT_TYPES.SUPPLY && u.resupplyCharges > 0) pts.push({ x: u.x, y: u.y });
    }
    return pts;
  }
}
