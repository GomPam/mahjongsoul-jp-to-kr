import {
    getExtensionApi,
    getConsentStorageArea,
    readConsentFromStorage,
    writeConsentToStorage,
    subscribeConsentStorage
} from './storage.js';

export function initConsentPopup(doc = document, env = globalThis) {
    const extApi = getExtensionApi(env);
    const storageArea = getConsentStorageArea(extApi);

    const toggle = doc.getElementById('optInToggle');
    const statusText = doc.getElementById('statusText');
    if (!toggle || !statusText) return () => {};

    function render(value) {
        if (value === true) {
            toggle.checked = true;
            statusText.textContent = '현재 상태: 허용됨';
        } else if (value === false) {
            toggle.checked = false;
            statusText.textContent = '현재 상태: 거부됨 (전송 안 함)';
        } else {
            toggle.checked = false;
            statusText.textContent = '현재 상태: 미설정 (허용 전까지 전송 안 함)';
        }
    }

    if (!storageArea) {
        render(null);
        return () => {};
    }

    readConsentFromStorage(extApi, storageArea, render);

    const handleChange = () => {
        const nextValue = Boolean(toggle.checked);
        writeConsentToStorage(storageArea, nextValue);
        render(nextValue);
    };

    toggle.addEventListener('change', handleChange);
    const unsubscribeStorage = subscribeConsentStorage(extApi, render);

    return () => {
        if (typeof toggle.removeEventListener === 'function') {
            toggle.removeEventListener('change', handleChange);
        }
        unsubscribeStorage();
    };
}
