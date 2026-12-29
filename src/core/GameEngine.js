/**
 * Zombicide V4 — Unified Headless GameEngine Facade (M1F Final Integration)
 *
 * Single entry-point class composing ALL core engines:
 * - EventBus, GameState, StateMachine, DataValidator, MissionAssembler
 * - TopologyEngine, NoiseEngine, SkillEngine, ActionEngine, CombatEngine, ZombieEngine
 *
 * Strictly enforces the DUMB UI LAW (SPEC_LOCK_V4.md):
 * - Exposes a deep-cloned, read-only `getSnapshot()` view of SSOT state.
 * - Exposes clean intent methods (`startMission`, `activateSurvivor`, `performAction`,
 *   `resolvePendingInput`, `resolveBuildingSpawn`, `endPlayersPhase`, `runZombiePhaseStep`,
 *   `advanceEndPhase`, etc.) so Milestone 2 Dumb UI NEVER accesses or mutates internal engine state.
 *
 * Zero DOM / browser dependencies. Fail-Loudly on illegal intents or invalid state transitions.
 */

import { ActionEngine } from './ActionEngine.js';
import { CombatEngine, defaultRollD6 } from './CombatEngine.js';
import { EVENTS, EventBus } from './EventBus.js';
import { GameState, PHASES } from './GameState.js';
import { MissionAssembler } from './MissionAssembler.js';
import { NoiseEngine } from './NoiseEngine.js';
import { OFFICIAL_S1_SKILLS, SkillEngine } from './SkillEngine.js';
import { INTERRUPT_TYPES, PENDING_INPUT_TYPES, StateMachine } from './StateMachine.js';
import {
  getAdjacentMovableZones,
  getVisibleZones,
  validateTopology,
} from './TopologyEngine.js';
import { ZombieEngine } from './ZombieEngine.js';

export const ENGINE_ACTIONS = Object.freeze({
  MOVE: 'MOVE',
  SEARCH: 'SEARCH',
  FREE_REORGANIZE_AFTER_SEARCH: 'FREE_REORGANIZE_AFTER_SEARCH',
  OPEN_DOOR: 'OPEN_DOOR',
  REORGANIZE_AND_TRADE: 'REORGANIZE_AND_TRADE',
  CRAFT_ITEM: 'CRAFT_ITEM',
  DISCARD_CARD: 'DISCARD_CARD',
  GET_IN: 'GET_IN',
  GET_OUT: 'GET_OUT',
  CHANGE_SEATS: 'CHANGE_SEATS',
  DRIVE_A_CAR: 'DRIVE_A_CAR',
  TAKE_OBJECTIVE: 'TAKE_OBJECTIVE',
  MAKE_NOISE: 'MAKE_NOISE',
  RELOAD: 'RELOAD',
  DO_NOTHING: 'DO_NOTHING',
  MELEE_COMBAT: 'MELEE_COMBAT',
  RANGED_COMBAT: 'RANGED_COMBAT',
  SKILL_BORN_LEADER: 'SKILL_BORN_LEADER',
  SKILL_LOCK_IT_DOWN: 'SKILL_LOCK_IT_DOWN',
  SKILL_MEDIC: 'SKILL_MEDIC',
  SKILL_LOUD: 'SKILL_LOUD',
  SKILL_TOGGLE_NINJA: 'SKILL_TOGGLE_NINJA',
  SKILL_DESTINY: 'SKILL_DESTINY',
  SKILL_REROLL: 'SKILL_REROLL',
});

