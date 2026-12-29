import { TAG } from './shared/binary.js';
import { resolveDataBase, createStats, createState } from './runtime/state.js';
import { createConsentController } from './runtime/consent.js';
import { createInterceptor } from './runtime/intercept.js';

export const PATCH_ENABLED_LOCAL_KEY = 'krPatch_enabled';

export function compareVersions(a, b) {
    const partsA = String(a || '0').split('.').map(Number);
    const partsB = String(b || '0').split('.').map(Number);
    const length = Math.max(partsA.length, partsB.length);
    for (let i = 0; i < length; i++) {
        const diff = (partsA[i] || 0) - (partsB[i] || 0);
        if (diff !== 0) return diff;
    }
    return 0;
}

export function shouldTakeOver(nextVersion, nextSource, previousRuntime) {
    if (!previousRuntime) return true;
    const versionDiff = compareVersions(nextVersion, previousRuntime.version);
    if (versionDiff > 0) return true;
    if (versionDiff < 0) return false;
    return nextSource === 'extension' && previousRuntime.source !== 'extension';
}

export function isPatchEnabled(rootWin) {
    try {
        const raw = rootWin && rootWin.localStorage ? rootWin.localStorage.getItem(PATCH_ENABLED_LOCAL_KEY) : null;
        return raw !== 'false';
    } catch (e) {
        return true;
    }
}

export function bootstrap(version = '__VERSION__', source = 'userscript', rootWinOverride) {
    const rootWin = rootWinOverride || (typeof unsafeWindow !== 'undefined' ? unsafeWindow : window);

    if (source === 'extension' && !isPatchEnabled(rootWin)) {
        console.log(TAG, `Disabled by user setting (v${version}, ${source})`);
        return null;
    }

    const previousRuntime = rootWin.__krPatchRuntime;
    if (previousRuntime) {
        if (!shouldTakeOver(version, source, previousRuntime)) {
            console.log(TAG, `Skipped (v${version}, ${source}) — already active (v${previousRuntime.version}, ${previousRuntime.source})`);
            return null;
        }
        if (typeof previousRuntime.detach === 'function') {
            previousRuntime.detach();
        }
        console.log(TAG, `Taking over from v${previousRuntime.version} (${previousRuntime.source}) → v${version} (${source})`);
    }

    const stats = createStats(version, source);
    const state = createState();
    const dataBase = resolveDataBase(rootWin);

    let noticeBridge = null;
    let runtime = null;
    const consent = createConsentController({
        rootWin,
        isExtension: source === 'extension',
        onStateChange: (value) => {
            if (noticeBridge) noticeBridge.onConsentChange(value);
        },
        onPatchEnabledChange: (enabled) => {
            if (enabled === false && runtime) {
                console.log(TAG, `Detaching runtime because patch was disabled (v${version}, ${source})`);
                runtime.detach();
            }
        }
    });
    const interceptor = createInterceptor({ rootWin, state, stats, dataBase, consent });
    noticeBridge = interceptor.noticeBridge;

    runtime = {
        source,
        version,
        attach: () => {
            interceptor.attach(runtime);
            consent.attach();
        },
        detach: () => {
            consent.detach();
            interceptor.detach(runtime);
        }
    };

    runtime.attach();
    console.log(TAG, `Initialized v${stats.version} (${source})`);
    return { state, stats, runtime, consent };
}
