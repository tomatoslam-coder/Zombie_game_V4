# REPORT_M2B_3_POLISH_2 — UI De-Cluttering, Official Danger Bar + Marker & Tap-for-Skill Tooltip

**Status:** COMPLETE — Ready for Final Milestone 2 Visual Sign-Off (Holding Before Milestone 3)
**Spec Authority:** `SPEC_LOCK_V4.md` (6/6 LOCKED) & `PROJECT_RULES.md` (DUMB UI LAW / SEALED CORE)

---

## 1. Official UI Assets Imported (`assets/ui/`)

All 3 official PNG assets downloaded from Drive (`1_Tj5qXW1MoGqHGebkbVhiaC3Fp_vxLD2`) into `assets/ui/` and registered via `AssetRegistry.getUiAsset()` in `src/ui/AssetRegistry.js`:

| Asset Path | Dimensions | Verified Usage |
| :--- | :--- | :--- |
| `assets/ui/BG_DANGER_BAR.png` | `1889 × 144` | Functional 0–43 XP track in both Right Sidebar and Character ID page (`naturalWidth === 1889`) |
| `assets/ui/MARKER.png` | `44 × 97` | Sliding XP pointer positioned along the 44 discrete tick columns `((xp + 0.5) / 44) * 100%` (`naturalWidth === 44`) |
| `assets/ui/BG_TINT.png` | `1024 × 642` | Subtle cracked-asphalt backdrop texture on the full-screen Character ID dashboard (`naturalWidth === 1024`) |

---

## 2. Implemented Polish Changes

1. **Functional Official XP / Danger Bar (`SidebarRenderer.js`, `ModalController.js`, `styles.css`)**:
   - Replaced decorative CSS bars in both Sidebar and Character ID with `createDangerBarElement(xp, dangerLevel, variant)` rendering `BG_DANGER_BAR.png`, a lit progression overlay + subtle unreached veil, and sliding `MARKER.png` aligned to the exact 0–6 Blue / 7–18 Yellow / 19–42 Orange / 43 Red tick scale, plus next-tier kill hint (`差 7 → 黃`).
   - Verified marker `left%` progression: `0 XP = 1.14%`, `6 XP = 14.77%`, `7 XP = 17.05%`, `18 XP = 42.05%`, `19 XP = 44.32%`, `43 XP = 98.86%`.
2. **Character ID & 4-Tier Skill Tree De-Cluttering (`ModalController.js`, `styles.css`)**:
   - Applied `BG_TINT.png` subtly as backdrop (`opacity: 0.18`).
   - **Removed** `角色備註 / Bio Notes (ADJ-19)` completely.
   - **Art-Only Equipment Slots**: Removed all redundant text labels (`Hand 1`, `Hand 2`, `Reserve 1..3`, item names, combat stats). Top row = 2 Hand slots (warm orange/cyan accent frame), bottom row = 3 Reserve slots (`4` if `Hoard`). Retained only `空彈` badge on unloaded reload weapons and red lock border on `Wounded`.
   - **English-Only Unlock Pills**: Replaced bilingual badges with concise `UNLOCKED` and `LOCKED`.
   - **Tap-for-Tooltip Skill Tree**: Removed all inline skill description paragraphs (`inlineSkillDescs === 0`); tapping any skill opens the floating `#skill-tooltip-popover` showing its official description and dismisses on re-tap, outside click, or `Escape`.
3. **Right Sidebar De-Cluttering (`SidebarRenderer.js`, `app.js`, `styles.css`)**:
   - **Art-Only Equipment**: Removed `雙手 / Hand (2)` and `背包 / Reserve (3)` subheaders and all card/slot text labels (`eqSubheaders === 0`, `eqSlotTexts === []`). Retained `空彈` + `重裝 1AP` overlay, red `Wounded` lock border, and 0-AP Craft / Free Reorganize buttons. Entire equipment section remains above the fold at `1280×720` (`631px <= 668px`, `37px` margin).
   - **Compact 4-Tier Skills List (`藍: / 黃: / 橙: / 紅:`)**: Single-column 4-row color-coded tier list with zero inline descriptions (`skillInlineDescs === 0`), full untruncated skill names, tap-for-tooltip popover, and compact active skill trigger buttons for unlocked active skills.
   - **Clean Squad Roster**: Renamed to `倖存者列表 / SQUAD` with **0** `同格` badges and **0** `同格 X` counters.

---

## 3. Verification Matrix (Proof of Work)

| Check | Result | Measured Evidence |
| :--- | :--- | :--- |
| Sealed Core SHA-256 (`core_sha256.txt`) | **PASS** | `13 / 13 OK` (`src/core/` untouched) |
| Core & UI Test Suites (`npm test` + grouping) | **PASS** | `42 / 42 PASS` + `4 / 4 PASS`; `node --check src/ui/*.js` ALL OK |
| Static Dumb UI & Zero-Mock Audits | **PASS** | `0` `_state`/`_eventBus`/`node:`/`DataLoader` leaks; `0` `TODO`/`FIXME`/`mock`/`placeholder`; `0` `crowd-picker` |
| Playwright E2E (`1280×720` & `915×412`) | **PASS** | `0 console.error`, `0 pageerror`, `0 broken <img>`, `0 viewport overflow` |
| Official Asset Loading (`BG_DANGER_BAR`, `MARKER`, `BG_TINT`) | **PASS** | `1889px`, `44px`, `1024px` (`naturalWidth > 0`) |
| Tap-for-Skill Tooltip (Sidebar + Character ID) | **PASS** | Opens within viewport bounds; dismisses on re-tap & outside click |

---

## 4. Drive Handoff Deliverables

- **Preview Folder (`M2B_3_POLISH2_PREVIEW`)**: `M2B3P2_sidebar_clean.png`, `M2B3P2_char_id_clean.png`, `M2B3P2_skill_tooltip.png`
- **Updated Audit Sources (`CODE_AUDIT_M2B_3`)**: `AssetRegistry.js.txt`, `SidebarRenderer.js.txt`, `ModalController.js.txt`, `app.js.txt`, `styles.css.txt`

**STOP GATE:** Holding here for final Milestone 2 visual sign-off before starting Milestone 3 (`localStorage` Save/Load).
