/**
 * Zombicide V4 — HOOK-01 Noise System Engine (NODE_H1_04, ADJ-06)
 *
 * Strictly implements:
 * - Zone total noise = zone.noise_tokens + zone.permanent_noise_tokens + alive_survivors in zone.
 * - Physical 18-token hard pool cap (ADJ-06) across normal + permanent tokens;
 *   alive survivors do NOT consume the 18-token pool.
 * - Single-action max 1 noise token rule (dual-wield still produces at most 1 token).
 * - Independent weapon flags for door-opening noise vs combat noise.
 *
 * Zero DOM / browser dependencies. Fail-Loudly on invalid arguments.
 */

import { EVENTS, EventBus } from './EventBus.js';
import { GameState } from './GameState.js';

export const NOISE_ACTION_TYPES = Object.freeze({
  COMBAT: 'COMBAT',
  OPEN_DOOR: 'OPEN_DOOR',
  MAKE_NOISE: 'MAKE_NOISE',
});

/**
 * Validate GameState instance.
 * @param {GameState} state
 */
function assertGameState(state) {
  if (!(state instanceof GameState)) {
    throw new Error('NoiseEngine: First argument must be an instance of GameState.');
  }
}

/**
 * Validate optional EventBus instance.
 * @param {EventBus | null} eventBus
 */
function assertOptionalEventBus(eventBus) {
  if (eventBus !== null && !(eventBus instanceof EventBus)) {
    throw new Error('NoiseEngine: eventBus must be an EventBus instance or null.');
  }
}

/**
 * NODE_H1_04: Compute effective total noise in `zoneId`.
 * Formula: zone.noise_tokens + zone.permanent_noise_tokens + alive survivors in zoneId.
 * @param {GameState} state
 * @param {string} zoneId
 * @returns {number}
 */
export function getZoneNoise(state, zoneId) {
  assertGameState(state);
  return state.getZoneTotalNoise(zoneId);
}

/**
 * Return detailed component breakdown of noise in `zoneId`.
 * @param {GameState} state
 * @param {string} zoneId
 * @returns {{ zone_id: string, noise_tokens: number, permanent_noise_tokens: number, alive_survivors: number, total_noise: number }}
 */
export function getZoneNoiseBreakdown(state, zoneId) {
  assertGameState(state);
  const zone = state.getZone(zoneId);
  const aliveSurvivors = state.survivors.filter(
    (s) => s.is_alive && s.zone_id === zoneId && !s.ninja_active
  ).length;
  const silentNinjaSurvivors = state.survivors.filter(
    (s) => s.is_alive && s.zone_id === zoneId && Boolean(s.ninja_active)
  ).length;
  const virtualNoise = zone.virtual_noise_tokens || 0;
  return {
    zone_id: zoneId,
    noise_tokens: zone.noise_tokens,
    permanent_noise_tokens: zone.permanent_noise_tokens,
    virtual_noise_tokens: virtualNoise,
    alive_survivors: aliveSurvivors,
    silent_ninja_survivors: silentNinjaSurvivors,
    total_noise: zone.noise_tokens + zone.permanent_noise_tokens + virtualNoise + aliveSurvivors,
  };
}

/**
 * ADJ-06: Inspect physical noise token pool status across the entire map.
 * Alive survivors are NOT counted against the 18-token physical pool.
 * @param {GameState} state
 * @returns {{ pool_max: number, normal_on_board: number, permanent_on_board: number, total_physical_on_board: number, pool_remaining: number }}
 */
export function getNoisePoolStatus(state) {
  assertGameState(state);
  let normalOnBoard = 0;
  let permanentOnBoard = 0;
  for (const zone of state.zones) {
    normalOnBoard += zone.noise_tokens;
    permanentOnBoard += zone.permanent_noise_tokens;
  }
  const totalPhysical = normalOnBoard + permanentOnBoard;
  const poolRemaining = state.getRemainingNoiseTokenPool();
  return {
    pool_max: state.noise_token_pool_max,
    normal_on_board: normalOnBoard,
    permanent_on_board: permanentOnBoard,
    total_physical_on_board: totalPhysical,
    pool_remaining: poolRemaining,
  };
}

/**
 * ADJ-06: Add non-permanent noise token(s) to `zoneId`, capped strictly at 18 total physical tokens.
 * When pool_remaining is 0, adds 0 tokens (never exceeds 18) and still emits `pool:noise_updated`.
 * @param {GameState} state
 * @param {string} zoneId
 * @param {number} [count=1]
 * @param {EventBus | null} [eventBus=null]
 */
