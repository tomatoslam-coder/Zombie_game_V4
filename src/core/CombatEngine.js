/**
 * Zombicide V4 — HOOK-03 Combat System, Target Priority, Car Attack, XP & Level-Up Engine
 *
 * Strictly implements SPEC_LOCK_V4.md HOOK-03 (NODE_H3_01..NODE_H3_05)
 * and Locked Adjudications ADJ-09, ADJ-10, ADJ-11, ADJ-12.
 * Zero DOM / browser dependencies. Fail-Loudly on invalid targets, range/LOS, or illegal state.
 */

import { EVENTS, EventBus } from './EventBus.js';
import {
  CAR_ALLOWED_ACTIONS,
  DANGER_LEVELS,
  DANGER_LEVEL_RANK,
  GameState,
  PHASES,
} from './GameState.js';
import { NOISE_ACTION_TYPES, resolveActionNoise } from './NoiseEngine.js';
import {
  INTERRUPT_TYPES,
  PENDING_INPUT_TYPES,
  StateMachine,
} from './StateMachine.js';
import { getLOSDistance } from './TopologyEngine.js';

export const ZOMBIE_STATS = Object.freeze({
  walker: Object.freeze({ min_damage: 1, xp: 1 }),
  runner: Object.freeze({ min_damage: 1, xp: 1 }),
  fatty: Object.freeze({ min_damage: 2, xp: 1 }),
  abomination: Object.freeze({ min_damage: 3, xp: 5 }),
});

export const RANGED_PRIORITY_TIERS = Object.freeze([
  'SURVIVORS',
  'WALKERS',
  'FATTIES_ABOMINATIONS',
  'RUNNERS',
]);

/**
 * Default cryptographically-agnostic standard 1..6 d6 roller.
 * @returns {number}
 */
export function defaultRollD6() {
  return Math.floor(Math.random() * 6) + 1;
}

export class CombatEngine {
  /**
   * @param {GameState} state
   * @param {StateMachine} stateMachine
   * @param {EventBus} eventBus
   * @param {object} options
   * @param {object} options.gameData Validated gameData or equipment bundle containing `equipmentById`
   * @param {() => number} [options.rollFn=defaultRollD6] Injectable d6 roller returning 1..6
   * @param {boolean} [options.autoWireCarAttack=true] Auto-subscribe to action:car_zone_entered
   */
  constructor(
    state,
    stateMachine,
    eventBus,
    { gameData = null, rollFn = defaultRollD6, autoWireCarAttack = true } = {}
  ) {
    if (!(state instanceof GameState)) {
      throw new Error('CombatEngine: First argument must be an instance of GameState.');
    }
    if (!(stateMachine instanceof StateMachine)) {
      throw new Error('CombatEngine: Second argument must be an instance of StateMachine.');
    }
    if (!(eventBus instanceof EventBus)) {
      throw new Error('CombatEngine: Third argument must be an instance of EventBus.');
    }
    if (typeof rollFn !== 'function') {
      throw new Error('CombatEngine: rollFn must be a function returning an integer 1..6.');
    }
    if (!gameData?.equipmentById) {
      throw new Error(
        'CombatEngine: Validated gameData (with equipmentById) is required (browser-safe; no filesystem fallback).'
      );
    }

    this.state = state;
    this.stateMachine = stateMachine;
    this.eventBus = eventBus;
    this.rollFn = rollFn;

    /** @type {Map<string, object>} */
    this.equipmentById = gameData.equipmentById;

    /** @type {object | null} Saved continuation when paused on ADJ-10 PENDING_INPUT */
    this._pendingTargetAllocation = null;

    /** @type {object | null} Saved continuation when paused on Plenty of Ammo / Shells COMBAT_REROLL_CHOICE */
    this._pendingRerollContext = null;

    /** @type {Array<{ survivor_id: string, tier: 'ORANGE'|'RED', choices: string[] }>} */
    this._pendingLevelUpQueue = [];

    /** @type {Array<object>} Queued step-by-step Car Attack zones awaiting resolution of prior PENDING_INPUT */
    this._pendingCarZoneQueue = [];

    /** @type {Array<object>} Recorded step-by-step Car Attack results */
    this.carAttackHistory = [];

    this._unsubscribeCarHook = null;
    if (autoWireCarAttack) {
      this._unsubscribeCarHook = this.eventBus.on(EVENTS.CAR_ZONE_ENTERED, (env) => {
        this.resolveCarAttackForZone(env.payload);
      });
    }
  }

  /**
   * Detach EventBus subscriptions (useful for cleanup).
   */
  destroy() {
    if (this._unsubscribeCarHook) {
      this._unsubscribeCarHook();
      this._unsubscribeCarHook = null;
    }
  }

  /**
   * Look up equipment metadata by card_id.
   * @param {string} cardId
   * @returns {object}
   */
  getEquipmentMeta(cardId) {
    const meta = this.equipmentById.get(cardId);
    if (!meta) {
      throw new Error(`CombatEngine: Unknown equipment card_id "${String(cardId)}".`);
    }
    return meta;
  }

  /**
   * Roll `count` d6 dice via injected `rollFn` and validate every die is an integer 1..6.
   * @param {number} count
   * @returns {number[]}
   */
  rollDice(count) {
    if (!Number.isInteger(count) || count < 0) {
      throw new Error(`CombatEngine.rollDice: count must be a non-negative integer, received ${count}.`);
    }
    const rolls = [];
    for (let i = 0; i < count; i++) {
      const value = this.rollFn();
      if (!Number.isInteger(value) || value < 1 || value > 6) {
        throw new Error(
          `CombatEngine.rollDice: rollFn returned invalid d6 value "${String(value)}". Expected integer 1..6.`
        );
      }
      rolls.push(value);
    }
    return rolls;
  }

  /**
   * Compute combat skill modifiers for an attacker and mode ('melee' | 'ranged').
   * @param {object} survivor
   * @param {'melee'|'ranged'} mode
   */
  _getCombatSkillModifiers(survivor, mode) {
    const has = (aliases) => this.state.survivorHasSkill(survivor, aliases);

    let dieBonus = 0;
    if (has(['plus_1_die_combat', '+1 die: Combat'])) dieBonus += 1;
    if (mode === 'melee' && has(['plus_1_die_melee', '+1 die: Melee'])) dieBonus += 1;
    if (mode === 'ranged' && has(['plus_1_die_ranged', '+1 die: Ranged'])) dieBonus += 1;

    let rollBonus = 0;
    if (has(['plus_1_to_dice_roll_combat', '+1 to dice roll: Combat'])) rollBonus += 1;
    if (mode === 'melee' && has(['plus_1_to_dice_roll_melee', '+1 to dice roll: Melee'])) rollBonus += 1;
    if (mode === 'ranged' && has(['plus_1_to_dice_roll_ranged', '+1 to dice roll: Ranged'])) rollBonus += 1;

    let damageBonus = 0;
    if (mode === 'melee' && has(['plus_1_damage_melee', '+1 Damage: Melee'])) damageBonus += 1;
    if (mode === 'ranged' && has(['plus_1_damage_ranged', '+1 Damage: Ranged'])) damageBonus += 1;

    const maxRangeBonus =
      mode === 'ranged' && has(['plus_1_max_range', '+1 max Range']) ? 1 : 0;

    const hasSniperSkill = has(['sniper', 'Sniper']);
    const canDualOverride =
      has(['ambidextrous', 'Ambidextrous']) ||
      (mode === 'ranged' && has(['gunslinger', 'Gunslinger'])) ||
      (mode === 'melee' && has(['swordmaster', 'Swordmaster']));

    return {
      dieBonus,
      rollBonus,
      damageBonus,
      maxRangeBonus,
      hasSniperSkill,
      canDualOverride,
    };
  }

  /**
   * Validate combat action context (active survivor, phase, no pending input/interrupts, ADJ-09 whitelist).
   * @param {string} survivorId
   * @param {'melee'|'ranged'} mode
   */
  _assertCombatContext(survivorId, mode) {
    const actionType = mode === 'melee' ? 'MELEE_COMBAT' : 'RANGED_COMBAT';
    if (this.state.current_phase === PHASES.STATE_99_GAME_OVER) {
      throw new Error(`CombatEngine.${actionType}: Game is over (STATE_99_GAME_OVER).`);
    }
    if (this.state.pending_input !== null) {
      throw new Error(
        `CombatEngine.${actionType}: Execution paused on PENDING_INPUT "${this.state.pending_input.prompt_type}".`
      );
    }
    if (this.state.interrupt_stack.length > 0) {
      throw new Error(
        `CombatEngine.${actionType}: Cannot start combat while interrupt_stack is non-empty.`
      );
    }
    if (this.state.current_phase !== PHASES.STATE_02_PLAYERS_PHASE) {
      throw new Error(
        `CombatEngine.${actionType}: Only allowed during STATE_02_PLAYERS_PHASE (current=${this.state.current_phase}).`
      );
    }
    if (this.state.active_survivor_id !== survivorId) {
      throw new Error(
        `CombatEngine.${actionType}: Survivor "${survivorId}" is not the active survivor ("${String(this.state.active_survivor_id)}").`
      );
    }
    const survivor = this.state.getSurvivor(survivorId);
    if (!survivor.is_alive) {
      throw new Error(`CombatEngine.${actionType}: Survivor "${survivorId}" is dead.`);
    }
    if (survivor.in_car_id !== null && !CAR_ALLOWED_ACTIONS.includes(actionType)) {
      throw new Error(`CombatEngine.${actionType} (ADJ-09): Action forbidden inside car.`);
    }
    return survivor;
  }

