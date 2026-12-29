/**
 * Zombicide V4 — HOOK-02 Players' Phase Actions, Inventory, 0-AP Crafting, Reload & Car Engine
 *
 * Strictly implements SPEC_LOCK_V4.md HOOK-02 (NODE_H2_00..NODE_H2_07)
 * and Locked Adjudications ADJ-08, ADJ-09, ADJ-17.
 * Zero DOM / browser dependencies. Fail-Loudly on every illegal action or contract violation.
 */

import { EVENTS, EventBus } from './EventBus.js';
import {
  CAR_ALLOWED_ACTIONS,
  CAR_SEATS,
  EDGE_TYPES,
  EQUIPMENT_RESHUFFLE_EXCLUDED_IDS,
  GameState,
  PHASES,
  ZONE_TYPES,
  normalizeEquipmentCard,
  shuffleArray,
} from './GameState.js';
import { NOISE_ACTION_TYPES, resolveActionNoise } from './NoiseEngine.js';
import { INTERRUPT_TYPES, StateMachine } from './StateMachine.js';
import {
  canMoveBetween,
  getEdgeBetween,
  setDoorOpen,
} from './TopologyEngine.js';

export const PLAYER_ACTIONS = Object.freeze({
  MOVE: 'MOVE',
  SEARCH: 'SEARCH',
  OPEN_DOOR: 'OPEN_DOOR',
  REORGANIZE_AND_TRADE: 'REORGANIZE_AND_TRADE',
  MELEE_COMBAT: 'MELEE_COMBAT',
  RANGED_COMBAT: 'RANGED_COMBAT',
  GET_IN: 'GET_IN',
  GET_OUT: 'GET_OUT',
  CHANGE_SEATS: 'CHANGE_SEATS',
  DRIVE_A_CAR: 'DRIVE_A_CAR',
  TAKE_OBJECTIVE: 'TAKE_OBJECTIVE',
  MAKE_NOISE: 'MAKE_NOISE',
  RELOAD: 'RELOAD',
  DO_NOTHING: 'DO_NOTHING',
});

export class ActionEngine {
  /**
   * @param {GameState} state
   * @param {StateMachine} stateMachine
   * @param {EventBus} eventBus
   * @param {object} gameData Validated gameData bundle containing `equipmentById` & `craftingRecipes`
   * @param {() => number} [rng=Math.random]
   */
  constructor(state, stateMachine, eventBus, gameData = null, rng = Math.random) {
    if (!(state instanceof GameState)) {
      throw new Error('ActionEngine: First argument must be an instance of GameState.');
    }
    if (!(stateMachine instanceof StateMachine)) {
      throw new Error('ActionEngine: Second argument must be an instance of StateMachine.');
    }
    if (!(eventBus instanceof EventBus)) {
      throw new Error('ActionEngine: Third argument must be an instance of EventBus.');
    }
    if (!gameData?.equipmentById || !gameData?.craftingRecipes) {
      throw new Error(
        'ActionEngine: Validated gameData (with equipmentById and craftingRecipes) is required (browser-safe; no filesystem fallback).'
      );
    }

    this.state = state;
    this.stateMachine = stateMachine;
    this.eventBus = eventBus;
    this.rng = typeof rng === 'function' ? rng : Math.random;

    /** @type {Map<string, object>} */
    this.equipmentById = gameData.equipmentById;
    /** @type {Array<object>} */
    this.craftingRecipes = gameData.craftingRecipes;

    /** @type {Set<string>} Tracks survivor IDs currently eligible for free post-search self-reorganize */
    this._freeSearchReorganizeEligible = new Set();

    /** @type {Map<string, string[]>} Tracks card IDs drawn in the survivor's latest search (for Destiny skill) */
    this._lastSearchDrawnCards = new Map();

    /** @type {Map<string, Array<object>>} Tracks overflow card instances from full-inventory Search awaiting 0-AP reorganize */
    this._pendingSearchOverflow = new Map();

    /** @type {((zombieType: string, reason: string) => any) | null} Hook wired by GameEngine to ZombieEngine.triggerExtraActivation */
    this._extraActivationHandler = null;
  }

  /**
   * Attach a handler invoked when Aaahh!! hits Walker miniature pool exhaustion (ADJ-04).
   * @param {(zombieType: string, reason: string) => any} handler
   */
  setExtraActivationHandler(handler) {
    if (handler !== null && typeof handler !== 'function') {
      throw new Error('ActionEngine.setExtraActivationHandler: handler must be a function or null.');
    }
    this._extraActivationHandler = handler;
  }

  /**
   * Look up equipment catalog metadata by card_id (fail loudly if unknown, except 'wounded').
   * @param {string} cardId
   * @returns {object}
   */
  getEquipmentMeta(cardId) {
    if (cardId === 'wounded') {
      return {
        id: 'wounded',
        name: 'Wounded',
        category: 'wound',
        active_in_bag: false,
        can_open_door: false,
        open_door_noisy: false,
        reload: false,
      };
    }
    const meta = this.equipmentById.get(cardId);
    if (!meta) {
      throw new Error(`ActionEngine: Unknown equipment card_id "${String(cardId)}" in catalog.`);
    }
    return meta;
  }

  /**
   * Build a full normalized card instance enriched with catalog reload/active_in_bag properties.
   * @param {string} cardId
   * @returns {object}
   */
  createCardInstance(cardId) {
    const meta = this.getEquipmentMeta(cardId);
    return normalizeEquipmentCard({
      card_id: meta.id,
      is_wound: meta.id === 'wounded',
      requires_reload: Boolean(meta.reload),
      is_loaded: true,
      active_in_bag: Boolean(meta.active_in_bag),
    });
  }

  /**
   * Enforce active survivor context, phase, interrupt/input pause state, and ADJ-09 in-car whitelist.
   * @param {string} survivorId
   * @param {string} actionType
   * @returns {object} Active survivor
   */
  _assertActionContext(survivorId, actionType) {
    if (this.state.current_phase === PHASES.STATE_99_GAME_OVER) {
      throw new Error(`ActionEngine.${actionType}: Game is over (STATE_99_GAME_OVER).`);
    }
    if (this.state.pending_input !== null) {
      throw new Error(
        `ActionEngine.${actionType}: Execution paused on PENDING_INPUT "${this.state.pending_input.prompt_type}".`
      );
    }
    if (this.state.interrupt_stack.length > 0) {
      throw new Error(
        `ActionEngine.${actionType}: Cannot execute player action while interrupt_stack is non-empty.`
      );
    }
    if (this.state.current_phase !== PHASES.STATE_02_PLAYERS_PHASE) {
      throw new Error(
        `ActionEngine.${actionType}: Only allowed during STATE_02_PLAYERS_PHASE (current=${this.state.current_phase}).`
      );
    }
    if (this.state.active_survivor_id !== survivorId) {
      throw new Error(
        `ActionEngine.${actionType}: Survivor "${survivorId}" is not the active survivor ("${String(this.state.active_survivor_id)}").`
      );
    }

    const survivor = this.state.getSurvivor(survivorId);
    if (!survivor.is_alive) {
      throw new Error(`ActionEngine.${actionType}: Survivor "${survivorId}" is dead.`);
    }

    // ADJ-09: Strict in-car action whitelist
    if (survivor.in_car_id !== null && !CAR_ALLOWED_ACTIONS.includes(actionType)) {
      throw new Error(
        `ActionEngine.${actionType} (ADJ-09): Action "${actionType}" is FORBIDDEN while inside car "${survivor.in_car_id}". Allowed in-car actions: [${CAR_ALLOWED_ACTIONS.join(', ')}].`
      );
    }

    return survivor;
  }

  /**
   * Clear pending free post-search reorganize once the survivor takes another action.
   * @param {string} survivorId
   */
  _clearFreeSearchReorganize(survivorId) {
    this._freeSearchReorganizeEligible.delete(survivorId);
    const pendingOverflow = this._pendingSearchOverflow.get(survivorId);
    if (pendingOverflow && pendingOverflow.length > 0) {
      for (const card of pendingOverflow) {
        if (
          card &&
          !card.is_wound &&
          card.card_id !== 'wounded' &&
          !EQUIPMENT_RESHUFFLE_EXCLUDED_IDS.includes(card.card_id)
        ) {
          this.state.equipment_discard.push(card.card_id);
        }
      }
    }
    this._pendingSearchOverflow.delete(survivorId);
  }

  /**
   * NODE_H2_00: Return all passive items (`active_in_bag === true`) held in hands OR reserve.
   * @param {string} survivorId
   * @returns {Array<object>}
   */
  getActivePassiveItems(survivorId) {
    const survivor = this.state.getSurvivor(survivorId);
    const allCards = [...survivor.hand_slots, ...survivor.reserve_slots];
    return allCards.filter((card) => {
      if (card.is_wound) return false;
      const meta = this.equipmentById.get(card.card_id);
      return Boolean(meta?.active_in_bag);
    });
  }

