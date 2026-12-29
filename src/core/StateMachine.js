/**
 * Zombicide V4 — Master State Machine (Headless Core)
 *
 * Implements SPEC_LOCK_V4.md Section 2 (主狀態機閉合循環):
 *   STATE_00_SETUP -> STATE_01_TURN_START -> STATE_02_PLAYERS_PHASE
 *   -> STATE_03A_ZOMBIE_ACT_1 -> STATE_03B_RUNNER_ACT_2 -> STATE_03C_ZOMBIE_SPAWN
 *   -> STATE_04_END_PHASE -> STATE_01_TURN_START
 * Plus:
 *   - STATE_99_GAME_OVER (terminal) & CHECK_WIN_LOSS
 *   - 5 Official Interrupt Subroutines with strict LIFO interrupt_stack
 *   - PENDING_INPUT pause/resume mechanism (ADJ-02, ADJ-03, ADJ-10, ADJ-13, etc.)
 *
 * Zero DOM / browser dependencies. Fail-Loudly on every illegal transition.
 */

import { EVENTS, EventBus } from './EventBus.js';
import {
  DANGER_LEVELS,
  DANGER_LEVEL_RANK,
  EQUIPMENT_RESHUFFLE_EXCLUDED_IDS,
  GameState,
  PHASES,
  computeDangerLevelFromXp,
} from './GameState.js';

export const INTERRUPT_TYPES = Object.freeze({
  INT_XP_LEVEL_UP: 'INT_XP_LEVEL_UP',
  INT_BUILDING_SPAWN: 'INT_BUILDING_SPAWN',
  INT_AAAHH_SPAWN: 'INT_AAAHH_SPAWN',
  INT_EXTRA_ACTIVATION: 'INT_EXTRA_ACTIVATION',
  INT_SURVIVOR_DEATH: 'INT_SURVIVOR_DEATH',
});

export const PENDING_INPUT_TYPES = Object.freeze({
  WOUND_ALLOCATION: 'WOUND_ALLOCATION', // ADJ-02
  EQUIPMENT_DISCARD_ON_WOUND: 'EQUIPMENT_DISCARD_ON_WOUND', // ADJ-13
  IS_THAT_ALL_NEGATE_CHOICE: 'IS_THAT_ALL_NEGATE_CHOICE', // HOOK-05 Is that all you've got?
  ABOMINATION_PATH_CHOICE: 'ABOMINATION_PATH_CHOICE', // ADJ-03 (alias)
  ABOMINATION_SPLIT_CHOICE: 'ABOMINATION_SPLIT_CHOICE', // ADJ-03
  RANGED_TARGET_PRIORITY_TIE: 'RANGED_TARGET_PRIORITY_TIE', // ADJ-10
  COMBAT_REROLL_CHOICE: 'COMBAT_REROLL_CHOICE', // Plenty of Ammo / Plenty of Shells passive re-roll
  LEVEL_UP_SKILL_CHOICE: 'LEVEL_UP_SKILL_CHOICE', // NODE_H3_05
  BUILDING_SPAWN_ROOM_ORDER: 'BUILDING_SPAWN_ROOM_ORDER', // NODE_H2_03
});

export const VALID_TRANSITIONS = Object.freeze({
  [PHASES.STATE_00_SETUP]: Object.freeze([PHASES.STATE_01_TURN_START]),
  [PHASES.STATE_01_TURN_START]: Object.freeze([PHASES.STATE_02_PLAYERS_PHASE]),
  [PHASES.STATE_02_PLAYERS_PHASE]: Object.freeze([
    PHASES.STATE_03A_ZOMBIE_ACT_1,
    PHASES.STATE_99_GAME_OVER,
  ]),
  [PHASES.STATE_03A_ZOMBIE_ACT_1]: Object.freeze([
    PHASES.STATE_03B_RUNNER_ACT_2,
    PHASES.STATE_99_GAME_OVER,
  ]),
  [PHASES.STATE_03B_RUNNER_ACT_2]: Object.freeze([
    PHASES.STATE_03C_ZOMBIE_SPAWN,
    PHASES.STATE_99_GAME_OVER,
  ]),
  [PHASES.STATE_03C_ZOMBIE_SPAWN]: Object.freeze([
    PHASES.STATE_04_END_PHASE,
    PHASES.STATE_99_GAME_OVER,
  ]),
  [PHASES.STATE_04_END_PHASE]: Object.freeze([
    PHASES.STATE_01_TURN_START,
    PHASES.STATE_99_GAME_OVER,
  ]),
  [PHASES.STATE_99_GAME_OVER]: Object.freeze([]),
});

