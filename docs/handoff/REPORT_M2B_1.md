# REPORT_M2B_1 — Milestone 2B-1: Checkpoint, Asset Import, Landscape Start Screen & Static 2.5D Tactical Shell

**Status:** COMPLETE — Awaiting Visual & Global Source Audit Sign-off (STOP GATE before M2B-2)
**Authoritative Spec:** `SPEC_LOCK_V4.md` (6/6 LOCKED, `ADJ-01`–`ADJ-19`) & `PROJECT_RULES.md` (DUMB UI LAW)
**Visual Previews:** [M2B_1_PREVIEW Folder](https://drive.google.com/drive/folders/1v7l_y2JeqhMsg9QRmYQ9bqrYDovZfCoW)
**Global Source Audit:** [CODE_AUDIT_M2B_1 Folder](https://drive.google.com/drive/folders/1f8CCvAi-D7u0OzoPaaF8bsxr7FfAT5G8)

---

## 1. Mandatory Safety Checkpoint Proof

Git is not initialized in `/home/antigravity/zombicide-v4-html5`, so a complete pre-M2B-1 rollback checkpoint was created before creating or editing any M2B-1 file:

- **Backup Directory:** `/home/antigravity/zombicide-v4-html5/docs/backups/m2a_checkpoint/`
- **Backed-Up Baseline Files:** `index.html`, `map_inspector.html`, `package.json`, `ui/app.js`, `ui/BrowserDataLoader.js`, `ui/map_inspector.js`
- **Sealed Core Fingerprint:** `docs/backups/m2a_checkpoint/core_sha256.txt` (SHA-256 hashes of all 13 `src/core/*.js` files)
- **Post-Build Integrity Check:** `sha256sum -c docs/backups/m2a_checkpoint/core_sha256.txt` -> **13 / 13 OK** (`0` modifications to `src/core/`). `map_inspector.html` and `src/ui/map_inspector.js` remain completely untouched.

---

## 2. Season 1 Asset Import Inventory (Real Artwork vs. SVG Fallbacks)

All available Season 1 artwork was imported from `Classic/S1` into `assets/` (**72 real image files** total), wired through `src/ui/AssetRegistry.js` with guaranteed crisp inline SVG data-URI fallbacks (`naturalWidth > 0` on 100% of `<img>` elements):

| Asset Category | Local Directory | Real Imported Assets | Inline SVG Fallback Coverage |
| --- | --- | --- | --- |
| Map Tiles | `assets/tiles/` | **18 / 18** (`1B.jpg`–`7B.jpg`) | Unmapped tile ID safety fallback |
| Survivor Standees & Portraits | `assets/survivors/` | **6 / 6** official S1 (`amy`, `doug`, `josh`, `ned`, `phil`, `wanda`) | `ADJ-19` custom slots (`custom_survivor_01`–`04`) & unmapped IDs |
| Zombie Standees | `assets/zombies/` | **4 / 4** (`walker`, `runner`, `fatty`, `abomination`) | Unmapped zombie type safety fallback |
| Equipment Cards | `assets/equipment/` | **27 / 27** physical S1 card artworks (all 26 deck/special types + `wounded.png`) | Derived crafted `sniper_rifle` card (`rifle` + `scope`) & unmapped items |
| Tokens & Vehicles | `assets/tokens/` | **17 / 17** (`police_car`, `pimpmobile`, 6 door states, 3 colored X objectives, 2 spawns, `noise`, `exit`, `player_start`, `contact-repaired`) | `manhole` indicator (`makeManholeFallbackSvg`) |

---

## 3. Delivered M2B-1 Files & Scope Compliance

Only the 6 authorized M2B-1 production files (plus `tests/m2b1_zombie_grouping.test.js`) were created/updated:

| File | Responsibility | Dumb UI Compliance |
| --- | --- | --- |
| `index.html` | Portrait orientation lock overlay, Title screen (`New Game` + disabled M3 `Load Game`), 3-step Setup Wizard, Active Match split layout (`#left-stage` + `#mission-sidebar`), Camera toolbar, Action Log drawer, System Menu shell | Pure declarative HTML, zero external CDNs |
| `src/ui/styles.css` | Dark `#121212` + warm orange `#f97316` tactical theme, `100vw x 100dvh`, `overflow: hidden`, `safe-area-inset-*`, `@media (orientation: portrait)` blocker, 2.5D upright standee billboards, vehicle 4-seat overlays, right scrollable sidebar | Pure CSS, zero external frameworks |
| `src/ui/AssetRegistry.js` | Central asset resolver + SVG data-URI fallback generator + `applyImageAsset` zero-broken-image guard | Pure stateless ES6 module (Node + Browser safe) |
| `src/ui/MapRenderer.js` | Pure `groupZombiesForRendering()` helper + 2.5D oblique map renderer reading strictly `snap.mission_meta.layout_tiles`, `zone_geometry`, `doors`, `cars`, `survivors`, `zombies` | Zero game state; pure camera viewport state only |
| `src/ui/SidebarRenderer.js` | Mission/global telemetry, objectives checklist, active/inspected survivor card (`◀ / ▶` switcher, HP hearts, AP diamonds, Free Action chips, `0/7/19/43` XP bar), untruncated unlocked skills, 2 Hand + 3/4 Reserve equipment cards (`空彈 / UNLOADED`, locked `Wounded`), pinned turn button | Pure render function from `engine.getSnapshot()` |
| `src/ui/app.js` | Boots `loadAllFromBrowser('./data')`, manages Title / Wizard / Match routing, fresh `GameEngine` lifecycle (`destroy()` + recreate), reactive `engine.on(...)` re-rendering, Fail-Loudly error & `PENDING_INPUT` banner | Zero core state stored; zero private `_state`/`_eventBus` access |

All M2B-2 and M2B-3 features (6-wedge radial menu, combat targeting/dice VFX, sliding movement/spawn flash, Reorganize/Trade & Crafting modals, 7 `PENDING_INPUT` decision modals, level-up picker, death/victory overlays) remain cleanly deferred.

---

## 4. Static Dumb UI & Sealed Core Audits

### 4.1 Static Audit (`_state`, `_eventBus`, `node:`, `DataLoader`, `TODO/mock`)

```text
=== Audit 1: rg -n "_state|_eventBus|node:|DataLoader" src/ui/ ===
src/ui/map_inspector.js:18:import { BrowserDataLoader } from './BrowserDataLoader.js';
src/ui/map_inspector.js:201:    const movableIds = getAdjacentMovableZones(engine._state, selectedId);
src/ui/map_inspector.js:202:    const outgoing = getOutgoingEdges(engine._state, selectedId);
src/ui/map_inspector.js:610:          setDoorOpen(engine._state, door.from, door.to, !isOpen, engine._eventBus);
src/ui/map_inspector.js:790:  const outgoing = getOutgoingEdges(engine._state, selectedId);
src/ui/map_inspector.js:936:    loadedGameData = await BrowserDataLoader.loadAllFromBrowser('./data');
src/ui/map_inspector.js:977:        setDoorOpen(engine._state, door.from, door.to, !currOpen, engine._eventBus);
src/ui/app.js:16:import { loadAllFromBrowser } from './BrowserDataLoader.js';
src/ui/BrowserDataLoader.js:19:    throw new Error(`BrowserDataLoader: Failed to fetch "${url}" (HTTP ${response.status} ${response.statusText}).`);
src/ui/BrowserDataLoader.js:53:export const BrowserDataLoader = Object.freeze({

=== Audit 2: rg -n "TODO|FIXME|mock|placeholder" src/ui/ index.html ===
ZERO_MATCHES_TODO_MOCK (0 matches)
```

Result: **0 violations** across all M2B-1 production files (`AssetRegistry.js`, `MapRenderer.js`, `SidebarRenderer.js`, `app.js`, `styles.css`, `index.html`). The sole match in `src/ui/app.js` is the required browser import `./BrowserDataLoader.js`.

### 4.2 Sealed Core Regression (`npm test` + SHA-256 Checksum Verification)

```text
npm test (7 Milestone 1 suites):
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

## 5. Unit Test Proof: `groupZombiesForRendering()`

Raw Node.js stdout from `node tests/m2b1_zombie_grouping.test.js`:

```text
  4 walkers output: [{"kind":"small","type":"walker","unitCount":1,"halo":null,"hasNumericBadge":false},{"kind":"small","type":"walker","unitCount":1,"halo":null,"hasNumericBadge":false},{"kind":"small","type":"walker","unitCount":1,"halo":null,"hasNumericBadge":false},{"kind":"small","type":"walker","unitCount":1,"halo":null,"hasNumericBadge":false}]
[PASS] 4 walkers -> 0 big + 4 small (no numeric badges)
  5 walkers output: [{"standeeId":"big_walker_0","kind":"big","type":"walker","unitCount":5,"memberIds":["walker_1","walker_2","walker_3","walker_4","walker_5"],"haloColor":"gold","haloHex":"#facc15","hasNumericBadge":false}]
[PASS] 5 walkers -> 1 big (gold halo) + 0 small (no numeric badges)
  Mixed horde output: ["big:walker:gold:badge=false","small:walker:none:badge=false","small:walker:none:badge=false","big:runner:orange:badge=false","small:runner:none:badge=false","abomination:abomination:red-black:badge=false"]
[PASS] 7 walkers + 6 runners + 1 abomination -> 1 big W + 2 small W + 1 big R + 1 small R + 1 abomination
  5 fatties output: [{"standeeId":"big_fatty_0","kind":"big","type":"fatty","unitCount":5,"memberIds":["fatty_1","fatty_2","fatty_3","fatty_4","fatty_5"],"haloColor":"purple","haloHex":"#a855f7","hasNumericBadge":false}]
[PASS] 5 fatties -> 1 big fatty (purple halo) + 0 small

ALL 4/4 M2B-1 ZOMBIE GROUPING TESTS PASSED
```

---

## 6. Headless Chrome Playwright E2E Audit & Visual Previews

Raw stdout from automated Playwright Chrome run:

```text
1) Checking Portrait Lock (390x844)...
  [PASS] Portrait lock overlay visible -> captured M2B1_portrait_lock.png
2) Checking Landscape Title Screen (1280x720)...
  [OVERFLOW Title 1280x720] viewport=1280x720 scroll=1280x720
  [PASS] Title screen ready, Load Game disabled (存檔系統將於 M3 啟用 / Save System in M3) -> captured M2B1_title.png
