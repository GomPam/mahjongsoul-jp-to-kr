// =============================================================================
// Mahjong Soul JP -> KR Notice Auto-Translation Worker (Cloudflare Workers + D1)
// - POST /request_translate { title, content } : validate & record vote only
// - Cron (* * * * *)                           : translate & commit sequentially
// =============================================================================

import GLOSSARY from '../data/glossary.json';

const ALLOWED_ORIGIN = 'https://game.mahjongsoul.com';
const ENDPOINT_PATH = '/request_translate';

const MIN_CONTENT_LEN = 10;
const MAX_TITLE_LEN = 300;
const MAX_CONTENT_LEN = 20000;
const JAPANESE_KANA_RE = /[\u3040-\u30ff]/;

const PENDING_TTL_SEC = 60 * 60 * 24;
const LOCK_TTL_SEC = 240; // 4 min (> 3 min Gemini timeout)
const CRON_LOCK_KEY = '__cron__';

const NOTICES_DIR = 'data/notices';

const GEMINI_MODELS = [
    { id: 'gemini-helium', thinkingLevel: 'LOW', maxPerRun: 5 },
    { id: 'gemini-4-hydrogen', thinkingLevel: 'LOW', maxPerRun: 5 },
    { id: 'gemini-3.8-flash', thinkingLevel: 'LOW', maxPerRun: 5 },
    { id: 'gemini-3.6-flash', thinkingLevel: 'LOW', maxPerRun: 5 },
    { id: 'gemini-3.5-flash-lite', thinkingLevel: 'MEDIUM', maxPerRun: 15 }
];
const MAX_CRON_BATCH = Math.max(...GEMINI_MODELS.map(m => m.maxPerRun));
const GEMINI_TIMEOUT_MS = 180000; // 3 min
const PURE_KANA_RE = /[\u3040-\u309f\u30a0-\u30fa\u30fc-\u30ff]/g;
const GEMINI_SYSTEM_PROMPT = [
    'Translate the official Japanese "Mahjong Soul (작혼: 리치 마작)" in-game notice JSON inside <source>...</source> into natural Korean.',
    '- Keep all markup (<href=...>, <b>), URLs, line breaks (\\n), and symbol/bracket styles (【】, 『』, 「」, ■, ・, ※) intact.',
    '- Translate everything including titles, headers, dates, and names; leave no Japanese behind.',
    '- Follow the provided glossary strictly and use Arabic numerals for mahjong tiles (e.g. 1만~9만, 적5만).',
    '- Output ONLY valid JSON: {"title": "...", "content": "..."}.'
].join('\n');

// -----------------------------------------------------------------------------
// 1. Config & HTTP Helpers
// -----------------------------------------------------------------------------

function readConfig(env) {
    const repo = (env.GITHUB_REPO || '').trim();
    const branch = (env.GITHUB_BRANCH || 'main').trim();
    const db = env.MAHJONGSOUL_JP_TO_KR_DB;
    const geminiApiKey = (env.GEMINI_API_KEY || '').trim();
    const githubToken = (env.GITHUB_TOKEN || '').trim();

    if (!repo || !db || !geminiApiKey || !githubToken) {
        return null;
    }

    return {
        repo,
        branch,
        db,
        geminiApiKey,
        githubToken,
        ipHashSalt: (env.IP_HASH_SALT || '').trim(),
        maxDailyTranslationNotices: Math.max(1, Number(env.MAX_DAILY_TRANSLATION_NOTICES || 50)),
        maxVotesPerIp: Math.max(1, Number(env.MAX_VOTES_PER_IP || 30)),
        maxPendingNotices: Math.max(1, Number(env.MAX_PENDING_NOTICES || 30)),
        requiredVotes: Math.max(1, Number(env.REQUIRED_VOTES || 3))
    };
}

function corsHeaders() {
    return {
        'Access-Control-Allow-Origin': ALLOWED_ORIGIN,
        'Access-Control-Allow-Methods': 'POST, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type',
        'Access-Control-Max-Age': '86400'
    };
}

function jsonResponse(data, status = 200) {
    return new Response(JSON.stringify(data), {
        status,
        headers: { 'Content-Type': 'application/json', ...corsHeaders() }
    });
}

function extractClientIp(request) {
    return (
        request.headers.get('CF-Connecting-IP') ||
        (request.headers.get('X-Forwarded-For') || '').split(',')[0].trim() ||
        ''
    );
}