export class GameEngine {
  /**
   * @param {object} options
   * @param {object} options.gameData Validated gameData bundle (from `DataLoader.loadAll()` in Node or `validateAllGameData()` in Browser)
   * @param {() => number} [options.rng=Math.random] Injectable deterministic RNG
   * @param {() => number} [options.rollFn=defaultRollD6] Injectable deterministic d6 roller
   */
  constructor({ gameData = null, rng = Math.random, rollFn = defaultRollD6 } = {}) {
    if (!gameData || !gameData.missionsById || !gameData.equipmentById || !gameData.spawn?.cardsById) {
      throw new Error(
        'GameEngine: Validated gameData is required (pass DataLoader.loadAll() in Node or fetch() + validateAllGameData() in Browser).'
      );
    }
    if (typeof rng !== 'function') {
      throw new Error('GameEngine: rng must be a function.');
    }
    if (typeof rollFn !== 'function') {
      throw new Error('GameEngine: rollFn must be a function.');
    }

    this._rng = rng;
    this._rollFn = rollFn;
    this._eventBus = new EventBus();
    this._state = new GameState();
    this._stateMachine = new StateMachine(this._state, this._eventBus);
    this._gameData = gameData;
    this._missionAssembler = new MissionAssembler(this._gameData);
    this._noiseEngine = new NoiseEngine(this._state, this._eventBus);
    this._skillEngine = new SkillEngine(this._state, this._stateMachine, this._eventBus);
    this._actionEngine = new ActionEngine(
      this._state,
      this._stateMachine,
      this._eventBus,
      this._gameData,
      this._rng
    );
    this._combatEngine = new CombatEngine(this._state, this._stateMachine, this._eventBus, {
      gameData: this._gameData,
      rollFn: this._rollFn,
      autoWireCarAttack: true,
    });
    this._zombieEngine = new ZombieEngine(this._state, this._stateMachine, this._eventBus, {
      gameData: this._gameData,
      rng: this._rng,
    });

    // Bug #7 (ADJ-04): Wire Aaahh!! Walker pool exhaustion into ZombieEngine INT_EXTRA_ACTIVATION
    this._actionEngine.setExtraActivationHandler((zombieType, reason) =>
      this._zombieEngine.triggerExtraActivation(zombieType, reason)
    );

    /** @type {object | null} Read-only metadata & geometry of the currently assembled mission */
    this._currentMissionMeta = null;
  }

  /**
   * Clean up internal EventBus subscriptions.
   */
  destroy() {
    this._combatEngine.destroy();
  }

  // =========================================================================
  // READ-ONLY QUERIES & SUBSCRIPTIONS (DUMB UI SAFE)
  // =========================================================================

  /**
   * Subscribe to any registered EventBus event.
   * @param {string} eventName
   * @param {(envelope: object) => void} handler
   * @returns {() => void} Unsubscribe callback
   */
  on(eventName, handler) {
    return this._eventBus.on(eventName, handler);
  }

  /**
   * Subscribe once to any registered EventBus event.
   * @param {string} eventName
   * @param {(envelope: object) => void} handler
   * @returns {() => void} Unsubscribe callback
   */
  once(eventName, handler) {
    return this._eventBus.once(eventName, handler);
  }

  /**
   * Unsubscribe a previously registered handler.
   * @param {string} eventName
   * @param {(envelope: object) => void} handler
   */
  off(eventName, handler) {
    this._eventBus.off(eventName, handler);
  }

  /**
   * Return the frozen list of all registered EventBus event names.
   * @returns {readonly string[]}
   */
  getRegisteredEvents() {
    return Object.freeze(Object.values(EVENTS));
  }

  /**
   * Return a deep-cloned, read-only snapshot of the complete SSOT state for Dumb UI rendering.
   * @returns {object}
   */
  getSnapshot() {
    const base = this._state.getSnapshot();
    const zoneNoiseMap = {};
    for (const z of this._state.zones) {
      zoneNoiseMap[z.zone_id] = this._noiseEngine.getZoneNoise(z.zone_id);
    }

    let activeSurvivorLegalMoves = [];
    if (this._state.active_survivor_id) {
      const active = this._state.getSurvivor(this._state.active_survivor_id);
      if (active.is_alive && active.zone_id) {
        activeSurvivorLegalMoves = getAdjacentMovableZones(this._state, active.zone_id);
      }
    }

    return Object.freeze({
      ...base,
      zone_noise_map: zoneNoiseMap,
      active_survivor_legal_moves: activeSurvivorLegalMoves,
      mission_meta: this._currentMissionMeta ? structuredClone(this._currentMissionMeta) : null,
    });
  }

