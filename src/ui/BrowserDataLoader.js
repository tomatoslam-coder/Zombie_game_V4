/**
 * Zombicide V4 — Browser Fetch Data Loader (M2A Dumb UI Boundary)
 *
 * Fetches all verified Season 1 JSON datasets over HTTP using browser `fetch()`
 * and validates them through the 100% browser-safe `validateAllGameData()`.
 * Pure browser ES6 module using standard Fetch API. Zero game state.
 */

import { validateAllGameData } from '../core/DataValidator.js';

/**
 * Fetch and parse a single JSON file via browser `fetch()`. Fails loudly on HTTP or parse error.
 * @param {string} url
 * @returns {Promise<object>}
 */
async function fetchJsonStrict(url) {
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`BrowserDataLoader: Failed to fetch "${url}" (HTTP ${response.status} ${response.statusText}).`);
  }
  return response.json();
}

/**
 * Load and validate the entire Zombicide Season 1 dataset in the browser via `fetch()`.
 * @param {string} [basePath='./data']
 * @returns {Promise<ReturnType<typeof validateAllGameData>>}
 */
export async function loadAllFromBrowser(basePath = './data') {
  const root = basePath.replace(/\/+$/, '');
  const missionUrls = Array.from({ length: 11 }, (_, i) => {
    const padded = String(i).padStart(2, '0');
    return `${root}/missions/mission_s1_m${padded}.json`;
  });

  const [equipment, survivors, spawn, tiles, ...missions] = await Promise.all([
    fetchJsonStrict(`${root}/equipment_s1.json`),
    fetchJsonStrict(`${root}/survivors_s1.json`),
    fetchJsonStrict(`${root}/spawn_s1.json`),
    fetchJsonStrict(`${root}/zombicide_s1_tiles.json`),
    ...missionUrls.map(fetchJsonStrict),
  ]);

  return validateAllGameData({
    equipment,
    survivors,
    spawn,
    tiles,
    missions,
  });
}

export const BrowserDataLoader = Object.freeze({
  loadAllFromBrowser,
});
