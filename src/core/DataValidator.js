/**
 * Zombicide V4 — Browser-Safe Data Validator & Deck Builder (HOOK-06)
 *
 * 100% pure ES6 JavaScript — ZERO `node:*` imports, ZERO DOM/browser imports.
 * Works identically in Node.js (via DataLoader.js) and in Chrome / iPad Safari
 * (via browser fetch() + validateAllGameData()).
 *
 * Strictly validates:
 * - equipment_s1.json (62 cards + crafting recipes + derived items)
 * - survivors_s1.json (6 official S1 survivors + 4 ADJ-19 custom template slots)
 * - spawn_s1.json (42 zombie cards)
 * - zombicide_s1_tiles.json (18 tiles)
 * - mission_s1_m00.json .. mission_s1_m10.json (11 missions)
 *
 * Fail-Loudly on any missing field, invalid ID, or count mismatch.
 */

export const EXPECTED_COUNTS = Object.freeze({
  EQUIPMENT_TOTAL_CARDS: 62,
  OFFICIAL_SURVIVORS: 6,
  CUSTOM_SURVIVOR_SLOTS: 4,
  ZOMBIE_SPAWN_CARDS: 42,
  TILES: 18,
  MISSIONS: 11,
});

const REQUIRED_CUSTOM_SURVIVOR_FIELDS = Object.freeze([
  'is_custom',
  'custom_slot_id',
  'portrait_asset',
  'sprite_asset',
  'starting_equipment_override',
  'bio_notes',
]);

/**
 * Validate parsed equipment_s1.json payload (62 cards, crafting recipes, ma_shotgun normalization).
 * @param {object} data
 */
export function validateEquipmentData(data) {
  if (!data || typeof data !== 'object') {
    throw new Error('DataValidator.validateEquipmentData: Root object required.');
  }
  if (!Array.isArray(data.items) || data.items.length === 0) {
    throw new Error('DataValidator.validateEquipmentData: "items" must be a non-empty array.');
  }
  if (!Array.isArray(data.crafting_recipes) || data.crafting_recipes.length < 2) {
    throw new Error('DataValidator.validateEquipmentData: "crafting_recipes" must include Molotov and Sniper Rifle recipes.');
  }
  if (!Array.isArray(data.derived_items)) {
    throw new Error('DataValidator.validateEquipmentData: "derived_items" array is required.');
  }

  const equipmentById = new Map();
  let totalCardCount = 0;

  for (const item of data.items) {
    if (!item || typeof item.id !== 'string' || item.id.trim().length === 0) {
      throw new Error('DataValidator.validateEquipmentData: Equipment item missing string id.');
    }
    if (item.id === 'mas_shotgun') {
      throw new Error('DataValidator.validateEquipmentData: Non-standard ID "mas_shotgun" detected; must be standardized to "ma_shotgun".');
    }
    if (equipmentById.has(item.id)) {
      throw new Error(`DataValidator.validateEquipmentData: Duplicate equipment id "${item.id}".`);
    }
    if (!Number.isInteger(item.count) || item.count < 1) {
      throw new Error(`DataValidator.validateEquipmentData: Item "${item.id}" has invalid count "${String(item.count)}".`);
    }
    if (typeof item.name !== 'string' || typeof item.category !== 'string') {
      throw new Error(`DataValidator.validateEquipmentData: Item "${item.id}" missing name or category.`);
    }
    totalCardCount += item.count;
    equipmentById.set(item.id, item);
  }

  if (totalCardCount !== EXPECTED_COUNTS.EQUIPMENT_TOTAL_CARDS) {
    throw new Error(
      `DataValidator.validateEquipmentData: Total equipment card count must be ${EXPECTED_COUNTS.EQUIPMENT_TOTAL_CARDS}, found ${totalCardCount}.`
    );
  }

  if (!equipmentById.has('ma_shotgun') || !equipmentById.has('evil_twins')) {
    throw new Error('DataValidator.validateEquipmentData: Pimpmobile cards "ma_shotgun" and "evil_twins" are required.');
  }

  for (const derived of data.derived_items) {
    if (!derived || typeof derived.id !== 'string' || derived.id.trim().length === 0) {
      throw new Error('DataValidator.validateEquipmentData: Derived item missing string id.');
    }
    if (equipmentById.has(derived.id)) {
      throw new Error(`DataValidator.validateEquipmentData: Duplicate derived item id "${derived.id}".`);
    }
    equipmentById.set(derived.id, derived);
  }

  const recipeIds = new Set(data.crafting_recipes.map((r) => r.id));
  if (!recipeIds.has('craft_molotov') || !recipeIds.has('craft_sniper_rifle')) {
    throw new Error('DataValidator.validateEquipmentData: Missing required crafting recipes (craft_molotov / craft_sniper_rifle).');
  }
  for (const recipe of data.crafting_recipes) {
    if (recipe.action_cost !== 0) {
      throw new Error(`DataValidator.validateEquipmentData: Recipe "${recipe.id}" must have action_cost === 0 (NODE_H2_00).`);
    }
    if (!Array.isArray(recipe.inputs) || recipe.inputs.length !== 2) {
      throw new Error(`DataValidator.validateEquipmentData: Recipe "${recipe.id}" must declare 2 inputs.`);
    }
    for (const inputId of recipe.inputs) {
      if (!equipmentById.has(inputId)) {
        throw new Error(`DataValidator.validateEquipmentData: Recipe "${recipe.id}" references unknown input "${inputId}".`);
      }
    }
    if (!equipmentById.has(recipe.output)) {
      throw new Error(`DataValidator.validateEquipmentData: Recipe "${recipe.id}" references unknown output "${recipe.output}".`);
    }
  }

  return {
    raw: data,
    totalCardCount,
    items: data.items,
    derivedItems: data.derived_items,
    craftingRecipes: data.crafting_recipes,
    equipmentById,
  };
}