  /**
   * NODE_H2_00: Discard any non-Wounded card for 0 AP.
   * Wounded cards can NEVER be discarded or traded.
   * @param {string} survivorId
   * @param {'hand'|'reserve'} slotArea
   * @param {number} slotIndex
   */
  discardCard(survivorId, slotArea, slotIndex) {
    const survivor = this.state.getSurvivor(survivorId);
    if (!survivor.is_alive) {
      throw new Error(`ActionEngine.discardCard: Survivor "${survivorId}" is dead.`);
    }
    const slots = slotArea === 'hand' ? survivor.hand_slots : slotArea === 'reserve' ? survivor.reserve_slots : null;
    if (!slots) {
      throw new Error(`ActionEngine.discardCard: slotArea must be "hand" or "reserve", received "${String(slotArea)}".`);
    }
    if (!Number.isInteger(slotIndex) || slotIndex < 0 || slotIndex >= slots.length) {
      throw new Error(`ActionEngine.discardCard: Invalid slotIndex ${slotIndex} for ${slotArea} (length=${slots.length}).`);
    }

    const card = slots[slotIndex];
    if (card.is_wound || card.card_id === 'wounded') {
      throw new Error('ActionEngine.discardCard (NODE_H2_00): Wounded cards can NEVER be discarded.');
    }

    slots.splice(slotIndex, 1);
    if (!EQUIPMENT_RESHUFFLE_EXCLUDED_IDS.includes(card.card_id)) {
      this.state.equipment_discard.push(card.card_id);
    }

    const payload = {
      survivor_id: survivorId,
      card_id: card.card_id,
      slot_area: slotArea,
      ap_cost: 0,
    };
    this.eventBus.emit(EVENTS.ITEM_DISCARDED, payload);
    return payload;
  }

  /**
   * NODE_H2_00: 0-AP Crafting (`glass_bottle` + `gasoline` -> `molotov`, `rifle` + `scope` -> `sniper_rifle`)
   * with instant free equip to hand_slots (or reserve if hands are full and no swap requested).
   * @param {string} survivorId
   * @param {string} recipeId
   * @param {{ equipToHand?: boolean, swapOutHandIndex?: number | null }} [options]
   */
  craftItem(survivorId, recipeId, { equipToHand = true, swapOutHandIndex = null } = {}) {
    if (this.state.current_phase !== PHASES.STATE_02_PLAYERS_PHASE) {
      throw new Error(`ActionEngine.craftItem: Only allowed during STATE_02_PLAYERS_PHASE.`);
    }
    if (this.state.active_survivor_id !== survivorId) {
      throw new Error(`ActionEngine.craftItem: Survivor "${survivorId}" is not the active survivor.`);
    }
    const survivor = this.state.getSurvivor(survivorId);
    if (!survivor.is_alive) {
      throw new Error(`ActionEngine.craftItem: Survivor "${survivorId}" is dead.`);
    }

    const recipe = this.craftingRecipes.find((r) => r.id === recipeId);
    if (!recipe) {
      throw new Error(`ActionEngine.craftItem: Unknown crafting recipe "${String(recipeId)}".`);
    }

    // Locate both required input cards across hand_slots and reserve_slots
    const locateCard = (cardId, excludeRef = null) => {
      for (let i = 0; i < survivor.hand_slots.length; i++) {
        if (survivor.hand_slots[i].card_id === cardId && survivor.hand_slots[i] !== excludeRef) {
          return { area: 'hand', index: i, card: survivor.hand_slots[i] };
        }
      }
      for (let i = 0; i < survivor.reserve_slots.length; i++) {
        if (survivor.reserve_slots[i].card_id === cardId && survivor.reserve_slots[i] !== excludeRef) {
          return { area: 'reserve', index: i, card: survivor.reserve_slots[i] };
        }
      }
      return null;
    };

    const loc1 = locateCard(recipe.inputs[0]);
    const loc2 = locateCard(recipe.inputs[1], loc1?.card ?? null);
    if (!loc1 || !loc2) {
      throw new Error(
        `ActionEngine.craftItem: Survivor "${survivorId}" lacks required ingredients [${recipe.inputs.join(' + ')}] for "${recipeId}".`
      );
    }

    // Remove higher index first if both are in the same array
    const removals = [loc1, loc2].sort((a, b) => {
      if (a.area === b.area) return b.index - a.index;
      return 0;
    });
    for (const rem of removals) {
      const targetArr = rem.area === 'hand' ? survivor.hand_slots : survivor.reserve_slots;
      targetArr.splice(rem.index, 1);
      // Consumed ingredients (e.g., glass_bottle & gasoline) enter equipment_discard;
      // sniper_rifle retains its components virtually until dismantled.
      if (!recipe.dismantle_returns && !EQUIPMENT_RESHUFFLE_EXCLUDED_IDS.includes(rem.card.card_id)) {
        this.state.equipment_discard.push(rem.card.card_id);
      }
    }

    const craftedCard = this.createCardInstance(recipe.output);
    let equippedIn = 'reserve';

    if (equipToHand) {
      if (survivor.hand_slots.length < 2) {
        survivor.hand_slots.push(craftedCard);
        equippedIn = 'hand';
      } else if (swapOutHandIndex !== null) {
        if (swapOutHandIndex !== 0 && swapOutHandIndex !== 1) {
          throw new Error(`ActionEngine.craftItem: Invalid swapOutHandIndex ${swapOutHandIndex}.`);
        }
        const reserveCap = this.state.getReserveCapacity(survivor);
        if (survivor.reserve_slots.length >= reserveCap) {
          throw new Error(`ActionEngine.craftItem: Cannot swap hand card to full reserve (${reserveCap}).`);
        }
        const swapped = survivor.hand_slots.splice(swapOutHandIndex, 1)[0];
        survivor.reserve_slots.push(swapped);
        survivor.hand_slots.push(craftedCard);
        equippedIn = 'hand';
      } else {
        survivor.reserve_slots.push(craftedCard);
        equippedIn = 'reserve';
      }
    } else {
      survivor.reserve_slots.push(craftedCard);
      equippedIn = 'reserve';
    }

    // HOOK-05: "2 cocktails are better than 1" -> crafting Molotov produces a 2nd Molotov card
    const outputCards = [structuredClone(craftedCard)];
    let bonusMolotovCrafted = false;
    if (
      recipe.output === 'molotov' &&
      this.state.survivorHasSkill(survivor, ['2_cocktails_are_better_than_1', '2 cocktails are better than 1'])
    ) {
      const bonusCard = this.createCardInstance('molotov');
      const bonusPlacement = this._placeDrawnCard(survivor, bonusCard);
      outputCards.push({ ...structuredClone(bonusCard), placed_in: bonusPlacement });
      bonusMolotovCrafted = true;
      this.eventBus.emit(EVENTS.SKILL_USED, {
        skill_id: '2_cocktails_are_better_than_1',
        survivor_id: survivorId,
        bonus_card_id: 'molotov',
        placed_in: bonusPlacement,
      });
    }

    const result = {
      survivor_id: survivorId,
      recipe_id: recipe.id,
      inputs_consumed: [...recipe.inputs],
      output_card: structuredClone(craftedCard),
      output_cards: outputCards,
      bonus_molotov_crafted: bonusMolotovCrafted,
      equipped_in: equippedIn,
      ap_cost: 0,
      ap_remaining: survivor.ap_remaining,
    };

    this.eventBus.emit(EVENTS.ITEM_CRAFTED, result);
    return result;
  }

  /**
   * NODE_H2_01 & ADJ-17: MOVE action.
   * Cost = 1 AP + zombies in starting zone (unless Slippery waives extra exit AP).
   * Entering a zone with zombies immediately stops multi-zone movement unless Slippery (ADJ-17).
   * @param {string} survivorId
   * @param {string | string[]} targetZoneOrPath
   * @param {{ useFreeMove?: boolean }} [options]
   */
  move(survivorId, targetZoneOrPath, { useFreeMove = false } = {}) {
    const survivor = this._assertActionContext(survivorId, PLAYER_ACTIONS.MOVE);

    const pathZones = Array.isArray(targetZoneOrPath) ? [...targetZoneOrPath] : [targetZoneOrPath];
    if (pathZones.length === 0) {
      throw new Error('ActionEngine.move: Target zone or non-empty path is required.');
    }

    // Calculate max zones per Move action from skills
    let maxZones = this.state.survivorHasSkill(survivor, ['2_zones_per_move_action', '2 Zones per Move Action']) ? 2 : 1;
    if (this.state.survivorHasSkill(survivor, ['plus_1_zone_per_move', '+1 Zone per Move'])) {
      maxZones += 1;
    }

    if (pathZones.length > maxZones) {
      throw new Error(
        `ActionEngine.move: Survivor "${survivorId}" attempted to move ${pathZones.length} zones (max allowed per Move action: ${maxZones}).`
      );
    }

    const hasSlippery = this.state.survivorHasSkill(survivor, ['slippery', 'Slippery']);
    const startZone = survivor.zone_id;
    const zombiesInStart = this.state.getZombieCountInZone(startZone);
    const dragPenalty = hasSlippery ? 0 : zombiesInStart;

    const usingFree = Boolean(useFreeMove && survivor.free_actions.move > 0);
    const baseApCost = usingFree ? 0 : 1;
    const requiredAp = baseApCost + dragPenalty;

    if (survivor.ap_remaining < requiredAp) {
      throw new Error(
        `ActionEngine.move: Insufficient AP for "${survivorId}" to leave "${startZone}" with ${zombiesInStart} zombie(s) (required: ${requiredAp}, available: ${survivor.ap_remaining}).`
      );
    }

    // Pre-validate topology connectivity step-by-step
    let probeZone = startZone;
    for (const nextZone of pathZones) {
      if (!canMoveBetween(this.state, probeZone, nextZone)) {
        throw new Error(
          `ActionEngine.move: Illegal movement step "${probeZone}" -> "${nextZone}" (blocked by wall, closed door, or non-cardinal).`
        );
      }
      probeZone = nextZone;
    }

    // Deduct free move + AP (all validations passed)
    this._clearFreeSearchReorganize(survivorId);
    if (usingFree) {
      survivor.free_actions.move -= 1;
    }
    if (requiredAp > 0) {
      this.stateMachine.spendSurvivorAp(survivorId, requiredAp);
    }

    // Execute movement step-by-step honoring ADJ-17 forced stop on zombie zone entry
    const traversed = [];
    let stoppedByZombies = false;

    for (let i = 0; i < pathZones.length; i++) {
      const nextZone = pathZones[i];
      survivor.zone_id = nextZone;
      traversed.push(nextZone);

      const zombiesEntered = this.state.getZombieCountInZone(nextZone);
      if (zombiesEntered > 0 && !hasSlippery && i < pathZones.length - 1) {
        stoppedByZombies = true;
        break;
      }
    }

    const result = {
      survivor_id: survivorId,
      from_zone: startZone,
      to_zone: survivor.zone_id,
      path_traversed: traversed,
      zombies_in_start: zombiesInStart,
      drag_penalty: dragPenalty,
      used_free_move: usingFree,
      ap_cost: requiredAp,
      ap_remaining: survivor.ap_remaining,
      stopped_by_zombies: stoppedByZombies,
    };

    this.eventBus.emit(EVENTS.SURVIVOR_MOVED, result);
    return result;
  }

