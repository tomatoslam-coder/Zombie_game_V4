/**
 * Zombicide V4 — GameState Single Source of Truth (SSOT)
 *
 * Strictly implements SPEC_LOCK_V4.md Section 3 (核心 SSOT 變數表)
 * and Locked Adjudications ADJ-01 through ADJ-19.
 * Zero DOM / browser dependencies.
 */

export const PHASES = Object.freeze({
  STATE_00_SETUP: 'STATE_00_SETUP',
  STATE_01_TURN_START: 'STATE_01_TURN_START',
  STATE_02_PLAYERS_PHASE: 'STATE_02_PLAYERS_PHASE',
  STATE_03A_ZOMBIE_ACT_1: 'STATE_03A_ZOMBIE_ACT_1',
  STATE_03B_RUNNER_ACT_2: 'STATE_03B_RUNNER_ACT_2',
  STATE_03C_ZOMBIE_SPAWN: 'STATE_03C_ZOMBIE_SPAWN',
  STATE_04_END_PHASE: 'STATE_04_END_PHASE',
  STATE_99_GAME_OVER: 'STATE_99_GAME_OVER',
});

export const DANGER_LEVELS = Object.freeze({
  BLUE: 'BLUE',
  YELLOW: 'YELLOW',
  ORANGE: 'ORANGE',
  RED: 'RED',
});

export const DANGER_LEVEL_RANK = Object.freeze({
  [DANGER_LEVELS.BLUE]: 0,
  [DANGER_LEVELS.YELLOW]: 1,
  [DANGER_LEVELS.ORANGE]: 2,
  [DANGER_LEVELS.RED]: 3,
});

export const XP_THRESHOLDS = Object.freeze({
  BLUE: 0,
  YELLOW: 7,
  ORANGE: 19,
  RED: 43,
});

export const VALID_DIRECTIONS = Object.freeze(['N', 'S', 'E', 'W']);

export const ZONE_TYPES = Object.freeze({
  STREET: 'STREET',
  BUILDING: 'BUILDING',
});

export const EDGE_TYPES = Object.freeze({
  OPEN: 'OPEN',
  DOOR: 'DOOR',
  WALL: 'WALL',
  OPENING: 'OPENING',
});

export const CAR_SEATS = Object.freeze({
  DRIVER: 'DRIVER',
  PASSENGER: 'PASSENGER',
});

export const CAR_ALLOWED_ACTIONS = Object.freeze([
  'GET_OUT',
  'CHANGE_SEATS',
  'DRIVE_A_CAR',
  'MELEE_COMBAT',
  'RANGED_COMBAT',
  'DO_NOTHING',
]);

export const MINIATURE_POOL_LIMITS = Object.freeze({
  walker: 40,
  runner: 16,
  fatty: 8,
  abomination: 1,
});

export const NOISE_TOKEN_POOL_MAX = 18;
export const SURVIVOR_COUNT_MIN = 2;
export const SURVIVOR_COUNT_MAX = 6;
export const DEFAULT_ZOMBIE_DECK_SIZE = 42;
export const DEFAULT_EQUIPMENT_DECK_SIZE = 62;
export const DEFAULT_PIMPMOBILE_POOL = Object.freeze(['evil_twins', 'ma_shotgun']);
export const STARTING_WEAPONS_CORE = Object.freeze(['fire_axe', 'crowbar', 'pistol']);
export const RELOAD_WEAPON_IDS = Object.freeze(['sawed_off_shotgun', 'sawed_off', 'ma_shotgun']);
export const EQUIPMENT_RESHUFFLE_EXCLUDED_IDS = Object.freeze([
  'wounded',
  'pan',
  'molotov',
  'evil_twins',
  'ma_shotgun',
]);

/**
 * Compute danger level from XP per SPEC_LOCK_V4.md (p. 9 / ADJ-12).
 * Overflow > 43 remains RED unless a mission enables ultrared handling.
 * @param {number} xp
 * @returns {'BLUE'|'YELLOW'|'ORANGE'|'RED'}
 */
export function computeDangerLevelFromXp(xp) {
  if (!Number.isInteger(xp) || xp < 0) {
    throw new Error(`GameState: Invalid XP value "${String(xp)}". Must be a non-negative integer.`);
  }
  if (xp >= XP_THRESHOLDS.RED) return DANGER_LEVELS.RED;
  if (xp >= XP_THRESHOLDS.ORANGE) return DANGER_LEVELS.ORANGE;
  if (xp >= XP_THRESHOLDS.YELLOW) return DANGER_LEVELS.YELLOW;
  return DANGER_LEVELS.BLUE;
}

/**
 * Deterministic Fisher-Yates shuffle with injectable RNG.
 * @template T
 * @param {T[]} items
 * @param {() => number} [rng]
 * @returns {T[]}
 */