  /**
   * Return read-only summary metadata for all 11 Season 1 missions (00–10).
   */
  getMissionList() {
    return this._gameData.missions.map((m) => ({
      mission_id: m.mission_id,
      name: m.name,
      difficulty: m.difficulty ?? 'standard',
      duration_minutes: m.duration_minutes ?? null,
      min_survivors: m.min_survivors ?? 4,
      tile_count: m.layout.length,
    }));
  }

  /**
   * Return read-only copy of all survivors (6 official + 4 ADJ-19 custom template slots).
   */
  getSurvivorRoster() {
    return structuredClone(this._gameData.survivors.survivors);
  }

  /**
   * Return the frozen 35-skill official Season 1 skill catalog.
   */
  getSkillCatalog() {
    return OFFICIAL_S1_SKILLS;
  }

  /**
   * Return read-only equipment items and 0-AP crafting recipes.
   */
  getEquipmentCatalog() {
    return structuredClone({
      items: this._gameData.equipment.items,
      derived_items: this._gameData.equipment.derivedItems,
      crafting_recipes: this._gameData.equipment.craftingRecipes,
    });
  }

  /**
   * Query legal cardinally-adjacent movement destination zone IDs for a survivor.
   * @param {string} survivorId
   * @returns {string[]}
   */
  getLegalMoves(survivorId) {
    const survivor = this._state.getSurvivor(survivorId);
    if (!survivor.is_alive || !survivor.zone_id) return [];
    return getAdjacentMovableZones(this._state, survivor.zone_id);
  }

  /**
   * Query all zones visible via Line of Sight from `zoneId`.
   * @param {string} zoneId
   */
  getVisibleZones(zoneId) {
    return getVisibleZones(this._state, zoneId);
  }

  /**
   * Query total effective noise in `zoneId`.
   * @param {string} zoneId
   */
  getZoneNoise(zoneId) {
    return this._noiseEngine.getZoneNoise(zoneId);
  }

  /**
   * Query detailed noise breakdown in `zoneId`.
   * @param {string} zoneId
   */
  getZoneNoiseBreakdown(zoneId) {
    return this._noiseEngine.getZoneNoiseBreakdown(zoneId);
  }

  /**
   * Query global 18-token physical noise pool status (ADJ-06).
   */
  getNoisePoolStatus() {
    return this._noiseEngine.getNoisePoolStatus();
  }

  // =========================================================================
  // INTENT METHODS (SOLE MUTATION ENTRY POINTS FOR DUMB UI)
  // =========================================================================

  /**
   * Assemble and start any Season 1 mission ('00'..'10') with 2..6 survivors.
   * Validates topology with 0 errors and emits `mission:assembled`.
   *
   * @param {string | number} missionId
   * @param {string[]} survivorIds
   * @param {{ autoBeginPlayersPhase?: boolean, rng?: () => number }} [options]
   */
  startMission(missionId, survivorIds, { autoBeginPlayersPhase = true, rng = null } = {}) {
    const activeRng = typeof rng === 'function' ? rng : this._rng;
    const { assembled, setupConfig } = this._missionAssembler.buildSetupConfig(
      missionId,
      survivorIds,
      { rng: activeRng }
    );

    this._stateMachine.setupGame(setupConfig);
    validateTopology(this._state);

    this._currentMissionMeta = {
      ...assembled.summary,
      player_start_zone_id: assembled.player_start_zone_id,
      exit_zone_id: assembled.exit_zone_id,
      layout_tiles: assembled.layout_tiles,
      zone_geometry: assembled.zone_geometry,
      doors: assembled.doors,
      local_to_logical: assembled.local_to_logical,
      special_rules: assembled.special_rules,
    };

    this._eventBus.emit(EVENTS.MISSION_ASSEMBLED, {
      ...assembled.summary,
      player_start_zone_id: assembled.player_start_zone_id,
    });

    if (autoBeginPlayersPhase) {
      this._stateMachine.beginPlayersPhase();
    }

    return {
      assembled_summary: structuredClone(assembled.summary),
      snapshot: this.getSnapshot(),
    };
  }

  /**
   * Manually advance STATE_01_TURN_START -> STATE_02_PLAYERS_PHASE
   * when startMission was invoked with `{ autoBeginPlayersPhase: false }`.
   */
  beginPlayersPhase() {
    this._stateMachine.beginPlayersPhase();
    return this.getSnapshot();
  }

