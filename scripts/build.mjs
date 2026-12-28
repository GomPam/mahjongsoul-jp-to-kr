import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const pkg = JSON.parse(readFileSync(resolve(rootDir, 'package.json'), 'utf8'));
const version = pkg.version;

const MODULE_ORDER = [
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

const meta = readFileSync(resolve(rootDir, 'src/userscript.meta.js'), 'utf8')
    .replaceAll('__VERSION__', version)
    .trimEnd();

const sections = MODULE_ORDER.map((entry) => {
    if (entry === '__LUA_HOOKS__') {
        return `// --- src/lua/hooks (inlined from src/lua/*.lua) ---\n${buildLuaHooksBlock()}`;
    }
    const raw = readFileSync(resolve(rootDir, entry), 'utf8').replaceAll('__VERSION__', version);
    return `// --- ${entry} ---\n${stripModuleSyntax(raw)}`;
});

const bundleBody = [
    '(function () {',
    "    'use strict';",
    '',
    indent(sections.join('\n\n')),
    '',
    `    bootstrap(${JSON.stringify(version)});`,
    '})();'
].join('\n');

const distDir = resolve(rootDir, 'dist');
mkdirSync(distDir, { recursive: true });

const userscriptPath = resolve(distDir, 'mahjongsoul-jp-to-kr-v4.user.js');
writeFileSync(userscriptPath, `${meta}\n\n${bundleBody}\n`, 'utf8');

console.log(`Built dist/mahjongsoul-jp-to-kr-v4.user.js (v${version})`);