  /**
   * Validate weapon selection, dual-wield eligibility, profile match, and reload state.
   * @param {object} survivor
   * @param {'melee'|'ranged'} mode
   * @param {number[]} weaponSlotIndices
   * @param {boolean} canDualOverride
   */
  _validateWeapons(survivor, mode, weaponSlotIndices, canDualOverride) {
    if (!Array.isArray(weaponSlotIndices) || weaponSlotIndices.length < 1 || weaponSlotIndices.length > 2) {
      throw new Error('CombatEngine: weaponSlotIndices must contain 1 or 2 hand slot indices.');
    }

    const entries = [];
    for (const idx of weaponSlotIndices) {
      if (!Number.isInteger(idx) || idx < 0 || idx >= survivor.hand_slots.length) {
        throw new Error(`CombatEngine: Invalid hand slot index ${idx}.`);
      }
      const card = survivor.hand_slots[idx];
      if (card.is_wound) {
        throw new Error(`CombatEngine: Cannot attack with a Wounded card in hand slot ${idx}.`);
      }
      const meta = this.getEquipmentMeta(card.card_id);
      const profile = Array.isArray(meta.profiles)
        ? meta.profiles.find((p) => p.mode === mode)
        : null;
      if (!profile) {
        throw new Error(`CombatEngine: Weapon "${card.card_id}" does not have a "${mode}" profile.`);
      }
      if (
        card.requires_reload &&
        (!meta.reload_profiles || meta.reload_profiles.includes(mode)) &&
        !card.is_loaded
      ) {
        throw new Error(
          `CombatEngine (Q10): Weapon "${card.card_id}" is unloaded and must be RELOADed before firing.`
        );
      }
      entries.push({ slotIndex: idx, card, meta, profile });
    }

    const isDual = entries.length === 2;
    if (isDual) {
      if (weaponSlotIndices[0] === weaponSlotIndices[1]) {
        throw new Error('CombatEngine: Dual-wield requires two distinct hand slots.');
      }
      const sameWeapon = entries[0].card.card_id === entries[1].card.card_id;
      const hasDualSymbol = Boolean(entries[0].meta.dual);
      if (!canDualOverride && (!sameWeapon || !hasDualSymbol)) {
        throw new Error(
          `CombatEngine (NODE_H3_01): Dual-wield requires two identical weapons with dual=true (got "${entries[0].card.card_id}" & "${entries[1].card.card_id}").`
        );
      }
      if (canDualOverride && !sameWeapon) {
        // Ambidextrous/Gunslinger/Swordmaster treats weapons as dual-capable; verify both share stats or allow matching pair
        if (
          entries[0].profile.dice !== entries[1].profile.dice ||
          entries[0].profile.accuracy !== entries[1].profile.accuracy ||
          entries[0].profile.damage !== entries[1].profile.damage
        ) {
          throw new Error(
            'CombatEngine: Dual-wield skill override requires matching weapon combat profiles in a single roll batch.'
          );
        }
      }
    }

    return { entries, isDual };
  }

  /**
   * Kill a zombie in state.zombies, immediately returning it to state.miniature_pool
   * and emitting pool:miniature_updated + combat:zombie_killed (NODE_H3_01, NODE_H3_05).
   * @param {string} zombieId
   * @param {string} killerId
   * @param {string} cause
   * @returns {{ zombie_id: string, zombie_type: string, zone_id: string, xp: number }}
   */
  _killZombie(zombieId, killerId, cause) {
    const idx = this.state.zombies.findIndex((z) => z.id === zombieId);
    if (idx === -1) {
      throw new Error(`CombatEngine._killZombie: Zombie "${String(zombieId)}" not found on board.`);
    }
    const [zombie] = this.state.zombies.splice(idx, 1);
    const stats = ZOMBIE_STATS[zombie.type];
    if (!stats) {
      throw new Error(`CombatEngine._killZombie: Unknown zombie type "${zombie.type}".`);
    }

    const poolRes = this.state.returnToMiniaturePool(zombie.type, 1);
    this.eventBus.emit(EVENTS.MINIATURE_POOL_UPDATED, {
      zombie_type: zombie.type,
      remaining: poolRes.remaining,
      shortage: 0,
      returned: 1,
    });

    const killRecord = {
      zombie_id: zombie.id,
      zombie_type: zombie.type,
      zone_id: zombie.zone_id,
      killer_id: killerId,
      cause,
      xp: stats.xp,
    };
    this.eventBus.emit(EVENTS.ZOMBIE_KILLED, killRecord);
    return killRecord;
  }

  /**
   * Apply 1 wound to a survivor (used by Friendly Fire, Car Attack, Molotov, or external damage).
   *
   * ADJ-11:
   * - Normal wounds (friendly fire / zombie / car attack): if survivor holds `goalie_mask` in
   *   hand_slots OR reserve_slots (active_in_bag=true) and `useGoalieMask !== false`, Goalie Mask
   *   is discarded to negate 1 wound!
   * - Molotov: `allowGoalieMask` is ALWAYS forced to false — Goalie Mask CANNOT block Molotov!
   * - Friendly fire does NOT snatch/discard equipment (only zombie attacks in HOOK-04 do, ADJ-13).
   *
   * @param {string} survivorId
   * @param {{ source?: string, allowGoalieMask?: boolean, useGoalieMask?: boolean }} [options]
   */
  applyWoundToSurvivor(
    survivorId,
    { source = 'FRIENDLY_FIRE', allowGoalieMask = true, useGoalieMask = true } = {}
  ) {
    const survivor = this.state.getSurvivor(survivorId);
    if (!survivor.is_alive) {
      throw new Error(`CombatEngine.applyWoundToSurvivor: Survivor "${survivorId}" is already dead.`);
    }

    const canBlockWithMask = source !== 'MOLOTOV' && allowGoalieMask && useGoalieMask;
    if (canBlockWithMask) {
      const maskLocation = this._findCardInSurvivor(survivor, 'goalie_mask');
      if (maskLocation) {
        const arr = maskLocation.area === 'hand' ? survivor.hand_slots : survivor.reserve_slots;
        arr.splice(maskLocation.index, 1);
        this.state.equipment_discard.push('goalie_mask');
        this.eventBus.emit(EVENTS.GOALIE_MASK_USED, {
          survivor_id: survivor.id,
          negated_source: source,
          wounds_count: survivor.wounds_count,
        });
        return {
          survivor_id: survivor.id,
          source,
          negated_by_goalie_mask: true,
          wounds_count: survivor.wounds_count,
          killed: false,
        };
      }
    }

    survivor.wounds_count += 1;
    this.eventBus.emit(EVENTS.SURVIVOR_WOUNDED, {
      survivor_id: survivor.id,
      wounds_count: survivor.wounds_count,
      source,
    });

    if (survivor.wounds_count >= 2) {
      this.stateMachine.killSurvivor(survivor.id, source);
      return {
        survivor_id: survivor.id,
        source,
        negated_by_goalie_mask: false,
        wounds_count: 2,
        killed: true,
      };
    }

    return {
      survivor_id: survivor.id,
      source,
      negated_by_goalie_mask: false,
      wounds_count: survivor.wounds_count,
      killed: false,
    };
  }

  /**
   * Locate a card_id across survivor hand_slots and reserve_slots.
   * @param {object} survivor
   * @param {string} cardId
   */
  _findCardInSurvivor(survivor, cardId) {
    for (let i = 0; i < survivor.hand_slots.length; i++) {
      if (survivor.hand_slots[i].card_id === cardId) {
        return { area: 'hand', index: i, card: survivor.hand_slots[i] };
      }
    }
    for (let i = 0; i < survivor.reserve_slots.length; i++) {
      if (survivor.reserve_slots[i].card_id === cardId) {
        return { area: 'reserve', index: i, card: survivor.reserve_slots[i] };
      }
    }
    return null;
  }