  /**
   * Draw one card ID from equipment_deck, auto-reshuffling equipment_discard when empty
   * while strictly excluding wounded, pan, molotov, evil_twins, ma_shotgun (NODE_H2_02).
   * @returns {string | null}
   */
  _drawEquipmentCardId() {
    if (this.state.equipment_deck.length === 0) {
      const reshuffleEligible = this.state.equipment_discard.filter(
        (id) => !EQUIPMENT_RESHUFFLE_EXCLUDED_IDS.includes(id)
      );
      if (reshuffleEligible.length === 0) {
        return null;
      }
      this.state.equipment_deck = shuffleArray(reshuffleEligible, this.rng);
      this.state.equipment_discard = [];
      this.eventBus.emit(EVENTS.EQUIPMENT_DECK_RESHUFFLED, {
        new_deck_size: this.state.equipment_deck.length,
        excluded_ids: [...EQUIPMENT_RESHUFFLE_EXCLUDED_IDS],
      });
    }
    return this.state.equipment_deck.shift() ?? null;
  }

  /**
   * Place a drawn card into a survivor's hand or reserve if space exists;
   * returns placement result ('hand' | 'reserve' | 'overflow').
   * @param {object} survivor
   * @param {object} cardInstance
   */
  _placeDrawnCard(survivor, cardInstance) {
    if (survivor.hand_slots.length < 2) {
      survivor.hand_slots.push(cardInstance);
      return 'hand';
    }
    if (survivor.reserve_slots.length < this.state.getReserveCapacity(survivor)) {
      survivor.reserve_slots.push(cardInstance);
      return 'reserve';
    }
    return 'overflow';
  }

  /**
   * Handle Aaahh!! card draw interrupt (INT_AAAHH_SPAWN) per NODE_H2_02 & Q19.
   * @param {object} survivor
   * @param {string} source
   */
  _triggerAaahhInterrupt(survivor, source) {
    this.state.equipment_discard.push('aaahh');
    const poolResult = this.state.takeFromMiniaturePool('walker', 1);
    let spawnedZombieId = null;

    if (poolResult.taken === 1) {
      spawnedZombieId = `walker_aaahh_${this.state.turn_number}_${this.state.zombies.length + 1}`;
      this.state.zombies.push({
        id: spawnedZombieId,
        type: 'walker',
        zone_id: survivor.zone_id,
      });
    }

    this.eventBus.emit(EVENTS.MINIATURE_POOL_UPDATED, {
      zombie_type: 'walker',
      remaining: poolResult.remaining,
      shortage: poolResult.shortage,
    });

    const frame = this.stateMachine.pushInterrupt(INTERRUPT_TYPES.INT_AAAHH_SPAWN, {
      survivor_id: survivor.id,
      zone_id: survivor.zone_id,
      source,
      spawned_zombie_id: spawnedZombieId,
      miniature_shortage: poolResult.shortage,
    });

    // Bug #7 (ADJ-04): When Walker miniature pool is exhausted on Aaahh!!, trigger INT_EXTRA_ACTIVATION
    let extraActivationResult = null;
    if (poolResult.shortage > 0) {
      if (this._extraActivationHandler) {
        extraActivationResult = this._extraActivationHandler('walker', 'AAAHH_POOL_EXHAUSTED');
      } else {
        const extraFrame = this.stateMachine.pushInterrupt(INTERRUPT_TYPES.INT_EXTRA_ACTIVATION, {
          zombie_type: 'walker',
          reason: 'AAAHH_POOL_EXHAUSTED',
          actions_count: 1,
        });
        this.eventBus.emit(EVENTS.EXTRA_ACTIVATION_TRIGGERED, {
          interrupt_id: extraFrame.id,
          zombie_type: 'walker',
          reason: 'AAAHH_POOL_EXHAUSTED',
          actions_count: 1,
        });
        extraActivationResult = {
          status: 'INTERRUPT_PUSHED',
          interrupt_id: extraFrame.id,
          zombie_type: 'walker',
          reason: 'AAAHH_POOL_EXHAUSTED',
        };
      }
    }

    return {
      interrupt_id: frame.id,
      spawned_zombie_id: spawnedZombieId,
      miniature_shortage: poolResult.shortage,
      extra_activation: extraActivationResult,
    };
  }