export function addNoiseToken(state, zoneId, count = 1, eventBus = null) {
  assertGameState(state);
  assertOptionalEventBus(eventBus);

  const result = state.addNoiseToken(zoneId, count);
  const poolStatus = getNoisePoolStatus(state);
  const zone = state.getZone(zoneId);

  const summary = {
    zone_id: zoneId,
    requested: result.requested,
    added: result.added,
    capped: result.added < result.requested,
    zone_noise_tokens: zone.noise_tokens,
    zone_total_noise: getZoneNoise(state, zoneId),
    total_physical_on_board: poolStatus.total_physical_on_board,
    remaining_pool: poolStatus.pool_remaining,
    pool_max: poolStatus.pool_max,
  };

  if (eventBus !== null) {
    eventBus.emit(EVENTS.NOISE_POOL_UPDATED, summary);
  }

  return summary;
}

/**
 * Extract the explicit boolean noise flag for a weapon based on action type.
 * Supports both SPEC_LOCK_V4 HOOK-06 schema (`open_door_noisy` / `attack_noisy`)
 * and explicit alias flags (`open_door_noise` / `combat_noise`).
 * Fails loudly if the required weapon noise flag is missing or non-boolean.
 * @param {object} weapon
 * @param {'COMBAT'|'OPEN_DOOR'} actionType
 * @returns {boolean}
 */
function readWeaponNoiseFlag(weapon, actionType) {
  if (!weapon || typeof weapon !== 'object') {
    throw new Error('NoiseEngine.resolveActionNoise: Each weapon must be an object.');
  }
  if (actionType === NOISE_ACTION_TYPES.OPEN_DOOR) {
    const val = weapon.open_door_noisy !== undefined ? weapon.open_door_noisy : weapon.open_door_noise;
    if (typeof val !== 'boolean') {
      throw new Error(
        `NoiseEngine.resolveActionNoise: Weapon "${weapon.id ?? weapon.card_id ?? 'unknown'}" must define boolean open_door_noisy (or open_door_noise).`
      );
    }
    return val;
  }
  if (actionType === NOISE_ACTION_TYPES.COMBAT) {
    const val = weapon.attack_noisy !== undefined ? weapon.attack_noisy : weapon.combat_noise;
    if (typeof val !== 'boolean') {
      throw new Error(
        `NoiseEngine.resolveActionNoise: Weapon "${weapon.id ?? weapon.card_id ?? 'unknown'}" must define boolean attack_noisy (or combat_noise).`
      );
    }
    return val;
  }
  throw new Error(`NoiseEngine: Unsupported weapon noise actionType "${String(actionType)}".`);
}

/**
 * NODE_H1_04: Resolve noise generated by a SINGLE player action (COMBAT, OPEN_DOOR, or MAKE_NOISE).
 *
 * Rules strictly enforced:
 * - A single action produces AT MOST 1 noise token (even when dual-wielding two noisy weapons).
 * - Door-opening noise (`open_door_noisy` / `open_door_noise`) is evaluated independently from
 *   combat noise (`attack_noisy` / `combat_noise`) — e.g., Fire Axe is noisy on open_door, silent in combat.
 * - Noise remains in the origin zone (`zone_id`) even if the survivor later moves.
 * - Subject to ADJ-06 18-token physical pool cap.
 *
 * @param {GameState} state
 * @param {object} params
 * @param {string} params.zone_id
 * @param {'COMBAT'|'OPEN_DOOR'|'MAKE_NOISE'} params.action_type
 * @param {Array<object>} [params.weapons]
 * @param {boolean} [params.is_dual_wield=false]
 * @param {EventBus | null} [eventBus=null]
 */