export class StateMachine {
  /**
   * @param {GameState} state
   * @param {EventBus} eventBus
   */
  constructor(state, eventBus) {
    if (!(state instanceof GameState)) {
      throw new Error('StateMachine: First argument must be an instance of GameState.');
    }
    if (!(eventBus instanceof EventBus)) {
      throw new Error('StateMachine: Second argument must be an instance of EventBus.');
    }
    this.state = state;
    this.eventBus = eventBus;
    this._interruptSeq = 0;
    this._pendingInputSeq = 0;
  }

  /**
   * Fail loudly if the game has already reached terminal STATE_99_GAME_OVER.
   * @param {string} action
   */
  _assertNotGameOver(action) {
    if (this.state.current_phase === PHASES.STATE_99_GAME_OVER) {
      throw new Error(
        `StateMachine.${action}: Illegal operation — game has already ended in STATE_99_GAME_OVER (${this.state.game_over?.outcome}: ${this.state.game_over?.reason}).`
      );
    }
  }

  /**
   * Fail loudly if an unresolved PENDING_INPUT is pausing execution.
   * @param {string} action
   */
  _assertNoPendingInput(action) {
    if (this.state.pending_input !== null) {
      throw new Error(
        `StateMachine.${action}: Execution is paused on PENDING_INPUT "${this.state.pending_input.prompt_type}" (id=${this.state.pending_input.id}). Resolve input before continuing.`
      );
    }
  }

  /**
   * Fail loudly if interrupt_stack still has unresolved frames.
   * @param {string} action
   */
  _assertNoActiveInterrupts(action) {
    if (this.state.interrupt_stack.length > 0) {
      const top = this.state.interrupt_stack[this.state.interrupt_stack.length - 1];
      throw new Error(
        `StateMachine.${action}: Cannot advance phase while interrupt_stack is non-empty (depth=${this.state.interrupt_stack.length}, top=${top.type}).`
      );
    }
  }

  /**
   * Internal phase transition with strict transition table validation.
   * @param {string} targetPhase
   */
  transitionTo(targetPhase) {
    this._assertNotGameOver('transitionTo');

    if (targetPhase !== PHASES.STATE_99_GAME_OVER) {
      this._assertNoPendingInput('transitionTo');
      this._assertNoActiveInterrupts('transitionTo');
    }

    const fromPhase = this.state.current_phase;
    const allowed = VALID_TRANSITIONS[fromPhase];
    if (!allowed || !allowed.includes(targetPhase)) {
      throw new Error(
        `StateMachine.transitionTo: Illegal transition "${fromPhase}" -> "${String(targetPhase)}".`
      );
    }

    this.state.current_phase = targetPhase;
    this.eventBus.emit(EVENTS.PHASE_CHANGED, {
      from: fromPhase,
      to: targetPhase,
      turn_number: this.state.turn_number,
    });

    if (targetPhase === PHASES.STATE_01_TURN_START) {
      this._onEnterTurnStart();
    } else if (targetPhase === PHASES.STATE_03A_ZOMBIE_ACT_1) {
      this.eventBus.emit(EVENTS.ZOMBIE_ACT_1_STARTED, {
        turn_number: this.state.turn_number,
      });
    } else if (targetPhase === PHASES.STATE_03B_RUNNER_ACT_2) {
      this.eventBus.emit(EVENTS.RUNNER_ACT_2_STARTED, {
        turn_number: this.state.turn_number,
      });
    } else if (targetPhase === PHASES.STATE_03C_ZOMBIE_SPAWN) {
      this.eventBus.emit(EVENTS.ZOMBIE_SPAWN_STARTED, {
        turn_number: this.state.turn_number,
        team_max_danger_level: this.state.team_max_danger_level,
      });
    } else if (targetPhase === PHASES.STATE_04_END_PHASE) {
      this._onEnterEndPhase();
    }
  }

  /**
   * STATE_00_SETUP: Initialize SSOT and auto-transition to STATE_01_TURN_START (turn_number === 1).
   * @param {object} config
   */
  setupGame(config) {
    if (this.state.current_phase !== PHASES.STATE_00_SETUP || this.state.turn_number !== 0) {
      throw new Error(
        `StateMachine.setupGame: setupGame may only be called once during initial STATE_00_SETUP (current_phase=${this.state.current_phase}, turn_number=${this.state.turn_number}).`
      );
    }

    this.state.initializeSetup(config);
    this.eventBus.emit(EVENTS.GAME_SETUP_COMPLETED, {
      survivor_count: this.state.survivor_count,
      first_player_index: this.state.first_player_index,
      miniature_pool: { ...this.state.miniature_pool },
      noise_token_pool_max: this.state.noise_token_pool_max,
      mission_id: this.state.mission.mission_id,
    });

    // Mandatory exit from STATE_00_SETUP -> STATE_01_TURN_START
    this.transitionTo(PHASES.STATE_01_TURN_START);
  }