  /**
   * NODE_H2_02 & ADJ-08: SEARCH action (Indoor Building, Pimpmobile, or Police Car).
   * Max 1 search per survivor per turn (shared across indoor, car search, and free search!).
   * @param {string} survivorId
   * @param {{ carId?: string | null, useFreeSearch?: boolean }} [options]
   */
  search(survivorId, { carId = null, useFreeSearch = false } = {}) {
    const survivor = this._assertActionContext(survivorId, PLAYER_ACTIONS.SEARCH);

    // ADJ-08 / Q3: Strict 1 search per survivor per turn (even with +1 free Search Action!)
    if (survivor.searched_this_turn) {
      throw new Error(
        `ActionEngine.search (ADJ-08): Survivor "${survivorId}" has already searched this turn (max 1 search per turn, including car and free searches).`
      );
    }

    const zombiesInZone = this.state.getZombieCountInZone(survivor.zone_id);
    let usedHoldYourNose = false;
    if (zombiesInZone > 0) {
      const canHoldNose =
        this.state.survivorHasSkill(survivor, ['hold_your_nose', 'Hold your nose']) &&
        survivor.skill_uses_this_turn.hold_your_nose < 1;
      if (!canHoldNose) {
        throw new Error(
          `ActionEngine.search: Cannot search zone "${survivor.zone_id}" while ${zombiesInZone} zombie(s) are present.`
        );
      }
      usedHoldYourNose = true;
    }

    const zone = this.state.getZone(survivor.zone_id);
    let targetCar = null;

    if (carId !== null) {
      targetCar = this.state.getCar(carId);
      if (targetCar.zone_id !== survivor.zone_id) {
        throw new Error(
          `ActionEngine.search: Car "${carId}" is in zone "${targetCar.zone_id}", not survivor's zone "${survivor.zone_id}".`
        );
      }
      if (targetCar.car_type === 'pimpmobile' && targetCar.searched_pimpmobile) {
        throw new Error(
          `ActionEngine.search: Pimpmobile "${carId}" has already been searched (max 1x globally per car).`
        );
      }
      if (targetCar.car_type !== 'pimpmobile' && targetCar.car_type !== 'police_car') {
        throw new Error(
          `ActionEngine.search: Unsupported searchable car_type "${targetCar.car_type}".`
        );
      }
    } else if (zone.zone_type !== ZONE_TYPES.BUILDING) {
      throw new Error(
        `ActionEngine.search: Zone "${zone.zone_id}" is ${zone.zone_type}; must be a BUILDING zone or specify a searchable car.`
      );
    }

    // Pay AP or free search action (all validations passed)
    this._clearFreeSearchReorganize(survivorId);
    const usingFree = Boolean(useFreeSearch && survivor.free_actions.search > 0);
    const apCost = usingFree ? 0 : 1;
    if (usingFree) {
      survivor.free_actions.search -= 1;
    } else {
      this.stateMachine.spendSurvivorAp(survivorId, 1);
    }

    if (usedHoldYourNose) {
      survivor.skill_uses_this_turn.hold_your_nose += 1;
      this.eventBus.emit(EVENTS.SKILL_USED, {
        skill_id: 'hold_your_nose',
        survivor_id: survivorId,
        zone_id: survivor.zone_id,
      });
    }

    // Consume unique search quota immediately (ADJ-08 / Q19)
    survivor.searched_this_turn = true;

    const drawnCards = [];
    const matchingSetBonusCards = [];
    const discardedDuringSearch = [];
    const overflowCards = [];
    let aaahhInterrupt = null;
    let searchSource = 'BUILDING';

    const hasMatchingSet = this.state.survivorHasSkill(survivor, ['matching_set', 'Matching Set!']);
    const tryMatchingSetFetch = (cardId) => {
      if (!hasMatchingSet) return;
      const meta = this.getEquipmentMeta(cardId);
      if (!meta.dual) return;
      const matchIdx = this.state.equipment_deck.indexOf(cardId);
      if (matchIdx === -1) return;
      this.state.equipment_deck.splice(matchIdx, 1);
      this.state.equipment_deck = shuffleArray(this.state.equipment_deck, this.rng);
      const matchCard = this.createCardInstance(cardId);
      const matchPlaced = this._placeDrawnCard(survivor, matchCard);
      if (matchPlaced === 'overflow') {
        overflowCards.push(matchCard);
      }
      const entry = { card: structuredClone(matchCard), placed_in: matchPlaced, matching_set: true };
      drawnCards.push(entry);
      matchingSetBonusCards.push(entry);
      this.eventBus.emit(EVENTS.SKILL_USED, {
        skill_id: 'matching_set',
        survivor_id: survivorId,
        matched_card_id: cardId,
        placed_in: matchPlaced,
      });
    };

    if (targetCar && targetCar.car_type === 'pimpmobile') {
      searchSource = 'PIMPMOBILE';
      targetCar.searched_pimpmobile = true;
      if (this.state.pimpmobile_pool.length > 0) {
        const idx = Math.floor(this.rng() * this.state.pimpmobile_pool.length);
        const cardId = this.state.pimpmobile_pool.splice(idx, 1)[0];
        const card = this.createCardInstance(cardId);
        const placed = this._placeDrawnCard(survivor, card);
        if (placed === 'overflow') {
          overflowCards.push(card);
        }
        drawnCards.push({ card: structuredClone(card), placed_in: placed });
      }
    } else if (targetCar && targetCar.car_type === 'police_car') {
      searchSource = 'POLICE_CAR';
      // Police Car (Q19): Draw until a weapon is found or Aaahh!! interrupts immediately
      let safetyCap = this.state.equipment_deck.length + this.state.equipment_discard.length + 5;
      while (safetyCap > 0) {
        safetyCap -= 1;
        const cardId = this._drawEquipmentCardId();
        if (cardId === null) break;

        if (cardId === 'aaahh') {
          aaahhInterrupt = this._triggerAaahhInterrupt(survivor, 'POLICE_CAR');
          break;
        }

        const meta = this.getEquipmentMeta(cardId);
        if (meta.category === 'weapon') {
          const card = this.createCardInstance(cardId);
          const placed = this._placeDrawnCard(survivor, card);
          if (placed === 'overflow') {
            overflowCards.push(card);
          }
          drawnCards.push({ card: structuredClone(card), placed_in: placed });
          tryMatchingSetFetch(cardId);
          break;
        }

        // Non-weapon card is discarded immediately and search continues
        this.state.equipment_discard.push(cardId);
        discardedDuringSearch.push(cardId);
      }
    } else {
      // Standard indoor search; Flashlight works passively from hand OR reserve (active_in_bag)
      const hasFlashlight = this.getActivePassiveItems(survivorId).some(
        (c) => c.card_id === 'flashlight'
      );
      const drawCount = hasFlashlight ? 2 : 1;

      for (let i = 0; i < drawCount; i++) {
        const cardId = this._drawEquipmentCardId();
        if (cardId === null) break;

        if (cardId === 'aaahh') {
          aaahhInterrupt = this._triggerAaahhInterrupt(survivor, 'BUILDING');
          break;
        }

        const card = this.createCardInstance(cardId);
        const placed = this._placeDrawnCard(survivor, card);
        if (placed === 'overflow') {
          overflowCards.push(card);
        }
        drawnCards.push({ card: structuredClone(card), placed_in: placed });
        tryMatchingSetFetch(cardId);
      }
    }

    // Track drawn card IDs for Destiny skill & grant free post-search self-reorganize right
    this._lastSearchDrawnCards.set(
      survivorId,
      drawnCards.map((d) => d.card.card_id)
    );
    this._freeSearchReorganizeEligible.add(survivorId);
    if (overflowCards.length > 0) {
      this._pendingSearchOverflow.set(survivorId, structuredClone(overflowCards));
    } else {
      this._pendingSearchOverflow.delete(survivorId);
    }

    const result = {
      survivor_id: survivorId,
      zone_id: survivor.zone_id,
      source: searchSource,
      car_id: carId,
      used_free_search: usingFree,
      used_hold_your_nose: usedHoldYourNose,
      ap_cost: apCost,
      ap_remaining: survivor.ap_remaining,
      searched_this_turn: survivor.searched_this_turn,
      drawn_cards: drawnCards,
      matching_set_bonus_cards: matchingSetBonusCards,
      discarded_during_search: discardedDuringSearch,
      overflow_cards: overflowCards,
      aaahh_interrupt: aaahhInterrupt,
      free_reorganize_available: true,
    };

    this.eventBus.emit(EVENTS.SURVIVOR_SEARCHED, result);
    return result;
  }

  /**
   * HOOK-05: Destiny — Once per turn (0 AP), discard 1 Equipment card just drawn from Search
   * and draw 1 replacement card from equipment_deck.
   * @param {string} survivorId
   * @param {string} discardCardId
   */
  useDestiny(survivorId, discardCardId) {
    if (this.state.current_phase !== PHASES.STATE_02_PLAYERS_PHASE) {
      throw new Error('ActionEngine.useDestiny: Only allowed during STATE_02_PLAYERS_PHASE.');
    }
    if (this.state.active_survivor_id !== survivorId) {
      throw new Error(`ActionEngine.useDestiny: Survivor "${survivorId}" is not the active survivor.`);
    }
    const survivor = this.state.getSurvivor(survivorId);
    if (!this.state.survivorHasSkill(survivor, ['destiny', 'Destiny'])) {
      throw new Error(`ActionEngine.useDestiny: Survivor "${survivorId}" does not have Destiny.`);
    }
    if (survivor.skill_uses_this_turn.destiny >= 1) {
      throw new Error(`ActionEngine.useDestiny: Survivor "${survivorId}" has already used Destiny this turn.`);
    }
    const lastDrawn = this._lastSearchDrawnCards.get(survivorId) || [];
    if (!lastDrawn.includes(discardCardId)) {
      throw new Error(
        `ActionEngine.useDestiny: Card "${discardCardId}" was not drawn in "${survivorId}"'s latest search.`
      );
    }

    // Remove discarded card from survivor inventory
    let removed = false;
    const hIdx = survivor.hand_slots.findIndex((c) => c.card_id === discardCardId && !c.is_wound);
    if (hIdx !== -1) {
      survivor.hand_slots.splice(hIdx, 1);
      removed = true;
    } else {
      const rIdx = survivor.reserve_slots.findIndex((c) => c.card_id === discardCardId && !c.is_wound);
      if (rIdx !== -1) {
        survivor.reserve_slots.splice(rIdx, 1);
        removed = true;
      }
    }
    if (!removed) {
      throw new Error(`ActionEngine.useDestiny: Survivor "${survivorId}" no longer holds "${discardCardId}".`);
    }

    if (!EQUIPMENT_RESHUFFLE_EXCLUDED_IDS.includes(discardCardId)) {
      this.state.equipment_discard.push(discardCardId);
    }
    survivor.skill_uses_this_turn.destiny += 1;

    const replacementId = this._drawEquipmentCardId();
    let replacement = null;
    let aaahhInterrupt = null;
    if (replacementId === 'aaahh') {
      aaahhInterrupt = this._triggerAaahhInterrupt(survivor, 'DESTINY');
    } else if (replacementId !== null) {
      const card = this.createCardInstance(replacementId);
      const placedIn = this._placeDrawnCard(survivor, card);
      replacement = { card: structuredClone(card), placed_in: placedIn };
    }

    const payload = {
      skill_id: 'destiny',
      survivor_id: survivorId,
      discarded_card_id: discardCardId,
      replacement,
      aaahh_interrupt: aaahhInterrupt,
      ap_cost: 0,
    };
    this.eventBus.emit(EVENTS.SKILL_USED, payload);
    return payload;
  }

  /**
   * NODE_H2_02 / Q3: Execute the FREE (0 AP) self-reorganize granted immediately after a Search.
   * @param {string} survivorId
   * @param {{ hand_slots: Array<object>, reserve_slots: Array<object> }} layout
   */
  freeReorganizeAfterSearch(survivorId, layout) {
    if (!this._freeSearchReorganizeEligible.has(survivorId)) {
      throw new Error(
        `ActionEngine.freeReorganizeAfterSearch: Survivor "${survivorId}" has no pending free post-search reorganize.`
      );
    }
    const survivor = this._assertActionContext(survivorId, PLAYER_ACTIONS.REORGANIZE_AND_TRADE);
    this._applyValidatedInventoryLayout(survivor, layout);
    this._freeSearchReorganizeEligible.delete(survivorId);

    const result = {
      survivor_id: survivorId,
      ap_cost: 0,
      ap_remaining: survivor.ap_remaining,
      hand_slots: structuredClone(survivor.hand_slots),
      reserve_slots: structuredClone(survivor.reserve_slots),
    };
    this.eventBus.emit(EVENTS.INVENTORY_REORGANIZED, result);
    return result;
  }

