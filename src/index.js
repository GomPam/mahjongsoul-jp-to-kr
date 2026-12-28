import { TAG } from './shared/binary.js';
import { resolveDataBase, createStats, createState } from './runtime/state.js';
import { createInterceptor } from './runtime/intercept.js';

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

export function bootstrap(version = '__VERSION__') {
    const rootWin = typeof unsafeWindow !== 'undefined' ? unsafeWindow : window;

    const previousRuntime = rootWin.__krPatchRuntime;
    if (previousRuntime) {
        const versionDiff = compareVersions(version, previousRuntime.version);
        if (versionDiff <= 0) {
            console.log(TAG, `Skipped (v${version}) — already active (v${previousRuntime.version})`);
            return null;
        }
        if (typeof previousRuntime.detach === 'function') {
            previousRuntime.detach();
        }
        console.log(TAG, `Taking over from v${previousRuntime.version} → v${version}`);
    }

    const stats = createStats(version);
    const state = createState();
    const dataBase = resolveDataBase(rootWin);
    const interceptor = createInterceptor({ rootWin, state, stats, dataBase });

    const runtime = {
        source: 'userscript',
        version,
        attach: () => interceptor.attach(runtime),
        detach: () => interceptor.detach(runtime)
    };

    runtime.attach();
    console.log(TAG, `Initialized v${stats.version} (userscript)`);
    return { state, stats, runtime };
}