  /**
   * NODE_H3_05 & ADJ-12: Award XP immediately on kill and push INT_XP_LEVEL_UP when crossing
   * 7 (YELLOW: +1 immediate AP), 19 (ORANGE: 2-choose-1 skill), or 43 (RED: 3-choose-1 skill).
   * Overflow > 43 stays RED unless mission.ultrared_enabled === true.
   *
   * @param {string} survivorId
   * @param {number} xpDelta
   * @returns {{ xp_awarded: number, previous_level: string, current_level: string, levels_crossed: string[], pending_skill_choice: object | null }}
   */
  awardCombatXp(survivorId, xpDelta) {
    if (xpDelta <= 0 || this.state.current_phase === PHASES.STATE_99_GAME_OVER) {
      const s = this.state.getSurvivor(survivorId);
      return {
        xp_awarded: 0,
        previous_level: s.danger_level,
        current_level: s.danger_level,
        levels_crossed: [],
        pending_skill_choice: null,
      };
    }

    const survivor = this.state.getSurvivor(survivorId);
    if (!survivor.is_alive) {
      return {
        xp_awarded: 0,
        previous_level: survivor.danger_level,
        current_level: survivor.danger_level,
        levels_crossed: [],
        pending_skill_choice: null,
      };
    }

    const prevLevel = survivor.danger_level;
    this.stateMachine.grantXp(survivorId, xpDelta);
    const nextLevel = survivor.danger_level;

    const prevRank = DANGER_LEVEL_RANK[prevLevel];
    const nextRank = DANGER_LEVEL_RANK[nextLevel];
    const levelsCrossed = [];

    if (nextRank > prevRank) {
      if (prevRank < DANGER_LEVEL_RANK[DANGER_LEVELS.YELLOW] && nextRank >= DANGER_LEVEL_RANK[DANGER_LEVELS.YELLOW]) {
        levelsCrossed.push(DANGER_LEVELS.YELLOW);
        const yellowSkills = Array.isArray(survivor.skills.yellow)
          ? survivor.skills.yellow
          : [survivor.skills.yellow].filter(Boolean);
        for (const sk of yellowSkills) {
          if (sk && !survivor.unlocked_skills.includes(sk)) {
            survivor.unlocked_skills.push(sk);
          }
        }
        // Push & pop automatic YELLOW INT_XP_LEVEL_UP (no player choice required; +1 AP already granted by StateMachine.grantXp)
        this.stateMachine.pushInterrupt(INTERRUPT_TYPES.INT_XP_LEVEL_UP, {
          survivor_id: survivor.id,
          tier: DANGER_LEVELS.YELLOW,
          unlocked_skills: yellowSkills,
          immediate_ap_bonus: 1,
        });
        this.stateMachine.popInterrupt({
          tier: DANGER_LEVELS.YELLOW,
          unlocked_skills: yellowSkills,
        });
      }

      if (prevRank < DANGER_LEVEL_RANK[DANGER_LEVELS.ORANGE] && nextRank >= DANGER_LEVEL_RANK[DANGER_LEVELS.ORANGE]) {
        levelsCrossed.push(DANGER_LEVELS.ORANGE);
        const orangeChoices = (survivor.skills.orange || []).filter((s) => typeof s === 'string' && s.trim().length > 0);
        if (orangeChoices.length > 0) {
          this._pendingLevelUpQueue.push({
            survivor_id: survivor.id,
            tier: DANGER_LEVELS.ORANGE,
            choices: orangeChoices,
          });
        }
      }

      if (prevRank < DANGER_LEVEL_RANK[DANGER_LEVELS.RED] && nextRank >= DANGER_LEVEL_RANK[DANGER_LEVELS.RED]) {
        levelsCrossed.push(DANGER_LEVELS.RED);
        const redChoices = (survivor.skills.red || []).filter((s) => typeof s === 'string' && s.trim().length > 0);
        if (redChoices.length > 0) {
          this._pendingLevelUpQueue.push({
            survivor_id: survivor.id,
            tier: DANGER_LEVELS.RED,
            choices: redChoices,
          });
        }
      }
    }

    const pendingSkillChoice = this._activateNextLevelUpPrompt();

    return {
      xp_awarded: xpDelta,
      previous_level: prevLevel,
      current_level: nextLevel,
      levels_crossed: levelsCrossed,
      pending_skill_choice: pendingSkillChoice,
    };
  }

  /**
   * Push the next queued ORANGE/RED INT_XP_LEVEL_UP + PENDING_INPUT if none is active.
   * @returns {object | null}
   */
  _activateNextLevelUpPrompt() {
    if (
      this._pendingLevelUpQueue.length === 0 ||
      this.state.pending_input !== null ||
      this.state.current_phase === PHASES.STATE_99_GAME_OVER
    ) {
      return null;
    }

    const next = this._pendingLevelUpQueue.shift();
    this.stateMachine.pushInterrupt(INTERRUPT_TYPES.INT_XP_LEVEL_UP, {
      survivor_id: next.survivor_id,
      tier: next.tier,
      choices: [...next.choices],
    });
    return this.stateMachine.requestPendingInput(PENDING_INPUT_TYPES.LEVEL_UP_SKILL_CHOICE, {
      survivor_id: next.survivor_id,
      tier: next.tier,
      allowed_choices: [...next.choices],
    });
  }

  /**
   * Resolve a queued ORANGE (2-choose-1) or RED (3-choose-1) skill selection PENDING_INPUT.
   * Immediately activates the chosen skill and pops INT_XP_LEVEL_UP.
   * @param {string} skillChoice
   */
  resolveLevelUpSkillChoice(skillChoice) {
    if (
      !this.state.pending_input ||
      this.state.pending_input.prompt_type !== PENDING_INPUT_TYPES.LEVEL_UP_SKILL_CHOICE
    ) {
      throw new Error('CombatEngine.resolveLevelUpSkillChoice: No active LEVEL_UP_SKILL_CHOICE prompt.');
    }

    const { survivor_id: survivorId, tier } = this.state.pending_input.payload;
    this.stateMachine.resolvePendingInput({ choice: skillChoice });

    const survivor = this.state.getSurvivor(survivorId);
    if (!survivor.unlocked_skills.includes(skillChoice)) {
      survivor.unlocked_skills.push(skillChoice);
    }

    // Immediate activation for free-action skills unlocked mid-turn (NODE_H3_05)
    const lower = String(skillChoice).toLowerCase();
    if (lower === 'plus_1_free_combat_action' || lower === '+1 free combat action') {
      survivor.free_actions.combat += 1;
    } else if (lower === 'plus_1_free_move_action' || lower === '+1 free move action') {
      survivor.free_actions.move += 1;
    } else if (lower === 'plus_1_free_search_action' || lower === '+1 free search action') {
      survivor.free_actions.search += 1;
    }

    this.eventBus.emit(EVENTS.LEVEL_UP_SKILL_SELECTED, {
      survivor_id: survivorId,
      tier,
      selected_skill: skillChoice,
      unlocked_skills: [...survivor.unlocked_skills],
    });

    this.stateMachine.popInterrupt({
      tier,
      selected_skill: skillChoice,
    });

    // If another tier was also crossed (e.g., Orange + Red), prompt it next
    const nextPrompt = this._activateNextLevelUpPrompt();
    if (nextPrompt === null) {
      this._drainPendingCarZoneQueue();
    }
    return {
      survivor_id: survivorId,
      tier,
      selected_skill: skillChoice,
      next_level_up_prompt: nextPrompt,
    };
  }

  /**
   * NODE_H3_02: MELEE COMBAT (range_max === 0, same zone only).
   * Player freely assigns hits to zombie targets; NEVER hits friendly survivors.
   * Single hit = single target; damage never stacks; excess damage wasted.
   *
   * @param {string} survivorId
   * @param {object} [options]
   * @param {number[]} [options.weaponSlotIndices=[0]]
   * @param {string[] | null} [options.targetZombieIds=null] Free target assignment list (up to `hits` IDs)
   * @param {boolean} [options.useFreeCombat=false]
   */
  meleeAttack(
    survivorId,
    { weaponSlotIndices = [0], targetZombieIds = null, useFreeCombat = false } = {}
  ) {
    const survivor = this._assertCombatContext(survivorId, 'melee');
    const mods = this._getCombatSkillModifiers(survivor, 'melee');
    const { entries, isDual } = this._validateWeapons(
      survivor,
      'melee',
      weaponSlotIndices,
      mods.canDualOverride
    );

    const profile = entries[0].profile;
    if (profile.range_max !== 0) {
      throw new Error(
        `CombatEngine.meleeAttack (NODE_H3_02): Melee weapon "${entries[0].card.card_id}" must have range_max === 0.`
      );
    }

    // Pay 1 AP or free combat action
    const usingFree = Boolean(useFreeCombat && survivor.free_actions.combat > 0);
    const apCost = usingFree ? 0 : 1;
    if (usingFree) {
      survivor.free_actions.combat -= 1;
    } else {
      this.stateMachine.spendSurvivorAp(survivorId, 1);
    }

    // Resolve single-action max-1 combat noise
    const noiseRes = resolveActionNoise(
      this.state,
      {
        survivor_id: survivorId,
        zone_id: survivor.zone_id,
        action_type: NOISE_ACTION_TYPES.COMBAT,
        weapons: entries.map((e) => ({ id: e.meta.id, attack_noisy: Boolean(e.profile.noisy) })),
        is_dual_wield: isDual,
      },
      this.eventBus
    );

    // Dice roll formula: total_dice = (dice + skill_bonus) * (2 if dual else 1)
    const totalDice = (profile.dice + mods.dieBonus) * (isDual ? 2 : 1);
    const accuracy = profile.accuracy;
    const damagePerHit = profile.damage + mods.damageBonus;
    const rolls = this.rollDice(totalDice);
    const hits = rolls.filter((r) => Math.min(6, r + mods.rollBonus) >= accuracy).length;

    this.eventBus.emit(EVENTS.COMBAT_DICE_ROLLED, {
      attacker_id: survivorId,
      mode: 'melee',
      zone_id: survivor.zone_id,
      weapon_ids: entries.map((e) => e.card.card_id),
      is_dual_wield: isDual,
      total_dice: totalDice,
      rolls,
      roll_bonus: mods.rollBonus,
      accuracy,
      hits,
      damage_per_hit: damagePerHit,
    });

    // Free target assignment to zombies in the same zone (NEVER hits friendly survivors!)
    const kills = [];
    const absorbedHits = [];
    let xpTotal = 0;

    if (hits > 0) {
      const zombiesInZone = this.state.getZombiesInZone(survivor.zone_id);
      let chosenIds;
      if (Array.isArray(targetZombieIds)) {
        chosenIds = targetZombieIds.slice(0, hits);
      } else {
        // Default deterministic selection order if caller omitted explicit list: highest killable first
        const killable = zombiesInZone.filter((z) => damagePerHit >= ZOMBIE_STATS[z.type].min_damage);
        const nonKillable = zombiesInZone.filter((z) => damagePerHit < ZOMBIE_STATS[z.type].min_damage);
        chosenIds = [...killable, ...nonKillable].slice(0, hits).map((z) => z.id);
      }

      for (const zId of chosenIds) {
        const z = this.state.zombies.find((item) => item.id === zId && item.zone_id === survivor.zone_id);
        if (!z) {
          throw new Error(
            `CombatEngine.meleeAttack: Target zombie "${String(zId)}" is not in attacker's zone "${survivor.zone_id}".`
          );
        }
        const stats = ZOMBIE_STATS[z.type];
        if (damagePerHit >= stats.min_damage) {
          const killRec = this._killZombie(z.id, survivorId, 'MELEE');
          kills.push(killRec);
          xpTotal += killRec.xp;
        } else {
          // Insufficient single-hit damage: absorbed/wasted (damage never stacks)
          absorbedHits.push({ zombie_id: z.id, zombie_type: z.type, damage: damagePerHit, required: stats.min_damage });
        }
      }
    }

    const xpResult = this.awardCombatXp(survivorId, xpTotal);

    const result = {
      status: xpResult.pending_skill_choice ? 'PENDING_INPUT' : 'RESOLVED',
      mode: 'melee',
      attacker_id: survivorId,
      target_zone_id: survivor.zone_id,
      weapon_ids: entries.map((e) => e.card.card_id),
      is_dual_wield: isDual,
      ap_cost: apCost,
      ap_remaining: survivor.ap_remaining,
      noise_added: noiseRes.added,
      total_dice: totalDice,
      rolls,
      hits,
      damage_per_hit: damagePerHit,
      kills,
      absorbed_hits: absorbedHits,
      wounded_survivors: [], // Melee NEVER hits friendly survivors
      xp_awarded: xpTotal,
      level_up: xpResult,
    };

    this.eventBus.emit(EVENTS.COMBAT_RESOLVED, result);
    return result;
  }