function validatePayload(body) {
    const title = typeof body?.title === 'string' ? body.title : '';
    const content = typeof body?.content === 'string' ? body.content : '';
    if (
        !title ||
        title.length > MAX_TITLE_LEN ||
        content.length < MIN_CONTENT_LEN ||
        content.length > MAX_CONTENT_LEN ||
        !JAPANESE_KANA_RE.test(title + content)
    ) {
        return null;
    }
    return { title, content };
}

// -----------------------------------------------------------------------------
// 2. Hash & Encoding Helpers
// -----------------------------------------------------------------------------

function computePayloadHash(payload) {
    const bytes = new TextEncoder().encode(`${payload.title}\n${payload.content}`);
    let h = 0;
    for (let i = 0; i < bytes.length; i++) {
        h = (h * 131 + bytes[i]) % 4294967296;
    }
    return h.toString(16).padStart(8, '0');
}

async function hashIp(salt, ip) {
    const input = salt ? `${salt}:${ip}` : ip;
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(input));
    return Array.from(new Uint8Array(digest).slice(0, 8), b => b.toString(16).padStart(2, '0')).join('');
}

// -----------------------------------------------------------------------------
// 3. External APIs (Gemini Translation & GitHub Commit)
// -----------------------------------------------------------------------------

const PURE_KATAKANA_ONLY_RE = /^[\u30a0-\u30ff]+$/;

function escapeRegExp(s) {
    return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

const GLOSSARY_ENTRIES = Object.entries(GLOSSARY).map(([jp, kr]) => {
    const compact = jp.replace(/\s+/g, '');
    const katakanaRe = PURE_KATAKANA_ONLY_RE.test(compact)
        ? new RegExp(`(?<![\\u30a0-\\u30ff])${escapeRegExp(compact)}(?![\\u30a0-\\u30ff])`)
        : null;
    return { jp, kr, compact, katakanaRe };
});

function buildGlossaryHint(payload) {
    const compact = `${payload.title || ''}\n${payload.content || ''}`.replace(/\s+/g, '');
    const matched = [];
    for (const entry of GLOSSARY_ENTRIES) {
        if (entry.compact.length < 2) continue;
        const hit = entry.katakanaRe ? entry.katakanaRe.test(compact) : compact.includes(entry.compact);
        if (hit) matched.push(`${entry.jp}→${entry.kr}`);
    }
    return matched.length ? `Glossary: ${matched.join(', ')}` : '';
}

async function translateNoticeWithModel(apiKey, model, payload) {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${model.id}:generateContent?key=${encodeURIComponent(apiKey)}`;
    const glossaryHint = buildGlossaryHint(payload);
    const systemPrompt = glossaryHint
        ? `${GEMINI_SYSTEM_PROMPT}\n\n${glossaryHint}`
        : GEMINI_SYSTEM_PROMPT;
    const resp = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: AbortSignal.timeout(GEMINI_TIMEOUT_MS),
        body: JSON.stringify({
            system_instruction: { parts: [{ text: systemPrompt }] },
            contents: [{
                role: 'user',
                parts: [{
                    text: `<source>\n${JSON.stringify(payload)}\n</source>`
                }]
            }],
            generationConfig: {
                responseMimeType: 'application/json',
                thinkingConfig: { thinkingLevel: model.thinkingLevel }
            }
        })
    });

    if (!resp.ok) {
        throw new Error(`${model.id} HTTP ${resp.status}: ${(await resp.text()).slice(0, 200)}`);
    }

    const data = await resp.json();
    const rawText = data?.candidates?.[0]?.content?.parts?.[0]?.text;
    if (!rawText) throw new Error(`${model.id} returned empty response`);

    const parsed = JSON.parse(rawText);
    if (!parsed?.title || !parsed?.content) {
        throw new Error(`${model.id} JSON missing title/content`);
    }

    const title = String(parsed.title).trim();
    const content = String(parsed.content).trim();
    const titleKana = (title.match(PURE_KANA_RE) || []).length;
    const combined = `${title}\n${content}`;
    const kanaCount = (combined.match(PURE_KANA_RE) || []).length;
    const hangulCount = (combined.match(/[\uac00-\ud7a3]/g) || []).length;
    if (titleKana >= 2 || hangulCount === 0 || kanaCount > Math.max(10, hangulCount * 0.15)) {
        throw new Error(`${model.id} incomplete translation (titleKana=${titleKana}, hangul=${hangulCount}, kana=${kanaCount})`);
    }

    return { title, content };
}

async function translateNotice(apiKey, payload, runState, onAttempt) {
    let lastErr;
    while (runState.modelIdx < GEMINI_MODELS.length) {
        const model = GEMINI_MODELS[runState.modelIdx];
        if (runState.usedInModel >= model.maxPerRun) {
            return null; // Current model reached its per-run RPM cap; wait for next cron
        }
        if (onAttempt) await onAttempt();
        try {
            const res = await translateNoticeWithModel(apiKey, model, payload);
            runState.usedInModel++;
            return res;
        } catch (err) {
            lastErr = err;
            console.warn(`[translate:${model.id}] fallback ->`, err?.message || err);
            runState.modelIdx++;
            runState.usedInModel = 0;
        }
    }
    throw lastErr || new Error('All Gemini models failed');
}

async function githubApi(cfg, endpoint, init = {}) {
    return fetch(`https://api.github.com/repos/${cfg.repo}${endpoint}`, {
        ...init,
        headers: {
            'Authorization': `Bearer ${cfg.githubToken}`,
            'Accept': 'application/vnd.github+json',
            'User-Agent': 'mahjongsoul-jp-to-kr-worker',
            'Content-Type': 'application/json',
            ...(init.headers || {})
        }
    });
}