/**
 * Validate parsed survivors_s1.json payload (6 official + 4 ADJ-19 custom template slots).
 * @param {object} data
 */
export function validateSurvivorsData(data) {
  if (!data || typeof data !== 'object' || !Array.isArray(data.survivors)) {
    throw new Error('DataValidator.validateSurvivorsData: "survivors" array is required.');
  }

  const seenIds = new Set();
  const official = [];
  const customSlots = [];

  for (const s of data.survivors) {
    if (!s || typeof s.id !== 'string' || s.id.trim().length === 0) {
      throw new Error('DataValidator.validateSurvivorsData: Survivor entry missing string id.');
    }
    if (seenIds.has(s.id)) {
      throw new Error(`DataValidator.validateSurvivorsData: Duplicate survivor id "${s.id}".`);
    }
    seenIds.add(s.id);

    for (const field of REQUIRED_CUSTOM_SURVIVOR_FIELDS) {
      if (!Object.prototype.hasOwnProperty.call(s, field)) {
        throw new Error(
          `DataValidator.validateSurvivorsData (ADJ-19): Survivor "${s.id}" missing required field "${field}".`
        );
      }
    }
    if (!s.skills || typeof s.skills !== 'object') {
      throw new Error(`DataValidator.validateSurvivorsData: Survivor "${s.id}" missing skills object.`);
    }
    for (const tier of ['blue', 'yellow', 'orange', 'red']) {
      if (!Object.prototype.hasOwnProperty.call(s.skills, tier)) {
        throw new Error(`DataValidator.validateSurvivorsData: Survivor "${s.id}" missing skills.${tier}.`);
      }
    }

    if (s.is_custom) {
      customSlots.push(s);
    } else {
      official.push(s);
    }
  }

  if (official.length !== EXPECTED_COUNTS.OFFICIAL_SURVIVORS) {
    throw new Error(
      `DataValidator.validateSurvivorsData: Expected ${EXPECTED_COUNTS.OFFICIAL_SURVIVORS} official survivors, found ${official.length}.`
    );
  }
  if (customSlots.length < EXPECTED_COUNTS.CUSTOM_SURVIVOR_SLOTS) {
    throw new Error(
      `DataValidator.validateSurvivorsData (ADJ-19): Expected at least ${EXPECTED_COUNTS.CUSTOM_SURVIVOR_SLOTS} custom template slots, found ${customSlots.length}.`
    );
  }

  for (let i = 1; i <= 4; i++) {
    const expectedId = `custom_survivor_0${i}`;
    if (!seenIds.has(expectedId)) {
      throw new Error(`DataValidator.validateSurvivorsData (ADJ-19): Missing template slot "${expectedId}".`);
    }
  }

  return {
    raw: data,
    survivors: data.survivors,
    officialSurvivors: official,
    customSurvivorSlots: customSlots,
    survivorsById: new Map(data.survivors.map((s) => [s.id, s])),
  };
}