  /**
   * Validate and apply a new hand/reserve layout for a survivor, guaranteeing:
   * - No Wounded card is ever discarded or removed.
   * - Only cards currently owned by the survivor are placed.
   * - Hand capacity <= 2 and reserve capacity <= getReserveCapacity(survivor).
   * - Any omitted non-wound cards go to equipment_discard (respecting exclusion list).
   * @param {object} survivor
   * @param {{ hand_slots: Array<object>, reserve_slots: Array<object> }} layout
   */
  _applyValidatedInventoryLayout(survivor, layout) {
    if (!layout || !Array.isArray(layout.hand_slots) || !Array.isArray(layout.reserve_slots)) {
      throw new Error('ActionEngine: Inventory layout must provide hand_slots and reserve_slots arrays.');
    }

    const reserveCap = this.state.getReserveCapacity(survivor);
    if (layout.hand_slots.length > 2) {
      throw new Error(`ActionEngine: Layout exceeds 2 hand_slots (received ${layout.hand_slots.length}).`);
    }
    if (layout.reserve_slots.length > reserveCap) {
      throw new Error(`ActionEngine: Layout exceeds ${reserveCap} reserve_slots (received ${layout.reserve_slots.length}).`);
    }

    const pendingOverflow = this._pendingSearchOverflow.get(survivor.id) || [];
    const ownedPool = [...survivor.hand_slots, ...survivor.reserve_slots, ...pendingOverflow];
    const remainingOwned = [...ownedPool];

    const consumeOwned = (cardRef) => {
      // Match by exact object reference first, else by card_id + is_loaded
      let idx = remainingOwned.indexOf(cardRef);
      if (idx === -1) {
        idx = remainingOwned.findIndex(
          (c) =>
            c.card_id === cardRef.card_id &&
            Boolean(c.is_wound) === Boolean(cardRef.is_wound) &&
            (cardRef.is_loaded === undefined || c.is_loaded === cardRef.is_loaded)
        );
      }
      if (idx === -1) {
        throw new Error(
          `ActionEngine: Layout references card "${cardRef?.card_id}" not owned by survivor "${survivor.id}".`
        );
      }
      return remainingOwned.splice(idx, 1)[0];
    };

    const nextHands = layout.hand_slots.map(consumeOwned);
    const nextReserves = layout.reserve_slots.map(consumeOwned);

    // Check remaining omitted cards: Wounded cards can NEVER be discarded!
    for (const omitted of remainingOwned) {
      if (omitted.is_wound || omitted.card_id === 'wounded') {
        throw new Error(
          `ActionEngine (NODE_H2_00): Wounded card cannot be discarded during inventory reorganization.`
        );
      }
      if (!EQUIPMENT_RESHUFFLE_EXCLUDED_IDS.includes(omitted.card_id)) {
        this.state.equipment_discard.push(omitted.card_id);
      }
    }

    survivor.hand_slots = nextHands;
    survivor.reserve_slots = nextReserves;
    this._pendingSearchOverflow.delete(survivor.id);
  }

  /**
   * NODE_H2_03: OPEN A DOOR action.
   * Requires an equipped melee weapon in hand_slots with `can_open_door: true`.
   * Applies independent `open_door_noisy` flag via NoiseEngine.
   * First open of an unrevealed building sets `building.is_revealed = true` and pushes `INT_BUILDING_SPAWN`.
   * @param {string} survivorId
   * @param {string} targetZoneId
   * @param {{ handSlotIndex?: number | null }} [options]
   */
  openDoor(survivorId, targetZoneId, { handSlotIndex = null } = {}) {
    const survivor = this._assertActionContext(survivorId, PLAYER_ACTIONS.OPEN_DOOR);

    const originZoneId = survivor.zone_id;
    const edge = getEdgeBetween(this.state, originZoneId, targetZoneId);
    if (!edge) {
      throw new Error(
        `ActionEngine.openDoor: Zone "${originZoneId}" is not cardinally adjacent to "${targetZoneId}".`
      );
    }
    if (edge.edge_type !== EDGE_TYPES.DOOR) {
      throw new Error(
        `ActionEngine.openDoor: Edge "${originZoneId}" -> "${targetZoneId}" is "${edge.edge_type}", not DOOR.`
      );
    }
    if (edge.is_open) {
      throw new Error(
        `ActionEngine.openDoor: Door between "${originZoneId}" and "${targetZoneId}" is already open.`
      );
    }
    // Bug #5: Enforce mission color-locked doors (e.g., M08 Blue/Green doors)
    if (
      edge.color_lock !== null &&
      !this.state.mission.unlocked_door_colors.includes(edge.color_lock)
    ) {
      throw new Error(
        `ActionEngine.openDoor: Door between "${originZoneId}" and "${targetZoneId}" is locked by color "${edge.color_lock}" (collect matching objective first).`
      );
    }

    // Locate an equipped door-opening weapon in hand_slots
    let chosenCard = null;
    let chosenMeta = null;

    if (handSlotIndex !== null) {
      if (!Number.isInteger(handSlotIndex) || handSlotIndex < 0 || handSlotIndex >= survivor.hand_slots.length) {
        throw new Error(`ActionEngine.openDoor: Invalid handSlotIndex ${handSlotIndex}.`);
      }
      const card = survivor.hand_slots[handSlotIndex];
      const meta = this.getEquipmentMeta(card.card_id);
      if (!meta.can_open_door) {
        throw new Error(
          `ActionEngine.openDoor (NODE_H2_03): Equipped weapon "${card.card_id}" cannot open doors (can_open_door=false).`
        );
      }
      chosenCard = card;
      chosenMeta = meta;
    } else {
      for (const card of survivor.hand_slots) {
        if (card.is_wound) continue;
        const meta = this.getEquipmentMeta(card.card_id);
        if (meta.can_open_door) {
          chosenCard = card;
          chosenMeta = meta;
          break;
        }
      }
    }

    if (!chosenCard || !chosenMeta) {
      throw new Error(
        `ActionEngine.openDoor (NODE_H2_03): Survivor "${survivorId}" has no equipped hand weapon with can_open_door=true.`
      );
    }

    // Spend 1 AP (all validations passed)
    this.stateMachine.spendSurvivorAp(survivorId, 1);
    this._clearFreeSearchReorganize(survivorId);

    // Open door edge in TopologyEngine
    setDoorOpen(this.state, originZoneId, targetZoneId, true, this.eventBus);

    // Resolve door-opening noise (independent from combat noise!)
    const noiseRes = resolveActionNoise(
      this.state,
      {
        survivor_id: survivorId,
        zone_id: originZoneId,
        action_type: NOISE_ACTION_TYPES.OPEN_DOOR,
        weapons: [chosenMeta],
      },
      this.eventBus
    );

    // Check building reveal & INT_BUILDING_SPAWN (only on first reveal; re-opening never re-spawns)
    const targetZone = this.state.getZone(targetZoneId);
    let buildingRevealed = null;
    let buildingSpawnInterrupt = null;

    if (targetZone.zone_type === ZONE_TYPES.BUILDING && targetZone.building_id) {
      const building = this.state.getBuilding(targetZone.building_id);
      if (!building.is_revealed) {
        building.is_revealed = true;
        buildingRevealed = building.building_id;
        const frame = this.stateMachine.pushInterrupt(INTERRUPT_TYPES.INT_BUILDING_SPAWN, {
          building_id: building.building_id,
          room_zone_ids: [...building.zone_ids],
          opened_by: survivorId,
          door_from: originZoneId,
          door_to: targetZoneId,
        });
        buildingSpawnInterrupt = frame.id;
      }
    }

    const result = {
      survivor_id: survivorId,
      from_zone: originZoneId,
      to_zone: targetZoneId,
      weapon_id: chosenCard.card_id,
      open_door_noisy: Boolean(chosenMeta.open_door_noisy),
      noise_added: noiseRes.added,
      building_revealed: buildingRevealed,
      interrupt_pushed: buildingSpawnInterrupt,
      ap_cost: 1,
      ap_remaining: survivor.ap_remaining,
    };

    this.eventBus.emit(EVENTS.DOOR_OPENED, result);
    return result;
  }