async function noticeExistsOnGitHub(cfg, hash) {
    try {
        const resp = await githubApi(cfg, `/contents/${NOTICES_DIR}/${hash}.json?ref=${encodeURIComponent(cfg.branch)}`, {
            method: 'HEAD'
        });
        return resp.ok;
    } catch {
        return false;
    }
}

async function commitTranslatedNotice(cfg, hash, translated) {
    const fileName = `${hash}.json`;
    const filePath = `${NOTICES_DIR}/${fileName}`;
    const idxPath = `${NOTICES_DIR}/index.json`;
    const encodedBranch = encodeURIComponent(cfg.branch);

    if (await noticeExistsOnGitHub(cfg, hash)) return 'already_exists';

    const noticeJson = JSON.stringify({ hash, title: translated.title, content: translated.content }, null, 2) + '\n';

    for (let attempt = 0; attempt < 3; attempt++) {
        // 1) Resolve current branch HEAD commit & base tree
        const refResp = await githubApi(cfg, `/git/ref/heads/${encodedBranch}`, { method: 'GET' });
        if (!refResp.ok) throw new Error(`GitHub GET ref HTTP ${refResp.status}`);
        const commitSha = (await refResp.json()).object.sha;

        const commitResp = await githubApi(cfg, `/git/commits/${commitSha}`, { method: 'GET' });
        if (!commitResp.ok) throw new Error(`GitHub GET commit HTTP ${commitResp.status}`);
        const baseTreeSha = (await commitResp.json()).tree.sha;

        // 2) Build index.json directly from actual files in data/notices/ (+ new fileName)
        const dirResp = await githubApi(cfg, `/contents/${NOTICES_DIR}?ref=${encodedBranch}`, { method: 'GET' });
        const fileSet = new Set([fileName]);
        if (dirResp.ok) {
            const entries = await dirResp.json();
            if (Array.isArray(entries)) {
                for (const entry of entries) {
                    if (entry?.type === 'file' && /^[0-9a-f]+\.json$/.test(entry.name)) {
                        fileSet.add(entry.name);
                    }
                }
            }
        }
        const indexJson = JSON.stringify(Array.from(fileSet).sort(), null, 2) + '\n';

        // 3) Create single tree containing both <hash>.json and index.json
        const treeResp = await githubApi(cfg, '/git/trees', {
            method: 'POST',
            body: JSON.stringify({
                base_tree: baseTreeSha,
                tree: [
                    { path: filePath, mode: '100644', type: 'blob', content: noticeJson },
                    { path: idxPath, mode: '100644', type: 'blob', content: indexJson }
                ]
            })
        });
        if (!treeResp.ok) throw new Error(`GitHub POST tree HTTP ${treeResp.status}`);
        const newTreeSha = (await treeResp.json()).sha;

        // 4) Create single atomic commit and fast-forward branch ref
        const newCommitResp = await githubApi(cfg, '/git/commits', {
            method: 'POST',
            body: JSON.stringify({
                message: `chore(notices): add ${fileName}`,
                tree: newTreeSha,
                parents: [commitSha]
            })
        });
        if (!newCommitResp.ok) throw new Error(`GitHub POST commit HTTP ${newCommitResp.status}`);
        const newCommitSha = (await newCommitResp.json()).sha;

        const updateRefResp = await githubApi(cfg, `/git/refs/heads/${encodedBranch}`, {
            method: 'PATCH',
            body: JSON.stringify({ sha: newCommitSha, force: false })
        });
        if (updateRefResp.ok) return 'translated';
        if ((updateRefResp.status === 422 || updateRefResp.status === 409) && attempt < 2) continue;
        throw new Error(`GitHub PATCH ref HTTP ${updateRefResp.status}`);
    }

    return 'translated';
}