  /**
   * NODE_H3_03, ADJ-10, ADJ-11: RANGED COMBAT & MOLOTOV.
   *
   * - Validates LOS & range [range_min, range_max + skillMaxRangeBonus] via TopologyEngine.
   * - Molotov (ADJ-11): 1 Ranged Action, no dice roll, kills ALL units (zombies + survivors,
   *   including self at range 0; Goalie Mask CANNOT block), discards Molotov.
   * - Standard Ranged: enforces strict priority (1. Other Survivors -> 2. Walkers ->
   *   3. Fatties/Abominations absorbing under-damage hits -> 4. Runners), pausing on
   *   ADJ-10 same-tier ties via StateMachine PENDING_INPUT.
   * - Sniper skill or sniper_rifle (`free_target_selection: true`): bypasses priority & friendly fire.
   *
   * @param {string} survivorId
   * @param {object} params
   * @param {number[]} [params.weaponSlotIndices=[0]]
   * @param {string} params.targetZoneId
   * @param {boolean} [params.useFreeCombat=false]
   * @param {string[] | null} [params.sniperTargetIds=null]
   * @param {boolean} [params.useGoalieMask=true]
   */
  rangedAttack(
    survivorId,
    {
      weaponSlotIndices = [0],
      targetZoneId,
      secondaryTargetZoneId = null,
      useFreeCombat = false,
      sniperTargetIds = null,
      secondarySniperTargetIds = null,
      useGoalieMask = true,
    }
  ) {
    const survivor = this._assertCombatContext(survivorId, 'ranged');
    this.state.getZone(targetZoneId);

    const mods = this._getCombatSkillModifiers(survivor, 'ranged');
    const { entries, isDual } = this._validateWeapons(
      survivor,
      'ranged',
      weaponSlotIndices,
      mods.canDualOverride
    );

    const primaryMeta = entries[0].meta;
    const profile = entries[0].profile;

    // LOS & Range check for primary target zone (ignores units in intervening zones)
    const losDistance = getLOSDistance(this.state, survivor.zone_id, targetZoneId);
    if (losDistance === null) {
      throw new Error(
        `CombatEngine.rangedAttack (NODE_H3_03): No Line of Sight from "${survivor.zone_id}" to "${targetZoneId}".`
      );
    }

    const effectiveMaxRange = profile.range_max + mods.maxRangeBonus;
    if (losDistance < profile.range_min || losDistance > effectiveMaxRange) {
      throw new Error(
        `CombatEngine.rangedAttack (NODE_H3_03): Target zone "${targetZoneId}" at distance ${losDistance} is outside weapon range [${profile.range_min}, ${effectiveMaxRange}].`
      );
    }

    // HOOK-05: Trick shot validation when aiming at two different zones with dual-wield ranged weapons
    const isTrickShot = secondaryTargetZoneId !== null && secondaryTargetZoneId !== targetZoneId;
    if (secondaryTargetZoneId !== null && secondaryTargetZoneId !== targetZoneId) {
      if (!isDual) {
        throw new Error('CombatEngine.rangedAttack (Trick shot): Dual-wielding two Ranged weapons is required.');
      }
      if (!this.state.survivorHasSkill(survivor, ['trick_shot', 'Trick shot'])) {
        throw new Error(
          `CombatEngine.rangedAttack (Trick shot): Survivor "${survivorId}" does not have the Trick shot skill.`
        );
      }
      this.state.getZone(secondaryTargetZoneId);
      const secLosDistance = getLOSDistance(this.state, survivor.zone_id, secondaryTargetZoneId);
      if (secLosDistance === null) {
        throw new Error(
          `CombatEngine.rangedAttack (Trick shot): No Line of Sight from "${survivor.zone_id}" to secondary zone "${secondaryTargetZoneId}".`
        );
      }
      if (secLosDistance < profile.range_min || secLosDistance > effectiveMaxRange) {
        throw new Error(
          `CombatEngine.rangedAttack (Trick shot): Secondary zone "${secondaryTargetZoneId}" at distance ${secLosDistance} is outside range [${profile.range_min}, ${effectiveMaxRange}].`
        );
      }
    }

    // Pay 1 AP or free combat action
    const usingFree = Boolean(useFreeCombat && survivor.free_actions.combat > 0);
    const apCost = usingFree ? 0 : 1;
    if (usingFree) {
      survivor.free_actions.combat -= 1;
    } else {
      this.stateMachine.spendSurvivorAp(survivorId, 1);
    }

    // Resolve single-action max-1 combat noise in attacker's zone (honoring Ninja)
    const noiseRes = resolveActionNoise(
      this.state,
      {
        survivor_id: survivorId,
        zone_id: survivor.zone_id,
        action_type: NOISE_ACTION_TYPES.COMBAT,
        weapons: entries.map((e) => ({ id: e.meta.id, attack_noisy: Boolean(e.profile.noisy) })),
        is_dual_wield: isDual,
      },
      this.eventBus
    );

    // ---- MOLOTOV SPECIAL RESOLUTION (ADJ-11) ----
    if (primaryMeta.id === 'molotov' || profile.damage === 'kill_all') {
      return this._resolveMolotov(survivor, entries[0], targetZoneId, apCost, noiseRes.added);
    }

    // Mark reload-requiring weapons unloaded after ranged shot
    for (const e of entries) {
      if (e.card.requires_reload && (!e.meta.reload_profiles || e.meta.reload_profiles.includes('ranged'))) {
        e.card.is_loaded = false;
      }
    }

    const accuracy = profile.accuracy;
    const damagePerHit = profile.damage + mods.damageBonus;
    const isSniperOverride = Boolean(mods.hasSniperSkill || primaryMeta.free_target_selection);

    // ---- TRICK SHOT SPLIT-ZONE RESOLUTION (HOOK-05) ----
    if (isTrickShot) {
      this.eventBus.emit(EVENTS.SKILL_USED, {
        skill_id: 'trick_shot',
        survivor_id: survivorId,
        target_zones: [targetZoneId, secondaryTargetZoneId],
        weapon_ids: entries.map((e) => e.card.card_id),
      });

      const perWeaponDice = profile.dice + mods.dieBonus;
      const resolveHalf = (zoneId, halfSniperIds) => {
        const halfRolls = this.rollDice(perWeaponDice);
        const halfHits = halfRolls.filter((r) => Math.min(6, r + mods.rollBonus) >= accuracy).length;
        this.eventBus.emit(EVENTS.COMBAT_DICE_ROLLED, {
          attacker_id: survivorId,
          mode: 'ranged',
          trick_shot: true,
          zone_id: zoneId,
          weapon_ids: [entries[0].card.card_id],
          is_dual_wield: true,
          total_dice: perWeaponDice,
          rolls: halfRolls,
          roll_bonus: mods.rollBonus,
          accuracy,
          hits: halfHits,
          damage_per_hit: damagePerHit,
        });

        if (isSniperOverride) {
          const halfKills = [];
          const halfAbsorbed = [];
          let halfXp = 0;
          if (halfHits > 0) {
            const zombiesInZone = this.state.getZombiesInZone(zoneId);
            const chosenIds = Array.isArray(halfSniperIds)
              ? halfSniperIds.slice(0, halfHits)
              : zombiesInZone.slice(0, halfHits).map((z) => z.id);
            for (const zId of chosenIds) {
              const z = this.state.zombies.find((item) => item.id === zId && item.zone_id === zoneId);
              if (!z) {
                throw new Error(`CombatEngine.rangedAttack (Trick shot Sniper): Zombie "${zId}" not in "${zoneId}".`);
              }
              const stats = ZOMBIE_STATS[z.type];
              if (damagePerHit >= stats.min_damage) {
                const killRec = this._killZombie(z.id, survivorId, 'RANGED_TRICK_SHOT');
                halfKills.push(killRec);
                halfXp += killRec.xp;
              } else {
                halfAbsorbed.push({ zombie_id: z.id, zombie_type: z.type, damage: damagePerHit, required: stats.min_damage });
              }
            }
          }
          const xpRes = this.awardCombatXp(survivorId, halfXp);
          return {
            status: xpRes.pending_skill_choice ? 'PENDING_INPUT' : 'RESOLVED',
            target_zone_id: zoneId,
            total_dice: perWeaponDice,
            rolls: halfRolls,
            hits: halfHits,
            kills: halfKills,
            absorbed_hits: halfAbsorbed,
            wounded_survivors: [],
            xp_awarded: halfXp,
            level_up: xpRes,
          };
        }

        const ctx = {
          source_kind: 'RANGED',
          attacker_id: survivorId,
          target_zone_id: zoneId,
          excluded_survivor_ids: [survivorId],
          weapon_ids: [entries[0].card.card_id],
          is_dual_wield: true,
          ap_cost: 0,
          noise_added: 0,
          total_dice: perWeaponDice,
          rolls: halfRolls,
          initial_hits: halfHits,
          remaining_hits: halfHits,
          damage_per_hit: damagePerHit,
          use_goalie_mask: useGoalieMask,
          kills: [],
          absorbed_hits: [],
          wounded_survivors: [],
          xp_accumulated: 0,
        };
        return this._continuePriorityResolution(ctx);
      };

      const primaryRes = resolveHalf(targetZoneId, sniperTargetIds);
      const secondaryRes =
        this.state.pending_input === null && this.state.current_phase !== PHASES.STATE_99_GAME_OVER
          ? resolveHalf(secondaryTargetZoneId, secondarySniperTargetIds)
          : { status: 'DEFERRED_ON_PENDING_INPUT', target_zone_id: secondaryTargetZoneId, kills: [], wounded_survivors: [], xp_awarded: 0 };

      return {
        status:
          primaryRes.status === 'PENDING_INPUT' || secondaryRes.status === 'PENDING_INPUT'
            ? 'PENDING_INPUT'
            : 'RESOLVED',
        mode: 'ranged',
        trick_shot: true,
        attacker_id: survivorId,
        target_zones: [targetZoneId, secondaryTargetZoneId],
        weapon_ids: entries.map((e) => e.card.card_id),
        is_dual_wield: true,
        ap_cost: apCost,
        ap_remaining: survivor.ap_remaining,
        noise_added: noiseRes.added,
        primary: primaryRes,
        secondary: secondaryRes,
        kills: [...(primaryRes.kills || []), ...(secondaryRes.kills || [])],
        wounded_survivors: [...(primaryRes.wounded_survivors || []), ...(secondaryRes.wounded_survivors || [])],
        xp_awarded: (primaryRes.xp_awarded || 0) + (secondaryRes.xp_awarded || 0),
      };
    }

    // Roll dice: total_dice = (dice + skill_bonus) * (2 if dual else 1)
    const totalDice = (profile.dice + mods.dieBonus) * (isDual ? 2 : 1);
    const rolls = this.rollDice(totalDice);
    const hits = rolls.filter((r) => Math.min(6, r + mods.rollBonus) >= accuracy).length;

    this.eventBus.emit(EVENTS.COMBAT_DICE_ROLLED, {
      attacker_id: survivorId,
      mode: 'ranged',
      zone_id: targetZoneId,
      weapon_ids: entries.map((e) => e.card.card_id),
      is_dual_wield: isDual,
      total_dice: totalDice,
      rolls,
      roll_bonus: mods.rollBonus,
      accuracy,
      hits,
      damage_per_hit: damagePerHit,
    });

    // Passive re-roll check: Plenty of Ammo / Plenty of Shells (active_in_bag)
    const passiveRerollCardId = this._getPassiveRerollSource(survivor, primaryMeta.id);
    if (passiveRerollCardId) {
      const request = this.stateMachine.requestPendingInput(
        PENDING_INPUT_TYPES.COMBAT_REROLL_CHOICE,
        {
          attacker_id: survivorId,
          target_zone_id: targetZoneId,
          source_card_id: passiveRerollCardId,
          weapon_ids: entries.map((e) => e.card.card_id),
          is_dual_wield: isDual,
          total_dice: totalDice,
          rolls: [...rolls],
          roll_bonus: mods.rollBonus,
          accuracy,
          hits,
          damage_per_hit: damagePerHit,
          allowed_choices: ['KEEP', 'REROLL'],
        }
      );

      this._pendingRerollContext = {
        request_id: request.id,
        attacker_id: survivorId,
        target_zone_id: targetZoneId,
        source_card_id: passiveRerollCardId,
        weapon_ids: entries.map((e) => e.card.card_id),
        is_dual_wield: isDual,
        ap_cost: apCost,
        noise_added: noiseRes.added,
        total_dice: totalDice,
        rolls: [...rolls],
        roll_bonus: mods.rollBonus,
        accuracy,
        hits,
        damage_per_hit: damagePerHit,
        is_sniper_override: isSniperOverride,
        sniper_target_ids: Array.isArray(sniperTargetIds) ? [...sniperTargetIds] : null,
        use_goalie_mask: useGoalieMask,
      };

      return {
        status: 'PENDING_INPUT',
        mode: 'ranged',
        attacker_id: survivorId,
        target_zone_id: targetZoneId,
        weapon_ids: entries.map((e) => e.card.card_id),
        is_dual_wield: isDual,
        ap_cost: apCost,
        ap_remaining: survivor.ap_remaining,
        noise_added: noiseRes.added,
        total_dice: totalDice,
        rolls,
        hits,
        damage_per_hit: damagePerHit,
        pending_input: structuredClone(request),
      };
    }

    if (isSniperOverride) {
      const kills = [];
      const absorbedHits = [];
      let xpTotal = 0;

      if (hits > 0) {
        const zombiesInZone = this.state.getZombiesInZone(targetZoneId);
        const chosenIds = Array.isArray(sniperTargetIds)
          ? sniperTargetIds.slice(0, hits)
          : zombiesInZone.slice(0, hits).map((z) => z.id);

        for (const zId of chosenIds) {
          const z = this.state.zombies.find((item) => item.id === zId && item.zone_id === targetZoneId);
          if (!z) {
            throw new Error(`CombatEngine.rangedAttack (Sniper): Target zombie "${String(zId)}" not in "${targetZoneId}".`);
          }
          const stats = ZOMBIE_STATS[z.type];
          if (damagePerHit >= stats.min_damage) {
            const killRec = this._killZombie(z.id, survivorId, 'RANGED_SNIPER');
            kills.push(killRec);
            xpTotal += killRec.xp;
          } else {
            absorbedHits.push({ zombie_id: z.id, zombie_type: z.type, damage: damagePerHit, required: stats.min_damage });
          }
        }
      }

      const xpResult = this.awardCombatXp(survivorId, xpTotal);
      const result = {
        status: xpResult.pending_skill_choice ? 'PENDING_INPUT' : 'RESOLVED',
        mode: 'ranged',
        sniper_override: true,
        attacker_id: survivorId,
        target_zone_id: targetZoneId,
        weapon_ids: entries.map((e) => e.card.card_id),
        is_dual_wield: isDual,
        ap_cost: apCost,
        ap_remaining: survivor.ap_remaining,
        noise_added: noiseRes.added,
        total_dice: totalDice,
        rolls,
        hits,
        damage_per_hit: damagePerHit,
        kills,
        absorbed_hits: absorbedHits,
        wounded_survivors: [],
        xp_awarded: xpTotal,
        level_up: xpResult,
      };
      this.eventBus.emit(EVENTS.COMBAT_RESOLVED, result);
      return result;
    }

    // Standard Ranged Target Priority resolution (may pause on ADJ-10 PENDING_INPUT)
    const context = {
      source_kind: 'RANGED',
      attacker_id: survivorId,
      target_zone_id: targetZoneId,
      excluded_survivor_ids: [survivorId], // Friendly fire targets OTHER survivors in targetZoneId
      weapon_ids: entries.map((e) => e.card.card_id),
      is_dual_wield: isDual,
      ap_cost: apCost,
      noise_added: noiseRes.added,
      total_dice: totalDice,
      rolls,
      initial_hits: hits,
      remaining_hits: hits,
      damage_per_hit: damagePerHit,
      use_goalie_mask: useGoalieMask,
      kills: [],
      absorbed_hits: [],
      wounded_survivors: [],
      xp_accumulated: 0,
    };

    return this._continuePriorityResolution(context);
  }

