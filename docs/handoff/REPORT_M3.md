# REPORT_M3 — Milestone 3: Airtight Save/Load Serialization (`localStorage` + JSON File Backup)

**Status:** COMPLETE — Ready for Final Milestone 3 Global Source Audit & Sign-Off
**Spec Authority:** `SPEC_LOCK_V4.md` (6/6 LOCKED) & `PROJECT_RULES.md` (DUMB UI LAW)
**Safety Checkpoint:** Sealed Milestone 2 baseline backed up to `docs/backups/m2_final_checkpoint/`.

---

## 1. Core & Sub-Engine Serialization Architecture (`src/core/`)

Zero gameplay rules or UI layouts were altered; all core modules remain 100% browser-safe (zero `localStorage`/`window`/`document` or `node:*` imports outside `DataLoader.js`).

| Module | Added API | Serialized SSOT / Runtime State |
| :--- | :--- | :--- |
| `src/core/GameState.js` | `serialize()` / `deserialize(data)` | All SSOT fields (`turn_number`, `current_phase`, `first_player_index`, `survivor_count`, `active_survivor_id`, `interrupt_stack`, `pending_input`, `team_max_danger_level`, `miniature_pool`, `noise_token_pool_max`, `zombie_deck`, `zombie_discard`, `equipment_deck`, `equipment_discard`, `pimpmobile_pool`, `survivors`, `zombies`, `zones`, `edges`, `buildings`, `cars`, `mission`, `game_over`) with strict `schema_version: '4.0'` fail-loudly validation |
| `src/core/StateMachine.js` | `serializeRuntime()` / `deserializeRuntime(data)` | `_interruptSeq`, `_pendingInputSeq` |
| `src/core/ActionEngine.js` | `serializeRuntime()` / `deserializeRuntime(data)` | `_freeSearchReorganizeEligible` (Set ↔ Array), `_lastSearchDrawnCards` (Map ↔ entries) |
| `src/core/CombatEngine.js` | `serializeRuntime()` / `deserializeRuntime(data)` | `_pendingTargetAllocation`, `_pendingLevelUpQueue`, `_pendingCarZoneQueue` |
| `src/core/ZombieEngine.js` | `serializeRuntime()` / `deserializeRuntime(data)` | `_taskStack`, `_zombieSeq` |
| `src/core/GameEngine.js` | `exportSavePayload()` / `loadFromSavePayload(payload)` | Full v4.0 envelope (`schema_version`, `saved_at`, `mission_id`, `mission_name`, `turn_number`, `current_phase`, `state`, `runtime`, `mission_meta`), topology validation, and `game:setup_completed` emit on restore |

---

## 2. Browser Persistence & JSON File Backup (`src/ui/`)

- **`src/ui/SaveManager.js`**: Pure browser storage adapter (`STORAGE_KEY = 'zombicide_v4_autosave'`) with `save`, `load`, `hasSave`, `getSaveMetadata`, `clearSave`, `downloadJsonBackup`, and `parseUploadedJson`. Surfaces `QuotaExceededError`, JSON syntax errors, and schema mismatches loudly.
- **Title Screen `Load Game / 讀取進度` (`index.html`, `src/ui/app.js`)**:
  - Disabled with `尚無存檔 / No Save Found` when no valid save exists.
  - Enabled with concise metadata (`M00 · Turn 1 · YYYY-MM-DD HH:MM`) when a valid v4.0 save exists; clicking creates a fresh `GameEngine`, calls `loadFromSavePayload()`, renders Map + Sidebar, and automatically re-opens any active `PENDING_INPUT` modal via `syncPendingInputUi()`.
- **Auto-Save & System Menu (`⚙ 系統`)**:
  - Auto-saves after mission launch and after every completed player action, phase transition, and `PENDING_INPUT` resolution (never during `STATE_00_SETUP`).
  - Added 3 System Menu buttons: `💾 立即存檔 / Save Now`, `📤 匯出存檔 (.json)`, and `📥 匯入存檔 (.json)`.

---

## 3. Verification Matrix (Proof of Work)

| Check | Result | Measured Evidence |
| :--- | :--- | :--- |
| M3 Save/Load Suite (`tests/m3_save_load.test.js`) | **PASS (4 / 4)** | T1 mid-turn round-trip (Turn, AP, unloaded `sawed_off`, `wounded`, Noise `17/18`, restored `FREE_REORGANIZE_AFTER_SEARCH`); T2A mid-`CombatEngine` `RANGED_TARGET_PRIORITY_TIE` resume; T2B mid-`ZombieEngine` `WOUND_ALLOCATION` + chained ADJ-13 `EQUIPMENT_DISCARD_ON_WOUND` resume to `STATE_04_END_PHASE`; T3 fail-loudly schema validation |
| All 7 M1 Regression Suites (`npm test`) | **PASS (42 / 42)** | `7 + 4 + 6 + 6 + 5 + 7 + 7 = 42 passed, 0 failed` |
| Static Audit 1 (`src/core/` browser safety) | **PASS** | `0` runtime matches for `node:\|localStorage\|window\|document` (excl. `DataLoader.js` & doc comment) |
| Static Audit 2 (`src/ui/` & `index.html` Dumb UI) | **PASS** | `0` matches for `_state\|_eventBus\|TODO\|FIXME\|mock\|placeholder` |
| Playwright Browser Reload & Resume E2E | **PASS** | Start M00 -> Search (`pistol`) + Make Noise (`17/18`, `1 AP`) -> `page.reload()` -> `Load Game` enabled (`M00 · Turn 1 · ...`) -> Click `Load Game` -> exact Turn `1`, `1 AP`, `["pan", "pistol"]`, `17/18` restored + JSON file import verified; `0 console.error`, `0 pageerror` |

---

## 4. Handoff Deliverables (`AG_Handoff`)

- **`CODE_AUDIT_M3`**: All 9 modified/new source files uploaded as `.txt` (`GameState.js.txt`, `StateMachine.js.txt`, `ActionEngine.js.txt`, `CombatEngine.js.txt`, `ZombieEngine.js.txt`, `GameEngine.js.txt`, `SaveManager.js.txt`, `app.js.txt`, `index.html.txt`).

**STOP GATE:** Holding here for final Milestone 3 source audit and sign-off.
