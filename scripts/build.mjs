import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), '..');

const RUNTIME_MODULE_ORDER = [
    'src/shared/binary.js',
    'src/unity/lz4.js',
    'src/unity/unityfs.js',
    'src/unity/serialized-file.js',
    'src/unity/bundle-info.js',
    '__LUA_HOOKS__',
    'src/patchers/container.js',
    'src/patchers/font.js',
    'src/patchers/lua.js',
    'src/runtime/state.js',
    'src/runtime/consent.js',
    'src/runtime/notice-bridge.js',
    'src/runtime/intercept.js',
    'src/index.js'
];

function stripModuleSyntax(source) {
    return source
        .replace(/^import\s+[\s\S]*?from\s+['"][^'"]+['"];?\s*$/gm, '')
        .replace(/^export\s+(?=(?:async\s+)?function\b|const\b|let\b|var\b|class\b)/gm, '')
        .trim();
}

function indent(code, spaces = 4) {
    const pad = ' '.repeat(spaces);
    return code
        .split('\n')
        .map(line => (line.length ? pad + line : ''))
        .join('\n');
}

function buildLuaHooksBlock() {
    const noticeLua = '\n' + readFileSync(resolve(rootDir, 'src/lua/notice.lua'), 'utf8').trim() + '\n';
    const toolsLua = '\n' + readFileSync(resolve(rootDir, 'src/lua/tools.lua'), 'utf8').trim() + '\n';
    return [
        `const NOTICE_HOOK_LUA = ${JSON.stringify(noticeLua)};`,
        `const TOOLS_HOOK_LUA = ${JSON.stringify(toolsLua)};`
    ].join('\n');
}

function bundleModules(moduleList, entryCall, version) {
    const sections = moduleList.map((entry) => {
        if (entry === '__LUA_HOOKS__') {
            return `// --- src/lua/hooks (inlined from src/lua/*.lua) ---\n${buildLuaHooksBlock()}`;
        }
        const raw = readFileSync(resolve(rootDir, entry), 'utf8').replaceAll('__VERSION__', version);
        return `// --- ${entry} ---\n${stripModuleSyntax(raw)}`;
    });

    return [
        '(function () {',
        "    'use strict';",
        '',
        indent(sections.join('\n\n')),
        '',
        `    ${entryCall}`,
        '})();'
    ].join('\n');
}

function buildExtensionTarget(targetName, baseManifest, extraManifest, files, version) {
    const targetDir = resolve(rootDir, 'dist/extension', targetName);
    rmSync(targetDir, { recursive: true, force: true });
    mkdirSync(targetDir, { recursive: true });

    const manifest = {
        ...baseManifest,
        ...extraManifest,
        version
    };

    writeFileSync(resolve(targetDir, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
    writeFileSync(resolve(targetDir, 'patch.js'), `${files.patchJs}\n`, 'utf8');
    writeFileSync(resolve(targetDir, 'bridge.js'), `${files.bridgeJs}\n`, 'utf8');
    writeFileSync(resolve(targetDir, 'popup.js'), `${files.popupJs}\n`, 'utf8');
    writeFileSync(resolve(targetDir, 'popup.html'), `${files.popupHtml}\n`, 'utf8');
    cpSync(resolve(rootDir, 'src/extension/icons'), resolve(targetDir, 'icons'), { recursive: true });

    return targetDir;
}

export function buildAll() {
    const pkg = JSON.parse(readFileSync(resolve(rootDir, 'package.json'), 'utf8'));
    const version = pkg.version;

    const meta = readFileSync(resolve(rootDir, 'src/userscript.meta.js'), 'utf8')
        .replaceAll('__VERSION__', version)
        .trimEnd();
    const popupHtml = readFileSync(resolve(rootDir, 'src/extension/popup.html'), 'utf8')
        .replaceAll('__VERSION__', version)
        .trimEnd();

    const userscriptBody = bundleModules(
        RUNTIME_MODULE_ORDER,
        `bootstrap(${JSON.stringify(version)}, 'userscript');`,
        version
    );
    const extensionPatchBody = bundleModules(
        RUNTIME_MODULE_ORDER,
        `bootstrap(${JSON.stringify(version)}, 'extension');`,
        version
    );
    const bridgeJs = bundleModules(
        ['src/extension/storage.js', 'src/extension/bridge.js'],
        'initSettingsBridge();',
        version
    );
    const popupJs = bundleModules(
        ['src/extension/storage.js', 'src/extension/popup.js'],
        'initSettingsPopup();',
        version
    );

    const distDir = resolve(rootDir, 'dist');
    mkdirSync(distDir, { recursive: true });

    const userscriptPath = resolve(distDir, 'mahjongsoul-jp-to-kr-v4.user.js');
    writeFileSync(userscriptPath, `${meta}\n\n${userscriptBody}\n`, 'utf8');

    const baseManifest = JSON.parse(
        readFileSync(resolve(rootDir, 'src/extension/manifest.base.json'), 'utf8')
    );
    const firefoxOverride = JSON.parse(
        readFileSync(resolve(rootDir, 'src/extension/manifest.firefox.json'), 'utf8')
    );

    const extFiles = { patchJs: extensionPatchBody, bridgeJs, popupJs, popupHtml };
    const chromiumDir = buildExtensionTarget('chromium', baseManifest, {}, extFiles, version);
    const firefoxDir = buildExtensionTarget('firefox', baseManifest, firefoxOverride, extFiles, version);

    console.log(`Built dist/mahjongsoul-jp-to-kr-v4.user.js (v${version})`);
    console.log(`Built dist/extension/chromium/ (v${version})`);
    console.log(`Built dist/extension/firefox/ (v${version})`);

    return { version, distDir, userscriptPath, chromiumDir, firefoxDir };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
    buildAll();
}