3) Checking 3-Step Setup Wizard...
  [OVERFLOW Wizard Step 1] viewport=1280x720 scroll=1280x720
  [PASS] Step 1 lists 11 missions -> captured M2B1_wizard_mission.png
  [OVERFLOW Wizard Step 2] viewport=1280x720 scroll=1280x720
  [PASS] Step 2 enforces 2..6 and selected 4 survivors
  [IMG Wizard Step 3 Roster] visible=6 broken=0
4) Checking Mission 00 Active Match (1280x720 + 915x412)...
  [OVERFLOW Match M00 1280x720] viewport=1280x720 scroll=1280x720
  [IMG Match M00] visible=17 broken=0
  [M00 STATE] {"missionId": "00", "turn": 1, "phase": "STATE_02_PLAYERS_PHASE", "activeSurvivor": "doug", "tiles": 2, "doors": 2, "survStandees": 4, "zombStandees": 2, "equipFilled": 1}
  [PASS] Mission 00 rendered (17 visible images) -> captured M2B1_board_m00.png
  [OVERFLOW Match M00 915x412] viewport=915x412 scroll=915x412
5) Checking Camera Controls, Switcher, Action Log, System Menu & Phase Flow...
  [PASS] Camera controls, survivor switcher, Action Log (6 events) verified
  [PASS] Pinned button cycled all 4 survivors & advanced Turn 1 -> Turn 2
  [PASS] System Menu Speed toggle, Restart Mission & Return to Title verified
