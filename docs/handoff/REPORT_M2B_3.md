# REPORT_M2B_3: Milestone 2B-3 — Visual Revisions, 5 Source-Audit Bug Fixes, Full PENDING_INPUT Modals, Death/Victory Cut-Ins & Character ID Page (100% Milestone 2 Complete)

- **Status:** COMPLETE — Ready for Final Milestone 2 Global Audit & Sign-Off (Holding before Milestone 3)
- **Authoritative Spec:** `SPEC_LOCK_V4.md` (6/6 LOCKED, `ADJ-01`–`ADJ-19`) & `PROJECT_RULES.md` (DUMB UI LAW / SEALED CORE)
- **Workspace Root:** `/home/antigravity/zombicide-v4-html5`

---

## 1. Mandatory Safety Checkpoint & Sealed Core Verification

- **M2B-2 Backup Created:** Approved M2B-2 UI files (`index.html` and `src/ui/*`) backed up into `docs/backups/m2b2_checkpoint/`.
- **Sealed Core SHA-256 (`docs/backups/m2a_checkpoint/core_sha256.txt`):** **13 / 13 OK** (zero edits to `src/core/`).
- **Diagnostic Untouched:** `map_inspector.html` and `src/ui/map_inspector.js` left untouched.
- **Core & Grouping Tests:**
  - `npm test` (all 7 Milestone 1 suites): **42 / 42 PASS**
  - `node tests/m2b1_zombie_grouping.test.js`: **4 / 4 PASS**
  - `node --check src/ui/*.js`: **ALL PASS**

---

## 2. Static Dumb UI Audits (Zero-Tolerance Proof)

| Audit Command | Production UI Result | Notes |
| --- | --- | --- |
| `rg -n "_state\|_eventBus\|node:\|DataLoader" src/ui/` | **0 violations** | Only `BrowserDataLoader.js`, untouched `map_inspector.js`, and `import { loadAllFromBrowser } from './BrowserDataLoader.js'` in `app.js`. Also fixed `VfxController.js` to use public `mapRenderer.getLastSnapMeta()`. |
| `rg -n "TODO\|FIXME\|mock\|placeholder" src/ui/ index.html` | **0 matches** | Zero shells, zero mocks, zero placeholders. |
| `rg -n "crowd-picker" src/ui/ index.html` | **0 matches** | Floating map overlay `#crowd-picker` completely removed from HTML, CSS, and JS. |

---

## 3. M2B-2 Visual Revisions & 5 Source-Audit Bug Fixes Implemented

| # | Item | Implementation Summary | Files Modified |
| --- | --- | --- | --- |
| **Rev #1** | **v1.3 Steel-Blue Half-Fan Radial Menu** | Replaced 360° orange donut with ~170° metallic steel-blue half-fan (`#2c3748 → #171e29`, cyan borders `#64748b`/`#7dd3fc`/`#38bdf8`) anchored strictly beside the active survivor (`overlapsStandee === false`), auto-flipping left near the sidebar. Uses concise Chinese labels ONLY (`移動`/`開車`, `戰鬥`, `搜索`, `開門`, `整理`, `其他`) paired with 6 clean white-stroke SVG line icons (zero OS emojis) and enforces `ADJ-09` car whitelist. Also lifted `.survivor-anchor.is-active` (`translateZ(24px)`) so the active standee is always directly clickable above same-zone teammates in 2.5D tilted view. | `src/ui/app.js`, `src/ui/styles.css`, `src/ui/MapRenderer.js` |
| **Rev #2** | **Sidebar Same-Zone Squad Strip** | Removed `#crowd-picker` floating map overlay completely (`0` matches). Added compact `#same-zone-squad-strip` (`同格隊友 / Same-Zone Squad`) directly below the Survivor Card in the right scrollable sidebar showing same-zone teammates (mini portrait, name, AP diamonds, `ACTIVE`/`DONE` pill) without obscuring a single pixel of the map. | `index.html`, `src/ui/SidebarRenderer.js`, `src/ui/app.js`, `src/ui/styles.css` |
| **Fix #3** | **Smooth Single-Zombie Sliding (`zombie:moved`)** | Added `MapRenderer.animateZombieSlideGhost(fromZone, toZone, zombieType, snap, stepMs)` and wired `zombie:moved` in `app.js` so individual and cohort zombie moves glide smoothly at `1x`/`2x` speed instead of teleporting. | `src/ui/MapRenderer.js`, `src/ui/app.js` |
| **Fix #4** | **Manhole Multi-Zone Spawn Consolidation** | Preserved active Manhole card metadata in `uiState.activeManholeBatch` across all `MANHOLE_SPAWN` events from the same draw, flushing via microtask into ONE consolidated Manhole Crisis Confirm card listing all affected manhole zones and counts while pulsing every affected manhole on the board. | `src/ui/app.js`, `src/ui/VfxController.js`, `src/ui/styles.css` |
| **Fix #5** | **Vehicle Drive Round-Trip Attack Key** | Tracked `action:car_zone_entered`'s `step_index` (`0`, `1`, `2`) and keyed `uiState.pendingCarAttackSteps` by integer `step_index` instead of `zone_id` so round-trip `A → B → A` drives preserve every step's combat feedback. | `src/ui/app.js` |
| **Fix #6** | **Auto-Detect Same-Zone Car Search** | Updated Radial Menu `搜索` handler so on `STREET` zones with 1 searchable car (skipping already-searched Pimpmobiles) it automatically passes `car_id`, and with 2+ searchable cars it opens a compact vehicle selector. | `src/ui/app.js` |
| **Fix #7** | **Real `SKILL_REROLL` Dice Count & Dice Replay** | Tracked `uiState.lastCombatRoll` (`totalDice`, `accuracy`, `rollBonus`, `weaponIds`, `zoneId`) on `combat:dice_rolled`; `SKILL_REROLL` now passes real `totalDice` (or prompts `1–6` dice if none) and replays the re-rolled dice on `#dice-stage` with the 2-bounce animation. | `src/ui/app.js` |

