import {
    getExtensionApi,
    getSettingsStorageArea,
    readSettingsFromStorage,
    writeSettingsToStorage,
    subscribeSettingsStorage
} from './storage.js';

export function initSettingsPopup(doc = document, env = globalThis) {
    const extApi = getExtensionApi(env);
    const storageArea = getSettingsStorageArea(extApi);

    const patchToggle = doc.getElementById('patchEnabledToggle');
    const patchStatusText = doc.getElementById('patchStatusText');
    const optInCard = doc.getElementById('optInCard');
    const optInToggle = doc.getElementById('optInToggle');
    const statusText = doc.getElementById('statusText');
    if (!patchToggle || !patchStatusText || !optInToggle || !statusText) return () => {};

    let reloadRequired = false;

    function renderPatchEnabled(enabled) {
        const isEnabled = enabled !== false;
        patchToggle.checked = isEnabled;
        if (optInCard && optInCard.classList) {
            optInCard.classList.toggle('muted', !isEnabled);
        }
        if (patchStatusText.classList) {
            patchStatusText.classList.toggle('warn', reloadRequired);
        }
        if (reloadRequired) {
            patchStatusText.textContent = isEnabled
                ? '현재 상태: 활성화됨 (새로고침 후 적용)'
                : '현재 상태: 비활성화됨 (새로고침 후 적용)';
        } else {
            patchStatusText.textContent = isEnabled
                ? '현재 상태: 활성화됨'
                : '현재 상태: 비활성화됨 (일본어 원문 표시)';
        }
    }

    function renderConsent(value) {
        if (value === true) {
            optInToggle.checked = true;
            statusText.textContent = '현재 상태: 허용됨';
        } else if (value === false) {
            optInToggle.checked = false;
            statusText.textContent = '현재 상태: 거부됨 (전송 안 함)';
        } else {
            optInToggle.checked = false;
            statusText.textContent = '현재 상태: 미설정 (허용 전까지 전송 안 함)';
        }
    }

    if (!storageArea) {
        renderPatchEnabled(true);
        renderConsent(null);
        return () => {};
    }

    readSettingsFromStorage(extApi, storageArea, (settings) => {
        renderPatchEnabled(settings.patchEnabled);
        renderConsent(settings.noticeReportOptIn);
    });

    const handlePatchChange = () => {
        const nextValue = Boolean(patchToggle.checked);
        reloadRequired = true;
        writeSettingsToStorage(storageArea, { patchEnabled: nextValue });
        renderPatchEnabled(nextValue);
    };

    const handleOptInChange = () => {
        const nextValue = Boolean(optInToggle.checked);
        writeSettingsToStorage(storageArea, { noticeReportOptIn: nextValue });
        renderConsent(nextValue);
    };

    patchToggle.addEventListener('change', handlePatchChange);
    optInToggle.addEventListener('change', handleOptInChange);
    const unsubscribeStorage = subscribeSettingsStorage(extApi, (delta) => {
        if (Object.prototype.hasOwnProperty.call(delta, 'patchEnabled')) {
            renderPatchEnabled(delta.patchEnabled);
        }
        if (Object.prototype.hasOwnProperty.call(delta, 'noticeReportOptIn')) {
            renderConsent(delta.noticeReportOptIn);
        }
    });

    return () => {
        if (typeof patchToggle.removeEventListener === 'function') {
            patchToggle.removeEventListener('change', handlePatchChange);
        }
        if (typeof optInToggle.removeEventListener === 'function') {
            optInToggle.removeEventListener('change', handleOptInChange);
        }
        unsubscribeStorage();
    };
}