  /**
   * Select and activate an unactivated alive survivor during STATE_02_PLAYERS_PHASE.
   * @param {string} survivorId
   */
  activateSurvivor(survivorId) {
    this._stateMachine.selectActiveSurvivor(survivorId);
    return this.getSnapshot();
  }

  /**
   * End the currently active survivor's activation.
   */
  endSurvivorActivation() {
    this._stateMachine.endActiveSurvivorActivation();
    return this.getSnapshot();
  }

  /**
   * Execute any Players' Phase action or active skill intent.
   * Defaults `survivorId` to `state.active_survivor_id` when omitted.
   *
   * @param {string} actionType One of `ENGINE_ACTIONS`
   * @param {object} [params={}]
   */
  performAction(actionType, params = {}) {
    const survivorId = params.survivorId ?? this._state.active_survivor_id;
    if (!survivorId) {
      throw new Error(`GameEngine.performAction("${String(actionType)}"): No survivorId provided and no survivor is active.`);
    }

    switch (actionType) {
      case ENGINE_ACTIONS.MOVE:
        return this._actionEngine.move(
          survivorId,
          params.targetZoneOrPath ?? params.targetZoneId,
          { useFreeMove: Boolean(params.useFreeMove) }
        );
      case ENGINE_ACTIONS.SEARCH:
        return this._actionEngine.search(survivorId, {
          carId: params.carId ?? null,
          useFreeSearch: Boolean(params.useFreeSearch),
        });
      case ENGINE_ACTIONS.FREE_REORGANIZE_AFTER_SEARCH:
        return this._actionEngine.freeReorganizeAfterSearch(survivorId, params.layout);
      case ENGINE_ACTIONS.OPEN_DOOR:
        return this._actionEngine.openDoor(survivorId, params.targetZoneId, {
          handSlotIndex: params.handSlotIndex ?? null,
        });
      case ENGINE_ACTIONS.REORGANIZE_AND_TRADE:
        return this._actionEngine.reorganizeAndTrade(survivorId, params);
      case ENGINE_ACTIONS.CRAFT_ITEM:
        return this._actionEngine.craftItem(survivorId, params.recipeId, params);
      case ENGINE_ACTIONS.DISCARD_CARD:
        return this._actionEngine.discardCard(survivorId, params.slotArea, params.slotIndex);
      case ENGINE_ACTIONS.GET_IN:
        return this._actionEngine.getInCar(survivorId, params.carId, params);
      case ENGINE_ACTIONS.GET_OUT:
        return this._actionEngine.getOutOfCar(survivorId);
      case ENGINE_ACTIONS.CHANGE_SEATS:
        return this._actionEngine.changeSeats(survivorId, params);
      case ENGINE_ACTIONS.DRIVE_A_CAR:
        return this._actionEngine.driveCar(survivorId, params.pathZoneIds);
      case ENGINE_ACTIONS.TAKE_OBJECTIVE:
        return this._actionEngine.takeObjective(survivorId, params.objectiveId, params);
      case ENGINE_ACTIONS.MAKE_NOISE:
        return this._actionEngine.makeNoise(survivorId);
      case ENGINE_ACTIONS.RELOAD:
        return this._actionEngine.reload(survivorId, params.handSlotIndex ?? null);
      case ENGINE_ACTIONS.DO_NOTHING:
        return this._actionEngine.doNothing(survivorId);
      case ENGINE_ACTIONS.MELEE_COMBAT:
        return this._combatEngine.meleeAttack(survivorId, params);
      case ENGINE_ACTIONS.RANGED_COMBAT:
        return this._combatEngine.rangedAttack(survivorId, params);
      case ENGINE_ACTIONS.SKILL_BORN_LEADER:
        return this._skillEngine.useBornLeader(survivorId, params.recipientId);
      case ENGINE_ACTIONS.SKILL_LOCK_IT_DOWN:
        return this._skillEngine.useLockItDown(survivorId, params.targetZoneId);
      case ENGINE_ACTIONS.SKILL_MEDIC:
        return this._skillEngine.useMedic(survivorId, params.targetSurvivorId);
      case ENGINE_ACTIONS.SKILL_LOUD:
        return this._skillEngine.useLoud(survivorId, params.amount ?? 1);
      case ENGINE_ACTIONS.SKILL_TOGGLE_NINJA:
        return this._skillEngine.toggleNinja(survivorId, params.enabled);
      case ENGINE_ACTIONS.SKILL_DESTINY:
        return this._actionEngine.useDestiny(survivorId, params.discardCardId);
      case ENGINE_ACTIONS.SKILL_REROLL:
        return this._combatEngine.useReroll(survivorId, params.diceCount);
      default:
        throw new Error(`GameEngine.performAction: Unknown actionType "${String(actionType)}".`);
    }
  }

