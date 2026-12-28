# PROJECT_RULES.md — Zombicide V4 (HTML5 / ES6)

## 0. Authoritative Single Source of Truth (SSOT)
- The ONLY authoritative game specification is **`SPEC_LOCK_V4.md`** (`6/6 LOCKED`, including `ADJ-01` through `ADJ-19`).
- Ignore any older draft logs, prior repositories, or superseded rulesets.
- **Rule Priority Hierarchy** (strict override order on conflict):
  1. Mission Special Rules
  2. Skill / Equipment Card Rules
  3. Core Rules
  4. Turn Summary

---

## 1. STRICT UI / LOGIC DECOUPLING (DUMB UI LAW)
- All pure game state, rules, topology, combat, AI, skills, decks, and state transitions MUST live strictly inside `src/core/`.
- Files under `src/core/` MUST NEVER reference, import, or touch `window`, `document`, DOM APIs, Canvas, WebGL, localStorage, or CSS. `src/core/` must remain 100% executable in headless Node.js.
- Future files under `src/ui/` are strictly FORBIDDEN from declaring, caching, or mutating any game state variables (including but not limited to `turn_number`, `current_phase`, `ap_remaining`, `wounds_count`, `hand_slots`, `reserve_slots`, `noise_tokens`, `miniature_pool`, `team_max_danger_level`).
- Future `src/ui/` modules may ONLY:
  1. Invoke explicit core intent methods on the headless engine.
  2. Subscribe to registered `EventBus` events and render read-only snapshots emitted/exposed by `src/core/`.

---

## 2. ZERO-MOCK & ZERO-SHELL LAW
- NEVER hardcode dummy state, fake return values, placeholder progress, `// TODO`, or empty stub handlers inside any active milestone scope.
- Every exposed function, state transition, and event emission in a milestone must perform real SSOT logic and pass real assertions.
- Do not build out-of-scope features ahead of the approved milestone.

---

## 3. FAIL-LOUDLY CONTRACT
- Throw explicit `Error` exceptions (never silently return `false`, `null`, or swallow failures) on:
  - Illegal state machine transitions (e.g., skipping phases, advancing after `STATE_99_GAME_OVER`, advancing while `interrupt_stack` or `pending_input` is unresolved).
  - Unregistered `EventBus` event names or invalid listener arguments.
  - Invalid SSOT inputs or invariant violations (e.g., `survivor_count` outside `2..6`, diagonal edge directions outside `{N, S, E, W}`, negative pool counts, double-activating a survivor in the same turn).
  - Missing core contracts or unhandled `PENDING_INPUT` prompts.

---

## 4. MANDATORY PROOF OF WORK
- No milestone or task is considered complete until automated verification tests are executed via Node.js CLI (`node tests/...`) with zero failures.
- Raw terminal stdout from the test execution MUST be pasted verbatim in the milestone completion report.
