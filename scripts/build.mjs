import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const pkg = JSON.parse(readFileSync(resolve(rootDir, 'package.json'), 'utf8'));
const version = pkg.version;

const meta = readFileSync(resolve(rootDir, 'src/userscript.meta.js'), 'utf8')
    .replaceAll('__VERSION__', version)
    .trimEnd();
const core = readFileSync(resolve(rootDir, 'src/userscript.core.js'), 'utf8')
    .replaceAll('__VERSION__', version)
    .trimStart();

const distDir = resolve(rootDir, 'dist');
mkdirSync(distDir, { recursive: true });

const userscriptPath = resolve(distDir, 'mahjongsoul-jp-to-kr-v4.user.js');
writeFileSync(userscriptPath, `${meta}\n\n${core}`, 'utf8');

console.log(`Built dist/mahjongsoul-jp-to-kr-v4.user.js (v${version})`);
