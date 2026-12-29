import { TAG } from '../shared/binary.js';

export const CONSENT_STORAGE_KEY = 'krPatch_noticeReportOptIn';
export const SETTINGS_MSG_GET = 'MAJSOUL_KR_SETTINGS_GET';
export const SETTINGS_MSG_SET = 'MAJSOUL_KR_SETTINGS_SET';
export const SETTINGS_MSG_STATE = 'MAJSOUL_KR_SETTINGS_STATE';
export const PRIVACY_POLICY_URL = 'https://github.com/GomPam/mahjongsoul-jp-to-kr/blob/main/PRIVACY.md';

export function createConsentController({ rootWin, isExtension = false, onStateChange, onPatchEnabledChange } = {}) {
    let consent = null; // null = unset, true = opt-in, false = opt-out
    let initialized = false;
    let attached = false;
    let bannerHost = null;
    let initTimer = null;
    let domReadyHandler = null;

    function getConsent() {
        return consent;
    }

    function clearDomReadyHandler() {
        if (domReadyHandler && rootWin && rootWin.document && typeof rootWin.document.removeEventListener === 'function') {
            rootWin.document.removeEventListener('DOMContentLoaded', domReadyHandler);
        }
        domReadyHandler = null;
    }

    function removeBanner() {
        clearDomReadyHandler();
        if (bannerHost && bannerHost.parentNode) {
            bannerHost.parentNode.removeChild(bannerHost);
        }
        bannerHost = null;
    }

    function notifyStateChange() {
        if (typeof onStateChange === 'function') {
            onStateChange(consent);
        }
    }

    function persistConsent(value) {
        consent = Boolean(value);
        initialized = true;
        removeBanner();

        if (isExtension) {
            try {
                rootWin.postMessage({ type: SETTINGS_MSG_SET, noticeReportOptIn: consent }, rootWin.location.origin);
            } catch (e) {}
        } else {
            try {
                rootWin.localStorage.setItem(CONSENT_STORAGE_KEY, String(consent));
            } catch (e) {}
        }

        notifyStateChange();
        console.log(TAG, `Notice report consent set: ${consent ? 'opt-in' : 'opt-out'}`);
    }

    function showBanner() {
        if (consent !== null || bannerHost || !rootWin || !rootWin.document) return;

        const mount = () => {
            domReadyHandler = null;
            if (consent !== null || bannerHost || !rootWin || !rootWin.document) return;
            const doc = rootWin.document;
            const target = doc.body || doc.documentElement;
            if (!target) return;

            const host = doc.createElement('div');
            host.id = 'majsoul-kr-consent-host';
            host.style.cssText = 'position:fixed;right:16px;bottom:16px;z-index:2147483647;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;';
            const shadow = host.attachShadow({ mode: 'open' });

            const styleEl = doc.createElement('style');
            styleEl.textContent =
                '.card{width:320px;max-width:calc(100vw - 32px);background:rgba(24,26,36,0.96);color:#f3f4f6;border:1px solid rgba(255,255,255,0.14);border-radius:12px;padding:14px 16px;box-shadow:0 10px 30px rgba(0,0,0,0.45);backdrop-filter:blur(8px);font-size:12.5px;line-height:1.5;}' +
                '.title{font-weight:700;font-size:13.5px;margin-bottom:6px;color:#fff;}' +
                '.desc{color:#d1d5db;margin-bottom:8px;}' +
                '.desc a{color:#93c5fd;text-decoration:underline;}' +
                '.sub{font-size:11px;color:#9ca3af;margin-bottom:10px;}' +
                '.actions{display:flex;justify-content:flex-end;gap:8px;}' +
                'button{border:none;border-radius:7px;padding:6px 12px;font-size:12px;font-weight:600;cursor:pointer;}' +
                '.deny{background:rgba(255,255,255,0.1);color:#e5e7eb;}' +
                '.deny:hover{background:rgba(255,255,255,0.18);}' +
                '.allow{background:#3b82f6;color:#fff;}' +
                '.allow:hover{background:#2563eb;}';

            const card = doc.createElement('div');
            card.className = 'card';
            card.setAttribute('role', 'dialog');
            card.setAttribute('aria-label', '미번역 공지사항 자동 제보 동의');

            const titleEl = doc.createElement('div');
            titleEl.className = 'title';
            titleEl.textContent = '미번역 공지사항 자동 제보';

            const descEl = doc.createElement('div');
            descEl.className = 'desc';
            descEl.appendChild(doc.createTextNode('신규 일본어 공지사항이 발견되면 자동 번역을 위해 '));
            const strongEl = doc.createElement('strong');
            strongEl.textContent = '공개된 공지사항 원문';
            descEl.appendChild(strongEl);
            descEl.appendChild(doc.createTextNode('을 번역 서버로 전송할 수 있습니다. 계정·로그인·대국 기록 등 개인정보는 수집하지 않습니다. ('));
            const privacyLink = doc.createElement('a');
            privacyLink.href = PRIVACY_POLICY_URL;
            privacyLink.target = '_blank';
            privacyLink.rel = 'noopener noreferrer';
            privacyLink.textContent = '개인정보처리방침';
            descEl.appendChild(privacyLink);
            descEl.appendChild(doc.createTextNode(')'));

            const subEl = doc.createElement('div');
            subEl.className = 'sub';
            subEl.textContent = isExtension
                ? '확장 프로그램 설정에서 언제든 변경할 수 있습니다.'
                : '브라우저 저장소에 선택이 기록되며 언제든 변경할 수 있습니다.';

            const actionsEl = doc.createElement('div');
            actionsEl.className = 'actions';
            const denyBtn = doc.createElement('button');
            denyBtn.type = 'button';
            denyBtn.className = 'deny';
            denyBtn.textContent = '거부';
            denyBtn.addEventListener('click', () => persistConsent(false));

            const allowBtn = doc.createElement('button');
            allowBtn.type = 'button';
            allowBtn.className = 'allow';
            allowBtn.textContent = '허용';
            allowBtn.addEventListener('click', () => persistConsent(true));

            actionsEl.appendChild(denyBtn);
            actionsEl.appendChild(allowBtn);
            card.appendChild(titleEl);
            card.appendChild(descEl);
            card.appendChild(subEl);
            card.appendChild(actionsEl);
            shadow.appendChild(styleEl);
            shadow.appendChild(card);

            target.appendChild(host);
            bannerHost = host;
        };

        if (rootWin.document.readyState === 'loading' && typeof rootWin.document.addEventListener === 'function') {
            clearDomReadyHandler();
            domReadyHandler = mount;
            rootWin.document.addEventListener('DOMContentLoaded', domReadyHandler, { once: true });
        } else {
            mount();
        }
    }

    function applyConsentState(value) {
        consent = typeof value === 'boolean' ? value : null;
        initialized = true;
        if (consent === null) {
            showBanner();
        } else {
            removeBanner();
        }
        notifyStateChange();
    }

    function handleSettingsMessage(event) {
        if (event.source !== rootWin || !event.data || event.data.type !== SETTINGS_MSG_STATE) return;
        if (event.data.patchEnabled === false && typeof onPatchEnabledChange === 'function') {
            onPatchEnabledChange(false);
            return;
        }
        applyConsentState(event.data.noticeReportOptIn);
    }

    function attach() {
        if (attached) return;
        attached = true;

        if (isExtension) {
            if (rootWin && typeof rootWin.addEventListener === 'function') {
                rootWin.addEventListener('message', handleSettingsMessage);
                try {
                    rootWin.postMessage({ type: SETTINGS_MSG_GET }, rootWin.location.origin);
                } catch (e) {}
                initTimer = setTimeout(() => {
                    initTimer = null;
                    if (!initialized && attached) applyConsentState(null);
                }, 400);
            }
        } else {
            let stored = null;
            try {
                const raw = rootWin && rootWin.localStorage ? rootWin.localStorage.getItem(CONSENT_STORAGE_KEY) : null;
                if (raw === 'true') stored = true;
                else if (raw === 'false') stored = false;
            } catch (e) {}
            applyConsentState(stored);
        }
    }

    function detach() {
        if (!attached) return;
        attached = false;
        if (initTimer !== null) {
            clearTimeout(initTimer);
            initTimer = null;
        }
        if (isExtension && rootWin && typeof rootWin.removeEventListener === 'function') {
            rootWin.removeEventListener('message', handleSettingsMessage);
        }
        removeBanner();
    }

    return {
        getConsent,
        applyConsentState,
        persistConsent,
        showBanner,
        removeBanner,
        attach,
        detach
    };
}
