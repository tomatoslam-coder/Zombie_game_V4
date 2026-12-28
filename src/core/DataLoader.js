/**
 * Zombicide V4 — Node.js Filesystem DataLoader Wrapper (CLI / Test Harness Only)
 *
 * Reads verified JSON datasets from `data/` using Node.js `fs`/`path`/`url` and delegates
 * all schema validation to the 100% browser-safe `DataValidator.js`.
 *
 * CRITICAL:
 * - Strictly refuses to load or read `ruleset_s1.json` (SPEC_LOCK_V4 is the sole authority).
 * - Runtime core engines MUST NOT import this file; browser hosts should `fetch()` JSONs
 *   and call `validateAllGameData()` from `./DataValidator.js` directly.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  EXPECTED_COUNTS,
  buildSearchEquipmentDeck,
  validateAllGameData,
  validateEquipmentData,
  validateMissionData,
  validateSpawnData,
  validateSurvivorsData,
  validateTilesData,
} from './DataValidator.js';

export {
  EXPECTED_COUNTS,
  buildSearchEquipmentDeck,
  validateAllGameData,
  validateEquipmentData,
  validateMissionData,
  validateSpawnData,
  validateSurvivorsData,
  validateTilesData,
};

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
export const DEFAULT_DATA_DIR = path.resolve(__dirname, '../../data');

/**
 * Safely read and parse a JSON file, strictly blocking any ruleset_s1.json reference.
 * @param {string} filePath
 * @returns {object}
 */
function readJsonFileStrict(filePath) {
  const baseName = path.basename(filePath).toLowerCase();
  if (baseName.includes('ruleset_s1')) {
    throw new Error(
      `DataLoader: Forbidden file "${baseName}". ruleset_s1.json is excluded; SPEC_LOCK_V4.md is the sole rules authority.`
    );
  }
  if (!fs.existsSync(filePath)) {
    throw new Error(`DataLoader: Required data file not found: "${filePath}".`);
  }
  const raw = fs.readFileSync(filePath, 'utf8');
  try {
    return JSON.parse(raw);
  } catch (err) {
    throw new Error(`DataLoader: Invalid JSON in "${filePath}": ${err.message}`);
  }
}

export class DataLoader {
  /**
   * @param {string} [dataDir=DEFAULT_DATA_DIR]
   */
  constructor(dataDir = DEFAULT_DATA_DIR) {
    this.dataDir = dataDir;
  }

  /**
   * Verify ruleset_s1.json is NOT present in the data directory (SPEC_LOCK_V4 sole authority check).
   */
  assertNoLegacyRuleset() {
    if (!fs.existsSync(this.dataDir)) {
      throw new Error(`DataLoader: Data directory does not exist: "${this.dataDir}".`);
    }
    const entries = fs.readdirSync(this.dataDir);
    const forbidden = entries.find((name) => name.toLowerCase().includes('ruleset_s1'));
    if (forbidden) {
      throw new Error(
        `DataLoader: Forbidden legacy file "${forbidden}" found in "${this.dataDir}". Remove it immediately.`
      );
    }
  }

  loadEquipment() {
    const raw = readJsonFileStrict(path.join(this.dataDir, 'equipment_s1.json'));
    return validateEquipmentData(raw);
  }

  loadSurvivors() {
    const raw = readJsonFileStrict(path.join(this.dataDir, 'survivors_s1.json'));
    return validateSurvivorsData(raw);
  }

  loadSpawnDeck() {
    const raw = readJsonFileStrict(path.join(this.dataDir, 'spawn_s1.json'));
    return validateSpawnData(raw);
  }

  loadTiles() {
    const raw = readJsonFileStrict(path.join(this.dataDir, 'zombicide_s1_tiles.json'));
    return validateTilesData(raw);
  }

  loadMission(missionNum) {
    const padded = String(missionNum).padStart(2, '0');
    const fileName = `mission_s1_m${padded}.json`;
    const filePath = path.join(this.dataDir, 'missions', fileName);
    const raw = readJsonFileStrict(filePath);
    return validateMissionData(raw, fileName);
  }

  loadAllMissions() {
    const missions = [];
    const missionsById = new Map();
    for (let i = 0; i <= 10; i++) {
      const m = this.loadMission(i);
      if (missionsById.has(m.mission_id)) {
        throw new Error(`DataLoader: Duplicate mission_id "${m.mission_id}".`);
      }
      missions.push(m);
      missionsById.set(m.mission_id, m);
    }
    if (missions.length !== EXPECTED_COUNTS.MISSIONS) {
      throw new Error(
        `DataLoader: Expected ${EXPECTED_COUNTS.MISSIONS} missions (m00-m10), found ${missions.length}.`
      );
    }
    return { missions, missionsById };
  }

  /**
   * Load and validate the entire Zombicide S1 V4 dataset from disk via DataValidator.
   */
  loadAll() {
    this.assertNoLegacyRuleset();
    const rawEquipment = readJsonFileStrict(path.join(this.dataDir, 'equipment_s1.json'));
    const rawSurvivors = readJsonFileStrict(path.join(this.dataDir, 'survivors_s1.json'));
    const rawSpawn = readJsonFileStrict(path.join(this.dataDir, 'spawn_s1.json'));
    const rawTiles = readJsonFileStrict(path.join(this.dataDir, 'zombicide_s1_tiles.json'));
    const rawMissions = [];
    for (let i = 0; i <= 10; i++) {
      const padded = String(i).padStart(2, '0');
      rawMissions.push(
        readJsonFileStrict(path.join(this.dataDir, 'missions', `mission_s1_m${padded}.json`))
      );
    }

    return validateAllGameData({
      equipment: rawEquipment,
      survivors: rawSurvivors,
      spawn: rawSpawn,
      tiles: rawTiles,
      missions: rawMissions,
    });
  }
}