  /**
   * STATE_01_TURN_START entry hook: increment turn_number and reset survivor turn flags/AP.
   */
  _onEnterTurnStart() {
    this.state.turn_number += 1;
    this.state.active_survivor_id = null;
    this.state.resetSurvivorsForNewTurn();

    const dl = this.state.recomputeTeamMaxDangerLevel();
    if (dl.changed) {
      this.eventBus.emit(EVENTS.TEAM_MAX_DANGER_LEVEL_CHANGED, {
        previous: dl.previous,
        current: dl.current,
      });
    }

    this.eventBus.emit(EVENTS.TURN_STARTED, {
      turn_number: this.state.turn_number,
      first_player_index: this.state.first_player_index,
      team_max_danger_level: this.state.team_max_danger_level,
      alive_survivor_ids: this.state.getAliveSurvivors().map((s) => s.id),
    });
  }

  /**
   * STATE_04_END_PHASE entry hook: clear non-permanent noise, auto-reload weapons, keep first_player_index=0.
   */
  _onEnterEndPhase() {
    if (this.state.first_player_index !== 0) {
      throw new Error(
        `StateMachine._onEnterEndPhase (ADJ-01): first_player_index corrupted (${this.state.first_player_index}); must remain 0.`
      );
    }

    const noiseResult = this.state.clearNonPermanentNoise();
    this.eventBus.emit(EVENTS.NOISE_CLEARED, {
      turn_number: this.state.turn_number,
      cleared_count: noiseResult.cleared_count,
      remaining_pool: noiseResult.remaining_pool,
    });
    this.eventBus.emit(EVENTS.NOISE_POOL_UPDATED, {
      remaining_pool: noiseResult.remaining_pool,
      pool_max: this.state.noise_token_pool_max,
    });

    const reloadedCount = this.state.autoReloadAllWeapons();
    this.eventBus.emit(EVENTS.WEAPONS_AUTO_RELOADED, {
      turn_number: this.state.turn_number,
      reloaded_count: reloadedCount,
    });

    this.eventBus.emit(EVENTS.TURN_ENDED, {
      turn_number: this.state.turn_number,
      first_player_index: this.state.first_player_index,
    });
  }

  /**
   * Transition STATE_01_TURN_START -> STATE_02_PLAYERS_PHASE.
   */
  beginPlayersPhase() {
    if (this.state.current_phase !== PHASES.STATE_01_TURN_START) {
      throw new Error(
        `StateMachine.beginPlayersPhase: Expected STATE_01_TURN_START, current phase is "${this.state.current_phase}".`
      );
    }
    this.transitionTo(PHASES.STATE_02_PLAYERS_PHASE);
  }

  /**
   * STATE_02_PLAYERS_PHASE (ADJ-01): Select any alive, unactivated survivor to activate one at a time.
   * @param {string} survivorId
   */
  selectActiveSurvivor(survivorId) {
    this._assertNotGameOver('selectActiveSurvivor');
    this._assertNoPendingInput('selectActiveSurvivor');
    this._assertNoActiveInterrupts('selectActiveSurvivor');

    if (this.state.current_phase !== PHASES.STATE_02_PLAYERS_PHASE) {
      throw new Error(
        `StateMachine.selectActiveSurvivor: Only allowed in STATE_02_PLAYERS_PHASE (current=${this.state.current_phase}).`
      );
    }
    if (this.state.active_survivor_id !== null) {
      throw new Error(
        `StateMachine.selectActiveSurvivor: Survivor "${this.state.active_survivor_id}" is currently active. Complete their activation first.`
      );
    }

    const survivor = this.state.getSurvivor(survivorId);
    if (!survivor.is_alive) {
      throw new Error(`StateMachine.selectActiveSurvivor: Survivor "${survivorId}" is dead.`);
    }
    if (survivor.has_activated_this_turn) {
      throw new Error(
        `StateMachine.selectActiveSurvivor: Survivor "${survivorId}" has already activated this turn.`
      );
    }

    this.state.active_survivor_id = survivor.id;
    this.eventBus.emit(EVENTS.SURVIVOR_ACTIVATION_STARTED, {
      turn_number: this.state.turn_number,
      survivor_id: survivor.id,
      ap_remaining: survivor.ap_remaining,
    });
  }