// -----------------------------------------------------------------------------
// 4. D1 Storage Operations
// -----------------------------------------------------------------------------

async function cleanupExpired(db, nowSec) {
    const expiredBefore = nowSec - PENDING_TTL_SEC;
    await db.batch([
        db.prepare('DELETE FROM votes WHERE created_at < ?').bind(expiredBefore),
        db.prepare('DELETE FROM translation_locks WHERE expires_at <= ?').bind(nowSec)
    ]);
}

async function recordNoticeAndVote(db, hash, payload, voterHash, cfg, nowSec) {
    const [ipVotesRow, pendingHashesRow, existingHashRow] = await Promise.all([
        db.prepare('SELECT COUNT(*) AS cnt FROM votes WHERE voter_hash = ?').bind(voterHash).first(),
        db.prepare('SELECT COUNT(DISTINCT hash) AS cnt FROM votes').first(),
        db.prepare('SELECT 1 AS ok FROM votes WHERE hash = ? LIMIT 1').bind(hash).first()
    ]);

    if (Number(ipVotesRow?.cnt || 0) >= cfg.maxVotesPerIp) {
        return { error: 'IP vote limit reached', status: 429 };
    }
    if (!existingHashRow && Number(pendingHashesRow?.cnt || 0) >= cfg.maxPendingNotices) {
        return { error: 'Pending notice cap reached', status: 429 };
    }

    await db.batch([
        db.prepare('INSERT OR IGNORE INTO notices (hash, title, content, reporter_hash, created_at) VALUES (?, ?, ?, ?, ?)')
            .bind(hash, payload.title, payload.content, voterHash, nowSec),
        db.prepare('INSERT OR IGNORE INTO votes (hash, voter_hash, created_at) VALUES (?, ?, ?)')
            .bind(hash, voterHash, nowSec)
    ]);

    const countRow = await db.prepare('SELECT COUNT(*) AS cnt FROM votes WHERE hash = ?').bind(hash).first();
    return { votes: Number(countRow?.cnt || 0) };
}

async function getReadyNoticeBatch(db, requiredVotes, limit) {
    const res = await db
        .prepare(`
            SELECT n.hash, n.title, n.content
            FROM notices n
            JOIN (
                SELECT hash, MIN(created_at) AS first_vote
                FROM votes
                GROUP BY hash
                HAVING COUNT(*) >= ?
            ) v ON v.hash = n.hash
            LEFT JOIN translation_locks l ON l.hash = n.hash
            WHERE l.hash IS NULL
            ORDER BY v.first_vote ASC
            LIMIT ?
        `)
        .bind(requiredVotes, limit)
        .all();
    return res.results || [];
}

async function isDailyLimitReached(db, dayKey, dailyLimit) {
    const row = await db.prepare('SELECT count FROM daily_usage WHERE day = ?').bind(dayKey).first();
    return Number(row?.count || 0) >= dailyLimit;
}

async function incrementDailyUsage(db, dayKey) {
    await db
        .prepare('INSERT INTO daily_usage (day, count) VALUES (?, 1) ON CONFLICT(day) DO UPDATE SET count = count + 1')
        .bind(dayKey)
        .run();
}

async function acquireLock(db, hash) {
    const nowSec = Math.floor(Date.now() / 1000);
    const res = await db
        .prepare('INSERT OR IGNORE INTO translation_locks (hash, expires_at) VALUES (?, ?)')
        .bind(hash, nowSec + LOCK_TTL_SEC)
        .run();
    return Boolean(res.meta?.changes);
}

async function refreshLock(db, hash) {
    const nowSec = Math.floor(Date.now() / 1000);
    await db
        .prepare('UPDATE translation_locks SET expires_at = ? WHERE hash = ?')
        .bind(nowSec + LOCK_TTL_SEC, hash)
        .run();
}

async function releaseLock(db, hash) {
    await db.prepare('DELETE FROM translation_locks WHERE hash = ?').bind(hash).run();
}