  /**
   * HOOK-05: 1 re-roll per turn / Lucky — re-roll all dice of an action via rollFn.
   * `lucky` permits re-rolling once per action; `1_reroll_per_turn` permits 1 re-roll per turn.
   * @param {string} survivorId
   * @param {number} diceCount
   * @returns {{ skill_id: 'lucky'|'1_reroll_per_turn', survivor_id: string, rolls: number[] }}
   */
  useReroll(survivorId, diceCount) {
    const survivor = this.state.getSurvivor(survivorId);
    if (!survivor.is_alive) {
      throw new Error(`CombatEngine.useReroll: Survivor "${survivorId}" is dead.`);
    }
    const hasLucky = this.state.survivorHasSkill(survivor, ['lucky', 'Lucky']);
    const hasOnce = this.state.survivorHasSkill(survivor, ['1_reroll_per_turn', '1 re-roll per turn']);
    if (!hasLucky && !hasOnce) {
      throw new Error(`CombatEngine.useReroll: Survivor "${survivorId}" has neither Lucky nor 1 re-roll per turn.`);
    }
    let skillId = 'lucky';
    if (!hasLucky) {
      if (survivor.skill_uses_this_turn.reroll >= 1) {
        throw new Error(`CombatEngine.useReroll: "${survivorId}" has already used 1 re-roll per turn.`);
      }
      survivor.skill_uses_this_turn.reroll += 1;
      skillId = '1_reroll_per_turn';
    }
    const rolls = this.rollDice(diceCount);
    const payload = { skill_id: skillId, survivor_id: survivorId, rolls };
    this.eventBus.emit(EVENTS.SKILL_USED, payload);
    return payload;
  }