  /**
   * Deduct AP from the currently active survivor during STATE_02_PLAYERS_PHASE.
   * @param {string} survivorId
   * @param {number} [cost=1]
   */
  spendSurvivorAp(survivorId, cost = 1) {
    this._assertNotGameOver('spendSurvivorAp');
    this._assertNoPendingInput('spendSurvivorAp');

    if (this.state.current_phase !== PHASES.STATE_02_PLAYERS_PHASE) {
      throw new Error(
        `StateMachine.spendSurvivorAp: Only allowed in STATE_02_PLAYERS_PHASE (current=${this.state.current_phase}).`
      );
    }
    if (this.state.active_survivor_id !== survivorId) {
      throw new Error(
        `StateMachine.spendSurvivorAp: Survivor "${survivorId}" is not the active survivor ("${String(this.state.active_survivor_id)}").`
      );
    }
    if (!Number.isInteger(cost) || cost < 1) {
      throw new Error(`StateMachine.spendSurvivorAp: cost must be a positive integer, received ${cost}.`);
    }

    const survivor = this.state.getSurvivor(survivorId);
    if (survivor.ap_remaining < cost) {
      throw new Error(
        `StateMachine.spendSurvivorAp: Survivor "${survivorId}" has insufficient AP (${survivor.ap_remaining} < ${cost}).`
      );
    }

    const previous = survivor.ap_remaining;
    survivor.ap_remaining -= cost;
    this.eventBus.emit(EVENTS.SURVIVOR_AP_UPDATED, {
      survivor_id: survivorId,
      previous_ap: previous,
      ap_remaining: survivor.ap_remaining,
    });
  }

  /**
   * Complete the currently active survivor's activation (remaining AP is forfeited if any, e.g. DO NOTHING).
   */
  endActiveSurvivorActivation() {
    this._assertNotGameOver('endActiveSurvivorActivation');
    this._assertNoPendingInput('endActiveSurvivorActivation');
    this._assertNoActiveInterrupts('endActiveSurvivorActivation');

    if (this.state.current_phase !== PHASES.STATE_02_PLAYERS_PHASE) {
      throw new Error(
        `StateMachine.endActiveSurvivorActivation: Only allowed in STATE_02_PLAYERS_PHASE (current=${this.state.current_phase}).`
      );
    }
    if (this.state.active_survivor_id === null) {
      throw new Error('StateMachine.endActiveSurvivorActivation: No active survivor to end.');
    }

    const survivor = this.state.getSurvivor(this.state.active_survivor_id);
    survivor.has_activated_this_turn = true;
    survivor.ap_remaining = 0;
    this.state.active_survivor_id = null;

    this.eventBus.emit(EVENTS.SURVIVOR_ACTIVATION_ENDED, {
      turn_number: this.state.turn_number,
      survivor_id: survivor.id,
    });

    this.checkWinLoss();
  }

  /**
   * Mandatory exit from STATE_02_PLAYERS_PHASE -> STATE_03A_ZOMBIE_ACT_1
   * once ALL alive survivors have activated.
   */
  endPlayersPhase() {
    this._assertNotGameOver('endPlayersPhase');
    this._assertNoPendingInput('endPlayersPhase');
    this._assertNoActiveInterrupts('endPlayersPhase');

    if (this.state.current_phase !== PHASES.STATE_02_PLAYERS_PHASE) {
      throw new Error(
        `StateMachine.endPlayersPhase: Expected STATE_02_PLAYERS_PHASE (current=${this.state.current_phase}).`
      );
    }
    if (this.state.active_survivor_id !== null) {
      throw new Error(
        `StateMachine.endPlayersPhase: Survivor "${this.state.active_survivor_id}" is still active.`
      );
    }
    if (!this.state.areAllAliveSurvivorsActivated()) {
      const remaining = this.state
        .getAliveSurvivors()
        .filter((s) => !s.has_activated_this_turn)
        .map((s) => s.id);
      throw new Error(
        `StateMachine.endPlayersPhase: Cannot exit Players Phase until all alive survivors activate (pending: ${remaining.join(', ')}).`
      );
    }

    if (this.checkWinLoss()) {
      return;
    }
    this.transitionTo(PHASES.STATE_03A_ZOMBIE_ACT_1);
  }

  /**
   * Complete STATE_03A_ZOMBIE_ACT_1 -> CHECK_WIN_LOSS -> STATE_03B_RUNNER_ACT_2.
   */
  completeZombieAct1() {
    this._assertNotGameOver('completeZombieAct1');
    this._assertNoPendingInput('completeZombieAct1');
    this._assertNoActiveInterrupts('completeZombieAct1');

    if (this.state.current_phase !== PHASES.STATE_03A_ZOMBIE_ACT_1) {
      throw new Error(
        `StateMachine.completeZombieAct1: Expected STATE_03A_ZOMBIE_ACT_1 (current=${this.state.current_phase}).`
      );
    }

    this.eventBus.emit(EVENTS.ZOMBIE_ACT_1_COMPLETED, {
      turn_number: this.state.turn_number,
    });
    if (this.checkWinLoss()) {
      return;
    }
    this.transitionTo(PHASES.STATE_03B_RUNNER_ACT_2);
  }

