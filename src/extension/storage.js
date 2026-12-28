export const CONSENT_STORAGE_KEY = 'noticeReportOptIn';
export const CONSENT_MSG_GET = 'MAJSOUL_KR_CONSENT_GET';
export const CONSENT_MSG_SET = 'MAJSOUL_KR_CONSENT_SET';
export const CONSENT_MSG_STATE = 'MAJSOUL_KR_CONSENT_STATE';

export function normalizeConsentValue(value) {
    return typeof value === 'boolean' ? value : null;
}

export function getExtensionApi(env = globalThis) {
    if (env && typeof env.browser !== 'undefined') return env.browser;
    if (env && typeof env.chrome !== 'undefined') return env.chrome;
    return null;
}

export function getConsentStorageArea(extApi) {
    if (!extApi || !extApi.storage) return null;
    return extApi.storage.sync || extApi.storage.local || null;
}

export function readConsentFromStorage(extApi, storageArea, onValue) {
    if (!storageArea) {
        onValue(null);
        return;
    }
    let settled = false;
    const finish = (raw) => {
        if (settled) return;
        settled = true;
        onValue(normalizeConsentValue(raw));
    };
    try {
        const maybePromise = storageArea.get(CONSENT_STORAGE_KEY, (items) => {
            if (extApi && extApi.runtime && extApi.runtime.lastError) {
                finish(null);
                return;
            }
            finish(items ? items[CONSENT_STORAGE_KEY] : null);
        });
        if (maybePromise && typeof maybePromise.then === 'function') {
            maybePromise.then(
                (items) => finish(items ? items[CONSENT_STORAGE_KEY] : null),
                () => finish(null)
            );
        }
    } catch (e) {
        finish(null);
    }
}

export function writeConsentToStorage(storageArea, value) {
    if (!storageArea) return;
    try {
        storageArea.set({ [CONSENT_STORAGE_KEY]: Boolean(value) });
    } catch (e) {}
}

export function subscribeConsentStorage(extApi, onChange) {
    if (!extApi || !extApi.storage || !extApi.storage.onChanged) return () => {};
    const listener = (changes, areaName) => {
        if ((areaName === 'sync' || areaName === 'local') && changes[CONSENT_STORAGE_KEY]) {
            onChange(normalizeConsentValue(changes[CONSENT_STORAGE_KEY].newValue));
        }
    };
    extApi.storage.onChanged.addListener(listener);
    return () => {
        if (typeof extApi.storage.onChanged.removeListener === 'function') {
            extApi.storage.onChanged.removeListener(listener);
        }
    };
}