---

## 4. Milestone 2B-3 New Features (100% of Milestone 2 UI)

### 4.1 Full V4 `PENDING_INPUT` Interactive Decision Modals (`ModalController.js` + `app.js`)
Replaced raw `#global-banner` JSON dumps with mandatory, non-dismissible dark-mode + warm-orange decision modals wired strictly to `engine.resolvePendingInput(...)` (with automatic Zombies' Phase resumption using exact core constants `STATE_03A_ZOMBIE_ACT_1`, `STATE_03B_RUNNER_ACT_2`, `STATE_03C_ZOMBIE_SPAWN`, `STATE_04_END_PHASE`):
- **`WOUND_ALLOCATION` (`ADJ-02`):** Remaining wounds badge + survivor cards with portraits, HP/wounds, Goalie Mask (`4+` shield) badge, and fatal-wound warning.
- **`EQUIPMENT_DISCARD_ON_WOUND` (`ADJ-13`):** Displays the wounded survivor's non-wound equipment cards (even with empty reserve slots) with card art, slot area, and stats.
- **`IS_THAT_ALL_NEGATE_CHOICE`:** Displays discardable equipment cards alongside an explicit **`跳過並承受傷害 / SKIP`** button (`#btn-pending-skip`).
- **`RANGED_TARGET_PRIORITY_TIE` (`ADJ-10`):** Displays remaining hits, damage per hit, and candidate cards for the tied priority tier (`SURVIVORS` with Friendly Fire highlight, `WALKERS`, `FATTIES_ABOMINATIONS`, `RUNNERS`).
- **`ABOMINATION_SPLIT_CHOICE` / `ABOMINATION_PATH_CHOICE` (`ADJ-03`):** Displays candidate branch zone cards while pulsing those zones on the 2.5D map.
- **`LEVEL_UP_SKILL_CHOICE`:** Orange (2-choose-1) / Red (3-choose-1) modal displaying full untruncated official skill names and descriptions.
- **`BUILDING_SPAWN_ROOM_ORDER`:** Integrated cleanly with the map room-ordering highlight bar and 1-click `⚡ 自動順序 / Auto Order` button.

### 4.2 Mid-Game Survivor Death Grayscale Cut-In (`VfxController.js`)
- Listens to `survivor:died` when `alive_remaining > 0`.
- Renders `#death-cutin` centered over the battlefield with the fallen survivor's large portrait smoothly transitioning from full color to **`filter: grayscale(1) contrast(1.08) brightness(0.84)`** (`1.8s` at `1x`, `0.9s` at `2x`, tap to dismiss).

### 4.3 Full-Screen Character ID & 4-Tier Skill Tree Subpage (`ModalController.js` + `SidebarRenderer.js`)
- Clicking the active/inspected survivor's portrait (`#btn-open-char-id`, marked with a subtle `ID` pill) opens the opaque `#char-id-overlay` subpage.
- Features squad switcher tabs, large portrait, role, `ADJ-19` bio notes, HP/AP/XP bar, current Hand + Reserve equipment cards, full 4-tier skill tree (`BLUE` / `YELLOW` / `ORANGE` / `RED` all visible cleanly above the fold at `1280×720` with unlocked vs. locked states), and `← 返回戰場地圖` (`#btn-close-char-id`).

### 4.4 End-of-Game Screens (`MISSION COMPLETE` / `YOU DIE`)
- Listens to `game:over` and `snap.current_phase === 'STATE_99_GAME_OVER'`.
- Renders `#game-over-overlay` in bold green/gold (`MISSION COMPLETE`) or crimson (`YOU DIE`), displaying Turn count, total zombies killed (`combat:zombie_killed` EventBus telemetry), surviving teammates / loss reason, and single-line `🔄 重新開始 / Restart Mission` + `🏠 返回主畫面 / Return to Title` actions.

---

## 5. Headless Chrome Playwright E2E Audit Results

Executed via Python Playwright + `/usr/bin/google-chrome`:
- **`console.error`:** `0`
- **`pageerror`:** `0`
- **Broken `<img>`:** `0`
- **Viewport Overflow (`1280×720` & `915×412`):** `0`
- **Half-Fan Radial Check:** `side: "right"`, `hasSteelGrad: true`, `svgIcons: 6`, `labels: ["移動", "戰鬥", "搜索", "開門", "整理", "其他"]`, `overlapsStandee: false`.
- **Character ID Check:** `tabs: 4`, `tiers: 4`, `unlocked: 1`, `locked: 6`, tab switching (`Wanda → Amy`) & close verified.
- **M06 Sidebar Squad Check:** `inSidebar: true`, `chipCount: 5` (`Amy`, `Doug`, `Josh`, `Ned`, `Phil`), `crowdPickerExists: false`.
- **Live Gameplay `PENDING_INPUT` & Death Cut-In:** Verified real M00 `EQUIPMENT_DISCARD_ON_WOUND` & `WOUND_ALLOCATION` modals + real Zombies' Phase auto-resume + real mid-game `Josh` death cut-in (`filter: grayscale(1) contrast(1.08) brightness(0.84)`).
- **All 7 `PENDING_INPUT` Renderers:** Verified all 6 modal renderers (`WOUND_ALLOCATION`, `EQUIPMENT_DISCARD_ON_WOUND`, `IS_THAT_ALL_NEGATE_CHOICE`, `RANGED_TARGET_PRIORITY_TIE`, `ABOMINATION_SPLIT_CHOICE`, `LEVEL_UP_SKILL_CHOICE`) plus real M00 multi-room `INT_BUILDING_SPAWN` / `BUILDING_SPAWN_ROOM_ORDER`.
- **Game Over & Restart Check:** Verified `YOU DIE` screen (`Turn 7`, `0 / 4 Survivors`, Restart Mission cleanly resets game and hides overlay).

---

## 6. Uploaded Handoff Deliverables (`AG_Handoff`)

1. **`M2B_3_PREVIEW/` (5 Verified PNG Screenshots):**
   - `M2B3_half_fan_radial.png`
   - `M2B3_m06_sidebar_squad.png`
   - `M2B3_char_id_page.png`
   - `M2B3_death_grayscale.png`
   - `M2B3_game_over.png`
2. **`CODE_AUDIT_M2B_3/` (All 9 Production UI Source Files as `.txt`):**
   - `index.html.txt`
   - `styles.css.txt`
   - `BrowserDataLoader.js.txt`
   - `AssetRegistry.js.txt`
   - `MapRenderer.js.txt`
   - `SidebarRenderer.js.txt`
   - `VfxController.js.txt`
   - `ModalController.js.txt`
   - `app.js.txt`
3. **`REPORT_M2B_3`** (Google Doc inside `AG_Handoff`).

**STOP GATE:** Milestone 2 (100% UI) is complete and ready for final audit sign-off before Milestone 3 (`localStorage` Save/Load Serialization & Final Polish).