  /**
   * Complete STATE_03B_RUNNER_ACT_2 -> CHECK_WIN_LOSS -> STATE_03C_ZOMBIE_SPAWN.
   */
  completeRunnerAct2() {
    this._assertNotGameOver('completeRunnerAct2');
    this._assertNoPendingInput('completeRunnerAct2');
    this._assertNoActiveInterrupts('completeRunnerAct2');

    if (this.state.current_phase !== PHASES.STATE_03B_RUNNER_ACT_2) {
      throw new Error(
        `StateMachine.completeRunnerAct2: Expected STATE_03B_RUNNER_ACT_2 (current=${this.state.current_phase}).`
      );
    }

    this.eventBus.emit(EVENTS.RUNNER_ACT_2_COMPLETED, {
      turn_number: this.state.turn_number,
    });
    if (this.checkWinLoss()) {
      return;
    }
    this.transitionTo(PHASES.STATE_03C_ZOMBIE_SPAWN);
  }

  /**
   * Complete STATE_03C_ZOMBIE_SPAWN -> CHECK_WIN_LOSS -> STATE_04_END_PHASE.
   */
  completeZombieSpawn() {
    this._assertNotGameOver('completeZombieSpawn');
    this._assertNoPendingInput('completeZombieSpawn');
    this._assertNoActiveInterrupts('completeZombieSpawn');

    if (this.state.current_phase !== PHASES.STATE_03C_ZOMBIE_SPAWN) {
      throw new Error(
        `StateMachine.completeZombieSpawn: Expected STATE_03C_ZOMBIE_SPAWN (current=${this.state.current_phase}).`
      );
    }

    this.eventBus.emit(EVENTS.ZOMBIE_SPAWN_COMPLETED, {
      turn_number: this.state.turn_number,
    });
    if (this.checkWinLoss()) {
      return;
    }
    this.transitionTo(PHASES.STATE_04_END_PHASE);
  }

  /**
   * Complete STATE_04_END_PHASE -> CHECK_WIN_LOSS -> STATE_01_TURN_START.
   */
  completeEndPhase() {
    this._assertNotGameOver('completeEndPhase');
    this._assertNoPendingInput('completeEndPhase');
    this._assertNoActiveInterrupts('completeEndPhase');

    if (this.state.current_phase !== PHASES.STATE_04_END_PHASE) {
      throw new Error(
        `StateMachine.completeEndPhase: Expected STATE_04_END_PHASE (current=${this.state.current_phase}).`
      );
    }

    if (this.checkWinLoss()) {
      return;
    }
    this.transitionTo(PHASES.STATE_01_TURN_START);
  }

  /**
   * Convenience stepper for advancing one phase along the closed loop.
   */
  advancePhase() {
    switch (this.state.current_phase) {
      case PHASES.STATE_01_TURN_START:
        this.beginPlayersPhase();
        return;
      case PHASES.STATE_02_PLAYERS_PHASE:
        this.endPlayersPhase();
        return;
      case PHASES.STATE_03A_ZOMBIE_ACT_1:
        this.completeZombieAct1();
        return;
      case PHASES.STATE_03B_RUNNER_ACT_2:
        this.completeRunnerAct2();
        return;
      case PHASES.STATE_03C_ZOMBIE_SPAWN:
        this.completeZombieSpawn();
        return;
      case PHASES.STATE_04_END_PHASE:
        this.completeEndPhase();
        return;
      default:
        throw new Error(
          `StateMachine.advancePhase: Cannot advance from phase "${this.state.current_phase}".`
        );
    }
  }

  /**
   * Push one of the 5 official interrupt subroutines onto the LIFO interrupt_stack.
   * @param {string} interruptType
   * @param {object} [payload]
   * @returns {object} Created InterruptFrame
   */
  pushInterrupt(interruptType, payload = {}) {
    this._assertNotGameOver('pushInterrupt');
    this._assertNoPendingInput('pushInterrupt');

    if (this.state.current_phase === PHASES.STATE_00_SETUP) {
      throw new Error('StateMachine.pushInterrupt: Cannot push interrupts before STATE_00_SETUP completes.');
    }
    if (!Object.values(INTERRUPT_TYPES).includes(interruptType)) {
      throw new Error(
        `StateMachine.pushInterrupt: Unknown interrupt type "${String(interruptType)}".`
      );
    }

    this._interruptSeq += 1;
    const parent =
      this.state.interrupt_stack.length > 0
        ? this.state.interrupt_stack[this.state.interrupt_stack.length - 1]
        : null;

    const frame = {
      id: `int_${this._interruptSeq}`,
      type: interruptType,
      return_phase: this.state.current_phase,
      parent_interrupt_id: parent ? parent.id : null,
      payload: structuredClone(payload),
      status: 'ACTIVE',
      resolved_inputs: [],
      result: null,
    };

    this.state.interrupt_stack.push(frame);
    this.eventBus.emit(EVENTS.INTERRUPT_PUSHED, {
      frame: structuredClone(frame),
      stack_depth: this.state.interrupt_stack.length,
    });
    return frame;
  }