  /**
   * Resolve an active INT_BUILDING_SPAWN interrupt triggered by opening a sealed building.
   * @param {string[] | null} [roomOrder=null]
   */
  resolveBuildingSpawn(roomOrder = null) {
    return this._zombieEngine.resolveBuildingSpawn(roomOrder);
  }

  /**
   * Acknowledge and pop an informational interrupt (such as INT_AAAHH_SPAWN).
   * @param {object} [resolution={}]
   */
  acknowledgeInterrupt(resolution = {}) {
    const top =
      this._state.interrupt_stack.length > 0
        ? this._state.interrupt_stack[this._state.interrupt_stack.length - 1]
        : null;
    if (!top) {
      throw new Error('GameEngine.acknowledgeInterrupt: interrupt_stack is empty.');
    }
    if (top.type === INTERRUPT_TYPES.INT_BUILDING_SPAWN) {
      throw new Error(
        'GameEngine.acknowledgeInterrupt: Use resolveBuildingSpawn() to resolve INT_BUILDING_SPAWN.'
      );
    }
    return this._stateMachine.popInterrupt(resolution);
  }

  /**
   * Unified PENDING_INPUT resolver routing any active prompt to its owning core engine.
   * @param {string | string[] | object} input
   */
  resolvePendingInput(input) {
    if (this._state.pending_input === null) {
      throw new Error('GameEngine.resolvePendingInput: No active PENDING_INPUT prompt.');
    }
    const promptType = this._state.pending_input.prompt_type;

    if (promptType === PENDING_INPUT_TYPES.RANGED_TARGET_PRIORITY_TIE) {
      const choice = typeof input === 'string' ? input : input?.choice;
      return this._combatEngine.resolvePendingTargetSelection(choice);
    }

    if (promptType === PENDING_INPUT_TYPES.COMBAT_REROLL_CHOICE) {
      const choice = typeof input === 'string' ? input : input?.choice;
      return this._combatEngine.resolvePendingRerollChoice(choice);
    }

    if (promptType === PENDING_INPUT_TYPES.LEVEL_UP_SKILL_CHOICE) {
      const choice = typeof input === 'string' ? input : input?.choice;
      return this._combatEngine.resolveLevelUpSkillChoice(choice);
    }

    if (
      promptType === PENDING_INPUT_TYPES.WOUND_ALLOCATION ||
      promptType === PENDING_INPUT_TYPES.EQUIPMENT_DISCARD_ON_WOUND ||
      promptType === PENDING_INPUT_TYPES.IS_THAT_ALL_NEGATE_CHOICE ||
      promptType === PENDING_INPUT_TYPES.ABOMINATION_SPLIT_CHOICE ||
      promptType === PENDING_INPUT_TYPES.ABOMINATION_PATH_CHOICE ||
      promptType === PENDING_INPUT_TYPES.BUILDING_SPAWN_ROOM_ORDER
    ) {
      const res = this._zombieEngine.resolvePendingInput(input);
      if (res.status === 'RESOLVED') {
        if (this._state.current_phase === PHASES.STATE_03A_ZOMBIE_ACT_1) {
          this._stateMachine.completeZombieAct1();
        } else if (this._state.current_phase === PHASES.STATE_03B_RUNNER_ACT_2) {
          this._stateMachine.completeRunnerAct2();
        } else if (this._state.current_phase === PHASES.STATE_03C_ZOMBIE_SPAWN) {
          this._stateMachine.completeZombieSpawn();
        }
      }
      return { ...res, current_phase: this._state.current_phase };
    }

    throw new Error(`GameEngine.resolvePendingInput: Unsupported prompt_type "${String(promptType)}".`);
  }

