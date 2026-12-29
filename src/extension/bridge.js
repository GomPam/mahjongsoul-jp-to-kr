import {
    PATCH_ENABLED_LOCAL_KEY,
    SETTINGS_MSG_GET,
    SETTINGS_MSG_SET,
    SETTINGS_MSG_STATE,
    normalizePatchEnabled,
    normalizeConsentValue,
    getExtensionApi,
    getSettingsStorageArea,
    readSettingsFromStorage,
    writeSettingsToStorage,
    subscribeSettingsStorage
} from './storage.js';

export function initSettingsBridge(win = window, env = globalThis) {
    const extApi = getExtensionApi(env);
    const storageArea = getSettingsStorageArea(extApi);
    if (!storageArea) return () => {};

    const currentState = {
        patchEnabled: true,
        noticeReportOptIn: null
    };

    function mirrorPatchEnabled(value) {
        try {
            if (win && win.localStorage) {
                win.localStorage.setItem(PATCH_ENABLED_LOCAL_KEY, String(normalizePatchEnabled(value)));
            }
        } catch (e) {}
    }

    function postState() {
        win.postMessage(
            {
                type: SETTINGS_MSG_STATE,
                patchEnabled: currentState.patchEnabled,
                noticeReportOptIn: currentState.noticeReportOptIn
            },
            win.location.origin
        );
    }

    function applyAndBroadcast(partial) {
        if (Object.prototype.hasOwnProperty.call(partial, 'patchEnabled')) {
            currentState.patchEnabled = normalizePatchEnabled(partial.patchEnabled);
            mirrorPatchEnabled(currentState.patchEnabled);
        }
        if (Object.prototype.hasOwnProperty.call(partial, 'noticeReportOptIn')) {
            currentState.noticeReportOptIn = normalizeConsentValue(partial.noticeReportOptIn);
        }
        postState();
    }

    function readAndPost() {
        readSettingsFromStorage(extApi, storageArea, (settings) => {
            applyAndBroadcast(settings);
        });
    }

    const handleMessage = (event) => {
        if (event.source !== win || !event.data || typeof event.data.type !== 'string') return;
        if (event.data.type === SETTINGS_MSG_GET) {
            readAndPost();
        } else if (event.data.type === SETTINGS_MSG_SET) {
            const patch = {};
            if (typeof event.data.patchEnabled === 'boolean') {
                patch.patchEnabled = event.data.patchEnabled;
                mirrorPatchEnabled(patch.patchEnabled);
            }
            if (typeof event.data.noticeReportOptIn === 'boolean') {
                patch.noticeReportOptIn = event.data.noticeReportOptIn;
            }
            writeSettingsToStorage(storageArea, patch);
        }
    };

    win.addEventListener('message', handleMessage);
    const unsubscribeStorage = subscribeSettingsStorage(extApi, (delta) => {
        applyAndBroadcast(delta);
    });
    readAndPost();

    return () => {
        if (typeof win.removeEventListener === 'function') {
            win.removeEventListener('message', handleMessage);
        }
        unsubscribeStorage();
    };
}
