export const PATCH_ENABLED_STORAGE_KEY = 'patchEnabled';
export const CONSENT_STORAGE_KEY = 'noticeReportOptIn';
export const PATCH_ENABLED_LOCAL_KEY = 'krPatch_enabled';

export const SETTINGS_MSG_GET = 'MAJSOUL_KR_SETTINGS_GET';
export const SETTINGS_MSG_SET = 'MAJSOUL_KR_SETTINGS_SET';
export const SETTINGS_MSG_STATE = 'MAJSOUL_KR_SETTINGS_STATE';

export function normalizePatchEnabled(value) {
    return value !== false;
}

export function normalizeConsentValue(value) {
    return typeof value === 'boolean' ? value : null;
}

export function getExtensionApi(env = globalThis) {
    if (env && typeof env.browser !== 'undefined') return env.browser;
    if (env && typeof env.chrome !== 'undefined') return env.chrome;
    return null;
}

export function getSettingsStorageArea(extApi) {
    if (!extApi || !extApi.storage) return null;
    return extApi.storage.sync || extApi.storage.local || null;
}

export function readSettingsFromStorage(extApi, storageArea, onSettings) {
    const fallback = { patchEnabled: true, noticeReportOptIn: null };
    if (!storageArea) {
        onSettings(fallback);
        return;
    }
    let settled = false;
    const finish = (items) => {
        if (settled) return;
        settled = true;
        onSettings({
            patchEnabled: normalizePatchEnabled(items ? items[PATCH_ENABLED_STORAGE_KEY] : undefined),
            noticeReportOptIn: normalizeConsentValue(items ? items[CONSENT_STORAGE_KEY] : undefined)
        });
    };
    const keys = [PATCH_ENABLED_STORAGE_KEY, CONSENT_STORAGE_KEY];
    try {
        const maybePromise = storageArea.get(keys, (items) => {
            if (extApi && extApi.runtime && extApi.runtime.lastError) {
                finish(null);
                return;
            }
            finish(items || null);
        });
        if (maybePromise && typeof maybePromise.then === 'function') {
            maybePromise.then(
                (items) => finish(items || null),
                () => finish(null)
            );
        }
    } catch (e) {
        finish(null);
    }
}

export function writeSettingsToStorage(storageArea, patch) {
    if (!storageArea || !patch || typeof patch !== 'object') return;
    const toWrite = {};
    if (typeof patch.patchEnabled === 'boolean') {
        toWrite[PATCH_ENABLED_STORAGE_KEY] = patch.patchEnabled;
    }
    if (typeof patch.noticeReportOptIn === 'boolean') {
        toWrite[CONSENT_STORAGE_KEY] = patch.noticeReportOptIn;
    }
    if (Object.keys(toWrite).length === 0) return;
    try {
        storageArea.set(toWrite);
    } catch (e) {}
}

export function subscribeSettingsStorage(extApi, onChanges) {
    if (!extApi || !extApi.storage || !extApi.storage.onChanged) return () => {};
    const listener = (changes, areaName) => {
        if (areaName !== 'sync' && areaName !== 'local') return;
        const delta = {};
        let hasChange = false;
        if (changes[PATCH_ENABLED_STORAGE_KEY]) {
            delta.patchEnabled = normalizePatchEnabled(changes[PATCH_ENABLED_STORAGE_KEY].newValue);
            hasChange = true;
        }
        if (changes[CONSENT_STORAGE_KEY]) {
            delta.noticeReportOptIn = normalizeConsentValue(changes[CONSENT_STORAGE_KEY].newValue);
            hasChange = true;
        }
        if (hasChange) onChanges(delta);
    };
    extApi.storage.onChanged.addListener(listener);
    return () => {
        if (typeof extApi.storage.onChanged.removeListener === 'function') {
            extApi.storage.onChanged.removeListener(listener);
        }
    };
}