  /**
   * End STATE_02_PLAYERS_PHASE and transition into STATE_03A_ZOMBIE_ACT_1.
   * Fails loudly if any alive survivor has not completed activation (unless `forfeitRemaining` is true).
   * @param {{ forfeitRemaining?: boolean }} [options]
   */
  endPlayersPhase({ forfeitRemaining = false } = {}) {
    if (forfeitRemaining) {
      if (this._state.active_survivor_id !== null) {
        this._stateMachine.endActiveSurvivorActivation();
      }
      for (const s of this._state.getAliveSurvivors()) {
        if (!s.has_activated_this_turn) {
          this._stateMachine.selectActiveSurvivor(s.id);
          this._stateMachine.endActiveSurvivorActivation();
        }
      }
    }
    this._stateMachine.endPlayersPhase();
    return this.getSnapshot();
  }

  /**
   * Execute the current Zombies' Phase sub-step (03A -> 03B -> 03C -> 04) and advance
   * to the next sub-phase whenever the step resolves without PENDING_INPUT or GAME_OVER.
   */
  runZombiePhaseStep() {
    const phase = this._state.current_phase;

    if (phase === PHASES.STATE_03A_ZOMBIE_ACT_1) {
      const res = this._zombieEngine.executeZombieAct1();
      if (res.status === 'RESOLVED') {
        this._stateMachine.completeZombieAct1();
      }
      return { phase_executed: phase, ...res, next_phase: this._state.current_phase };
    }

    if (phase === PHASES.STATE_03B_RUNNER_ACT_2) {
      const res = this._zombieEngine.executeRunnerAct2();
      if (res.status === 'RESOLVED') {
        this._stateMachine.completeRunnerAct2();
      }
      return { phase_executed: phase, ...res, next_phase: this._state.current_phase };
    }

    if (phase === PHASES.STATE_03C_ZOMBIE_SPAWN) {
      const res = this._zombieEngine.executeSpawnPhase();
      if (res.status === 'RESOLVED') {
        this._stateMachine.completeZombieSpawn();
      }
      return { phase_executed: phase, ...res, next_phase: this._state.current_phase };
    }

    throw new Error(
      `GameEngine.runZombiePhaseStep: Expected STATE_03A/03B/03C, current phase is "${phase}".`
    );
  }

  /**
   * Advance the current Zombies' Phase phase-by-phase until reaching STATE_04_END_PHASE,
   * pausing cleanly if PENDING_INPUT or STATE_99_GAME_OVER occurs.
   */
  advanceZombiesPhaseToEnd() {
    const steps = [];
    while (
      this._state.current_phase === PHASES.STATE_03A_ZOMBIE_ACT_1 ||
      this._state.current_phase === PHASES.STATE_03B_RUNNER_ACT_2 ||
      this._state.current_phase === PHASES.STATE_03C_ZOMBIE_SPAWN
    ) {
      if (this._state.pending_input !== null) {
        return {
          status: 'PENDING_INPUT',
          pending_input: structuredClone(this._state.pending_input),
          steps,
          current_phase: this._state.current_phase,
        };
      }
      const stepRes = this.runZombiePhaseStep();
      steps.push(stepRes);
      if (stepRes.status !== 'RESOLVED') {
        return {
          status: stepRes.status,
          pending_input: stepRes.pending_input ?? null,
          game_over: stepRes.game_over ?? null,
          steps,
          current_phase: this._state.current_phase,
        };
      }
    }
    return {
      status: 'RESOLVED',
      steps,
      current_phase: this._state.current_phase,
    };
  }

