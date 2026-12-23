import { FACTIONS, TERRAIN, UNIT_TYPES } from '../constants.js';

// 36x24 Historically Inspired Ardennes Grid (West = col 0, East = col 35; North = row 0, South = row 23)
// . = snowy field
// R = road / highway
// F = dense ardennes forest
// M = mountain / rocky ridge (Elsenborn, Schnee Eifel, High Fens)
// ~ = icy river (Meuse in West, Ambleve/Ourthe in Center-North, Our/Sauer in East)
// B = stone/steel road bridge (STRICTLY ON RIVERS!)
// T = crossroads town (Strategic Objective)
// D = fuel depot (Major Fuel Base & Supply Hub)

// River 1 (Meuse): col 3 (rows 0..23) — bridges at (3,4) Huy, (3,12) Namur, (3,17) Dinant
// River 2 (Amblève/Ourthe): col 12 (rows 0..13) — bridges at (12,2) Spa-Malmedy, (12,5) Trois-Ponts, (12,11) La Roche
// River 3 (Our/Sauer): col 26 (rows 0..14) curving to col 25 (rows 14..23) — bridges at (26,3), (26,9), (25,17), (25,20)
// Map Legend:
// ~ = icy river, B = heavy road/stone/steel bridge, W = infantry-only wooden footbridge
function createExactArdennesGrid() {
  // Start with 36x24 base strings with col 3 = Meuse, col 12 = Ambleve/Ourthe (rows 0..13), col 26 = Our (rows 0..14) -> col 25 = Sauer (rows 14..23)
  const rows = [
    //012345678901234567890123456789012345
    'FFF~FFFFFFFF~FFFFMMMMMFFFF~FFFFRFFFF', // 0
    'FFF~FFRFFFFF~FFFFMMMMMFFFF~FFFFRFFFF', // 1
    'FFF~FRDRRRRRBRRRRTFFMMMFFF~FFFRTFFFF', // 2  Spa Depot(6,2), Stone Arch Br(12,2), Malmedy(17,2), Monschau(31,2)
    'FFF~FRFFFFRF~FFFRFFMMMFFFRBRRRRFFFFF', // 3  Timber Road Br(26,3), Elsenborn(19-21,3)
    'FFFBTRFFFFRF~FFFRFFMMFFFFF~FFFFRFFFF', // 4  Big Steel Truss Br(3,4), Huy(4,4)
    'FFF~FRFFFDRRBRRRRFFFMMFFFF~FFFFRFFFF', // 5  Stavelot Depot(9,5), Timber Road Br(12,5) Trois-Ponts
    'FFF~F.FFFFRF~FFFRFFFFMFFFFWFFFFRFFFF', // 6  Infantry Footbridge(26,6) Losheim Woods
    'FFF~F.FFFFRF~FFFRFFFFMFFFF~FFFFRFFFF', // 7  Schnee Eifel(21,7)
    'FFF~F.FFFFRFWFFFRFFFFMFFFF~FFFFRFFFF', // 8  Infantry Footbridge(12,8) Salm Forest
    'FFF~F.FFFFRF~FFFRRRTTRRRRRBRRRRDRFFF', // 9  St. Vith(19,9), Stone Arch Br(26,9), Prum Depot(31,9)
    'FFF~F..FFFRF~FFFFFRFFMMFFF~FFFFRFFFF', // 10 Schnee Eifel South(21-22,10)
    'FFF~F..FFFTFBRRRRRRFFFMMFF~FFFFRFFFF', // 11 La Roche(10,11), Timber Road Br(12,11)
    'FFFBTRRRRRRF~FFFTRRFFFFFFF~FFFFRFFFF', // 12 Big Steel Truss Br(3,12), Namur(4,12), Houffalize(16,12)
    'FFF~..FFFFRF~FFFRFFFFFFFFR~FFFFRFFFF', // 13
    'FFF~..FF..RFFFFFR..FFFF..~~FFFFRFFFF', // 14 Our River bends col 26 -> col 25
    'FFF~..FF..RFFFFFR..FF.R..WFFFFFRFFFF', // 15 Infantry Footbridge(25,15) Our Valley
    'FFF~..FF..R..F..R..FF.R..~FFFFFRFFFF', // 16
    'FFFBRRRRRRTRRRRRTRRRRRTRRBRRRRRTFFFF', // 17 Big Steel Truss Br(3,17) Dinant, Stone Arch Br(25,17) Dasburg
    'FFF~....FFR..F..R..F..R..~FFFFFRFFFF', // 18
    'FFF~....FFR..F..R..MM.R..~FFFFFDFFFF', // 19 Bitburg Fuel Depot(31,19)
    'FFF~....FFR..F.DR..MM.R..BRRRRRRFFFF', // 20 Bastogne Fuel Depot(15,20), Timber Road Br(25,20) Echternach
    'FFF~....FFRFFFFFRFFFFFRFF~FFFFFRFFFF', // 21
    'FFF~....FFRRRRRRRRRRRRRFF~FFFFFRFFFF', // 22 Patton Third Army Relief Highway
    'FFF~FFFFFFRFFFFFRFFFFFFFF~FFFFFFFFFF', // 23
  ];
  return rows;
}