  /**
   * ADJ-11: Detonate Molotov — no dice roll, kills ALL units (zombies + survivors, including self
   * at range 0), Goalie Mask CANNOT block, returns zombies to miniature_pool, discards Molotov.
   */
  _resolveMolotov(attacker, molotovEntry, targetZoneId, apCost, noiseAdded) {
    // Discard Molotov from attacker's hand (set-aside; excluded from equipment reshuffle)
    const handIdx = attacker.hand_slots.indexOf(molotovEntry.card);
    if (handIdx !== -1) {
      attacker.hand_slots.splice(handIdx, 1);
    }

    // Kill ALL zombies in targetZoneId (including Abomination -> 5 XP)
    const zombiesToKill = [...this.state.getZombiesInZone(targetZoneId)];
    const kills = [];
    let xpTotal = 0;

    for (const z of zombiesToKill) {
      const killRec = this._killZombie(z.id, attacker.id, 'MOLOTOV');
      kills.push(killRec);
      xpTotal += killRec.xp;
    }

    // Kill ALL alive survivors in targetZoneId (including self if range 0); Goalie Mask CANNOT block (ADJ-11)!
    const survivorsToKill = this.state.survivors.filter(
      (s) => s.is_alive && s.zone_id === targetZoneId
    );
    const killedSurvivors = [];

    // Award XP to attacker first if attacker is NOT in the blast zone (survives the throw)
    const attackerInBlast = survivorsToKill.some((s) => s.id === attacker.id);
    let xpResult = null;
    if (!attackerInBlast) {
      xpResult = this.awardCombatXp(attacker.id, xpTotal);
    }

    for (const target of survivorsToKill) {
      if (this.state.current_phase === PHASES.STATE_99_GAME_OVER) break;
      // Directly kill survivor with source='MOLOTOV' — bypasses Goalie Mask completely (ADJ-11)
      this.stateMachine.killSurvivor(target.id, 'MOLOTOV');
      killedSurvivors.push({
        survivor_id: target.id,
        source: 'MOLOTOV',
        goalie_mask_blocked: false,
        killed: true,
      });
    }

    const result = {
      status: xpResult?.pending_skill_choice ? 'PENDING_INPUT' : 'RESOLVED',
      mode: 'molotov',
      attacker_id: attacker.id,
      target_zone_id: targetZoneId,
      weapon_ids: ['molotov'],
      ap_cost: apCost,
      ap_remaining: attacker.is_alive ? attacker.ap_remaining : 0,
      noise_added: noiseAdded,
      dice_rolled: 0,
      kills,
      killed_survivors: killedSurvivors,
      wounded_survivors: killedSurvivors,
      xp_awarded: attackerInBlast ? 0 : xpTotal,
      level_up: xpResult,
      molotov_discarded: true,
      game_over: this.state.game_over,
    };

    this.eventBus.emit(EVENTS.MOLOTOV_DETONATED, result);
    this.eventBus.emit(EVENTS.COMBAT_RESOLVED, result);
    return result;
  }

  /**
   * NODE_H3_04 & ADJ-09: Car Attack triggered step-by-step on `action:car_zone_entered`.
   * Rolls 1 d6 per model in `zone_id` EXCEPT occupants inside the driving car (4+ hit, fixed dmg 1).
   * Assigns hits using strict Ranged Target Priority; driver receives all zombie kill XP.
   *
   * @param {{ car_id: string, driver_id: string, occupant_ids: string[], zone_id: string, step_index: number, is_origin_zone: boolean }} eventPayload
   */
  resolveCarAttackForZone(eventPayload) {
    if (this.state.current_phase === PHASES.STATE_99_GAME_OVER) {
      return null;
    }

    if (this.state.pending_input !== null) {
      this._pendingCarZoneQueue.push(structuredClone(eventPayload));
      return {
        status: 'QUEUED_BEHIND_PENDING_INPUT',
        zone_id: eventPayload.zone_id,
        step_index: eventPayload.step_index,
      };
    }

    const { car_id: carId, driver_id: driverId, occupant_ids: occupantIds = [], zone_id: zoneId, step_index: stepIndex } = eventPayload;

    const outsideSurvivors = this.state.survivors.filter(
      (s) => s.is_alive && s.zone_id === zoneId && !occupantIds.includes(s.id)
    );
    const zombiesInZone = this.state.getZombiesInZone(zoneId);
    const modelCount = outsideSurvivors.length + zombiesInZone.length;

    const rolls = this.rollDice(modelCount);
    const hits = rolls.filter((r) => r >= 4).length;

    this.eventBus.emit(EVENTS.COMBAT_DICE_ROLLED, {
      attacker_id: driverId,
      mode: 'car_attack',
      car_id: carId,
      zone_id: zoneId,
      step_index: stepIndex,
      total_dice: modelCount,
      rolls,
      roll_bonus: 0,
      accuracy: 4,
      hits,
      damage_per_hit: 1,
    });

    const context = {
      source_kind: 'CAR_ATTACK',
      car_id: carId,
      step_index: stepIndex,
      attacker_id: driverId,
      target_zone_id: zoneId,
      excluded_survivor_ids: [...occupantIds], // Occupants inside the driving car are NEVER hit by their own car
      weapon_ids: ['car_attack'],
      is_dual_wield: false,
      ap_cost: 0,
      noise_added: 0,
      total_dice: modelCount,
      rolls,
      initial_hits: hits,
      remaining_hits: hits,
      damage_per_hit: 1,
      use_goalie_mask: true,
      kills: [],
      absorbed_hits: [],
      wounded_survivors: [],
      xp_accumulated: 0,
    };

    return this._continuePriorityResolution(context);
  }

  /**
   * Drain queued step-by-step car attack zones once no PENDING_INPUT is active.
   */
  _drainPendingCarZoneQueue() {
    while (
      this._pendingCarZoneQueue.length > 0 &&
      this.state.pending_input === null &&
      this.state.current_phase !== PHASES.STATE_99_GAME_OVER
    ) {
      const nextPayload = this._pendingCarZoneQueue.shift();
      this.resolveCarAttackForZone(nextPayload);
    }
  }

