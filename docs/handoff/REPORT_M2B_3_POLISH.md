# REPORT_M2B_3_POLISH: Pre-M3 Final Visual & UX Corrections (3 Targeted UI Fixes)

- **Status:** COMPLETE — Ready for Final Milestone 2 Visual Sign-Off (Holding before Milestone 3)
- **Authoritative Spec:** `SPEC_LOCK_V4.md` (6/6 LOCKED) & `PROJECT_RULES.md` (DUMB UI LAW / SEALED CORE)
- **Workspace Root:** `/home/antigravity/zombicide-v4-html5`

---

## 1. Sealed Core & Static Dumb UI Verification

- **Sealed Core SHA-256 (`docs/backups/m2a_checkpoint/core_sha256.txt`):** **13 / 13 OK** (`src/core/` 100% untouched).
- **Diagnostic Untouched:** `map_inspector.html` and `src/ui/map_inspector.js` untouched.
- **Automated Tests:**
  - `npm test` (all 7 Milestone 1 suites): **42 / 42 PASS**
  - `node tests/m2b1_zombie_grouping.test.js`: **4 / 4 PASS**
  - `node --check src/ui/*.js`: **ALL PASS**
- **Static Dumb UI Audits:**
  - `rg -n "_state|_eventBus|node:|DataLoader" src/ui/` → **0** violations in production UI files.
  - `rg -n "TODO|FIXME|mock|placeholder" src/ui/ index.html` → **0 matches**.
  - `rg -n "crowd-picker" src/ui/ index.html` → **0 matches**.

---

## 2. Summary of 3 Targeted Polish Fixes

| Fix | Scope | Implemented Changes & Measured Proof | Files Updated |
| --- | --- | --- | --- |
| **Fix #1** | **Right Sidebar Order & Above-the-Fold Equipment** | Reordered `#sidebar-scroll-body` to exact spec order: **1. Telemetry + Objectives → 2. Survivor Status → 3. Skills → 4. Equipment (`2 Hand + 3/4 Reserve`) → 5. Below-the-Fold Squad Roster (`#same-zone-squad-strip`) → 6. Pinned Footer**. Compacted vertical rhythm so Equipment finishes at `y = 579px` inside the `668px` scroll body (`89px` margin above the fold, `scrollTop = 0`) on both M06 and M00 at `1280×720`. | `src/ui/SidebarRenderer.js`, `src/ui/styles.css` |
| **Fix #2** | **Compact Semi-Transparent Smart-Dimmed Radial Fan & Zero Touch Bleed** | Shrunk half-fan footprint by ~40% (`120×188`, `rOuter = 88` vs. `196×304`, `rOuter = 148`). Removed all SVG icons and emojis — pure Chinese text labels ONLY (`移動`/`開車`, `戰鬥`, `搜索`, `開門`, `整理`, `其他`). Applied semi-transparent steel-blue fill (`stop-opacity: 0.72–0.74`) so underlying room art remains legible. Added live contextual smart-dimming (`canExecuteAnyCombatAction`, `canExecuteSearchAction`, `canExecuteOpenDoorAction`, `canExecuteMoveOrDriveAction`) and attached `pointerdown`, `touchstart`, and `click` `stopPropagation() + preventDefault()` on BOTH enabled and disabled wedges (`touch-action: manipulation; pointer-events: auto;`). | `src/ui/app.js`, `src/ui/styles.css` |
| **Fix #3** | **Full-Screen Character ID & 4-Tier Skill Tree Redesign** | Rebuilt `openCharacterIdPage` into a balanced 2-column landscape dashboard (`minmax(360px, 39%) 1fr`) filling `1280×720` with zero wasted space: **Left Column (`484px`)** houses Hero Portrait + bold `27px` Name + `14.5–15.5px` HP/AP/XP/Zone badges + Bio Notes + readable `2 Hand + 3/4 Reserve` Equipment grid; **Right Column (`742px`)** houses the full-height 4-Tier Skill Tree (`BLUE`, `YELLOW`, `ORANGE`, `RED`) with `16px` skill titles, `13px` descriptions, glowing `✓ 已解鎖 / UNLOCKED` badges, and dashed `🔒 鎖定 / LOCKED` cards. Enlarged top squad tabs (`14px`) and `← 返回戰場地圖` button (`14px`). | `src/ui/ModalController.js`, `src/ui/styles.css` |

---

## 3. Headless Chrome Playwright E2E Audit Proof

- **`console.error`:** `0` | **`pageerror`:** `0` | **Broken `<img>`:** `0` | **Overflow (`1280×720` & `915×412`):** `0`.
- **Fix #1 Proof (M06 & M00):** `order = ["telemetry", "objectives", "survivor", "skills", "equipment", "squad"]`; `equipmentBottom = 579 <= scrollBodyHeight = 668` (`equipmentFullyAboveFold = true`, `squadBelowEquipment = true`).
- **Fix #2 Proof (M00 Wanda in `1B:room_2`):** `width = 120`, `height = 188`, `iconCount = 0`, `labels = ["移動", "戰鬥", "搜索", "開門", "整理", "其他"]`, `stopOpacities = [0.74, 0.72]`, `overlapsStandee = false`, `states = { move: enabled, combat: disabled, search: enabled, door: disabled, trade: enabled, more: enabled }`. **Touch Bleed Test:** Clicking disabled `combat` and `door` wedges produced `bleedHits = []` (`0` hits on `#board-overlay`) while keeping `#radial-menu` open.
- **Fix #3 Proof (Character ID):** `nameFontPx = 27`, `skillNameFontPx = 16`, `skillDescFontPx = 13`, `equipInLeft = true`, `tiers = 4` (all 4 tiers visible simultaneously at `1280×720`).

---

## 4. Uploaded Handoff Deliverables (`AG_Handoff`)

1. **`M2B_3_POLISH_PREVIEW/` (3 Verified PNG Screenshots):**
   - `M2B3P_sidebar_order_m06.png`
   - `M2B3P_half_fan_compact.png`
   - `M2B3P_char_id_redesigned.png`
2. **`CODE_AUDIT_M2B_3/` (Updated Modified `.txt` Source Files In-Place):**
   - `SidebarRenderer.js.txt`, `app.js.txt`, `ModalController.js.txt`, `styles.css.txt`
3. **`REPORT_M2B_3_POLISH`** (Google Doc inside `AG_Handoff`).

**STOP GATE:** Standing by for final Milestone 2 visual sign-off before Milestone 3 (`localStorage` Save/Load Serialization & Final Polish).