export function shuffleArray(items, rng = Math.random) {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

/**
 * Build default 42-card Zombie Deck IDs (1..42).
 * @returns {number[]}
 */
function createDefaultZombieDeck() {
  return Array.from({ length: DEFAULT_ZOMBIE_DECK_SIZE }, (_, idx) => idx + 1);
}

/**
 * Build default 62-card Equipment Deck IDs (`equip_01`..`equip_62`).
 * @returns {string[]}
 */
function createDefaultEquipmentDeck() {
  return Array.from({ length: DEFAULT_EQUIPMENT_DECK_SIZE }, (_, idx) =>
    `equip_${String(idx + 1).padStart(2, '0')}`
  );
}

/**
 * Build an equipment card instance for hand/reserve slots.
 * @param {string|object} cardSpec
 * @returns {object}
 */
export function normalizeEquipmentCard(cardSpec) {
  if (typeof cardSpec === 'string') {
    if (cardSpec.trim().length === 0) {
      throw new Error('GameState: Equipment card id must be a non-empty string.');
    }
    return {
      card_id: cardSpec,
      is_wound: cardSpec === 'wounded',
      requires_reload: RELOAD_WEAPON_IDS.includes(cardSpec),
      is_loaded: true,
    };
  }
  if (cardSpec && typeof cardSpec === 'object' && typeof cardSpec.card_id === 'string') {
    const requiresReload = Boolean(
      cardSpec.requires_reload ?? cardSpec.reload ?? RELOAD_WEAPON_IDS.includes(cardSpec.card_id)
    );
    return {
      ...cardSpec,
      is_wound: Boolean(cardSpec.is_wound || cardSpec.card_id === 'wounded'),
      requires_reload: requiresReload,
      is_loaded: cardSpec.is_loaded !== undefined ? Boolean(cardSpec.is_loaded) : true,
    };
  }
  throw new Error('GameState: Invalid equipment card specification.');
}

export class GameState {
  constructor() {
    // Core Master Loop SSOT (SPEC_LOCK_V4.md Section 3)
    this.turn_number = 0;
    this.current_phase = PHASES.STATE_00_SETUP;
    this.first_player_index = 0; // ADJ-01: locked to 0 (single-player full-team mode)
    this.survivor_count = 0;
    this.active_survivor_id = null;

    /** @type {Array<object>} */
    this.interrupt_stack = [];
    /** @type {object | null} */
    this.pending_input = null;

    this.team_max_danger_level = DANGER_LEVELS.BLUE;

    // ADJ-04: Strict 1:1 physical miniature pool limits
    this.miniature_pool = {
      walker: MINIATURE_POOL_LIMITS.walker,
      runner: MINIATURE_POOL_LIMITS.runner,
      fatty: MINIATURE_POOL_LIMITS.fatty,
      abomination: MINIATURE_POOL_LIMITS.abomination,
    };

    // ADJ-06: Hard 18-token physical noise pool limit
    this.noise_token_pool_max = NOISE_TOKEN_POOL_MAX;

    // Decks & Special Pools
    /** @type {Array<number|string>} */
    this.zombie_deck = [];
    /** @type {Array<number|string>} */
    this.zombie_discard = [];
    /** @type {Array<string>} */
    this.equipment_deck = [];
    /** @type {Array<string>} */
    this.equipment_discard = [];
    /** @type {string[]} */
    this.pimpmobile_pool = [...DEFAULT_PIMPMOBILE_POOL];

    // Entities & Spatial Graph
    /** @type {Array<object>} */
    this.survivors = [];
    /** @type {Array<object>} */
    this.zombies = [];
    /** @type {Array<object>} */
    this.zones = [];
    /** @type {Array<object>} */
    this.edges = [];
    /** @type {Array<object>} */
    this.buildings = [];
    /** @type {Array<object>} */
    this.cars = [];

    // Mission & Game Over State
    this.mission = {
      mission_id: null,
      ultrared_enabled: false, // ADJ-12: defaults to false
      spawn_zones_clockwise: [],
      objectives: [],
      unlocked_door_colors: [],
      loss_condition_triggered: false,
      loss_reason: null,
      special_rules_hooks: [],
    };

    /** @type {{ outcome: 'WIN'|'LOSS', reason: string, turn_number: number } | null} */
    this.game_over = null;
  }

  /**
   * Initialize SSOT for STATE_00_SETUP according to SPEC_LOCK_V4.md
   * (p. 4, ADJ-01, ADJ-04, ADJ-05, ADJ-06, ADJ-07, ADJ-12, ADJ-19).
   *
   * @param {object} config
   * @param {Array<object>} config.survivors 2..6 survivor definitions
   * @param {Array<object>} [config.zones]
   * @param {Array<object>} [config.edges]
   * @param {Array<object>} [config.buildings]
   * @param {Array<object>} [config.cars]
   * @param {object} [config.mission]
   * @param {Array<number|string>} [config.zombie_deck]
   * @param {Array<string>} [config.equipment_deck]
   * @param {boolean} [config.deal_starting_equipment=true]
   * @param {() => number} [config.rng=Math.random]
   */
  initializeSetup(config) {
    if (!config || typeof config !== 'object') {
      throw new Error('GameState.initializeSetup: config object is required.');
    }

    if (config.first_player_index !== undefined && config.first_player_index !== 0) {
      throw new Error(
        `GameState.initializeSetup (ADJ-01): first_player_index is locked to 0, received ${config.first_player_index}.`
      );
    }

    if (!Array.isArray(config.survivors)) {
      throw new Error('GameState.initializeSetup: config.survivors must be an array.');
    }

    const count = config.survivors.length;
    if (count < SURVIVOR_COUNT_MIN || count > SURVIVOR_COUNT_MAX) {
      throw new Error(
        `GameState.initializeSetup (ADJ-01): survivor_count must be between ${SURVIVOR_COUNT_MIN} and ${SURVIVOR_COUNT_MAX}, received ${count}.`
      );
    }

    const rng = typeof config.rng === 'function' ? config.rng : Math.random;

    // Reset core scalars
    this.turn_number = 0;
    this.current_phase = PHASES.STATE_00_SETUP;
    this.first_player_index = 0;
    this.survivor_count = count;
    this.active_survivor_id = null;
    this.interrupt_stack = [];
    this.pending_input = null;
    this.team_max_danger_level = DANGER_LEVELS.BLUE;
    this.game_over = null;

    // ADJ-04: Exact physical miniature pool
    this.miniature_pool = {
      walker: MINIATURE_POOL_LIMITS.walker,
      runner: MINIATURE_POOL_LIMITS.runner,
      fatty: MINIATURE_POOL_LIMITS.fatty,
      abomination: MINIATURE_POOL_LIMITS.abomination,
    };

    // ADJ-06: Fixed 18-token noise cap
    this.noise_token_pool_max = NOISE_TOKEN_POOL_MAX;

    // Zones
    const rawZones = Array.isArray(config.zones) ? config.zones : [];
    const zoneIds = new Set();
    this.zones = rawZones.map((z) => {
      if (!z || typeof z.zone_id !== 'string' || z.zone_id.trim().length === 0) {
        throw new Error('GameState.initializeSetup: Each zone requires a non-empty string zone_id.');
      }
      if (zoneIds.has(z.zone_id)) {
        throw new Error(`GameState.initializeSetup: Duplicate zone_id "${z.zone_id}".`);
      }
      const zoneType = z.zone_type || ZONE_TYPES.STREET;
      if (!Object.values(ZONE_TYPES).includes(zoneType)) {
        throw new Error(`GameState.initializeSetup: Invalid zone_type "${zoneType}" on zone "${z.zone_id}".`);
      }
      const noiseTokens = z.noise_tokens ?? 0;
      const permNoise = z.permanent_noise_tokens ?? 0;
      const manholeCount = z.manhole_count ?? 0;
      if (!Number.isInteger(noiseTokens) || noiseTokens < 0) {
        throw new Error(`GameState.initializeSetup: Invalid noise_tokens on zone "${z.zone_id}".`);
      }
      if (!Number.isInteger(permNoise) || permNoise < 0) {
        throw new Error(`GameState.initializeSetup: Invalid permanent_noise_tokens on zone "${z.zone_id}".`);
      }
      if (!Number.isInteger(manholeCount) || manholeCount < 0) {
        throw new Error(`GameState.initializeSetup: Invalid manhole_count on zone "${z.zone_id}".`);
      }
      zoneIds.add(z.zone_id);
      return {
        zone_id: z.zone_id,
        zone_type: zoneType,
        building_id: z.building_id ?? null,
        tile_ids: Array.isArray(z.tile_ids) ? [...z.tile_ids] : [],
        manhole_count: manholeCount,
        noise_tokens: noiseTokens,
        permanent_noise_tokens: permNoise,
        virtual_noise_tokens: z.virtual_noise_tokens ?? 0,
      };
    });

    // Enforce ADJ-06 cap on initial board noise
    const initialNoise = this.getTotalNoiseTokensOnBoard();
    if (initialNoise > this.noise_token_pool_max) {
      throw new Error(
        `GameState.initializeSetup (ADJ-06): Initial board noise (${initialNoise}) exceeds noise_token_pool_max (${this.noise_token_pool_max}).`
      );
    }

    // Edges (ADJ-05: strictly N/S/E/W, no diagonals)
    const rawEdges = Array.isArray(config.edges) ? config.edges : [];
    this.edges = rawEdges.map((e, idx) => {
      if (!e || typeof e.from !== 'string' || typeof e.to !== 'string') {
        throw new Error(`GameState.initializeSetup: Edge at index ${idx} requires string "from" and "to".`);
      }
      if (!VALID_DIRECTIONS.includes(e.direction)) {
        throw new Error(
          `GameState.initializeSetup (ADJ-05): Edge ${e.from}->${e.to} has invalid direction "${String(e.direction)}". Must be N, S, E, or W.`
        );
      }
      if (zoneIds.size > 0 && (!zoneIds.has(e.from) || !zoneIds.has(e.to))) {
        throw new Error(
          `GameState.initializeSetup: Edge ${e.from}->${e.to} references an unknown zone_id.`
        );
      }
      const edgeType = e.edge_type || EDGE_TYPES.OPEN;
      if (!Object.values(EDGE_TYPES).includes(edgeType)) {
        throw new Error(`GameState.initializeSetup: Invalid edge_type "${edgeType}".`);
      }
      return {
        from: e.from,
        to: e.to,
        direction: e.direction,
        edge_type: edgeType,
        is_open: e.is_open !== undefined ? Boolean(e.is_open) : edgeType !== EDGE_TYPES.DOOR && edgeType !== EDGE_TYPES.WALL,
        color_lock: e.color_lock ?? null,
      };
    });

    // Buildings
    const rawBuildings = Array.isArray(config.buildings) ? config.buildings : [];
    const buildingIds = new Set();
    this.buildings = rawBuildings.map((b) => {
      if (!b || typeof b.building_id !== 'string' || b.building_id.trim().length === 0) {
        throw new Error('GameState.initializeSetup: Each building requires a non-empty building_id.');
      }
      if (buildingIds.has(b.building_id)) {
        throw new Error(`GameState.initializeSetup: Duplicate building_id "${b.building_id}".`);
      }
      buildingIds.add(b.building_id);
      return {
        building_id: b.building_id,
        zone_ids: Array.isArray(b.zone_ids) ? [...b.zone_ids] : [],
        is_revealed: Boolean(b.is_revealed ?? false),
      };
    });

    // Cars
    const rawCars = Array.isArray(config.cars) ? config.cars : [];
    const carIds = new Set();
    this.cars = rawCars.map((c) => {
      if (!c || typeof c.car_id !== 'string' || c.car_id.trim().length === 0) {
        throw new Error('GameState.initializeSetup: Each car requires a non-empty string car_id.');
      }
      if (carIds.has(c.car_id)) {
        throw new Error(`GameState.initializeSetup: Duplicate car_id "${c.car_id}".`);
      }
      if (zoneIds.size > 0 && !zoneIds.has(c.zone_id)) {
        throw new Error(`GameState.initializeSetup: Car "${c.car_id}" references unknown zone_id "${c.zone_id}".`);
      }
      carIds.add(c.car_id);
      const driverId = c.driver_id ?? null;
      const passengerIds = Array.isArray(c.passenger_ids) ? [...c.passenger_ids] : [];
      const occupantIds = Array.isArray(c.occupant_ids)
        ? [...c.occupant_ids]
        : [driverId, ...passengerIds].filter(Boolean);
      return {
        car_id: c.car_id,
        car_type: String(c.car_type || 'police_car').toLowerCase(),
        zone_id: c.zone_id,
        capacity: Number.isInteger(c.capacity) && c.capacity >= 1 ? c.capacity : 4,
        driver_id: driverId,
        passenger_ids: passengerIds,
        searched_pimpmobile: Boolean(c.searched_pimpmobile ?? false),
        occupant_ids: occupantIds,
      };
    });

    // Zombies (ADJ-04: every placed zombie reserves 1 miniature from the physical pool)
    const rawZombies = Array.isArray(config.zombies) ? config.zombies : [];
    const zombieIds = new Set();
    this.zombies = rawZombies.map((z, idx) => {
      if (!z || typeof z.zone_id !== 'string') {
        throw new Error(`GameState.initializeSetup: Zombie at index ${idx} requires string zone_id.`);
      }
      if (zoneIds.size > 0 && !zoneIds.has(z.zone_id)) {
        throw new Error(`GameState.initializeSetup: Zombie references unknown zone_id "${z.zone_id}".`);
      }
      const zType = String(z.type || z.zombie_type || '').toLowerCase();
      if (!Object.prototype.hasOwnProperty.call(this.miniature_pool, zType)) {
        throw new Error(`GameState.initializeSetup: Unknown zombie type "${zType}".`);
      }
      const zId = z.id ?? `zombie_${zType}_${idx + 1}`;
      if (zombieIds.has(zId)) {
        throw new Error(`GameState.initializeSetup: Duplicate zombie id "${zId}".`);
      }
      const poolTake = this.takeFromMiniaturePool(zType, 1);
      if (poolTake.shortage > 0) {
        throw new Error(
          `GameState.initializeSetup (ADJ-04): Initial zombies exceed physical miniature_pool limit for "${zType}".`
        );
      }
      zombieIds.add(zId);
      return {
        id: zId,
        type: zType,
        zone_id: z.zone_id,
      };
    });

    // Mission config
    const rawMission = config.mission && typeof config.mission === 'object' ? config.mission : {};
    this.mission = {
      mission_id: rawMission.mission_id ?? 'M00',
      ultrared_enabled: Boolean(rawMission.ultrared_enabled ?? false), // ADJ-12
      spawn_zones_clockwise: Array.isArray(rawMission.spawn_zones_clockwise)
        ? [...rawMission.spawn_zones_clockwise]
        : [],
      objectives: Array.isArray(rawMission.objectives)
        ? rawMission.objectives.map((o) => {
            if (!o || typeof o.id !== 'string' || o.id.trim().length === 0) {
              throw new Error('GameState.initializeSetup: Each mission objective requires a string id.');
            }
            return {
              id: o.id,
              zone_id: o.zone_id ?? null,
              completed: Boolean(o.completed ?? false),
              type: o.type ?? 'STANDARD',
              required_for_win: o.required_for_win !== false,
              xp_reward: Number.isInteger(o.xp_reward) ? o.xp_reward : 5,
              unlocks_door_color: o.unlocks_door_color ?? null,
            };
          })
        : [],
      unlocked_door_colors: Array.isArray(rawMission.unlocked_door_colors)
        ? [...rawMission.unlocked_door_colors]
        : [],
      loss_condition_triggered: false,
      loss_reason: null,
      special_rules_hooks: Array.isArray(rawMission.special_rules_hooks)
        ? [...rawMission.special_rules_hooks]
        : [],
    };

    // Decks & Pimpmobile Pool
    const baseZombieDeck = Array.isArray(config.zombie_deck)
      ? [...config.zombie_deck]
      : createDefaultZombieDeck();
    const baseEquipmentDeck = Array.isArray(config.equipment_deck)
      ? [...config.equipment_deck]
      : createDefaultEquipmentDeck();

    this.zombie_deck = config.shuffle_decks === false ? [...baseZombieDeck] : shuffleArray(baseZombieDeck, rng);
    this.zombie_discard = [];
    this.equipment_deck = config.shuffle_decks === false ? [...baseEquipmentDeck] : shuffleArray(baseEquipmentDeck, rng);
    this.equipment_discard = [];
    this.pimpmobile_pool = [...DEFAULT_PIMPMOBILE_POOL];

    // Survivors (Section 3 + ADJ-19 custom fields)
    const survivorIds = new Set();
    const defaultStartZone = this.zones.length > 0 ? this.zones[0].zone_id : null;
    this.survivors = config.survivors.map((s) => {
      if (!s || typeof s.id !== 'string' || s.id.trim().length === 0) {
        throw new Error('GameState.initializeSetup: Each survivor requires a non-empty string id.');
      }
      if (survivorIds.has(s.id)) {
        throw new Error(`GameState.initializeSetup: Duplicate survivor id "${s.id}".`);
      }
      survivorIds.add(s.id);

      const zoneId = s.zone_id ?? defaultStartZone;
      if (zoneId !== null && zoneIds.size > 0 && !zoneIds.has(zoneId)) {
        throw new Error(`GameState.initializeSetup: Survivor "${s.id}" references unknown zone_id "${zoneId}".`);
      }

      const rawBlue = s.skills?.blue;
      const blueList = Array.isArray(rawBlue)
        ? rawBlue.filter((sk) => typeof sk === 'string' && sk.trim().length > 0)
        : (typeof rawBlue === 'string' && rawBlue.trim().length > 0 ? [rawBlue] : []);

      const skills = s.skills && typeof s.skills === 'object'
        ? {
            blue: Array.isArray(rawBlue) ? [...rawBlue] : (rawBlue ?? ''),
            yellow: Array.isArray(s.skills.yellow) ? [...s.skills.yellow] : (s.skills.yellow ?? '+1 Action'),
            orange: Array.isArray(s.skills.orange) ? [...s.skills.orange] : ['', ''],
            red: Array.isArray(s.skills.red) ? [...s.skills.red] : ['', '', ''],
          }
        : {
            blue: '',
            yellow: '+1 Action',
            orange: ['', ''],
            red: ['', '', ''],
          };

      const unlockedSkills = Array.isArray(s.unlocked_skills)
        ? [...s.unlocked_skills]
        : [...blueList];
      const handSlots = Array.isArray(s.hand_slots)
        ? s.hand_slots.map(normalizeEquipmentCard)
        : [];
      const reserveSlots = Array.isArray(s.reserve_slots)
        ? s.reserve_slots.map(normalizeEquipmentCard)
        : [];

      if (handSlots.length > 2) {
        throw new Error(`GameState.initializeSetup: Survivor "${s.id}" exceeds 2 hand_slots.`);
      }

      const hasHoard = unlockedSkills.some((sk) => sk === 'Hoard' || sk === 'hoard');
      const reserveCap = hasHoard ? 4 : 3;
      if (reserveSlots.length > reserveCap) {
        throw new Error(`GameState.initializeSetup: Survivor "${s.id}" exceeds ${reserveCap} reserve_slots.`);
      }

      return {
        id: s.id,
        name: typeof s.name === 'string' && s.name.length > 0 ? s.name : s.id,
        is_custom: Boolean(s.is_custom ?? false),
        custom_slot_id: s.custom_slot_id ?? null,
        portrait_asset: s.portrait_asset ?? null,
        sprite_asset: s.sprite_asset ?? null,
        starting_equipment_override: Array.isArray(s.starting_equipment_override)
          ? [...s.starting_equipment_override]
          : [],
        bio_notes: typeof s.bio_notes === 'string' ? s.bio_notes : '',
        zone_id: zoneId,
        xp: 0,
        danger_level: DANGER_LEVELS.BLUE,
        ap_remaining: 3,
        free_actions: { combat: 0, move: 0, search: 0, melee: 0, ranged: 0 },
        has_activated_this_turn: false,
        searched_this_turn: false,
        hand_slots: handSlots,
        reserve_slots: reserveSlots,
        wounds_count: 0,
        is_alive: true,
        in_car_id: null,
        car_seat: null,
        skills,
        unlocked_skills: unlockedSkills,
        ninja_active: Boolean(s.ninja_active ?? false),
        tough_used_this_zombie_phase: false,
        born_leader_bonus_ap: 0,
        skill_uses_this_turn: {
          born_leader: 0,
          medic: 0,
          loud: 0,
          destiny: 0,
          hold_your_nose: 0,
          reroll: 0,
        },
      };
    });

    // Starting equipment distribution (p. 4 + ADJ-07 for 2-survivor games)
    const shouldDealStarting = config.deal_starting_equipment !== false;
    if (shouldDealStarting) {
      this._dealStartingEquipment(rng);
    }

    this.recomputeTeamMaxDangerLevel();
  }

  /**
   * Deal starting equipment per Setup Step 9 (p. 4) & ADJ-07 (2-survivor rule).
   * @param {() => number} rng
   */
  _dealStartingEquipment(rng) {
    if (this.survivor_count === 2) {
      // ADJ-07: Randomly deal 2 from {Fire Axe, Crowbar, Pistol} (no Pan);
      // shuffle the remaining 1 card into equipment_deck.
      const shuffledCore = shuffleArray([...STARTING_WEAPONS_CORE], rng);
      const dealt = shuffledCore.slice(0, 2);
      const leftover = shuffledCore[2];

      this.survivors.forEach((survivor, index) => {
        if (survivor.starting_equipment_override.length > 0) {
          for (const cardId of survivor.starting_equipment_override) {
            this._equipStartingCard(survivor, cardId);
          }
        } else if (survivor.hand_slots.length === 0) {
          this._equipStartingCard(survivor, dealt[index]);
        }
      });

      this.equipment_deck.push(leftover);
      this.equipment_deck = shuffleArray(this.equipment_deck, rng);
      return;
    }

    // 3..6 survivors: {Fire Axe, Crowbar, Pistol} + (survivor_count - 3) Pan
    const pool = [...STARTING_WEAPONS_CORE];
    while (pool.length < this.survivor_count) {
      pool.push('pan');
    }
    const shuffledPool = shuffleArray(pool, rng);

    this.survivors.forEach((survivor, index) => {
      if (survivor.starting_equipment_override.length > 0) {
        for (const cardId of survivor.starting_equipment_override) {
          this._equipStartingCard(survivor, cardId);
        }
      } else if (survivor.hand_slots.length === 0) {
        this._equipStartingCard(survivor, shuffledPool[index]);
      }
    });
  }

  /**
   * Place a starting card into hand_slots (or reserve_slots if hands are full).
   * @param {object} survivor
   * @param {string|object} cardSpec
   */
  _equipStartingCard(survivor, cardSpec) {
    const card = normalizeEquipmentCard(cardSpec);
    if (survivor.hand_slots.length < 2) {
      survivor.hand_slots.push(card);
    } else if (survivor.reserve_slots.length < this.getReserveCapacity(survivor)) {
      survivor.reserve_slots.push(card);
    } else {
      throw new Error(
        `GameState: Survivor "${survivor.id}" has no free slot for starting card "${card.card_id}".`
      );
    }
  }

  /**
   * Look up a survivor by id (fail-loudly if not found).
   * @param {string} survivorId
   * @returns {object}
   */
  getSurvivor(survivorId) {
    const survivor = this.survivors.find((s) => s.id === survivorId);
    if (!survivor) {
      throw new Error(`GameState: Unknown survivor_id "${String(survivorId)}".`);
    }
    return survivor;
  }

  /**
   * Look up a zone by zone_id (fail-loudly if not found).
   * @param {string} zoneId
   * @returns {object}
   */
  getZone(zoneId) {
    const zone = this.zones.find((z) => z.zone_id === zoneId);
    if (!zone) {
      throw new Error(`GameState: Unknown zone_id "${String(zoneId)}".`);
    }
    return zone;
  }

  /**
   * Look up a building by building_id (fail-loudly if not found).
   * @param {string} buildingId
   * @returns {object}
   */
  getBuilding(buildingId) {
    const building = this.buildings.find((b) => b.building_id === buildingId);
    if (!building) {
      throw new Error(`GameState: Unknown building_id "${String(buildingId)}".`);
    }
    return building;
  }

  /**
   * Look up a car by car_id (fail-loudly if not found).
   * @param {string} carId
   * @returns {object}
   */
  getCar(carId) {
    const car = this.cars.find((c) => c.car_id === carId);
    if (!car) {
      throw new Error(`GameState: Unknown car_id "${String(carId)}".`);
    }
    return car;
  }

  /**
   * Return all cars currently located in zoneId.
   * @param {string} zoneId
   * @returns {Array<object>}
   */
  getCarsInZone(zoneId) {
    this.getZone(zoneId);
    return this.cars.filter((c) => c.zone_id === zoneId);
  }

  /**
   * Return all zombies currently in zoneId.
   * @param {string} zoneId
   * @returns {Array<object>}
   */
  getZombiesInZone(zoneId) {
    this.getZone(zoneId);
    return this.zombies.filter((z) => z.zone_id === zoneId);
  }

  /**
   * Return count of zombies currently in zoneId.
   * @param {string} zoneId
   * @returns {number}
   */
  getZombieCountInZone(zoneId) {
    return this.getZombiesInZone(zoneId).length;
  }

  /**
   * Check if a survivor has a skill (matches both snake_case IDs and display names).
   * @param {object} survivor
   * @param {string[]} aliases
   * @returns {boolean}
   */
  survivorHasSkill(survivor, aliases) {
    const normalized = new Set(
      survivor.unlocked_skills.map((s) => String(s).trim().toLowerCase())
    );
    return aliases.some((a) => normalized.has(String(a).trim().toLowerCase()));
  }

  /**
   * @returns {Array<object>}
   */
  getAliveSurvivors() {
    return this.survivors.filter((s) => s.is_alive);
  }

  /**
   * @returns {number}
   */
  getAliveSurvivorCount() {
    return this.getAliveSurvivors().length;
  }

  /**
   * Reserve capacity is 4 with Hoard skill, otherwise 3 (SPEC_LOCK_V4 Section 3).
   * @param {object} survivor
   * @returns {number}
   */
  getReserveCapacity(survivor) {
    return this.survivorHasSkill(survivor, ['hoard', 'Hoard']) ? 4 : 3;
  }

  /**
   * Base AP per turn: 3 at BLUE, 4 at YELLOW/ORANGE/RED (SPEC_LOCK_V4 Section 3).
   * @param {object} survivor
   * @returns {number}
   */
  getBaseApForSurvivor(survivor) {
    return survivor.danger_level === DANGER_LEVELS.BLUE ? 3 : 4;
  }

  /**
   * Reset all alive survivors' turn flags and AP at STATE_01_TURN_START.
   */
  resetSurvivorsForNewTurn() {
    for (const survivor of this.survivors) {
      if (!survivor.is_alive) {
        survivor.ap_remaining = 0;
        continue;
      }
      survivor.has_activated_this_turn = false;
      survivor.searched_this_turn = false;
      survivor.ap_remaining = this.getBaseApForSurvivor(survivor);
      survivor.free_actions = {
        combat: this.survivorHasSkill(survivor, ['plus_1_free_combat_action', '+1 free Combat Action']) ? 1 : 0,
        move: this.survivorHasSkill(survivor, ['plus_1_free_move_action', '+1 free Move Action']) ? 1 : 0,
        search: this.survivorHasSkill(survivor, ['plus_1_free_search_action', '+1 free Search Action']) ? 1 : 0,
        melee: 0,
        ranged: 0,
      };
      survivor.tough_used_this_zombie_phase = false;
      survivor.born_leader_bonus_ap = 0; // ADJ-16: strictly never carries over across turns
      survivor.skill_uses_this_turn = {
        born_leader: 0,
        medic: 0,
        loud: 0,
        destiny: 0,
        hold_your_nose: 0,
        reroll: 0,
      };
    }
  }

  /**
   * Check whether every alive survivor has completed activation this turn.
   * @returns {boolean}
   */
  areAllAliveSurvivorsActivated() {
    const alive = this.getAliveSurvivors();
    return alive.length > 0 && alive.every((s) => s.has_activated_this_turn === true);
  }

  /**
   * Dynamically recompute team_max_danger_level from alive survivors (p. 9, 13-14).
   * Drops immediately if the highest-level survivor dies.
   * @returns {{ previous: string, current: string, changed: boolean }}
   */
  recomputeTeamMaxDangerLevel() {
    const previous = this.team_max_danger_level;
    let highest = DANGER_LEVELS.BLUE;
    for (const survivor of this.survivors) {
      if (!survivor.is_alive) continue;
      if (DANGER_LEVEL_RANK[survivor.danger_level] > DANGER_LEVEL_RANK[highest]) {
        highest = survivor.danger_level;
      }
    }
    this.team_max_danger_level = highest;
    return {
      previous,
      current: highest,
      changed: previous !== highest,
    };
  }

  /**
   * Total physical noise tokens currently on the board (regular + permanent).
   * @returns {number}
   */
  getTotalNoiseTokensOnBoard() {
    return this.zones.reduce(
      (sum, z) => sum + z.noise_tokens + z.permanent_noise_tokens,
      0
    );
  }

  /**
   * Remaining physical noise tokens available in the 18-token pool (ADJ-06).
   * @returns {number}
   */
  getRemainingNoiseTokenPool() {
    const remaining = this.noise_token_pool_max - this.getTotalNoiseTokensOnBoard();
    if (remaining < 0) {
      throw new Error(
        `GameState (ADJ-06): Noise pool invariant violated (remaining=${remaining}).`
      );
    }
    return remaining;
  }

  /**
   * Effective noise in a zone: noise_tokens + permanent_noise_tokens + virtual_noise_tokens (Loud)
   * + non-Ninja alive_survivors (NODE_H1_04, HOOK-05).
   * @param {string} zoneId
   * @returns {number}
   */
  getZoneTotalNoise(zoneId) {
    const zone = this.getZone(zoneId);
    const aliveInZone = this.survivors.filter(
      (s) => s.is_alive && s.zone_id === zoneId && !s.ninja_active
    ).length;
    return zone.noise_tokens + zone.permanent_noise_tokens + (zone.virtual_noise_tokens || 0) + aliveInZone;
  }

  /**
   * Add non-permanent noise token(s) to a zone, strictly capped by the 18-token pool (ADJ-06).
   * @param {string} zoneId
   * @param {number} [amount=1]
   * @returns {{ zone_id: string, requested: number, added: number, remaining_pool: number }}
   */
  addNoiseToken(zoneId, amount = 1) {
    if (!Number.isInteger(amount) || amount < 1) {
      throw new Error(`GameState.addNoiseToken: amount must be a positive integer, received ${amount}.`);
    }
    const zone = this.getZone(zoneId);
    const available = this.getRemainingNoiseTokenPool();
    const added = Math.min(amount, available);
    zone.noise_tokens += added;
    return {
      zone_id: zoneId,
      requested: amount,
      added,
      remaining_pool: this.getRemainingNoiseTokenPool(),
    };
  }

  /**
   * STATE_04_END_PHASE: Clear all non-permanent noise tokens (and Loud virtual noise) and return
   * physical tokens to pool, strictly preserving permanent_noise_tokens.
   * @returns {{ cleared_count: number, remaining_pool: number }}
   */
  clearNonPermanentNoise() {
    let clearedCount = 0;
    for (const zone of this.zones) {
      clearedCount += zone.noise_tokens;
      zone.noise_tokens = 0;
      zone.virtual_noise_tokens = 0;
    }
    return {
      cleared_count: clearedCount,
      remaining_pool: this.getRemainingNoiseTokenPool(),
    };
  }

  /**
   * STATE_04_END_PHASE: Auto-reload all reload-requiring weapons across alive survivors (p. 17).
   * @returns {number} Count of weapons reloaded.
   */
  autoReloadAllWeapons() {
    let reloaded = 0;
    for (const survivor of this.survivors) {
      if (!survivor.is_alive) continue;
      for (const card of [...survivor.hand_slots, ...survivor.reserve_slots]) {
        if (card.requires_reload && !card.is_loaded) {
          card.is_loaded = true;
          reloaded += 1;
        }
      }
    }
    return reloaded;
  }

  /**
   * Reserve miniatures from the physical pool (ADJ-04).
   * Returns actual placed count and shortage (triggering INT_EXTRA_ACTIVATION in HOOK-04).
   * @param {'walker'|'runner'|'fatty'|'abomination'} zombieType
   * @param {number} count
   * @returns {{ zombie_type: string, requested: number, taken: number, shortage: number, remaining: number }}
   */
  takeFromMiniaturePool(zombieType, count = 1) {
    if (!Object.prototype.hasOwnProperty.call(this.miniature_pool, zombieType)) {
      throw new Error(`GameState: Unknown zombie miniature type "${String(zombieType)}".`);
    }
    if (!Number.isInteger(count) || count < 1) {
      throw new Error(`GameState.takeFromMiniaturePool: count must be a positive integer, received ${count}.`);
    }
    const available = this.miniature_pool[zombieType];
    const taken = Math.min(available, count);
    this.miniature_pool[zombieType] -= taken;
    return {
      zombie_type: zombieType,
      requested: count,
      taken,
      shortage: count - taken,
      remaining: this.miniature_pool[zombieType],
    };
  }

  /**
   * Return killed miniatures to the physical pool (NODE_H3_05).
   * @param {'walker'|'runner'|'fatty'|'abomination'} zombieType
   * @param {number} count
   * @returns {{ zombie_type: string, returned: number, remaining: number }}
   */
  returnToMiniaturePool(zombieType, count = 1) {
    if (!Object.prototype.hasOwnProperty.call(this.miniature_pool, zombieType)) {
      throw new Error(`GameState: Unknown zombie miniature type "${String(zombieType)}".`);
    }
    if (!Number.isInteger(count) || count < 1) {
      throw new Error(`GameState.returnToMiniaturePool: count must be a positive integer, received ${count}.`);
    }
    const limit = MINIATURE_POOL_LIMITS[zombieType];
    if (this.miniature_pool[zombieType] + count > limit) {
      throw new Error(
        `GameState: Returning ${count} ${zombieType}(s) would exceed physical limit (${limit}).`
      );
    }
    this.miniature_pool[zombieType] += count;
    return {
      zombie_type: zombieType,
      returned: count,
      remaining: this.miniature_pool[zombieType],
    };
  }

  /**
   * Produce a deep-cloned read-only snapshot for dumb UI rendering or audit assertions.
   * @returns {object}
   */
  getSnapshot() {
    return structuredClone({
      turn_number: this.turn_number,
      current_phase: this.current_phase,
      first_player_index: this.first_player_index,
      survivor_count: this.survivor_count,
      active_survivor_id: this.active_survivor_id,
      interrupt_stack: this.interrupt_stack,
      pending_input: this.pending_input,
      team_max_danger_level: this.team_max_danger_level,
      miniature_pool: this.miniature_pool,
      noise_token_pool_max: this.noise_token_pool_max,
      noise_token_pool_remaining: this.getRemainingNoiseTokenPool(),
      zombie_deck_count: this.zombie_deck.length,
      zombie_discard_count: this.zombie_discard.length,
      equipment_deck_count: this.equipment_deck.length,
      equipment_discard_count: this.equipment_discard.length,
      pimpmobile_pool: this.pimpmobile_pool,
      survivors: this.survivors,
      zombies: this.zombies,
      zones: this.zones,
      edges: this.edges,
      buildings: this.buildings,
      cars: this.cars,
      mission: this.mission,
      game_over: this.game_over,
    });
  }

  /**
   * M3: Serialize complete SSOT state into a plain JSON-safe object (schema_version '4.0').
   * @returns {object}
   */
  serialize() {
    return structuredClone({
      schema_version: '4.0',
      turn_number: this.turn_number,
      current_phase: this.current_phase,
      first_player_index: this.first_player_index,
      survivor_count: this.survivor_count,
      active_survivor_id: this.active_survivor_id,
      interrupt_stack: this.interrupt_stack,
      pending_input: this.pending_input,
      team_max_danger_level: this.team_max_danger_level,
      miniature_pool: this.miniature_pool,
      noise_token_pool_max: this.noise_token_pool_max,
      zombie_deck: this.zombie_deck,
      zombie_discard: this.zombie_discard,
      equipment_deck: this.equipment_deck,
      equipment_discard: this.equipment_discard,
      pimpmobile_pool: this.pimpmobile_pool,
      survivors: this.survivors,
      zombies: this.zombies,
      zones: this.zones,
      edges: this.edges,
      buildings: this.buildings,
      cars: this.cars,
      mission: this.mission,
      game_over: this.game_over,
    });
  }

  /**
   * M3: Validate and restore complete SSOT state from a serialized payload.
   * Fails loudly on corrupted or incompatible payloads.
   * @param {object} data
   */
  deserialize(data) {
    if (!data || typeof data !== 'object' || Array.isArray(data)) {
      throw new Error('GameState.deserialize: Save state payload must be a non-null object.');
    }
    if (data.schema_version !== '4.0') {
      throw new Error(
        `GameState.deserialize: Incompatible schema_version "${String(data.schema_version)}" (expected "4.0").`
      );
    }
    const validPhases = new Set(Object.values(PHASES));
    if (!validPhases.has(data.current_phase)) {
      throw new Error(
        `GameState.deserialize: Invalid current_phase "${String(data.current_phase)}".`
      );
    }
    if (!Number.isInteger(data.turn_number) || data.turn_number < 0) {
      throw new Error(
        `GameState.deserialize: Invalid turn_number "${String(data.turn_number)}".`
      );
    }
    const requiredArrays = [
      'interrupt_stack',
      'zombie_deck',
      'zombie_discard',
      'equipment_deck',
      'equipment_discard',
      'pimpmobile_pool',
      'survivors',
      'zombies',
      'zones',
      'edges',
      'buildings',
      'cars',
    ];
    for (const key of requiredArrays) {
      if (!Array.isArray(data[key])) {
        throw new Error(`GameState.deserialize: Required array field "${key}" is missing or invalid.`);
      }
    }
    if (!data.miniature_pool || typeof data.miniature_pool !== 'object') {
      throw new Error('GameState.deserialize: Required object field "miniature_pool" is missing.');
    }
    if (!data.mission || typeof data.mission !== 'object') {
      throw new Error('GameState.deserialize: Required object field "mission" is missing.');
    }

    const cloned = structuredClone(data);
    this.turn_number = cloned.turn_number;
    this.current_phase = cloned.current_phase;
    this.first_player_index = cloned.first_player_index ?? 0;
    this.survivor_count = cloned.survivor_count ?? cloned.survivors.length;
    this.active_survivor_id = cloned.active_survivor_id ?? null;
    this.interrupt_stack = cloned.interrupt_stack;
    this.pending_input = cloned.pending_input ?? null;
    this.team_max_danger_level = cloned.team_max_danger_level || DANGER_LEVELS.BLUE;
    this.miniature_pool = cloned.miniature_pool;
    this.noise_token_pool_max = cloned.noise_token_pool_max ?? NOISE_TOKEN_POOL_MAX;
    this.zombie_deck = cloned.zombie_deck;
    this.zombie_discard = cloned.zombie_discard;
    this.equipment_deck = cloned.equipment_deck;
    this.equipment_discard = cloned.equipment_discard;
    this.pimpmobile_pool = cloned.pimpmobile_pool;
    this.survivors = cloned.survivors;
    this.zombies = cloned.zombies;
    this.zones = cloned.zones;
    this.edges = cloned.edges;
    this.buildings = cloned.buildings;
    this.cars = cloned.cars;
    this.mission = cloned.mission;
    this.game_over = cloned.game_over ?? null;
  }
}