/**
 * Validate parsed spawn_s1.json payload (42 zombie cards).
 * @param {object} data
 */
export function validateSpawnData(data) {
  if (!data || typeof data !== 'object' || !Array.isArray(data.cards)) {
    throw new Error('DataValidator.validateSpawnData: "cards" array is required.');
  }
  if (data.cards.length !== EXPECTED_COUNTS.ZOMBIE_SPAWN_CARDS) {
    throw new Error(
      `DataValidator.validateSpawnData: Expected ${EXPECTED_COUNTS.ZOMBIE_SPAWN_CARDS} zombie spawn cards, found ${data.cards.length}.`
    );
  }

  const cardsById = new Map();
  for (const card of data.cards) {
    if (!Number.isInteger(card.id) || card.id < 1 || card.id > EXPECTED_COUNTS.ZOMBIE_SPAWN_CARDS) {
      throw new Error(`DataValidator.validateSpawnData: Invalid spawn card id "${String(card?.id)}".`);
    }
    if (cardsById.has(card.id)) {
      throw new Error(`DataValidator.validateSpawnData: Duplicate spawn card id ${card.id}.`);
    }
    if (!card.levels || typeof card.levels !== 'object') {
      throw new Error(`DataValidator.validateSpawnData: Spawn card ${card.id} missing levels.`);
    }
    for (const lvl of ['blue', 'yellow', 'orange', 'red']) {
      if (!card.levels[lvl] || typeof card.levels[lvl] !== 'object') {
        throw new Error(`DataValidator.validateSpawnData: Spawn card ${card.id} missing levels.${lvl}.`);
      }
    }
    cardsById.set(card.id, card);
  }

  return {
    raw: data,
    cards: data.cards,
    cardsById,
  };
}

/**
 * Validate parsed zombicide_s1_tiles.json payload (18 tiles).
 * @param {object} data
 */
export function validateTilesData(data) {
  if (!data || typeof data !== 'object' || !data.tiles || typeof data.tiles !== 'object') {
    throw new Error('DataValidator.validateTilesData: "tiles" object is required.');
  }
  const tileKeys = Object.keys(data.tiles);
  if (tileKeys.length !== EXPECTED_COUNTS.TILES) {
    throw new Error(
      `DataValidator.validateTilesData: Expected ${EXPECTED_COUNTS.TILES} tiles, found ${tileKeys.length}.`
    );
  }

  for (const key of tileKeys) {
    const tile = data.tiles[key];
    if (!tile || typeof tile.tile_id !== 'string' || !Array.isArray(tile.zones) || tile.zones.length === 0) {
      throw new Error(`DataValidator.validateTilesData: Tile "${key}" missing tile_id or zones array.`);
    }
  }

  return {
    raw: data,
    tiles: data.tiles,
    tileCount: tileKeys.length,
  };
}

/**
 * Validate a single mission JSON payload (m00..m10).
 * @param {object} mission
 * @param {string} [sourceName='mission']
 */
export function validateMissionData(mission, sourceName = 'mission') {
  if (!mission || typeof mission !== 'object') {
    throw new Error(`DataValidator.validateMissionData: "${sourceName}" must be an object.`);
  }
  if (typeof mission.mission_id !== 'string' || mission.mission_id.trim().length === 0) {
    throw new Error(`DataValidator.validateMissionData: "${sourceName}" missing string mission_id.`);
  }
  if (typeof mission.name !== 'string' || mission.name.trim().length === 0) {
    throw new Error(`DataValidator.validateMissionData: "${sourceName}" missing string name.`);
  }
  if (!Array.isArray(mission.layout) || mission.layout.length === 0) {
    throw new Error(`DataValidator.validateMissionData: "${sourceName}" requires a non-empty layout array.`);
  }
  if (!mission.player_start || typeof mission.player_start !== 'object') {
    throw new Error(`DataValidator.validateMissionData: "${sourceName}" missing player_start.`);
  }
  if (!Array.isArray(mission.spawn_zones)) {
    throw new Error(`DataValidator.validateMissionData: "${sourceName}" missing spawn_zones array.`);
  }
  if (!Array.isArray(mission.doors)) {
    throw new Error(`DataValidator.validateMissionData: "${sourceName}" missing doors array.`);
  }
  if (!Array.isArray(mission.objectives)) {
    throw new Error(`DataValidator.validateMissionData: "${sourceName}" missing objectives array.`);
  }
  if (!Array.isArray(mission.win_conditions) || mission.win_conditions.length === 0) {
    throw new Error(`DataValidator.validateMissionData: "${sourceName}" missing win_conditions array.`);
  }

  return {
    ...mission,
    ultrared_enabled: Boolean(mission.ultrared_enabled ?? false),
  };
}