  /**
   * Core Strict Ranged Target Priority Resolver (NODE_H3_03, NODE_H3_04, ADJ-10).
   *
   * Priority tiers:
   *   1. SURVIVORS (other alive survivors in target_zone_id)
   *   2. WALKERS
   *   3. FATTIES_ABOMINATIONS (absorb under-damage hits, blocking Tier 4 Runners!)
   *   4. RUNNERS
   *
   * Pauses via StateMachine PENDING_INPUT (RANGED_TARGET_PRIORITY_TIE) whenever hits are
   * insufficient to eliminate all candidates in a multi-target tier (ADJ-10).
   *
   * @param {object} ctx
   */
  _continuePriorityResolution(ctx) {
    while (ctx.remaining_hits > 0 && this.state.current_phase !== PHASES.STATE_99_GAME_OVER) {
      // ---- TIER 1: OTHER ALIVE SURVIVORS ----
      const tierSurvivors = this.state.survivors.filter(
        (s) =>
          s.is_alive &&
          s.zone_id === ctx.target_zone_id &&
          !ctx.excluded_survivor_ids.includes(s.id)
      );

      if (tierSurvivors.length > 0) {
        // Compute hits required to eliminate every survivor in Tier 1 (accounting for wounds & Goalie Mask)
        const hitsToEliminateSurvivor = (s) => {
          const maskCount = [...s.hand_slots, ...s.reserve_slots].filter(
            (c) => c.card_id === 'goalie_mask'
          ).length;
          return (2 - s.wounds_count) + (ctx.use_goalie_mask ? maskCount : 0);
        };
        const totalTierHits = tierSurvivors.reduce((sum, s) => sum + hitsToEliminateSurvivor(s), 0);

        if (tierSurvivors.length > 1 && ctx.remaining_hits < totalTierHits) {
          return this._pauseForTierAllocation(ctx, 'SURVIVORS', tierSurvivors.map((s) => s.id));
        }

        // Unambiguous: either single survivor OR enough hits to kill everyone in Tier 1
        for (const target of tierSurvivors) {
          while (ctx.remaining_hits > 0 && target.is_alive && this.state.current_phase !== PHASES.STATE_99_GAME_OVER) {
            ctx.remaining_hits -= 1;
            const woundRes = this.applyWoundToSurvivor(target.id, {
              source: ctx.source_kind === 'CAR_ATTACK' ? 'CAR_ATTACK' : 'FRIENDLY_FIRE',
              allowGoalieMask: true,
              useGoalieMask: ctx.use_goalie_mask,
            });
            ctx.wounded_survivors.push(woundRes);
          }
        }
        continue;
      }

      // ---- TIER 2: WALKERS ----
      const tierWalkers = this.state.zombies.filter(
        (z) => z.zone_id === ctx.target_zone_id && z.type === 'walker'
      );

      if (tierWalkers.length > 0) {
        if (ctx.damage_per_hit < ZOMBIE_STATS.walker.min_damage) {
          // Absorb remaining hits if damage somehow < 1
          while (ctx.remaining_hits > 0) {
            ctx.remaining_hits -= 1;
            ctx.absorbed_hits.push({
              zombie_id: tierWalkers[0].id,
              zombie_type: 'walker',
              damage: ctx.damage_per_hit,
              required: ZOMBIE_STATS.walker.min_damage,
            });
          }
          break;
        }

        if (tierWalkers.length > 1 && ctx.remaining_hits < tierWalkers.length) {
          return this._pauseForTierAllocation(ctx, 'WALKERS', tierWalkers.map((z) => z.id));
        }

        const killCount = Math.min(ctx.remaining_hits, tierWalkers.length);
        for (let i = 0; i < killCount; i++) {
          ctx.remaining_hits -= 1;
          const killRec = this._killZombie(tierWalkers[i].id, ctx.attacker_id, ctx.source_kind);
          ctx.kills.push(killRec);
          ctx.xp_accumulated += killRec.xp;
        }
        continue;
      }

      // ---- TIER 3: FATTIES & ABOMINATIONS (MEAT-SHIELD ABSORPTION) ----
      const tierHeavy = this.state.zombies.filter(
        (z) =>
          z.zone_id === ctx.target_zone_id &&
          (z.type === 'fatty' || z.type === 'abomination')
      );

      if (tierHeavy.length > 0) {
        const killableHeavy = tierHeavy.filter(
          (z) => ctx.damage_per_hit >= ZOMBIE_STATS[z.type].min_damage
        );

        // If NO target in Tier 3 can be killed by damage_per_hit (e.g. dmg 1 vs Fatty/Abom, or dmg 2 vs Abom only):
        // Every remaining hit is absorbed by Tier 3 and NEVER passes through to Tier 4 (Runners)! (Q6, Q7, Q14)
        if (killableHeavy.length === 0) {
          while (ctx.remaining_hits > 0) {
            ctx.remaining_hits -= 1;
            const absorber = tierHeavy[0];
            ctx.absorbed_hits.push({
              zombie_id: absorber.id,
              zombie_type: absorber.type,
              damage: ctx.damage_per_hit,
              required: ZOMBIE_STATS[absorber.type].min_damage,
            });
          }
          break;
        }

        // If multiple targets in Tier 3 exist and hits < total tier count (e.g. mixed Fatty + Abomination or 2 Fatties)
        if (tierHeavy.length > 1 && ctx.remaining_hits < tierHeavy.length) {
          return this._pauseForTierAllocation(ctx, 'FATTIES_ABOMINATIONS', tierHeavy.map((z) => z.id));
        }

        // If all targets in Tier 3 are killable and hits >= tierHeavy.length, eliminate all of them
        if (killableHeavy.length === tierHeavy.length) {
          for (const z of tierHeavy) {
            ctx.remaining_hits -= 1;
            const killRec = this._killZombie(z.id, ctx.attacker_id, ctx.source_kind);
            ctx.kills.push(killRec);
            ctx.xp_accumulated += killRec.xp;
          }
          continue;
        }

        // Mixed Fatty + Abomination with damage 2 and enough hits >= tierHeavy.length:
        // Kill killable Fatties first, then remaining hits are absorbed by surviving Abomination(s)
        for (const z of killableHeavy) {
          if (ctx.remaining_hits <= 0) break;
          ctx.remaining_hits -= 1;
          const killRec = this._killZombie(z.id, ctx.attacker_id, ctx.source_kind);
          ctx.kills.push(killRec);
          ctx.xp_accumulated += killRec.xp;
        }
        continue;
      }

      // ---- TIER 4: RUNNERS (ONLY REACHED ONCE TIERS 1-3 ARE EMPTY) ----
      const tierRunners = this.state.zombies.filter(
        (z) => z.zone_id === ctx.target_zone_id && z.type === 'runner'
      );

      if (tierRunners.length > 0) {
        if (tierRunners.length > 1 && ctx.remaining_hits < tierRunners.length) {
          return this._pauseForTierAllocation(ctx, 'RUNNERS', tierRunners.map((z) => z.id));
        }

        const killCount = Math.min(ctx.remaining_hits, tierRunners.length);
        for (let i = 0; i < killCount; i++) {
          ctx.remaining_hits -= 1;
          const killRec = this._killZombie(tierRunners[i].id, ctx.attacker_id, ctx.source_kind);
          ctx.kills.push(killRec);
          ctx.xp_accumulated += killRec.xp;
        }
        continue;
      }

      // No targets remain in target_zone_id — excess hits miss / wasted
      break;
    }

    // Finalize combat & award accumulated XP
    this._pendingTargetAllocation = null;
    const xpResult = this.awardCombatXp(ctx.attacker_id, ctx.xp_accumulated);
    const attacker = this.state.getSurvivor(ctx.attacker_id);

    const result = {
      status: xpResult.pending_skill_choice ? 'PENDING_INPUT' : 'RESOLVED',
      mode: ctx.source_kind === 'CAR_ATTACK' ? 'car_attack' : 'ranged',
      car_id: ctx.car_id ?? null,
      step_index: ctx.step_index ?? null,
      attacker_id: ctx.attacker_id,
      target_zone_id: ctx.target_zone_id,
      weapon_ids: ctx.weapon_ids,
      is_dual_wield: ctx.is_dual_wield,
      ap_cost: ctx.ap_cost,
      ap_remaining: attacker.ap_remaining,
      noise_added: ctx.noise_added,
      total_dice: ctx.total_dice,
      rolls: ctx.rolls,
      hits: ctx.initial_hits,
      hits_unused: ctx.remaining_hits,
      damage_per_hit: ctx.damage_per_hit,
      rerolled: Boolean(ctx.rerolled),
      reroll_source: ctx.reroll_source ?? null,
      kills: ctx.kills,
      absorbed_hits: ctx.absorbed_hits,
      wounded_survivors: ctx.wounded_survivors,
      xp_awarded: ctx.xp_accumulated,
      level_up: xpResult,
      game_over: this.state.game_over,
    };

    if (ctx.source_kind === 'CAR_ATTACK') {
      this.carAttackHistory.push(result);
      this.eventBus.emit(EVENTS.CAR_ATTACK_RESOLVED, result);
      if (this.state.pending_input === null) {
        this._drainPendingCarZoneQueue();
      }
    } else {
      this.eventBus.emit(EVENTS.COMBAT_RESOLVED, result);
    }
    return result;
  }

  /**
   * Pause ranged/car priority resolution on ADJ-10 same-tier tie using StateMachine PENDING_INPUT.
   * @param {object} ctx
   * @param {string} tier
   * @param {string[]} candidateIds
   */
  _pauseForTierAllocation(ctx, tier, candidateIds) {
    const request = this.stateMachine.requestPendingInput(
      PENDING_INPUT_TYPES.RANGED_TARGET_PRIORITY_TIE,
      {
        tier,
        target_zone_id: ctx.target_zone_id,
        remaining_hits: ctx.remaining_hits,
        damage_per_hit: ctx.damage_per_hit,
        allowed_choices: [...candidateIds],
      }
    );

    this._pendingTargetAllocation = {
      request_id: request.id,
      tier,
      candidate_ids: [...candidateIds],
      context: ctx,
    };

    return {
      status: 'PENDING_INPUT',
      mode: ctx.source_kind === 'CAR_ATTACK' ? 'car_attack' : 'ranged',
      attacker_id: ctx.attacker_id,
      target_zone_id: ctx.target_zone_id,
      total_dice: ctx.total_dice,
      rolls: ctx.rolls,
      hits: ctx.initial_hits,
      remaining_hits: ctx.remaining_hits,
      pending_input: structuredClone(request),
    };
  }