  /**
   * NODE_H2_04 & Q10: REORGANIZE & TRADE action (1 AP).
   * Allows self-reorganize + arbitrary non-Wounded card trade with max 1 alive same-zone teammate,
   * granting the trade partner a free reorganize. Unloaded weapons strictly retain `is_loaded = false`.
   * @param {string} survivorId
   * @param {object} [options]
   * @param {string | null} [options.partnerId=null]
   * @param {Array<{ slotArea: 'hand'|'reserve', slotIndex: number }>} [options.giveToPartner=[]]
   * @param {Array<{ slotArea: 'hand'|'reserve', slotIndex: number }>} [options.takeFromPartner=[]]
   * @param {{ hand_slots: Array<object>, reserve_slots: Array<object> } | null} [options.selfLayout=null]
   * @param {{ hand_slots: Array<object>, reserve_slots: Array<object> } | null} [options.partnerLayout=null]
   */
  reorganizeAndTrade(
    survivorId,
    {
      partnerId = null,
      giveToPartner = [],
      takeFromPartner = [],
      selfLayout = null,
      partnerLayout = null,
    } = {}
  ) {
    const survivor = this._assertActionContext(survivorId, PLAYER_ACTIONS.REORGANIZE_AND_TRADE);

    let partner = null;
    if (partnerId !== null) {
      if (partnerId === survivorId) {
        throw new Error('ActionEngine.reorganizeAndTrade: Cannot trade with self.');
      }
      partner = this.state.getSurvivor(partnerId);
      if (!partner.is_alive) {
        throw new Error(`ActionEngine.reorganizeAndTrade: Trade partner "${partnerId}" is dead.`);
      }
      if (partner.zone_id !== survivor.zone_id) {
        throw new Error(
          `ActionEngine.reorganizeAndTrade: Trade partner "${partnerId}" is in zone "${partner.zone_id}", not "${survivor.zone_id}".`
        );
      }
      if (partner.in_car_id !== null) {
        throw new Error(
          `ActionEngine.reorganizeAndTrade (ADJ-09): Trade partner "${partnerId}" is inside car "${partner.in_car_id}".`
        );
      }
    } else if (giveToPartner.length > 0 || takeFromPartner.length > 0) {
      throw new Error('ActionEngine.reorganizeAndTrade: partnerId is required to exchange cards.');
    }

    // Validate all cards selected for trade BEFORE spending AP
    const resolveSelection = (owner, selections) => {
      const picked = [];
      const seenKeys = new Set();
      for (const sel of selections) {
        const key = `${sel.slotArea}:${sel.slotIndex}`;
        if (seenKeys.has(key)) {
          throw new Error(`ActionEngine.reorganizeAndTrade: Duplicate trade slot selection "${key}".`);
        }
        seenKeys.add(key);
        const arr = sel.slotArea === 'hand' ? owner.hand_slots : sel.slotArea === 'reserve' ? owner.reserve_slots : null;
        if (!arr || !Number.isInteger(sel.slotIndex) || sel.slotIndex < 0 || sel.slotIndex >= arr.length) {
          throw new Error(`ActionEngine.reorganizeAndTrade: Invalid slot selection "${key}" for "${owner.id}".`);
        }
        const card = arr[sel.slotIndex];
        if (card.is_wound || card.card_id === 'wounded') {
          throw new Error('ActionEngine.reorganizeAndTrade (NODE_H2_04): Wounded cards can NEVER be traded.');
        }
        picked.push({ ...sel, card });
      }
      return picked;
    };

    const toGive = partner ? resolveSelection(survivor, giveToPartner) : [];
    const toTake = partner ? resolveSelection(partner, takeFromPartner) : [];

    // Spend 1 AP (all validations passed)
    this.stateMachine.spendSurvivorAp(survivorId, 1);
    this._clearFreeSearchReorganize(survivorId);

    // Execute bilateral transfer preserving exact card instances (including is_loaded === false!)
    const removeSelected = (owner, picked) => {
      const sorted = [...picked].sort((a, b) => (a.slotArea === b.slotArea ? b.slotIndex - a.slotIndex : 0));
      const removed = [];
      for (const item of sorted) {
        const arr = item.slotArea === 'hand' ? owner.hand_slots : owner.reserve_slots;
        removed.push(arr.splice(item.slotIndex, 1)[0]);
      }
      return removed.reverse();
    };

    const givenCards = partner ? removeSelected(survivor, toGive) : [];
    const takenCards = partner ? removeSelected(partner, toTake) : [];

    const appendReceived = (owner, cards) => {
      for (const card of cards) {
        if (owner.hand_slots.length < 2) {
          owner.hand_slots.push(card);
        } else {
          owner.reserve_slots.push(card);
        }
      }
    };

    if (partner) {
      appendReceived(partner, givenCards);
      appendReceived(survivor, takenCards);
    }

    if (selfLayout) {
      this._applyValidatedInventoryLayout(survivor, selfLayout);
    } else if (survivor.reserve_slots.length > this.state.getReserveCapacity(survivor)) {
      throw new Error(
        `ActionEngine.reorganizeAndTrade: Survivor "${survivorId}" exceeds reserve capacity after trade without providing selfLayout.`
      );
    }

    if (partner) {
      if (partnerLayout) {
        this._applyValidatedInventoryLayout(partner, partnerLayout);
      } else if (partner.reserve_slots.length > this.state.getReserveCapacity(partner)) {
        throw new Error(
          `ActionEngine.reorganizeAndTrade: Partner "${partnerId}" exceeds reserve capacity after trade without providing partnerLayout.`
        );
      }
    }

    const result = {
      survivor_id: survivorId,
      partner_id: partnerId,
      ap_cost: 1,
      ap_remaining: survivor.ap_remaining,
      given_cards: givenCards.map((c) => structuredClone(c)),
      taken_cards: takenCards.map((c) => structuredClone(c)),
    };

    this.eventBus.emit(EVENTS.INVENTORY_REORGANIZED, {
      survivor_id: survivorId,
      ap_cost: 1,
      ap_remaining: survivor.ap_remaining,
    });
    if (partner) {
      this.eventBus.emit(EVENTS.ITEMS_TRADED, result);
    }

    return result;
  }

  /**
   * NODE_H2_06: GET_IN car action (1 AP, requires 0 zombies in zone + empty seat).
   * @param {string} survivorId
   * @param {string} carId
   * @param {{ seat?: 'DRIVER'|'PASSENGER'|null }} [options]
   */
  getInCar(survivorId, carId, { seat = null } = {}) {
    const survivor = this._assertActionContext(survivorId, PLAYER_ACTIONS.GET_IN);

    const car = this.state.getCar(carId);
    if (car.zone_id !== survivor.zone_id) {
      throw new Error(
        `ActionEngine.getInCar: Car "${carId}" is in "${car.zone_id}", not survivor's zone "${survivor.zone_id}".`
      );
    }
    const zombiesInZone = this.state.getZombieCountInZone(survivor.zone_id);
    if (zombiesInZone > 0) {
      throw new Error(
        `ActionEngine.getInCar (NODE_H2_06): Cannot enter car while ${zombiesInZone} zombie(s) are in zone "${survivor.zone_id}".`
      );
    }
    if (car.occupant_ids.length >= car.capacity) {
      throw new Error(`ActionEngine.getInCar: Car "${carId}" is full (${car.occupant_ids.length}/${car.capacity}).`);
    }

    let chosenSeat = seat;
    if (chosenSeat === null) {
      chosenSeat = car.driver_id === null ? CAR_SEATS.DRIVER : CAR_SEATS.PASSENGER;
    }
    if (chosenSeat !== CAR_SEATS.DRIVER && chosenSeat !== CAR_SEATS.PASSENGER) {
      throw new Error(`ActionEngine.getInCar: Invalid seat "${String(chosenSeat)}".`);
    }
    if (chosenSeat === CAR_SEATS.DRIVER && car.driver_id !== null) {
      throw new Error(`ActionEngine.getInCar: Driver seat of car "${carId}" is already occupied by "${car.driver_id}".`);
    }

    this.stateMachine.spendSurvivorAp(survivorId, 1);
    this._clearFreeSearchReorganize(survivorId);

    survivor.in_car_id = car.car_id;
    survivor.car_seat = chosenSeat;
    if (chosenSeat === CAR_SEATS.DRIVER) {
      car.driver_id = survivorId;
    } else {
      car.passenger_ids.push(survivorId);
    }
    car.occupant_ids.push(survivorId);

    const result = {
      survivor_id: survivorId,
      car_id: car.car_id,
      seat: chosenSeat,
      ap_cost: 1,
      ap_remaining: survivor.ap_remaining,
    };
    this.eventBus.emit(EVENTS.CAR_ENTERED, result);
    return result;
  }

  /**
   * NODE_H2_06 & ADJ-09: GET_OUT car action (1 AP, no zombie restriction).
   * @param {string} survivorId
   */
  getOutOfCar(survivorId) {
    const survivor = this._assertActionContext(survivorId, PLAYER_ACTIONS.GET_OUT);
    if (survivor.in_car_id === null) {
      throw new Error(`ActionEngine.getOutOfCar: Survivor "${survivorId}" is not inside a car.`);
    }

    const car = this.state.getCar(survivor.in_car_id);
    this.stateMachine.spendSurvivorAp(survivorId, 1);

    const previousSeat = survivor.car_seat;
    if (car.driver_id === survivorId) {
      car.driver_id = null;
    } else {
      car.passenger_ids = car.passenger_ids.filter((id) => id !== survivorId);
    }
    car.occupant_ids = car.occupant_ids.filter((id) => id !== survivorId);
    survivor.in_car_id = null;
    survivor.car_seat = null;

    const result = {
      survivor_id: survivorId,
      car_id: car.car_id,
      previous_seat: previousSeat,
      zone_id: survivor.zone_id,
      ap_cost: 1,
      ap_remaining: survivor.ap_remaining,
    };
    this.eventBus.emit(EVENTS.CAR_EXITED, result);
    return result;
  }