export const ARDENNES_GRID = createExactArdennesGrid();

// Distinct historical bridge architectural styles per crossing
export const BRIDGE_STYLES = {
  '3,4': 'big_steel',    // Huy Meuse Heavy Steel Truss
  '3,12': 'big_steel',   // Namur Meuse Heavy Steel Truss
  '3,17': 'big_steel',   // Dinant Meuse Heavy Steel Truss
  '12,2': 'stone_arch',  // Malmedy/Ambleve Stone Arch Bridge
  '26,9': 'stone_arch',  // St. Vith/Our Stone Arch Bridge
  '25,17': 'stone_arch', // Dasburg/Clervaux Stone Arch Bridge
  '12,5': 'timber_road', // Trois-Ponts Rural Road Bridge
  '12,11': 'timber_road',// La Roche Rural Road Bridge
  '26,3': 'timber_road', // Losheim Gap Road Bridge
  '25,20': 'timber_road',// Echternach Timber Road Bridge
};

const CHAR_TO_TERRAIN = {
  '.': TERRAIN.PLAINS,
  'R': TERRAIN.ROAD,
  'F': TERRAIN.FOREST,
  'M': TERRAIN.MOUNTAIN,
  '~': TERRAIN.RIVER,
  'B': TERRAIN.BRIDGE,
  'W': TERRAIN.FOOTBRIDGE,
  'T': TERRAIN.TOWN,
  'D': TERRAIN.DEPOT,
};

// Strategic Objectives & Fuel Depots across the 36x24 Ardennes Theater
export const ARDENNES_LANDMARKS = [
  // Allied Strategic Depots & Towns
  { x: 6, y: 2, name: 'Spa Fuel Depot', owner: FACTIONS.ALLIES, vp: 2, fuelValue: 55, isDepot: true },
  { x: 17, y: 2, name: 'Malmedy', owner: FACTIONS.ALLIES, vp: 2, fuelValue: 15 },
  { x: 4, y: 4, name: 'Huy (Meuse)', owner: FACTIONS.ALLIES, vp: 3, fuelValue: 10 },
  { x: 9, y: 5, name: 'Stavelot Fuel Depot', owner: FACTIONS.ALLIES, vp: 2, fuelValue: 65, isDepot: true },
  { x: 19, y: 9, name: 'St. Vith', owner: FACTIONS.ALLIES, vp: 3, fuelValue: 25 },
  { x: 10, y: 11, name: 'La Roche', owner: FACTIONS.ALLIES, vp: 2, fuelValue: 10 },
  { x: 4, y: 12, name: 'Namur Road', owner: FACTIONS.ALLIES, vp: 3, fuelValue: 10 },
  { x: 16, y: 12, name: 'Houffalize', owner: FACTIONS.ALLIES, vp: 2, fuelValue: 15 },
  { x: 10, y: 17, name: 'Celles', owner: FACTIONS.ALLIES, vp: 2, fuelValue: 15 },
  { x: 16, y: 17, name: 'Bastogne', owner: FACTIONS.ALLIES, vp: 4, fuelValue: 30 },
  { x: 22, y: 17, name: 'Clervaux', owner: FACTIONS.ALLIES, vp: 2, fuelValue: 10 },
  { x: 15, y: 20, name: 'Bastogne Fuel Depot', owner: FACTIONS.ALLIES, vp: 2, fuelValue: 55, isDepot: true },
  // German Starting Bases & Fuel Depots
  { x: 31, y: 2, name: 'Monschau Staging', owner: FACTIONS.GERMANY, vp: 1, fuelValue: 15 },
  { x: 31, y: 9, name: 'Prüm Fuel Base', owner: FACTIONS.GERMANY, vp: 2, fuelValue: 35, isDepot: true },
  { x: 31, y: 17, name: 'Bitburg HQ', owner: FACTIONS.GERMANY, vp: 2, fuelValue: 15 },
  { x: 31, y: 19, name: 'Eifel Fuel Dump', owner: FACTIONS.GERMANY, vp: 1, fuelValue: 35, isDepot: true },
];