6) Checking Mission 06 (Vehicles + 4 Seat Circles + Pre-Opened Doors)...
  [OVERFLOW Match M06 1280x720] viewport=1280x720 scroll=1280x720
  [IMG Match M06] visible=33 broken=0
  [M06 STATE] {"missionId": "06", "tiles": 6, "vehicles": 2, "seats": 8, "driverSeats": 2, "passengerSeats": 6, "openDoors": 2, "closedDoors": 4}
  [PASS] Mission 06 rendered (33 visible images) -> captured M2B1_board_m06_car.png

CONSOLE_ERRORS: 0
PAGE_ERRORS: 0
ALL M2B-1 PLAYWRIGHT E2E CHECKS PASSED!
```

### Visual Preview Checklist (`AG_Handoff/M2B_1_PREVIEW`)

1. **`M2B1_portrait_lock.png`** — Confirms portrait viewport (`390x844`) displays the centered dark/orange rotation blocker (`請將裝置橫置 / Please Rotate to Landscape`).
2. **`M2B1_title.png`** — Confirms `#121212` + `#f97316` landscape Start Screen with `New Game` enabled and `Load Game` disabled with the M3 tooltip/hint.
3. **`M2B1_wizard_mission.png`** — Confirms Step 1 Mission selection listing all 11 Season 1 missions (`M00`–`M10`) with difficulty badges, tile counts, and recommended survivor counts.
4. **`M2B1_board_m00.png`** — Confirms Mission 00 2.5D tilted board left (real tiles, closed red doors, red objective X, spawn #1, upright survivor standees & 2 walker standees) + unified right scrollable sidebar (telemetry, objectives, survivor card, skills, unclipped real `Pan` equipment card, pinned bottom button, zero bottom dock).
5. **`M2B1_board_m06_car.png`** — Confirms Mission 06 6-tile 2.5D board with Police Car (top-left) and Pimpmobile (bottom-left) each displaying upright Gold Driver (`D`) + 3 Passenger (`P1`–`P3`) seat circles, 2 pre-opened green doors + 4 closed red doors, 4 clockwise spawns, Exit token, and 6 survivors in `7B:room_1`.

---

**STOP GATE:** Stopping here for visual & global source audit sign-off before proceeding to **M2B-2** (6-wedge radial menu, sliding movement, combat/dice VFX, fast-flash spawn, trade & crafting).