  /**
   * Pause core execution for a mandatory player decision (e.g. ADJ-02 wound allocation, ADJ-03 Abomination path).
   * @param {string} promptType
   * @param {object} [payload]
   * @returns {object} PendingInputRequest
   */
  requestPendingInput(promptType, payload = {}) {
    this._assertNotGameOver('requestPendingInput');

    if (this.state.current_phase === PHASES.STATE_00_SETUP) {
      throw new Error('StateMachine.requestPendingInput: Cannot pause for input before setup completes.');
    }
    if (this.state.pending_input !== null) {
      throw new Error(
        `StateMachine.requestPendingInput: Another PENDING_INPUT ("${this.state.pending_input.prompt_type}") is already active.`
      );
    }
    if (!Object.values(PENDING_INPUT_TYPES).includes(promptType)) {
      throw new Error(
        `StateMachine.requestPendingInput: Unknown prompt_type "${String(promptType)}".`
      );
    }

    this._pendingInputSeq += 1;
    const topFrame =
      this.state.interrupt_stack.length > 0
        ? this.state.interrupt_stack[this.state.interrupt_stack.length - 1]
        : null;

    if (topFrame) {
      topFrame.status = 'PAUSED_FOR_INPUT';
    }

    const request = {
      id: `input_${this._pendingInputSeq}`,
      prompt_type: promptType,
      interrupt_frame_id: topFrame ? topFrame.id : null,
      return_phase: this.state.current_phase,
      payload: structuredClone(payload),
    };

    this.state.pending_input = request;
    this.eventBus.emit(EVENTS.PENDING_INPUT_REQUESTED, {
      request: structuredClone(request),
    });
    return request;
  }

  /**
   * Resume core execution by supplying a validated player response to the active PENDING_INPUT.
   * @param {object} response
   * @returns {{ request: object, response: object }}
   */
  resolvePendingInput(response) {
    this._assertNotGameOver('resolvePendingInput');

    if (this.state.pending_input === null) {
      throw new Error('StateMachine.resolvePendingInput: No active PENDING_INPUT to resolve.');
    }
    if (response === null || response === undefined || typeof response !== 'object') {
      throw new Error('StateMachine.resolvePendingInput: Response must be a non-null object.');
    }

    const request = this.state.pending_input;

    // Validate against allowed_choices if the prompt declared discrete options
    if (Array.isArray(request.payload?.allowed_choices)) {
      if (!request.payload.allowed_choices.includes(response.choice)) {
        throw new Error(
          `StateMachine.resolvePendingInput: Invalid choice "${String(response.choice)}" for prompt "${request.prompt_type}". Allowed: [${request.payload.allowed_choices.join(', ')}].`
        );
      }
    }

    if (request.interrupt_frame_id !== null) {
      const linkedFrame = this.state.interrupt_stack.find(
        (f) => f.id === request.interrupt_frame_id
      );
      if (!linkedFrame) {
        throw new Error(
          `StateMachine.resolvePendingInput: Linked interrupt frame "${request.interrupt_frame_id}" missing from interrupt_stack.`
        );
      }
      linkedFrame.resolved_inputs.push({
        request_id: request.id,
        prompt_type: request.prompt_type,
        response: structuredClone(response),
      });
      linkedFrame.status = 'ACTIVE';
    }

    this.state.pending_input = null;
    const record = {
      request: structuredClone(request),
      response: structuredClone(response),
    };
    this.eventBus.emit(EVENTS.PENDING_INPUT_RESOLVED, record);
    return record;
  }

  /**
   * Pop the top interrupt frame (strict LIFO), emit INTERRUPT_POPPED, run CHECK_WIN_LOSS,
   * and return control to the exact interrupted state (unless GAME_OVER triggered).
   * @param {any} [result=null]
   * @returns {{ frame: object, returned_to_phase: string, game_over: object | null }}
   */
  popInterrupt(result = null) {
    this._assertNotGameOver('popInterrupt');
    this._assertNoPendingInput('popInterrupt');

    if (this.state.interrupt_stack.length === 0) {
      throw new Error('StateMachine.popInterrupt: interrupt_stack is empty.');
    }

    const frame = this.state.interrupt_stack.pop();
    frame.status = 'RESOLVED';
    frame.result = result;

    this.eventBus.emit(EVENTS.INTERRUPT_POPPED, {
      frame: structuredClone(frame),
      returned_to_phase: frame.return_phase,
      remaining_stack_depth: this.state.interrupt_stack.length,
    });

    const gameOver = this.checkWinLoss();
    if (!gameOver && this.state.current_phase !== frame.return_phase) {
      throw new Error(
        `StateMachine.popInterrupt: Phase drift detected (expected "${frame.return_phase}", found "${this.state.current_phase}").`
      );
    }

    return {
      frame,
      returned_to_phase: this.state.current_phase,
      game_over: gameOver,
    };
  }

