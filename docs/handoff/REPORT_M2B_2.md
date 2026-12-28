# REPORT_M2B_2 — Milestone 2B-2: M2B-1 Visual & Audit Fixes + Radial Menu, Sliding Movement, Dice/Molotov VFX, Fast-Flash Spawn, Trade & Crafting

**Status:** COMPLETE — Awaiting Visual & Global Source Audit Sign-off (STOP GATE before M2B-3)
**Authoritative Spec:** `SPEC_LOCK_V4.md` (6/6 LOCKED, `ADJ-01`–`ADJ-19`) & `PROJECT_RULES.md` (DUMB UI LAW)
**Visual Previews:** [M2B_2_PREVIEW Folder](https://drive.google.com/drive/folders/1wxdsYwIyciQ5OM8XvFLVkIlDsljSjplZ)
**Global Source Audit:** [CODE_AUDIT_M2B_2 Folder](https://drive.google.com/drive/folders/1qtyp3PSQi-33HYjHs5wS5Pp8nDhXu5af)

---

## 1. Safety Checkpoint & Sealed Core Verification

- **M2B-1 Rollback Checkpoint:** Backed up approved M2B-1 files (`index.html`, `tests/m2b1_zombie_grouping.test.js`, `src/ui/*`) to `/home/antigravity/zombicide-v4-html5/docs/backups/m2b1_checkpoint/` before any edits.
- **Sealed Core Fingerprint:** `sha256sum -c docs/backups/m2a_checkpoint/core_sha256.txt` -> **13 / 13 OK** (`0` modifications to `src/core/`).
- **Standalone Diagnostic Preserved:** `map_inspector.html` and `src/ui/map_inspector.js` remain completely untouched.

---

## 2. All 6 Folded M2B-1 User Feedback & Audit Fixes Verified

| Fix | Scope | Verification Result |
| --- | --- | --- |
| **Fix #1: Bold Enlarged Title Screen** | `index.html`, `src/ui/styles.css` | `.title-card` enlarged to `min(940px, 94vw)` (`940px` at `1280x720`), `.title-logo` scaled to `clamp(56px, 9.2vw, 108px)` (`108px` at `1280x720`), `New Game` and disabled M3 `Load Game` buttons side-by-side (`1fr 1fr`), zero overflow at `1280x720` and `915x412`. |
| **Fix #2: Crowded Zone Selection & Dynamic Offsets** | `src/ui/MapRenderer.js`, `src/ui/app.js`, `src/ui/styles.css` | Density scaling (`1.0` / `0.82` / `0.72`), inner survivor cluster + outer zombie ring, survivors strictly above zombies (`zIndex >= 60`, zombies `pointer-events: none`), plus floating `同格角色 / Pick Survivor` Crowd-Picker listing all 6 survivors in Mission 06 `7B:room_1`. |
| **Fix #3: Vehicle Seat Names (NO `P1`–`P3`) + Horizontal Counter-Rotation + Vehicle Popover** | `src/ui/MapRenderer.js`, `src/ui/app.js`, `src/ui/styles.css` | Zero `P1`/`P2`/`P3` labels anywhere; empty seats show `司機` (gold ring) / `空位` (blue ring); occupied seats render actual survivor name (`🛞 Wanda`) upright via `--car-rot` counter-rotation even on 90° horizontal roads; clicking vehicle opens Vehicle Popover with 4 occupant seat buttons and contextual car actions enforcing `ADJ-09`. |
| **Fix #4: Keyed Persistent DOM Updates** | `src/ui/MapRenderer.js` | Dedicated keyed `Map` registries for doors, tokens, vehicles, survivors, and grouped zombies update `left`/`top`/classes in-place without wiping `boardOverlayEl.innerHTML`, preserving smooth CSS sliding transitions (`transition: left, top`). |
| **Fix #5: Exact Pivot Zoom (`zoomBy`)** | `src/ui/MapRenderer.js` | Replaced `* 0.35` drift approximation with exact stage-space pivot formula around cursor / 2-finger pinch midpoint. |
| **Fix #6: XSS-Safe Text Rendering** | `src/ui/SidebarRenderer.js`, `src/ui/app.js`, `src/ui/ModalController.js`, `src/ui/VfxController.js` | Replaced dynamic `innerHTML` string interpolation with `document.createElement` + `textContent` builders across all dynamic mission, objective, survivor, skill, and equipment fields. |

---

## 3. Milestone 2B-2 Interactive Features Delivered

| Module | Implemented Features |
| --- | --- |
| `src/ui/VfxController.js` (NEW) | Serialized animation queue at `1x`/`2x` speed, Center 2-Bounce Dice Stage (`#dice-stage`) dropping exact `rolls.length` pipped dice with green `HIT` / red `MISS` badges + screen shake + target-zone pop text, dedicated Molotov blast/shockwave/embers VFX (no dice stage), and upper-left semi-transparent Fast-Flash Floating Spawn Cards highlighting only the active Danger Level row (auto-advance `1.0s`/`0.5s` on ordinary spawns, click to skip, explicit Confirm pause on `Abomination`, `Extra Activation`, `Manhole`, and `Aaahh!!`). |
| `src/ui/ModalController.js` (NEW) | Tap-to-Swap Reorganize & Trade Modal (1 AP `REORGANIZE_AND_TRADE` + 0-AP `FREE_REORGANIZE_AFTER_SEARCH`, partner tabs, Send/Discard, locked red Wounded cards, preserved `is_loaded === false` / `空彈`), 0-AP Crafting Modal (`craft_molotov` with `×2` badge for `2 cocktails are better than 1`, `craft_sniper_rifle`, Hand/Reserve placement + swap-out picker), and Skill Target Picker Modal (`Born leader`, `Medic`, `Destiny`, `Loud`). |
| `src/ui/app.js` + `index.html` + `src/ui/styles.css` | 6-wedge SVG Radial Action Menu (`Move`, `Combat`, `Search`, `Open Door`, `Trade`, `More`) enforcing `ADJ-09` visual car whitelist; Crowd-Picker & Vehicle Popovers; floating contextual Combat Bar (weapon & dual-wield selector, quick Reload, LOS/range highlights, pulsing red `誤傷警告 / FRIENDLY FIRE` badges); sliding path queue (`SURVIVOR_MOVED`, `CAR_DRIVEN` + `CAR_ATTACK_RESOLVED`, `ZOMBIE_SPLIT` animated ghosts, 5-for-1 merge halo pulse); multi-room `INT_BUILDING_SPAWN` click-ordering bar + 1-click `自動順序 / Auto Order`; `INT_AAAHH_SPAWN` alert + `acknowledgeInterrupt()`. |
| `src/ui/SidebarRenderer.js` | Auto-detected glowing 0-AP Craft buttons (`🔥 合成燃燒瓶`, `🎯 合成狙擊槍`), Post-Search `免費整理 (0 AP)` quick chip, clickable Active Skill trigger buttons (`Ninja`, `Born leader`, `Medic`, `Loud`, `Lock it down`, `Destiny`, `1 re-roll per turn` / `Lucky`), and quick `🔄 重裝 1AP` button on unloaded reloadable Hand weapons. |

All deferred M2B-3 features (full modals for remaining `PENDING_INPUT` prompts, mid-game Survivor Death grayscale cut-in, `MISSION COMPLETE` / `YOU DIE` overlays, Character ID & Skill Tree subpage) remain cleanly deferred while surfacing raw `PENDING_INPUT` loudly in `#global-banner`.

---

## 4. Static Dumb UI & Sealed Core Audits

### 4.1 Static Audit (`_state`, `_eventBus`, `node:`, `DataLoader`, `TODO/mock`)

```text
=== Audit 1: rg -n "_state|_eventBus|node:|DataLoader" src/ui/ ===
src/ui/BrowserDataLoader.js:19:    throw new Error(`BrowserDataLoader: Failed to fetch "${url}" (HTTP ${response.status} ${response.statusText}).`);
src/ui/BrowserDataLoader.js:53:export const BrowserDataLoader = Object.freeze({
src/ui/map_inspector.js:18:import { BrowserDataLoader } from './BrowserDataLoader.js';
src/ui/map_inspector.js:201:    const movableIds = getAdjacentMovableZones(engine._state, selectedId);
src/ui/map_inspector.js:202:    const outgoing = getOutgoingEdges(engine._state, selectedId);
src/ui/map_inspector.js:610:          setDoorOpen(engine._state, door.from, door.to, !isOpen, engine._eventBus);
src/ui/map_inspector.js:790:  const outgoing = getOutgoingEdges(engine._state, selectedId);
src/ui/map_inspector.js:936:    loadedGameData = await BrowserDataLoader.loadAllFromBrowser('./data');
src/ui/map_inspector.js:977:        setDoorOpen(engine._state, door.from, door.to, !currOpen, engine._eventBus);
src/ui/app.js:16:import { loadAllFromBrowser } from './BrowserDataLoader.js';

=== Audit 2: rg -n "TODO|FIXME|mock|placeholder" src/ui/ index.html ===
ZERO_TODO_MOCK (0 matches)
```

Result: **0 violations** across all production UI files (`AssetRegistry.js`, `MapRenderer.js`, `SidebarRenderer.js`, `VfxController.js`, `ModalController.js`, `app.js`, `styles.css`, `index.html`).

### 4.2 Sealed Core Regression & Zombie Grouping Unit Test

```text
node tests/m2b1_zombie_grouping.test.js:
[PASS] 4 walkers -> 0 big + 4 small (no numeric badges)
[PASS] 5 walkers -> 1 big (gold halo) + 0 small (no numeric badges)
[PASS] 7 walkers + 6 runners + 1 abomination -> 1 big W + 2 small W + 1 big R + 1 small R + 1 abomination
[PASS] 5 fatties -> 1 big fatty (purple halo) + 0 small
ALL 4/4 M2B-1 ZOMBIE GROUPING TESTS PASSED

npm test (all 7 Milestone 1 suites):
=== SUMMARY: 7 passed, 0 failed ===  (m1a_core_loop.test.js)
=== SUMMARY: 4 passed, 0 failed ===  (m1b_hook01.test.js)
=== SUMMARY: 6 passed, 0 failed ===  (m1c_hook02.test.js)
=== SUMMARY: 6 passed, 0 failed ===  (m1d_hook03.test.js)
=== SUMMARY: 5 passed, 0 failed ===  (m1e_hook04.test.js)
=== SUMMARY: 7 passed, 0 failed ===  (m1f_hook05_integration.test.js)
=== SUMMARY: 7 passed, 0 failed ===  (m1f_patch_audit.test.js)
TOTAL: 42 / 42 PASS (0 failed)

sha256sum -c docs/backups/m2a_checkpoint/core_sha256.txt:
13 / 13 src/core/*.js files: OK
```

---

## 5. Headless Chrome Playwright E2E Audit & Visual Previews

Raw stdout from automated Playwright Chrome run:

```text
1) Verifying Fix #1: Bold Enlarged Title Screen...
  [OVERFLOW Title 1280x720] viewport=1280x720 scroll=1280x720
  [TITLE METRICS] {"logoFontPx": 108, "cardWidth": 940, "sideBySide": true}
  [PASS] Captured M2B2_title_large.png
  [OVERFLOW Title 915x412] viewport=915x412 scroll=915x412
2) Verifying Fix #2 & #3 on Mission 06 (Crowd Picker + Horizontal Police Car Names + ADJ-09)...
  [OVERFLOW Match M06 1280x720] viewport=1280x720 scroll=1280x720
  [M06 CROWD PICKER] listed 6 survivors in 7B:room_1
  [M06 WANDA BOARDED POLICE CAR] {"path": ["7B:room_1", "2C:street_e+7B:street_w", "2C:street_ne+7B:street_nw", "2C:street_n", "2C:street_nw+4C:street_nw", "4C:street_w"], "carId": "police_car_1", "carZone": "4C:street_w"}
  [M06 VEHICLE CHECK] {"texts": ["🛞 Wanda\n空位\n空位\n空位", "司機\n空位\n空位\n空位"], "hasP1P2P3": false, "wandaPillText": "🛞 Wanda", "wandaUpright": true}
  [PASS] Vehicle Popover shows Wanda & ADJ-09 whitelist
  [IMG Match M06 Crowd + Car] visible=40 broken=0
  [PASS] Captured M2B2_m06_crowd_and_car_names.png
3) Verifying M2B-2 Gameplay Loop on Mission 00 (Radial -> Search -> Free Reorg -> Open Door -> Spawn Flash -> Move -> Combat Dice -> Trade/Craft -> Turn 2)...
  [OVERFLOW Match M00 1280x720] viewport=1280x720 scroll=1280x720
  [PASS] 6-Wedge Radial Menu opened (6 wedges) -> captured M2B2_m00_radial_menu.png
  [IMG Free Reorganize Modal] visible=20 broken=0
  [PASS] Search -> Post-Search 0-AP Free Reorganize modal completed
  [IMG Trade Modal] visible=21 broken=0
  [PASS] Captured M2B2_trade_craft_modal.png
  [SLIDE MOVE CHECK] {"before": {"left": "113.78px", "top": "889.68px", "transition": "left, top"}, "after": {"left": "259px", "top": "912px"}}
  [DICE STAGE] [{"val": "1", "res": "MISS"}]
  [PASS] Captured M2B2_combat_dice_stage.png
  [SPAWN FLASH CARD] {"cardId": "1", "activeTier": "blue", "activeRows": 1, "turnAfter": 2}
  [PASS] Captured M2B2_spawn_flash_card.png
  [OVERFLOW Match M00 915x412] viewport=915x412 scroll=915x412
  [IMG Match M00 Final] visible=18 broken=0

CONSOLE_ERRORS: 0
PAGE_ERRORS: 0
ALL M2B-2 PLAYWRIGHT E2E CHECKS PASSED!
```

### Visual Preview Checklist (`AG_Handoff/M2B_2_PREVIEW`)

1. **`M2B2_title_large.png`** — Bold enlarged `ZOMBICIDE` hero card (`940px` wide, `108px` glowing title, side-by-side `New Game` + disabled M3 `Load Game`).
2. **`M2B2_m06_crowd_and_car_names.png`** — Mission 06 showing `同格角色 / Pick Survivor` Crowd-Picker for `7B:room_1` alongside horizontal Police Car displaying upright `🛞 Wanda` in the gold Driver ring (zero `P1`–`P3` labels).
3. **`M2B2_m00_radial_menu.png`** — Mission 00 6-wedge SVG Radial Action Menu anchored cleanly around Wanda (`3 AP · ✕`) with bright legible wedge icons and labels.
4. **`M2B2_combat_dice_stage.png`** — Center 2-Bounce Dice Stage (`#dice-stage`) dropping real pipped Pistol die with `MISS` badge, target-zone pulse ring on `1B:street_e`, live noise chips, and open green door.
5. **`M2B2_trade_craft_modal.png`** — Two-pane Tap-to-Swap Reorganize & Trade Modal (`Wanda` + `Amy`/`Josh`/`Phil` partner tabs, highlighted selection, `⇄ 送給對方 / Send`, `🗑 棄置 (0 AP)`, `確認整理 / 交易 (1 AP)`).
6. **`M2B2_spawn_flash_card.png`** — Upper-left semi-transparent Fast-Flash Floating Spawn Card (`喪屍卡 #1`) highlighting only the active `BLUE` danger tier row while Turn 2 starts cleanly.

---

**STOP GATE:** Stopping here for visual & global source audit sign-off before proceeding to **M2B-3** (7 `PENDING_INPUT` Modals, Death Grayscale Cut-In, Level-Up Picker, Character ID Page & Victory/Defeat Screens).