  /**
   * ADJ-10 Resume: Apply player's manual target choice for an active RANGED_TARGET_PRIORITY_TIE
   * PENDING_INPUT (1 hit applied to `choice`, then resumes priority resolution automatically).
   *
   * @param {string} chosenTargetId
   */
  resolvePendingTargetSelection(chosenTargetId) {
    if (
      !this._pendingTargetAllocation ||
      !this.state.pending_input ||
      this.state.pending_input.prompt_type !== PENDING_INPUT_TYPES.RANGED_TARGET_PRIORITY_TIE
    ) {
      throw new Error(
        'CombatEngine.resolvePendingTargetSelection: No active RANGED_TARGET_PRIORITY_TIE PENDING_INPUT.'
      );
    }

    const { tier, context: ctx } = this._pendingTargetAllocation;
    this.stateMachine.resolvePendingInput({ choice: chosenTargetId });
    this._pendingTargetAllocation = null;

    ctx.remaining_hits -= 1;

    if (tier === 'SURVIVORS') {
      const woundRes = this.applyWoundToSurvivor(chosenTargetId, {
        source: ctx.source_kind === 'CAR_ATTACK' ? 'CAR_ATTACK' : 'FRIENDLY_FIRE',
        allowGoalieMask: true,
        useGoalieMask: ctx.use_goalie_mask,
      });
      ctx.wounded_survivors.push(woundRes);
    } else {
      const z = this.state.zombies.find(
        (item) => item.id === chosenTargetId && item.zone_id === ctx.target_zone_id
      );
      if (!z) {
        throw new Error(
          `CombatEngine.resolvePendingTargetSelection: Selected zombie "${chosenTargetId}" not found in "${ctx.target_zone_id}".`
        );
      }
      const stats = ZOMBIE_STATS[z.type];
      if (ctx.damage_per_hit >= stats.min_damage) {
        const killRec = this._killZombie(z.id, ctx.attacker_id, ctx.source_kind);
        ctx.kills.push(killRec);
        ctx.xp_accumulated += killRec.xp;
      } else {
        ctx.absorbed_hits.push({
          zombie_id: z.id,
          zombie_type: z.type,
          damage: ctx.damage_per_hit,
          required: stats.min_damage,
        });
      }
    }

    return this._continuePriorityResolution(ctx);
  }

  /**
   * Check whether `survivor` holds `plenty_of_ammo` or `plenty_of_shells` (hand OR reserve)
   * matching `weaponId`.
   * @param {object} survivor
   * @param {string} weaponId
   * @returns {'plenty_of_ammo'|'plenty_of_shells'|null}
   */
  _getPassiveRerollSource(survivor, weaponId) {
    const ammoWeapons = new Set(['pistol', 'evil_twins', 'rifle', 'sniper_rifle']);
    const shellWeapons = new Set(['shotgun', 'sawed_off_shotgun', 'sawed_off', 'ma_shotgun']);
    const allCards = [...(survivor?.hand_slots || []), ...(survivor?.reserve_slots || [])].filter(
      (c) => c && !c.is_wound
    );
    if (ammoWeapons.has(weaponId) && allCards.some((c) => c.card_id === 'plenty_of_ammo')) {
      return 'plenty_of_ammo';
    }
    if (shellWeapons.has(weaponId) && allCards.some((c) => c.card_id === 'plenty_of_shells')) {
      return 'plenty_of_shells';
    }
    return null;
  }

  /**
   * Resume an active COMBAT_REROLL_CHOICE PENDING_INPUT (Plenty of Ammo / Plenty of Shells).
   * @param {'KEEP'|'REROLL'} choice
   */
  resolvePendingRerollChoice(choice) {
    if (
      !this._pendingRerollContext ||
      !this.state.pending_input ||
      this.state.pending_input.prompt_type !== PENDING_INPUT_TYPES.COMBAT_REROLL_CHOICE
    ) {
      throw new Error(
        'CombatEngine.resolvePendingRerollChoice: No active COMBAT_REROLL_CHOICE PENDING_INPUT.'
      );
    }

    const normalized = String(choice || '').toUpperCase();
    if (normalized !== 'KEEP' && normalized !== 'REROLL') {
      throw new Error(
        `CombatEngine.resolvePendingRerollChoice: Invalid choice "${String(choice)}" (expected "KEEP" or "REROLL").`
      );
    }

    const ctx = this._pendingRerollContext;
    this.stateMachine.resolvePendingInput({ choice: normalized });
    this._pendingRerollContext = null;

    let finalRolls = [...ctx.rolls];
    let finalHits = ctx.hits;

    if (normalized === 'REROLL') {
      finalRolls = this.rollDice(ctx.total_dice);
      finalHits = finalRolls.filter((r) => Math.min(6, r + ctx.roll_bonus) >= ctx.accuracy).length;
      this.eventBus.emit(EVENTS.COMBAT_DICE_ROLLED, {
        attacker_id: ctx.attacker_id,
        mode: 'ranged',
        zone_id: ctx.target_zone_id,
        weapon_ids: ctx.weapon_ids,
        is_dual_wield: ctx.is_dual_wield,
        total_dice: ctx.total_dice,
        rolls: finalRolls,
        roll_bonus: ctx.roll_bonus,
        accuracy: ctx.accuracy,
        hits: finalHits,
        damage_per_hit: ctx.damage_per_hit,
        rerolled: true,
        reroll_source: ctx.source_card_id,
      });
    }

    if (ctx.is_sniper_override) {
      const survivor = this.state.getSurvivor(ctx.attacker_id);
      const kills = [];
      const absorbedHits = [];
      let xpTotal = 0;

      if (finalHits > 0) {
        const zombiesInZone = this.state.getZombiesInZone(ctx.target_zone_id);
        const chosenIds = Array.isArray(ctx.sniper_target_ids)
          ? ctx.sniper_target_ids.slice(0, finalHits)
          : zombiesInZone.slice(0, finalHits).map((z) => z.id);

        for (const zId of chosenIds) {
          const z = this.state.zombies.find(
            (item) => item.id === zId && item.zone_id === ctx.target_zone_id
          );
          if (!z) {
            throw new Error(
              `CombatEngine.resolvePendingRerollChoice (Sniper): Target zombie "${String(zId)}" not in "${ctx.target_zone_id}".`
            );
          }
          const stats = ZOMBIE_STATS[z.type];
          if (ctx.damage_per_hit >= stats.min_damage) {
            const killRec = this._killZombie(z.id, ctx.attacker_id, 'RANGED_SNIPER');
            kills.push(killRec);
            xpTotal += killRec.xp;
          } else {
            absorbedHits.push({
              zombie_id: z.id,
              zombie_type: z.type,
              damage: ctx.damage_per_hit,
              required: stats.min_damage,
            });
          }
        }
      }

      const xpResult = this.awardCombatXp(ctx.attacker_id, xpTotal);
      const result = {
        status: xpResult.pending_skill_choice ? 'PENDING_INPUT' : 'RESOLVED',
        mode: 'ranged',
        sniper_override: true,
        rerolled: normalized === 'REROLL',
        reroll_source: ctx.source_card_id,
        attacker_id: ctx.attacker_id,
        target_zone_id: ctx.target_zone_id,
        weapon_ids: ctx.weapon_ids,
        is_dual_wield: ctx.is_dual_wield,
        ap_cost: ctx.ap_cost,
        ap_remaining: survivor.ap_remaining,
        noise_added: ctx.noise_added,
        total_dice: ctx.total_dice,
        rolls: finalRolls,
        hits: finalHits,
        damage_per_hit: ctx.damage_per_hit,
        kills,
        absorbed_hits: absorbedHits,
        wounded_survivors: [],
        xp_awarded: xpTotal,
        level_up: xpResult,
      };
      this.eventBus.emit(EVENTS.COMBAT_RESOLVED, result);
      return result;
    }

    const priorityContext = {
      source_kind: 'RANGED',
      attacker_id: ctx.attacker_id,
      target_zone_id: ctx.target_zone_id,
      excluded_survivor_ids: [ctx.attacker_id],
      weapon_ids: ctx.weapon_ids,
      is_dual_wield: ctx.is_dual_wield,
      ap_cost: ctx.ap_cost,
      noise_added: ctx.noise_added,
      total_dice: ctx.total_dice,
      rolls: finalRolls,
      initial_hits: finalHits,
      remaining_hits: finalHits,
      damage_per_hit: ctx.damage_per_hit,
      use_goalie_mask: ctx.use_goalie_mask,
      rerolled: normalized === 'REROLL',
      reroll_source: ctx.source_card_id,
      kills: [],
      absorbed_hits: [],
      wounded_survivors: [],
      xp_accumulated: 0,
    };

    return this._continuePriorityResolution(priorityContext);
  }

  /**
   * M3: Export CombatEngine live continuation queues for mid-interrupt save/load.
   */
  serializeRuntime() {
    return structuredClone({
      pending_target_allocation: this._pendingTargetAllocation,
      pending_reroll_context: this._pendingRerollContext,
      pending_level_up_queue: this._pendingLevelUpQueue,
      pending_car_zone_queue: this._pendingCarZoneQueue,
    });
  }

  /**
   * M3: Restore CombatEngine live continuation queues.
   * @param {object} data
   */
  deserializeRuntime(data) {
    if (!data || typeof data !== 'object') {
      throw new Error('CombatEngine.deserializeRuntime: Invalid runtime payload.');
    }
    const cloned = structuredClone(data);
    this._pendingTargetAllocation = cloned.pending_target_allocation ?? null;
    this._pendingRerollContext = cloned.pending_reroll_context ?? null;
    this._pendingLevelUpQueue = Array.isArray(cloned.pending_level_up_queue)
      ? cloned.pending_level_up_queue
      : [];
    this._pendingCarZoneQueue = Array.isArray(cloned.pending_car_zone_queue)
      ? cloned.pending_car_zone_queue
      : [];
  }
}