// Historical Dec 16, 1944 Order of Battle — split into smaller regiments/battlegroups!
// - Both sides have 3 Combat Engineer Battalions (pontoon bridge builders & demolition experts)
// - Germany starts with 5 Fuel Columns (more starting trucks than US's 2)
// - US Fuel Depots can spawn additional Red Ball Express fuel trucks for long-term US fuel supremacy!
export const BULGE_UNITS = [
  // ===================== GERMANY: ARMY GROUP B (28 Units) =====================
  // --- 6th Panzer Army (North — Sepp Dietrich) ---
  { id: 'ger_1ss_tig', faction: FACTIONS.GERMANY, type: UNIT_TYPES.HEAVY_TANK, name: 'KG Peiper (501st SS Tiger II)', army: '6th Panzer Army', x: 28, y: 3, fuelRatio: 0.62 },
  { id: 'ger_1ss_pan', faction: FACTIONS.GERMANY, type: UNIT_TYPES.MEDIUM_TANK, name: '1st SS Panther Bn.', army: '6th Panzer Army', x: 29, y: 3, fuelRatio: 0.66 },
  { id: 'ger_12ss_1', faction: FACTIONS.GERMANY, type: UNIT_TYPES.MEDIUM_TANK, name: '12th SS "Hitlerjugend" Pz.', army: '6th Panzer Army', x: 30, y: 2, fuelRatio: 0.64 },
  { id: 'ger_277vg', faction: FACTIONS.GERMANY, type: UNIT_TYPES.INFANTRY, name: '277th Volksgrenadier Regt.', army: '6th Panzer Army', x: 27, y: 2 },
  { id: 'ger_12vg', faction: FACTIONS.GERMANY, type: UNIT_TYPES.INFANTRY, name: '12th Volksgrenadier Regt.', army: '6th Panzer Army', x: 25, y: 3 },
  { id: 'ger_3fj', faction: FACTIONS.GERMANY, type: UNIT_TYPES.AIRBORNE, name: '3rd Fallschirmjäger Regt.', army: '6th Panzer Army', x: 27, y: 5 },
  { id: 'ger_eng_n', faction: FACTIONS.GERMANY, type: UNIT_TYPES.ENGINEER, name: '1st SS Pionier Bn.', army: '6th Panzer Army', x: 27, y: 4 },
  { id: 'ger_art_n', faction: FACTIONS.GERMANY, type: UNIT_TYPES.ARTILLERY, name: '6th Panzer Nebelwerfer', army: '6th Panzer Army', x: 32, y: 3, fuelRatio: 0.75 },
  { id: 'ger_sup_1', faction: FACTIONS.GERMANY, type: UNIT_TYPES.SUPPLY, name: '6th Panzer Fuel Column A', army: '6th Panzer Army', x: 31, y: 4, fuelRatio: 0.92 },
  { id: 'ger_sup_2', faction: FACTIONS.GERMANY, type: UNIT_TYPES.SUPPLY, name: '6th Panzer Fuel Column B', army: '6th Panzer Army', x: 31, y: 6, fuelRatio: 0.90 },

  // --- 5th Panzer Army (Center — Hasso von Manteuffel) ---
  { id: 'ger_2pz_1', faction: FACTIONS.GERMANY, type: UNIT_TYPES.MEDIUM_TANK, name: '2nd Panzer Regt. (North)', army: '5th Panzer Army', x: 28, y: 9, fuelRatio: 0.64 },
  { id: 'ger_116pz', faction: FACTIONS.GERMANY, type: UNIT_TYPES.MEDIUM_TANK, name: '116th Panzer "Windhund"', army: '5th Panzer Army', x: 29, y: 9, fuelRatio: 0.62 },
  { id: 'ger_fbg', faction: FACTIONS.GERMANY, type: UNIT_TYPES.HEAVY_TANK, name: 'Führer Begleit Heavy Bn.', army: '5th Panzer Army', x: 30, y: 9, fuelRatio: 0.58 },
  { id: 'ger_18vg', faction: FACTIONS.GERMANY, type: UNIT_TYPES.INFANTRY, name: '18th Volksgrenadier Regt.', army: '5th Panzer Army', x: 25, y: 9 },
  { id: 'ger_62vg', faction: FACTIONS.GERMANY, type: UNIT_TYPES.INFANTRY, name: '62nd Volksgrenadier Regt.', army: '5th Panzer Army', x: 27, y: 11 },
  { id: 'ger_eng_c', faction: FACTIONS.GERMANY, type: UNIT_TYPES.ENGINEER, name: '5th Panzer Pionier Bn.', army: '5th Panzer Army', x: 27, y: 9 },
  { id: 'ger_recon_c', faction: FACTIONS.GERMANY, type: UNIT_TYPES.RECON, name: 'Panzer Aufklärungs Abt. 2', army: '5th Panzer Army', x: 25, y: 13, fuelRatio: 0.72 },
  { id: 'ger_sup_3', faction: FACTIONS.GERMANY, type: UNIT_TYPES.SUPPLY, name: '5th Panzer Fuel Column A', army: '5th Panzer Army', x: 31, y: 9, fuelRatio: 0.92 },
  { id: 'ger_sup_4', faction: FACTIONS.GERMANY, type: UNIT_TYPES.SUPPLY, name: '5th Panzer Fuel Column B', army: '5th Panzer Army', x: 31, y: 12, fuelRatio: 0.88 },

  // --- 5th Panzer South & 7th Army (Bastogne / Clervaux / Echternach) ---
  { id: 'ger_lehr_h', faction: FACTIONS.GERMANY, type: UNIT_TYPES.HEAVY_TANK, name: 'Panzer Lehr Heavy Bn.', army: '5th Panzer Army', x: 28, y: 17, fuelRatio: 0.60 },
  { id: 'ger_lehr_m', faction: FACTIONS.GERMANY, type: UNIT_TYPES.MEDIUM_TANK, name: 'Panzer Lehr Pz. IV Bn.', army: '5th Panzer Army', x: 29, y: 17, fuelRatio: 0.65 },
  { id: 'ger_26vg', faction: FACTIONS.GERMANY, type: UNIT_TYPES.INFANTRY, name: '26th Volksgrenadier Regt.', army: '5th Panzer Army', x: 26, y: 17 },
  { id: 'ger_5fj', faction: FACTIONS.GERMANY, type: UNIT_TYPES.AIRBORNE, name: '5th Fallschirmjäger Regt.', army: '7th Army', x: 27, y: 20 },
  { id: 'ger_212vg', faction: FACTIONS.GERMANY, type: UNIT_TYPES.INFANTRY, name: '212th Volksgrenadier Regt.', army: '7th Army', x: 28, y: 20 },
  { id: 'ger_352vg', faction: FACTIONS.GERMANY, type: UNIT_TYPES.INFANTRY, name: '352nd Volksgrenadier Regt.', army: '7th Army', x: 26, y: 21 },
  { id: 'ger_eng_s', faction: FACTIONS.GERMANY, type: UNIT_TYPES.ENGINEER, name: '7th Army Pionier Bn.', army: '7th Army', x: 26, y: 19 },
  { id: 'ger_art_s', faction: FACTIONS.GERMANY, type: UNIT_TYPES.ARTILLERY, name: '7th Army 150mm Battery', army: '7th Army', x: 31, y: 17, fuelRatio: 0.78 },
  { id: 'ger_sup_5', faction: FACTIONS.GERMANY, type: UNIT_TYPES.SUPPLY, name: '7th Army Fuel Column', army: '7th Army', x: 31, y: 19, fuelRatio: 0.90 },

  // ===================== ALLIES: U.S. FIRST & THIRD ARMIES (26 Units + Depot Truck Spawns) =====================
  // --- North (V Corps: Elsenborn Ridge / Malmedy / Spa / Stavelot) ---
  { id: 'usa_99_1', faction: FACTIONS.ALLIES, type: UNIT_TYPES.INFANTRY, name: '393rd Inf. (99th Div.)', army: 'U.S. V Corps', x: 20, y: 3 },
  { id: 'usa_99_2', faction: FACTIONS.ALLIES, type: UNIT_TYPES.INFANTRY, name: '394th Inf. (99th Div.)', army: 'U.S. V Corps', x: 19, y: 4 },
  { id: 'usa_2inf', faction: FACTIONS.ALLIES, type: UNIT_TYPES.INFANTRY, name: '2nd Inf. "Indianhead"', army: 'U.S. V Corps', x: 17, y: 2 },
  { id: 'usa_1inf', faction: FACTIONS.ALLIES, type: UNIT_TYPES.AIRBORNE, name: '1st Inf. "Big Red One"', army: 'U.S. First Army', x: 14, y: 2 },
  { id: 'usa_30inf', faction: FACTIONS.ALLIES, type: UNIT_TYPES.INFANTRY, name: '30th Inf. "Old Hickory"', army: 'U.S. First Army', x: 9, y: 5 },
  { id: 'usa_82ab', faction: FACTIONS.ALLIES, type: UNIT_TYPES.AIRBORNE, name: '82nd Airborne (504th PIR)', army: 'U.S. First Army', x: 10, y: 4 },
  { id: 'usa_eng_n', faction: FACTIONS.ALLIES, type: UNIT_TYPES.ENGINEER, name: '291st Engineer Combat Bn.', army: 'U.S. First Army', x: 11, y: 5 }, // Historically blew Trois-Ponts!
  { id: 'usa_art_n', faction: FACTIONS.ALLIES, type: UNIT_TYPES.ARTILLERY, name: 'V Corps 155mm Battalion', army: 'U.S. V Corps', x: 14, y: 3, fuelRatio: 1.0 },
  { id: 'usa_sup_1', faction: FACTIONS.ALLIES, type: UNIT_TYPES.SUPPLY, name: 'Red Ball Express (Spa)', army: 'U.S. First Army', x: 6, y: 2, fuelRatio: 1.0 },

  // --- Center (VIII Corps: Schnee Eifel / St. Vith / La Roche / Houffalize) ---
  { id: 'usa_106_1', faction: FACTIONS.ALLIES, type: UNIT_TYPES.INFANTRY, name: '422nd Inf. (106th Div.)', army: 'U.S. VIII Corps', x: 23, y: 9 },
  { id: 'usa_106_2', faction: FACTIONS.ALLIES, type: UNIT_TYPES.INFANTRY, name: '423rd Inf. (106th Div.)', army: 'U.S. VIII Corps', x: 22, y: 10 },
  { id: 'usa_7arm_a', faction: FACTIONS.ALLIES, type: UNIT_TYPES.MEDIUM_TANK, name: '7th Armored (CCA)', army: 'U.S. VIII Corps', x: 19, y: 9, fuelRatio: 0.95 },
  { id: 'usa_7arm_b', faction: FACTIONS.ALLIES, type: UNIT_TYPES.MEDIUM_TANK, name: '7th Armored (CCB)', army: 'U.S. VIII Corps', x: 17, y: 9, fuelRatio: 0.95 },
  { id: 'usa_eng_c', faction: FACTIONS.ALLIES, type: UNIT_TYPES.ENGINEER, name: '1111th Engineer Group', army: 'U.S. VIII Corps', x: 11, y: 11 },
  { id: 'usa_recon_c', faction: FACTIONS.ALLIES, type: UNIT_TYPES.RECON, name: '14th Cavalry Recon', army: 'U.S. VIII Corps', x: 21, y: 6, fuelRatio: 1.0 },
  { id: 'usa_2arm_h', faction: FACTIONS.ALLIES, type: UNIT_TYPES.HEAVY_TANK, name: '2nd Armored "Hell on Wheels"', army: 'U.S. First Army Res.', x: 7, y: 12, fuelRatio: 1.0 },
  { id: 'usa_2arm_m', faction: FACTIONS.ALLIES, type: UNIT_TYPES.MEDIUM_TANK, name: '2nd Armored (CCB)', army: 'U.S. First Army Res.', x: 8, y: 17, fuelRatio: 1.0 },

  // --- South (Bastogne / Clervaux / Patton's Third Army Relief) ---
  { id: 'usa_28_110', faction: FACTIONS.ALLIES, type: UNIT_TYPES.INFANTRY, name: '110th Inf. (28th Div.)', army: 'U.S. VIII Corps', x: 22, y: 17 },
  { id: 'usa_101_506', faction: FACTIONS.ALLIES, type: UNIT_TYPES.AIRBORNE, name: '101st Airborne (506th PIR)', army: 'U.S. VIII Corps', x: 16, y: 17 },
  { id: 'usa_101_501', faction: FACTIONS.ALLIES, type: UNIT_TYPES.AIRBORNE, name: '101st Airborne (501st PIR)', army: 'U.S. VIII Corps', x: 16, y: 16 },
  { id: 'usa_10arm', faction: FACTIONS.ALLIES, type: UNIT_TYPES.MEDIUM_TANK, name: '10th Armored (Team Cherry)', army: 'U.S. VIII Corps', x: 18, y: 17, fuelRatio: 0.95 },
  { id: 'usa_eng_s', faction: FACTIONS.ALLIES, type: UNIT_TYPES.ENGINEER, name: '44th Engineer Combat Bn.', army: 'U.S. VIII Corps', x: 21, y: 17 },
  { id: 'usa_4inf', faction: FACTIONS.ALLIES, type: UNIT_TYPES.INFANTRY, name: '4th Infantry "Ivy Div."', army: 'U.S. Third Army', x: 22, y: 20 },
  { id: 'usa_4arm', faction: FACTIONS.ALLIES, type: UNIT_TYPES.MEDIUM_TANK, name: '4th Armored (Patton Relief)', army: 'U.S. Third Army', x: 13, y: 22, fuelRatio: 1.0 },
  { id: 'usa_art_s', faction: FACTIONS.ALLIES, type: UNIT_TYPES.ARTILLERY, name: 'VIII Corps 155mm Battery', army: 'U.S. VIII Corps', x: 14, y: 18, fuelRatio: 1.0 },
  { id: 'usa_sup_2', faction: FACTIONS.ALLIES, type: UNIT_TYPES.SUPPLY, name: 'Red Ball Express (Bastogne)', army: 'U.S. Third Army', x: 15, y: 20, fuelRatio: 1.0 },
];

