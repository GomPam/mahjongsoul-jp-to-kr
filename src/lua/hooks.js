import fs from 'node:fs';

export const NOTICE_HOOK_LUA = '\n' + fs.readFileSync(new URL('./notice.lua', import.meta.url), 'utf8').trim() + '\n';
export const TOOLS_HOOK_LUA = '\n' + fs.readFileSync(new URL('./tools.lua', import.meta.url), 'utf8').trim() + '\n';