  /**
   * Add non-permanent noise to a zone obeying ADJ-06 (18-token hard pool cap) and emit update.
   * @param {string} zoneId
   * @param {number} [amount=1]
   */
  addNoise(zoneId, amount = 1) {
    this._assertNotGameOver('addNoise');
    const result = this.state.addNoiseToken(zoneId, amount);
    this.eventBus.emit(EVENTS.NOISE_POOL_UPDATED, {
      zone_id: result.zone_id,
      added: result.added,
      remaining_pool: result.remaining_pool,
      pool_max: this.state.noise_token_pool_max,
    });
    return result;
  }

  /**
   * Grant XP to a survivor, updating danger_level, immediate Yellow +1 AP (NODE_H3_05),
   * and team_max_danger_level (p. 9, 14 / ADJ-12).
   * @param {string} survivorId
   * @param {number} xpDelta
   */
  grantXp(survivorId, xpDelta) {
    this._assertNotGameOver('grantXp');
    if (!Number.isInteger(xpDelta) || xpDelta < 1) {
      throw new Error(`StateMachine.grantXp: xpDelta must be a positive integer, received ${xpDelta}.`);
    }

    const survivor = this.state.getSurvivor(survivorId);
    if (!survivor.is_alive) {
      throw new Error(`StateMachine.grantXp: Survivor "${survivorId}" is dead.`);
    }

    const prevXp = survivor.xp;
    const prevLevel = survivor.danger_level;
    survivor.xp += xpDelta;
    const nextLevel = computeDangerLevelFromXp(survivor.xp);
    survivor.danger_level = nextLevel;

    this.eventBus.emit(EVENTS.SURVIVOR_XP_UPDATED, {
      survivor_id: survivor.id,
      previous_xp: prevXp,
      xp: survivor.xp,
      danger_level: nextLevel,
    });

    if (DANGER_LEVEL_RANK[nextLevel] > DANGER_LEVEL_RANK[prevLevel]) {
      // Crossing BLUE -> YELLOW grants +1 AP immediately usable this turn (NODE_H3_05)
      if (prevLevel === DANGER_LEVELS.BLUE) {
        const prevAp = survivor.ap_remaining;
        survivor.ap_remaining += 1;
        this.eventBus.emit(EVENTS.SURVIVOR_AP_UPDATED, {
          survivor_id: survivor.id,
          previous_ap: prevAp,
          ap_remaining: survivor.ap_remaining,
        });
      }

      this.eventBus.emit(EVENTS.SURVIVOR_DANGER_LEVEL_CHANGED, {
        survivor_id: survivor.id,
        previous: prevLevel,
        current: nextLevel,
      });

      const teamDl = this.state.recomputeTeamMaxDangerLevel();
      if (teamDl.changed) {
        this.eventBus.emit(EVENTS.TEAM_MAX_DANGER_LEVEL_CHANGED, {
          previous: teamDl.previous,
          current: teamDl.current,
        });
      }
    }
  }

  /**
   * Apply survivor death (INT_SURVIVOR_DEATH state effect):
   * marks is_alive=false, discards non-wound gear, recomputes team_max_danger_level,
   * and executes CHECK_WIN_LOSS.
   * @param {string} survivorId
   * @param {string} [reason='WOUNDS_REACHED_2']
   */
  killSurvivor(survivorId, reason = 'WOUNDS_REACHED_2') {
    this._assertNotGameOver('killSurvivor');

    const survivor = this.state.getSurvivor(survivorId);
    if (!survivor.is_alive) {
      throw new Error(`StateMachine.killSurvivor: Survivor "${survivorId}" is already dead.`);
    }

    survivor.is_alive = false;
    survivor.wounds_count = 2;
    survivor.ap_remaining = 0;

    // Discard all non-wound, reshuffle-eligible cards to equipment_discard (Bug #3: exclude set-aside cards)
    for (const card of [...survivor.hand_slots, ...survivor.reserve_slots]) {
      if (!card.is_wound && !EQUIPMENT_RESHUFFLE_EXCLUDED_IDS.includes(card.card_id)) {
        this.state.equipment_discard.push(card.card_id);
      }
    }
    survivor.hand_slots = [];
    survivor.reserve_slots = [];

    if (this.state.active_survivor_id === survivor.id) {
      this.state.active_survivor_id = null;
    }

    this.eventBus.emit(EVENTS.SURVIVOR_DIED, {
      survivor_id: survivor.id,
      reason,
      alive_remaining: this.state.getAliveSurvivorCount(),
    });

    const teamDl = this.state.recomputeTeamMaxDangerLevel();
    if (teamDl.changed) {
      this.eventBus.emit(EVENTS.TEAM_MAX_DANGER_LEVEL_CHANGED, {
        previous: teamDl.previous,
        current: teamDl.current,
      });
    }

    return this.checkWinLoss();
  }