  /**
   * NODE_H2_06 & ADJ-09: CHANGE_SEATS car action (1 AP).
   * Moves between DRIVER and PASSENGER (swapping with co-occupant if driver seat is taken).
   * @param {string} survivorId
   * @param {{ targetSeat?: 'DRIVER'|'PASSENGER'|null }} [options]
   */
  changeSeats(survivorId, { targetSeat = null } = {}) {
    const survivor = this._assertActionContext(survivorId, PLAYER_ACTIONS.CHANGE_SEATS);
    if (survivor.in_car_id === null) {
      throw new Error(`ActionEngine.changeSeats: Survivor "${survivorId}" is not inside a car.`);
    }

    const car = this.state.getCar(survivor.in_car_id);
    const currentSeat = survivor.car_seat;
    const nextSeat =
      targetSeat ?? (currentSeat === CAR_SEATS.DRIVER ? CAR_SEATS.PASSENGER : CAR_SEATS.DRIVER);

    if (nextSeat !== CAR_SEATS.DRIVER && nextSeat !== CAR_SEATS.PASSENGER) {
      throw new Error(`ActionEngine.changeSeats: Invalid targetSeat "${String(nextSeat)}".`);
    }
    if (nextSeat === currentSeat) {
      throw new Error(`ActionEngine.changeSeats: Survivor "${survivorId}" is already in seat "${currentSeat}".`);
    }

    this.stateMachine.spendSurvivorAp(survivorId, 1);

    let swappedWith = null;
    if (nextSeat === CAR_SEATS.DRIVER) {
      if (car.driver_id !== null) {
        const previousDriver = this.state.getSurvivor(car.driver_id);
        previousDriver.car_seat = CAR_SEATS.PASSENGER;
        car.passenger_ids.push(previousDriver.id);
        swappedWith = previousDriver.id;
      }
      car.passenger_ids = car.passenger_ids.filter((id) => id !== survivorId);
      car.driver_id = survivorId;
      survivor.car_seat = CAR_SEATS.DRIVER;
    } else {
      car.driver_id = null;
      car.passenger_ids.push(survivorId);
      survivor.car_seat = CAR_SEATS.PASSENGER;
    }

    const result = {
      survivor_id: survivorId,
      car_id: car.car_id,
      previous_seat: currentSeat,
      new_seat: nextSeat,
      swapped_with: swappedWith,
      ap_cost: 1,
      ap_remaining: survivor.ap_remaining,
    };
    this.eventBus.emit(EVENTS.CAR_SEAT_CHANGED, result);
    return result;
  }

  /**
   * NODE_H2_06 & ADJ-09: DRIVE_A_CAR action (1 AP, 1-2 street zones, NO zombie drag penalty).
   * Emits step-by-step `action:car_zone_entered` for origin -> step1 -> step2 (for HOOK-03 Car Attack).
   * @param {string} survivorId
   * @param {string[]} pathZoneIds 1 or 2 adjacent STREET zones
   */
  driveCar(survivorId, pathZoneIds) {
    const survivor = this._assertActionContext(survivorId, PLAYER_ACTIONS.DRIVE_A_CAR);
    if (survivor.in_car_id === null || survivor.car_seat !== CAR_SEATS.DRIVER) {
      throw new Error(
        `ActionEngine.driveCar: Survivor "${survivorId}" must be in the DRIVER seat of a car.`
      );
    }
    if (!Array.isArray(pathZoneIds) || pathZoneIds.length < 1 || pathZoneIds.length > 2) {
      throw new Error(
        `ActionEngine.driveCar (NODE_H2_06): pathZoneIds must contain 1 or 2 street zones.`
      );
    }

    const car = this.state.getCar(survivor.in_car_id);
    const originZoneId = car.zone_id;

    // Validate every target zone is STREET and cardinally open from the previous zone
    let probe = originZoneId;
    for (const nextZoneId of pathZoneIds) {
      const nextZone = this.state.getZone(nextZoneId);
      if (nextZone.zone_type !== ZONE_TYPES.STREET) {
        throw new Error(
          `ActionEngine.driveCar: Cars may only drive on STREET zones ("${nextZoneId}" is ${nextZone.zone_type}).`
        );
      }
      if (!canMoveBetween(this.state, probe, nextZoneId)) {
        throw new Error(
          `ActionEngine.driveCar: No open street passage from "${probe}" to "${nextZoneId}".`
        );
      }
      probe = nextZoneId;
    }

    // Flat 1 AP regardless of zombies in starting zone (no drag penalty, Q14)
    this.stateMachine.spendSurvivorAp(survivorId, 1);

    const zonesVisitedStepByStep = [originZoneId, ...pathZoneIds];

    // Step 0: Starting zone Car Attack hook (ADJ-09: origin -> step 1 -> step 2)
    this.eventBus.emit(EVENTS.CAR_ZONE_ENTERED, {
      car_id: car.car_id,
      driver_id: survivorId,
      occupant_ids: [...car.occupant_ids],
      zone_id: originZoneId,
      step_index: 0,
      is_origin_zone: true,
    });

    for (let i = 0; i < pathZoneIds.length; i++) {
      const targetZoneId = pathZoneIds[i];
      car.zone_id = targetZoneId;
      for (const occupantId of car.occupant_ids) {
        this.state.getSurvivor(occupantId).zone_id = targetZoneId;
      }

      this.eventBus.emit(EVENTS.CAR_ZONE_ENTERED, {
        car_id: car.car_id,
        driver_id: survivorId,
        occupant_ids: [...car.occupant_ids],
        zone_id: targetZoneId,
        step_index: i + 1,
        is_origin_zone: false,
      });
    }

    const result = {
      survivor_id: survivorId,
      car_id: car.car_id,
      from_zone: originZoneId,
      to_zone: car.zone_id,
      zones_step_by_step: zonesVisitedStepByStep,
      occupant_ids: [...car.occupant_ids],
      ap_cost: 1,
      ap_remaining: survivor.ap_remaining,
    };

    this.eventBus.emit(EVENTS.CAR_DRIVEN, result);
    return result;
  }

  /**
   * NODE_H2_07: TAKE_OBJECTIVE action (1 AP, defaults XP to obj.xp_reward ?? 5, unlocks door colors, runs CHECK_WIN_LOSS).
   * @param {string} survivorId
   * @param {string} objectiveId
   * @param {{ xpReward?: number | null }} [options]
   */
  takeObjective(survivorId, objectiveId, { xpReward = null } = {}) {
    const survivor = this._assertActionContext(survivorId, PLAYER_ACTIONS.TAKE_OBJECTIVE);

    const obj = this.state.mission.objectives.find((o) => o.id === objectiveId);
    if (!obj) {
      throw new Error(`ActionEngine.takeObjective: Unknown objective "${String(objectiveId)}".`);
    }
    if (obj.completed) {
      throw new Error(`ActionEngine.takeObjective: Objective "${objectiveId}" is already completed.`);
    }
    if (obj.zone_id !== null && obj.zone_id !== survivor.zone_id) {
      throw new Error(
        `ActionEngine.takeObjective: Objective "${objectiveId}" is in zone "${obj.zone_id}", not "${survivor.zone_id}".`
      );
    }

    const resolvedXp = xpReward !== null ? xpReward : (obj.xp_reward ?? 5);

    this.stateMachine.spendSurvivorAp(survivorId, 1);
    this._clearFreeSearchReorganize(survivorId);
    if (resolvedXp > 0) {
      this.stateMachine.grantXp(survivorId, resolvedXp);
    }

    // Bug #5: Unlock matching color-locked doors when collecting colored key objectives
    let unlockedDoorColor = null;
    if (obj.unlocks_door_color) {
      if (!this.state.mission.unlocked_door_colors.includes(obj.unlocks_door_color)) {
        this.state.mission.unlocked_door_colors.push(obj.unlocks_door_color);
      }
      unlockedDoorColor = obj.unlocks_door_color;
    }

    const gameOver = this.stateMachine.completeObjective(objectiveId);

    return {
      survivor_id: survivorId,
      objective_id: objectiveId,
      xp_gained: resolvedXp,
      unlocked_door_color: unlockedDoorColor,
      ap_cost: 1,
      ap_remaining: survivor.ap_remaining,
      game_over: gameOver,
    };
  }

  /**
   * NODE_H2_07: MAKE_NOISE action (1 AP, +1 noise token in survivor's zone subject to ADJ-06 18-cap).
   * @param {string} survivorId
   */
  makeNoise(survivorId) {
    const survivor = this._assertActionContext(survivorId, PLAYER_ACTIONS.MAKE_NOISE);

    this.stateMachine.spendSurvivorAp(survivorId, 1);
    this._clearFreeSearchReorganize(survivorId);
    const noiseRes = resolveActionNoise(
      this.state,
      {
        survivor_id: survivorId,
        zone_id: survivor.zone_id,
        action_type: NOISE_ACTION_TYPES.MAKE_NOISE,
      },
      this.eventBus
    );

    const result = {
      survivor_id: survivorId,
      zone_id: survivor.zone_id,
      noise_added: noiseRes.added,
      remaining_pool: noiseRes.remaining_pool,
      ap_cost: 1,
      ap_remaining: survivor.ap_remaining,
    };
    this.eventBus.emit(EVENTS.NOISE_MADE, result);
    return result;
  }