async function clearVotesAndLock(db, hash) {
    await db.batch([
        db.prepare('DELETE FROM votes WHERE hash = ?').bind(hash),
        db.prepare('DELETE FROM translation_locks WHERE hash = ?').bind(hash)
    ]);
}

// -----------------------------------------------------------------------------
// 5. Handlers: HTTP (Vote Only) + Cron (Sequential Translate & Commit)
// -----------------------------------------------------------------------------

export default {
    async fetch(request, env) {
        const url = new URL(request.url);
        const origin = request.headers.get('Origin') || '';

        if (request.method === 'OPTIONS') {
            return new Response(null, { status: 204, headers: corsHeaders() });
        }
        if (request.method !== 'POST' || url.pathname !== ENDPOINT_PATH) {
            return jsonResponse({ ok: false, error: 'Not found' }, 404);
        }
        if (origin && origin !== ALLOWED_ORIGIN) {
            return jsonResponse({ ok: false, error: 'Forbidden origin' }, 403);
        }

        const cfg = readConfig(env);
        if (!cfg) {
            return jsonResponse({ ok: false, error: 'Server misconfigured' }, 500);
        }

        const clientIp = extractClientIp(request);
        if (!clientIp) {
            return jsonResponse({ ok: false, error: 'Missing client IP' }, 400);
        }

        let body;
        try {
            body = await request.json();
        } catch {
            return jsonResponse({ ok: false, error: 'Invalid JSON' }, 400);
        }

        const payload = validatePayload(body);
        if (!payload) {
            return jsonResponse({ ok: false, error: 'Invalid payload' }, 400);
        }

        const hash = computePayloadHash(payload);
        const voterHash = await hashIp(cfg.ipHashSalt, clientIp);
        const nowSec = Math.floor(Date.now() / 1000);

        await cleanupExpired(cfg.db, nowSec);
        const voteResult = await recordNoticeAndVote(cfg.db, hash, payload, voterHash, cfg, nowSec);
        if (voteResult.error) {
            return jsonResponse({ ok: false, error: voteResult.error }, voteResult.status);
        }

        const status = voteResult.votes >= cfg.requiredVotes ? 'queued' : 'pending';
        return jsonResponse({ ok: true, status, hash, votes: voteResult.votes, required: cfg.requiredVotes }, 202);
    },

    async scheduled(_event, env) {
        const cfg = readConfig(env);
        if (!cfg) return;

        const nowSec = Math.floor(Date.now() / 1000);
        const dayKey = new Date(nowSec * 1000).toISOString().slice(0, 10);

        await cleanupExpired(cfg.db, nowSec);

        if (!(await acquireLock(cfg.db, CRON_LOCK_KEY))) {
            return; // Another cron run is still in progress
        }

        try {
            const batch = await getReadyNoticeBatch(cfg.db, cfg.requiredVotes, MAX_CRON_BATCH);
            if (!batch.length) return;

            const runState = { modelIdx: 0, usedInModel: 0 };

            for (const item of batch) {
                const activeModel = GEMINI_MODELS[runState.modelIdx];
                if (!activeModel || runState.usedInModel >= activeModel.maxPerRun) {
                    break;
                }
                if (await noticeExistsOnGitHub(cfg, item.hash)) {
                    await clearVotesAndLock(cfg.db, item.hash);
                    continue;
                }
                if (await isDailyLimitReached(cfg.db, dayKey, cfg.maxDailyTranslationNotices)) {
                    break;
                }
                if (!(await acquireLock(cfg.db, item.hash))) {
                    continue;
                }

                try {
                    const translated = await translateNotice(
                        cfg.geminiApiKey,
                        { title: item.title, content: item.content },
                        runState,
                        () => Promise.all([
                            refreshLock(cfg.db, CRON_LOCK_KEY),
                            refreshLock(cfg.db, item.hash)
                        ])
                    );
                    if (!translated) {
                        await releaseLock(cfg.db, item.hash);
                        break;
                    }
                    await commitTranslatedNotice(cfg, item.hash, translated);
                    await clearVotesAndLock(cfg.db, item.hash);
                    await incrementDailyUsage(cfg.db, dayKey);
                } catch (err) {
                    console.error(`[cron:${item.hash}]`, err?.message || err);
                    await releaseLock(cfg.db, item.hash);
                }
            }
        } finally {
            await releaseLock(cfg.db, CRON_LOCK_KEY);
        }
    }
};