  /**
   * Mark a mission objective completed and immediately run CHECK_WIN_LOSS.
   * @param {string} objectiveId
   */
  completeObjective(objectiveId) {
    this._assertNotGameOver('completeObjective');

    const obj = this.state.mission.objectives.find((o) => o.id === objectiveId);
    if (!obj) {
      throw new Error(`StateMachine.completeObjective: Unknown objective id "${String(objectiveId)}".`);
    }
    if (obj.completed) {
      throw new Error(`StateMachine.completeObjective: Objective "${objectiveId}" is already completed.`);
    }

    obj.completed = true;
    this.eventBus.emit(EVENTS.OBJECTIVE_COMPLETED, {
      objective_id: obj.id,
      turn_number: this.state.turn_number,
    });

    return this.checkWinLoss();
  }

  /**
   * Trigger a mission-specific loss condition (e.g. Mission 07 Zombie Exit >= 4) and run CHECK_WIN_LOSS.
   * @param {string} reason
   */
  triggerMissionLoss(reason) {
    this._assertNotGameOver('triggerMissionLoss');
    if (typeof reason !== 'string' || reason.trim().length === 0) {
      throw new Error('StateMachine.triggerMissionLoss: Non-empty reason string is required.');
    }
    this.state.mission.loss_condition_triggered = true;
    this.state.mission.loss_reason = reason;
    return this.checkWinLoss();
  }

  /**
   * CHECK_WIN_LOSS (SPEC_LOCK_V4.md Section 2, p. 4):
   * Immediately halts the loop into STATE_99_GAME_OVER on LOSS (alive == 0 or mission loss)
   * or WIN (all required mission objectives completed).
   * @returns {{ outcome: 'WIN'|'LOSS', reason: string, turn_number: number } | null}
   */
  checkWinLoss() {
    if (this.state.current_phase === PHASES.STATE_99_GAME_OVER) {
      return this.state.game_over;
    }

    const aliveCount = this.state.getAliveSurvivorCount();
    const objectives = this.state.mission.objectives;
    const requiredObjectives = objectives.filter((o) => o.required_for_win !== false);
    const allObjectivesCompleted =
      requiredObjectives.length > 0 && requiredObjectives.every((o) => o.completed === true);

    let outcome = null;
    let reason = null;

    if (aliveCount === 0) {
      outcome = 'LOSS';
      reason = 'ALL_SURVIVORS_DEAD';
    } else if (this.state.mission.loss_condition_triggered) {
      outcome = 'LOSS';
      reason = this.state.mission.loss_reason || 'MISSION_LOSS_CONDITION';
    } else if (allObjectivesCompleted) {
      outcome = 'WIN';
      reason = 'ALL_OBJECTIVES_COMPLETED';
    }

    this.eventBus.emit(EVENTS.WIN_LOSS_CHECKED, {
      turn_number: this.state.turn_number,
      alive_survivor_count: aliveCount,
      all_objectives_completed: allObjectivesCompleted,
      outcome,
    });

    if (outcome !== null) {
      this.state.pending_input = null;
      this.state.interrupt_stack = [];
      this.state.active_survivor_id = null;
      this.state.game_over = {
        outcome,
        reason,
        turn_number: this.state.turn_number,
      };
      this.transitionTo(PHASES.STATE_99_GAME_OVER);
      this.eventBus.emit(EVENTS.GAME_OVER, structuredClone(this.state.game_over));
      return this.state.game_over;
    }

    return null;
  }

  /**
   * M3: Export StateMachine runtime sequence counters.
   * @returns {{ interrupt_seq: number, pending_input_seq: number }}
   */
  serializeRuntime() {
    return {
      interrupt_seq: this._interruptSeq,
      pending_input_seq: this._pendingInputSeq,
    };
  }

  /**
   * M3: Restore StateMachine runtime sequence counters.
   * @param {object} data
   */
  deserializeRuntime(data) {
    if (!data || typeof data !== 'object') {
      throw new Error('StateMachine.deserializeRuntime: Invalid runtime payload.');
    }
    this._interruptSeq = Number.isInteger(data.interrupt_seq) ? data.interrupt_seq : 0;
    this._pendingInputSeq = Number.isInteger(data.pending_input_seq) ? data.pending_input_seq : 0;
  }
}