/**
 * Expand equipment_s1.json into the searchable deck array (cards with in_search_deck === true),
 * excluding set-aside items (pan, molotov, evil_twins, ma_shotgun).
 * @param {ReturnType<typeof validateEquipmentData>} equipmentData
 * @returns {string[]}
 */
export function buildSearchEquipmentDeck(equipmentData) {
  const deck = [];
  for (const item of equipmentData.items) {
    if (!item.in_search_deck) continue;
    for (let i = 0; i < item.count; i++) {
      deck.push(item.id);
    }
  }
  return deck;
}

/**
 * Browser-safe unified validator assembling the complete validated `gameData` bundle
 * from raw parsed JSON objects (from `fetch()` in Browser or `fs.readFileSync()` in Node).
 *
 * @param {object} rawBundle
 * @param {object} rawBundle.equipment Parsed `equipment_s1.json`
 * @param {object} rawBundle.survivors Parsed `survivors_s1.json`
 * @param {object} rawBundle.spawn Parsed `spawn_s1.json`
 * @param {object} rawBundle.tiles Parsed `zombicide_s1_tiles.json`
 * @param {Array<object>} rawBundle.missions Array of 11 parsed mission JSONs (`m00`..`m10`)
 */
export function validateAllGameData({ equipment, survivors, spawn, tiles, missions } = {}) {
  const validatedEquipment = validateEquipmentData(equipment);
  const validatedSurvivors = validateSurvivorsData(survivors);
  const validatedSpawn = validateSpawnData(spawn);
  const validatedTiles = validateTilesData(tiles);

  if (!Array.isArray(missions)) {
    throw new Error('DataValidator.validateAllGameData: "missions" must be an array of 11 mission JSON objects.');
  }

  const validatedMissions = [];
  const missionsById = new Map();
  for (let i = 0; i < missions.length; i++) {
    const m = validateMissionData(missions[i], `missions[${i}]`);
    if (missionsById.has(m.mission_id)) {
      throw new Error(`DataValidator.validateAllGameData: Duplicate mission_id "${m.mission_id}".`);
    }
    validatedMissions.push(m);
    missionsById.set(m.mission_id, m);
  }

  if (validatedMissions.length !== EXPECTED_COUNTS.MISSIONS) {
    throw new Error(
      `DataValidator.validateAllGameData: Expected ${EXPECTED_COUNTS.MISSIONS} missions (m00-m10), found ${validatedMissions.length}.`
    );
  }

  return {
    equipment: validatedEquipment,
    equipmentById: validatedEquipment.equipmentById,
    craftingRecipes: validatedEquipment.craftingRecipes,
    survivors: validatedSurvivors,
    officialSurvivors: validatedSurvivors.officialSurvivors,
    customSurvivorSlots: validatedSurvivors.customSurvivorSlots,
    spawn: validatedSpawn,
    tiles: validatedTiles,
    missions: validatedMissions,
    missionsById,
    counts: {
      equipment_cards: validatedEquipment.totalCardCount,
      equipment_types: validatedEquipment.items.length,
      official_survivors: validatedSurvivors.officialSurvivors.length,
      custom_survivor_slots: validatedSurvivors.customSurvivorSlots.length,
      zombie_cards: validatedSpawn.cards.length,
      tiles: validatedTiles.tileCount,
      missions: validatedMissions.length,
    },
  };
}