export const SCENARIOS = {
  bulge: {
    id: 'bulge',
    name: 'Battle of the Bulge',
    subtitle: 'Ardennes Offensive — December 16, 1944 (36×24 Theater)',
    width: 36,
    height: 24,
    maxTurns: null, // Endless campaign! Ends when all strategic points are captured OR both sides run dry!
    startDate: { year: 1944, month: 11, day: 16 }, // JS Date month 11 = Dec
    description:
      'Hitler’s last gamble across the misty 36×24 Ardennes theater. Germany opens with 5 Fuel Columns but low strategic fuel—seize Allied fuel depots and Meuse crossings, or hold the line as the Allies and dispatch extra Red Ball fuel trucks from your depots.',
    startingFuelPool: {
      [FACTIONS.GERMANY]: 60,
      [FACTIONS.ALLIES]: 185,
    },
    fuelIncomePerTurn: {
      [FACTIONS.GERMANY]: 8,
      [FACTIONS.ALLIES]: 26,
    },
    usTruckSpawnLimit: 5,
    usTruckSpawnCost: 22,
    buildMap() {
      const tiles = [];
      for (let y = 0; y < this.height; y++) {
        const row = [];
        const line = ARDENNES_GRID[y];
        for (let x = 0; x < this.width; x++) {
          const ch = line[x] || '.';
          const terrain = CHAR_TO_TERRAIN[ch] || TERRAIN.PLAINS;
          const landmark = ARDENNES_LANDMARKS.find((l) => l.x === x && l.y === y) || null;
          row.push({
            x,
            y,
            terrain,
            originalTerrain: terrain,
            bridgeStyle: terrain === TERRAIN.BRIDGE ? (BRIDGE_STYLES[`${x},${y}`] || 'stone_arch') : terrain === TERRAIN.FOOTBRIDGE ? 'footbridge' : null,
            landmark: landmark ? { ...landmark, capturedOnce: false } : null,
            bridgeBlown: false,
            pontoonJob: null,
          });
        }
        tiles.push(row);
      }
      return tiles;
    },
    getInitialUnits() {
      return BULGE_UNITS.map((u) => ({ ...u }));
    },
  },
};
