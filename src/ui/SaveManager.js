/**
 * Zombicide V4 — Browser Persistence & JSON Backup Adapter (M3, Strictly Dumb UI)
 *
 * Pure browser storage adapter with ZERO game logic.
 * - Persists `GameEngine.exportSavePayload()` snapshots in `localStorage` under `zombicide_v4_autosave`.
 * - Provides `.json` file export/import to guard against iOS Safari 7-day `localStorage` eviction.
 * - Fails loudly on QuotaExceededError, corrupted JSON, or incompatible `schema_version`.
 */

export const STORAGE_KEY = 'zombicide_v4_autosave';

function validatePayloadEnvelope(payload) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new Error('存檔格式無效：必須為 JSON 物件 / Save payload must be a JSON object.');
  }
  if (payload.schema_version !== '4.0') {
    throw new Error(
      `存檔版本不相容：收到 "${String(payload.schema_version)}"，預期 "4.0" / Incompatible save schema_version.`
    );
  }
  if (!payload.state || typeof payload.state !== 'object') {
    throw new Error('存檔損毀：缺少 state 欄位 / Corrupted save: missing state.');
  }
  if (!payload.runtime || typeof payload.runtime !== 'object') {
    throw new Error('存檔損毀：缺少 runtime 欄位 / Corrupted save: missing runtime.');
  }
  return payload;
}

function formatSavedTimestamp(isoString) {
  if (!isoString) return '';
  const d = new Date(isoString);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/**
 * Save a validated v4.0 payload into `localStorage`.
 * Surfaces QuotaExceededError or storage failures loudly.
 * @param {object} payload
 */
export function save(payload) {
  validatePayloadEnvelope(payload);
  let serialized;
  try {
    serialized = JSON.stringify(payload);
  } catch (err) {
    throw new Error(`存檔序列化失敗 / Failed to serialize save payload: ${err.message}`);
  }

  try {
    window.localStorage.setItem(STORAGE_KEY, serialized);
  } catch (err) {
    if (
      err &&
      (err.name === 'QuotaExceededError' ||
        err.name === 'NS_ERROR_DOM_QUOTA_REACHED' ||
        err.code === 22)
    ) {
      throw new Error(
        '瀏覽器儲存空間已滿 (QuotaExceededError)，請改用「匯出存檔 (.json)」備份進度。'
      );
    }
    throw new Error(`無法寫入瀏覽器存檔 / Failed to write localStorage: ${err?.message || err}`);
  }
}

/**
 * Load and validate the saved v4.0 payload from `localStorage`.
 * Returns `null` when no save exists; throws loudly if stored data is corrupted.
 * @returns {object | null}
 */
export function load() {
  let raw;
  try {
    raw = window.localStorage.getItem(STORAGE_KEY);
  } catch (err) {
    throw new Error(`無法讀取瀏覽器存檔 / Failed to read localStorage: ${err?.message || err}`);
  }
  if (!raw) return null;
  return parseUploadedJson(raw);
}

/**
 * Return true if a valid v4.0 save exists in `localStorage`.
 * @returns {boolean}
 */
export function hasSave() {
  try {
    return getSaveMetadata() !== null;
  } catch {
    return false;
  }
}

/**
 * Return concise metadata for Title Screen display (`M00 · Turn 2 · 2026-12-28 10:30`),
 * or `null` if no valid save exists.
 * @returns {{ mission_id: string, mission_name: string, turn_number: number, current_phase: string, saved_at: string, formatted_label: string } | null}
 */
export function getSaveMetadata() {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    validatePayloadEnvelope(parsed);
    const mid = String(parsed.mission_id ?? parsed.state?.mission?.mission_id ?? '--').padStart(2, '0');
    const turn = parsed.turn_number ?? parsed.state?.turn_number ?? 1;
    const stamp = formatSavedTimestamp(parsed.saved_at);
    const label = stamp ? `M${mid} · Turn ${turn} · ${stamp}` : `M${mid} · Turn ${turn}`;
    return {
      mission_id: mid,
      mission_name: parsed.mission_name || `Mission ${mid}`,
      turn_number: turn,
      current_phase: parsed.current_phase || parsed.state?.current_phase || '',
      saved_at: parsed.saved_at || '',
      formatted_label: label,
    };
  } catch {
    return null;
  }
}

/**
 * Remove the autosave entry from `localStorage`.
 */
export function clearSave() {
  try {
    window.localStorage.removeItem(STORAGE_KEY);
  } catch (err) {
    throw new Error(`無法清除存檔 / Failed to clear localStorage: ${err?.message || err}`);
  }
}

/**
 * Download a `.json` backup file of the provided save payload.
 * @param {object} payload
 * @returns {string} Generated filename
 */
export function downloadJsonBackup(payload) {
  validatePayloadEnvelope(payload);
  const mid = String(payload.mission_id ?? '00').padStart(2, '0');
  const turn = payload.turn_number ?? 1;
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const filename = `zombicide_v4_M${mid}_T${turn}_${stamp}.json`;

  const jsonText = JSON.stringify(payload, null, 2);
  const blob = new Blob([jsonText], { type: 'application/json;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  try {
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  } finally {
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  return filename;
}

/**
 * Parse and validate an uploaded `.json` save file string.
 * Fails loudly on syntax errors or schema mismatches.
 * @param {string} fileText
 * @returns {object}
 */
export function parseUploadedJson(fileText) {
  if (typeof fileText !== 'string' || !fileText.trim()) {
    throw new Error('存檔檔案為空 / Uploaded save file is empty.');
  }
  let parsed;
  try {
    parsed = JSON.parse(fileText);
  } catch (err) {
    throw new Error(`JSON 解析失敗 / Invalid JSON save file: ${err.message}`);
  }
  return validatePayloadEnvelope(parsed);
}

export const SaveManager = Object.freeze({
  STORAGE_KEY,
  save,
  load,
  hasSave,
  getSaveMetadata,
  clearSave,
  downloadJsonBackup,
  parseUploadedJson,
});