  /**
   * Complete STATE_04_END_PHASE -> STATE_01_TURN_START (Turn N+1)
   * and optionally auto-enter STATE_02_PLAYERS_PHASE for the new turn.
   * @param {{ autoBeginPlayersPhase?: boolean }} [options]
   */
  advanceEndPhase({ autoBeginPlayersPhase = true } = {}) {
    this._stateMachine.completeEndPhase();
    if (autoBeginPlayersPhase && this._state.current_phase === PHASES.STATE_01_TURN_START) {
      this._stateMachine.beginPlayersPhase();
    }
    return {
      turn_number: this._state.turn_number,
      current_phase: this._state.current_phase,
      snapshot: this.getSnapshot(),
    };
  }

  // =========================================================================
  // M3: FULL CORE + SUB-ENGINE SERIALIZATION (SAVE / LOAD)
  // =========================================================================

  /**
   * Export a complete, self-contained JSON-serializable save payload covering
   * GameState SSOT, all 4 sub-engine runtime queues/counters, and mission_meta.
   * @returns {object}
   */
  exportSavePayload() {
    if (this._state.current_phase === PHASES.STATE_00_SETUP) {
      throw new Error('GameEngine.exportSavePayload: Cannot export save while in STATE_00_SETUP.');
    }

    const missionId = this._state.mission?.mission_id ?? this._currentMissionMeta?.mission_id ?? null;
    const missionName = this._currentMissionMeta?.name ?? `Mission ${missionId ?? '--'}`;

    return {
      schema_version: '4.0',
      saved_at: new Date().toISOString(),
      mission_id: missionId,
      mission_name: missionName,
      turn_number: this._state.turn_number,
      current_phase: this._state.current_phase,
      state: this._state.serialize(),
      runtime: {
        state_machine: this._stateMachine.serializeRuntime(),
        action_engine: this._actionEngine.serializeRuntime(),
        combat_engine: this._combatEngine.serializeRuntime(),
        zombie_engine: this._zombieEngine.serializeRuntime(),
      },
      mission_meta: this._currentMissionMeta ? structuredClone(this._currentMissionMeta) : null,
    };
  }

  /**
   * Validate and restore complete GameState, all 4 sub-engine runtime states,
   * and mission_meta from a save payload, then emit `game:setup_completed`.
   * Fails loudly on corrupted or incompatible payloads.
   *
   * @param {object} payload
   * @returns {object} Fresh read-only snapshot after restore.
   */
  loadFromSavePayload(payload) {
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
      throw new Error('GameEngine.loadFromSavePayload: Save payload must be a non-null object.');
    }
    if (payload.schema_version !== '4.0') {
      throw new Error(
        `GameEngine.loadFromSavePayload: Incompatible schema_version "${String(payload.schema_version)}" (expected "4.0").`
      );
    }
    if (!payload.state || typeof payload.state !== 'object') {
      throw new Error('GameEngine.loadFromSavePayload: Missing "state" object.');
    }
    if (!payload.runtime || typeof payload.runtime !== 'object') {
      throw new Error('GameEngine.loadFromSavePayload: Missing "runtime" object.');
    }

    const requiredRuntimeKeys = [
      'state_machine',
      'action_engine',
      'combat_engine',
      'zombie_engine',
    ];
    for (const key of requiredRuntimeKeys) {
      if (!payload.runtime[key] || typeof payload.runtime[key] !== 'object') {
        throw new Error(`GameEngine.loadFromSavePayload: Missing "runtime.${key}" object.`);
      }
    }

    this._state.deserialize(payload.state);
    this._stateMachine.deserializeRuntime(payload.runtime.state_machine);
    this._actionEngine.deserializeRuntime(payload.runtime.action_engine);
    this._combatEngine.deserializeRuntime(payload.runtime.combat_engine);
    this._zombieEngine.deserializeRuntime(payload.runtime.zombie_engine);
    this._currentMissionMeta = payload.mission_meta ? structuredClone(payload.mission_meta) : null;

    validateTopology(this._state);

    this._eventBus.emit(EVENTS.GAME_SETUP_COMPLETED, {
      restored_from_save: true,
      mission_id: this._state.mission?.mission_id ?? null,
      turn_number: this._state.turn_number,
      current_phase: this._state.current_phase,
      survivor_count: this._state.survivor_count,
    });

    return this.getSnapshot();
  }
}