export function resolveActionNoise(state, params, eventBus = null) {
  assertGameState(state);
  assertOptionalEventBus(eventBus);

  if (!params || typeof params !== 'object') {
    throw new Error('NoiseEngine.resolveActionNoise: params object is required.');
  }

  const {
    zone_id: zoneId,
    action_type: actionType,
    weapons = [],
    is_dual_wield: isDualWield = false,
    survivor_id: survivorId = null,
  } = params;
  state.getZone(zoneId); // fail loudly if unknown zone

  if (!Object.values(NOISE_ACTION_TYPES).includes(actionType)) {
    throw new Error(
      `NoiseEngine.resolveActionNoise: Invalid action_type "${String(actionType)}". Must be COMBAT, OPEN_DOOR, or MAKE_NOISE.`
    );
  }

  // Ninja skill (HOOK-05, p. 19): while silent mode is active, actions produce 0 noise
  if (survivorId !== null) {
    const actor = state.getSurvivor(survivorId);
    if (actor.ninja_active === true) {
      const poolStatus = getNoisePoolStatus(state);
      return {
        zone_id: zoneId,
        action_type: actionType,
        is_dual_wield: Boolean(isDualWield),
        produces_noise: false,
        suppressed_by_ninja: true,
        added: 0,
        capped: false,
        remaining_pool: poolStatus.pool_remaining,
        zone_total_noise: getZoneNoise(state, zoneId),
      };
    }
  }

  let producesNoise = false;

  if (actionType === NOISE_ACTION_TYPES.MAKE_NOISE) {
    producesNoise = true;
  } else {
    if (!Array.isArray(weapons) || weapons.length === 0) {
      throw new Error(
        `NoiseEngine.resolveActionNoise: action_type "${actionType}" requires at least 1 weapon.`
      );
    }
    if (isDualWield && actionType !== NOISE_ACTION_TYPES.COMBAT) {
      throw new Error('NoiseEngine.resolveActionNoise: is_dual_wield is only valid for COMBAT actions.');
    }
    if (isDualWield && weapons.length !== 2) {
      throw new Error(
        `NoiseEngine.resolveActionNoise: Dual-wield COMBAT requires exactly 2 weapons, received ${weapons.length}.`
      );
    }
    producesNoise = weapons.some((w) => readWeaponNoiseFlag(w, actionType));
  }

  if (!producesNoise) {
    const poolStatus = getNoisePoolStatus(state);
    return {
      zone_id: zoneId,
      action_type: actionType,
      is_dual_wield: Boolean(isDualWield),
      produces_noise: false,
      added: 0,
      capped: false,
      remaining_pool: poolStatus.pool_remaining,
      zone_total_noise: getZoneNoise(state, zoneId),
    };
  }

  // Strictly AT MOST 1 token per single action, even when dual-wielding two noisy weapons!
  const addResult = addNoiseToken(state, zoneId, 1, eventBus);
  return {
    zone_id: zoneId,
    action_type: actionType,
    is_dual_wield: Boolean(isDualWield),
    produces_noise: true,
    added: addResult.added,
    capped: addResult.capped,
    remaining_pool: addResult.remaining_pool,
    zone_total_noise: addResult.zone_total_noise,
  };
}

/**
 * Find the loudest zone(s) across the entire board using total zone noise.
 * Used by HOOK-04 Zombie AI when no survivor is in LOS.
 * @param {GameState} state
 * @returns {{ max_noise: number, zone_ids: string[] }}
 */
export function getLoudestZones(state) {
  assertGameState(state);
  let maxNoise = -1;
  let zoneIds = [];

  for (const zone of state.zones) {
    const noise = getZoneNoise(state, zone.zone_id);
    if (noise > maxNoise) {
      maxNoise = noise;
      zoneIds = [zone.zone_id];
    } else if (noise === maxNoise) {
      zoneIds.push(zone.zone_id);
    }
  }

  return {
    max_noise: maxNoise < 0 ? 0 : maxNoise,
    zone_ids: zoneIds,
  };
}

/**
 * STATE_04_END_PHASE helper: Clear all non-permanent noise tokens and return them to pool,
 * strictly preserving permanent_noise_tokens.
 * @param {GameState} state
 * @param {EventBus | null} [eventBus=null]
 */
export function clearNonPermanentNoise(state, eventBus = null) {
  assertGameState(state);
  assertOptionalEventBus(eventBus);

  const result = state.clearNonPermanentNoise();
  if (eventBus !== null) {
    eventBus.emit(EVENTS.NOISE_CLEARED, {
      turn_number: state.turn_number,
      cleared_count: result.cleared_count,
      remaining_pool: result.remaining_pool,
    });
    eventBus.emit(EVENTS.NOISE_POOL_UPDATED, {
      remaining_pool: result.remaining_pool,
      pool_max: state.noise_token_pool_max,
    });
  }
  return result;
}

/**
 * Stateful convenience wrapper binding a GameState and optional EventBus.
 */
export class NoiseEngine {
  /**
   * @param {GameState} state
   * @param {EventBus | null} [eventBus=null]
   */
  constructor(state, eventBus = null) {
    assertGameState(state);
    assertOptionalEventBus(eventBus);
    this.state = state;
    this.eventBus = eventBus;
  }

  getZoneNoise(zoneId) {
    return getZoneNoise(this.state, zoneId);
  }

  getZoneNoiseBreakdown(zoneId) {
    return getZoneNoiseBreakdown(this.state, zoneId);
  }

  getNoisePoolStatus() {
    return getNoisePoolStatus(this.state);
  }

  addNoiseToken(zoneId, count = 1) {
    return addNoiseToken(this.state, zoneId, count, this.eventBus);
  }

  resolveActionNoise(params) {
    return resolveActionNoise(this.state, params, this.eventBus);
  }

  getLoudestZones() {
    return getLoudestZones(this.state);
  }

  clearNonPermanentNoise() {
    return clearNonPermanentNoise(this.state, this.eventBus);
  }
}
