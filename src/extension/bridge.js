import {
    CONSENT_MSG_GET,
    CONSENT_MSG_SET,
    CONSENT_MSG_STATE,
    normalizeConsentValue,
    getExtensionApi,
    getConsentStorageArea,
    readConsentFromStorage,
    writeConsentToStorage,
    subscribeConsentStorage
} from './storage.js';

export function initConsentBridge(win = window, env = globalThis) {
    const extApi = getExtensionApi(env);
    const storageArea = getConsentStorageArea(extApi);
    if (!storageArea) return () => {};

    function postState(value) {
        win.postMessage(
            { type: CONSENT_MSG_STATE, value: normalizeConsentValue(value) },
            win.location.origin
        );
    }

    function readAndPost() {
        readConsentFromStorage(extApi, storageArea, postState);
    }

    const handleMessage = (event) => {
        if (event.source !== win || !event.data || typeof event.data.type !== 'string') return;
        if (event.data.type === CONSENT_MSG_GET) {
            readAndPost();
        } else if (event.data.type === CONSENT_MSG_SET) {
            writeConsentToStorage(storageArea, event.data.value);
        }
    };

    win.addEventListener('message', handleMessage);
    const unsubscribeStorage = subscribeConsentStorage(extApi, postState);
    readAndPost();

    return () => {
        if (typeof win.removeEventListener === 'function') {
            win.removeEventListener('message', handleMessage);
        }
        unsubscribeStorage();
    };
}