  /**
   * NODE_H2_07: RELOAD action (1 AP).
   * Dual-wielding two identical reloadable weapons (e.g. dual sawed_off_shotgun) reloads BOTH for 1 AP.
   * @param {string} survivorId
   * @param {number | null} [handSlotIndex=null]
   */
  reload(survivorId, handSlotIndex = null) {
    const survivor = this._assertActionContext(survivorId, PLAYER_ACTIONS.RELOAD);

    let targetCard = null;
    if (handSlotIndex !== null) {
      if (!Number.isInteger(handSlotIndex) || handSlotIndex < 0 || handSlotIndex >= survivor.hand_slots.length) {
        throw new Error(`ActionEngine.reload: Invalid handSlotIndex ${handSlotIndex}.`);
      }
      targetCard = survivor.hand_slots[handSlotIndex];
      if (!targetCard.requires_reload) {
        throw new Error(`ActionEngine.reload: Weapon "${targetCard.card_id}" does not require reload.`);
      }
      if (targetCard.is_loaded) {
        throw new Error(`ActionEngine.reload: Weapon "${targetCard.card_id}" is already loaded.`);
      }
    } else {
      targetCard = survivor.hand_slots.find((c) => c.requires_reload && !c.is_loaded) ?? null;
      if (!targetCard) {
        throw new Error(`ActionEngine.reload: Survivor "${survivorId}" has no unloaded reloadable weapon in hand.`);
      }
    }

    this.stateMachine.spendSurvivorAp(survivorId, 1);
    this._clearFreeSearchReorganize(survivorId);

    // Dual-wield same-name reload rule: reload all matching identical reloadable weapons in hand_slots for 1 AP
    const reloadedIds = [];
    for (const card of survivor.hand_slots) {
      if (card.card_id === targetCard.card_id && card.requires_reload && !card.is_loaded) {
        card.is_loaded = true;
        reloadedIds.push(card.card_id);
      }
    }

    const result = {
      survivor_id: survivorId,
      reloaded_weapons: reloadedIds,
      ap_cost: 1,
      ap_remaining: survivor.ap_remaining,
    };
    this.eventBus.emit(EVENTS.WEAPON_RELOADED, result);
    return result;
  }

  /**
   * NODE_H2_07: DO_NOTHING action (forfeits all remaining AP and ends active survivor's activation).
   * Allowed both on foot and inside a car (ADJ-09).
   * @param {string} survivorId
   */
  doNothing(survivorId) {
    const survivor = this._assertActionContext(survivorId, PLAYER_ACTIONS.DO_NOTHING);
    this._clearFreeSearchReorganize(survivorId);

    const forfeitedAp = survivor.ap_remaining;
    this.stateMachine.endActiveSurvivorActivation();

    return {
      survivor_id: survivorId,
      forfeited_ap: forfeitedAp,
      has_activated_this_turn: survivor.has_activated_this_turn,
      active_survivor_id: this.state.active_survivor_id,
    };
  }

  /**
   * NODE_H2_05: M1C Combat Action contract validator & delegation hook for M1D (HOOK-03).
   * Validates AP, ADJ-09 car whitelist, equipped weapon profiles, reload status, dual-wield match,
   * resolves combat noise, and emits `action:combat_declared` for HOOK-03 resolution.
   * @param {string} survivorId
   * @param {{ mode: 'melee'|'ranged', weaponSlotIndices?: number[], targetZoneId: string, useFreeCombat?: boolean }} params
   */
  declareCombat(survivorId, { mode, weaponSlotIndices = [0], targetZoneId, useFreeCombat = false }) {
    if (mode !== 'melee' && mode !== 'ranged') {
      throw new Error(`ActionEngine.declareCombat: mode must be "melee" or "ranged", received "${String(mode)}".`);
    }
    const actionType = mode === 'melee' ? PLAYER_ACTIONS.MELEE_COMBAT : PLAYER_ACTIONS.RANGED_COMBAT;
    const survivor = this._assertActionContext(survivorId, actionType);

    this.state.getZone(targetZoneId);

    if (!Array.isArray(weaponSlotIndices) || weaponSlotIndices.length < 1 || weaponSlotIndices.length > 2) {
      throw new Error('ActionEngine.declareCombat: weaponSlotIndices must have 1 or 2 hand indices.');
    }

    const weapons = [];
    const metas = [];
    for (const idx of weaponSlotIndices) {
      if (!Number.isInteger(idx) || idx < 0 || idx >= survivor.hand_slots.length) {
        throw new Error(`ActionEngine.declareCombat: Invalid hand slot index ${idx}.`);
      }
      const card = survivor.hand_slots[idx];
      const meta = this.getEquipmentMeta(card.card_id);
      const matchingProfile = Array.isArray(meta.profiles)
        ? meta.profiles.find((p) => p.mode === mode)
        : null;
      if (!matchingProfile) {
        throw new Error(
          `ActionEngine.declareCombat: Weapon "${card.card_id}" does not have a "${mode}" profile.`
        );
      }
      if (card.requires_reload && (!meta.reload_profiles || meta.reload_profiles.includes(mode)) && !card.is_loaded) {
        throw new Error(
          `ActionEngine.declareCombat (Q10): Weapon "${card.card_id}" is unloaded and must be RELOADed before firing.`
        );
      }
      weapons.push({ card, meta, profile: matchingProfile });
      metas.push({ id: meta.id, attack_noisy: Boolean(matchingProfile.noisy) });
    }

    const isDualWield = weapons.length === 2;
    if (isDualWield) {
      if (weaponSlotIndices[0] === weaponSlotIndices[1]) {
        throw new Error('ActionEngine.declareCombat: Dual-wield requires two distinct hand slots.');
      }
      if (weapons[0].card.card_id !== weapons[1].card.card_id || !weapons[0].meta.dual) {
        throw new Error(
          `ActionEngine.declareCombat: Dual-wield requires two identical weapons with dual=true (got "${weapons[0].card.card_id}" & "${weapons[1].card.card_id}").`
        );
      }
    }

    const usingFree = Boolean(useFreeCombat && survivor.free_actions.combat > 0);
    const apCost = usingFree ? 0 : 1;
    if (usingFree) {
      survivor.free_actions.combat -= 1;
    } else {
      this.stateMachine.spendSurvivorAp(survivorId, 1);
    }
    this._clearFreeSearchReorganize(survivorId);

    // Mark reload-requiring weapons unloaded after ranged attack
    for (const w of weapons) {
      if (w.card.requires_reload && (!w.meta.reload_profiles || w.meta.reload_profiles.includes(mode))) {
        w.card.is_loaded = false;
      }
    }

    const noiseRes = resolveActionNoise(
      this.state,
      {
        survivor_id: survivorId,
        zone_id: survivor.zone_id,
        action_type: NOISE_ACTION_TYPES.COMBAT,
        weapons: metas,
        is_dual_wield: isDualWield,
      },
      this.eventBus
    );

    const payload = {
      survivor_id: survivorId,
      mode,
      origin_zone_id: survivor.zone_id,
      target_zone_id: targetZoneId,
      weapon_ids: weapons.map((w) => w.card.card_id),
      is_dual_wield: isDualWield,
      noise_added: noiseRes.added,
      ap_cost: apCost,
      ap_remaining: survivor.ap_remaining,
    };

    this.eventBus.emit(EVENTS.COMBAT_DECLARED, payload);
    return payload;
  }

  /**
   * M3: Export ActionEngine runtime state (_freeSearchReorganizeEligible Set, _lastSearchDrawnCards Map, _pendingSearchOverflow Map).
   * @returns {{ free_search_reorganize_eligible: string[], last_search_drawn_cards: Array<[string, any]>, pending_search_overflow: Array<[string, Array<object>]> }}
   */
  serializeRuntime() {
    return structuredClone({
      free_search_reorganize_eligible: Array.from(this._freeSearchReorganizeEligible),
      last_search_drawn_cards: Array.from(this._lastSearchDrawnCards.entries()),
      pending_search_overflow: Array.from(this._pendingSearchOverflow.entries()),
    });
  }

  /**
   * M3: Restore ActionEngine runtime state.
   * @param {object} data
   */
  deserializeRuntime(data) {
    if (!data || typeof data !== 'object') {
      throw new Error('ActionEngine.deserializeRuntime: Invalid runtime payload.');
    }
    const eligible = Array.isArray(data.free_search_reorganize_eligible)
      ? structuredClone(data.free_search_reorganize_eligible)
      : [];
    const drawnEntries = Array.isArray(data.last_search_drawn_cards)
      ? structuredClone(data.last_search_drawn_cards)
      : [];
    const overflowEntries = Array.isArray(data.pending_search_overflow)
      ? structuredClone(data.pending_search_overflow)
      : [];
    this._freeSearchReorganizeEligible = new Set(eligible);
    this._lastSearchDrawnCards = new Map(drawnEntries);
    this._pendingSearchOverflow = new Map(overflowEntries);
  }
}
