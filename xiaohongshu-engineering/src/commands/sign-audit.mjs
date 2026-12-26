// `sign-audit`: re-capture one landing page per signing profile and say, app by app, whether the page's signing still matches the profile (src/sign.mjs SIGN_PROFILES).
//
// The platform releases its frontends every few days (itemark, ads-cf and the legacy ark moved again between 2026-10-09 and 2026-10-13), and a release changes the app version in every X-S-Common
// the page sends — which `capture` calls drift even when the signing algorithm is untouched. Checking that by hand is one `capture --url` per app (docs/REVERSE-ENGINEERING.md §二); this
// does all of them in one run and tells the two cases apart:
//
//   version only   the md5 X-s and the XYS structure still reproduce in full: the only change is a constant in the profile (appVersion) — the hint names the value to set;
//   algorithm      some X-s no longer reproduce, or an XYS payload changed shape: the signing itself moved and must be reverse-engineered again, not edited.
//
// Read only: it opens each page in a new background tab (the operator's tabs are never navigated), records, and closes it. Nothing is written to the platform and nothing is changed here —
// the profile is edited by hand after reading the report. An app whose own requests were not seen is "not covered", never a pass.

import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { positiveInt } from '../args.mjs';
import { sleep } from '../cdp.mjs';
import { usageError } from '../errors.mjs';
import { SIGN_PROFILES } from '../sign.mjs';
import { listOption } from './named.mjs';
import * as capture from './capture.mjs';

export const options = { app: { type: 'list' }, seconds: { type: 'string' }, list: { type: 'boolean' }, 'no-open': { type: 'boolean' }, out: { type: 'string' }, site: { type: 'string' } };

export const help = `xhs sign-audit — compare every signing profile with what its page sends now (read only)

  --app <id,id>     only these apps (default: every profile with an audit page)
  --seconds <n>     how long each page is recorded (default 10)
  --list            print the page table and exit (no browser)
  --no-open         do not open a background tab when the site has none open
  --out <file>      write the JSON result to a file

One page per profile (reference/sign-audit-pages.json) is opened in a NEW background tab, recorded and closed. Per app the report says whether its requests were seen (an app that was not seen is
"not covered", not a pass), how many md5 X-s / XYS payloads / X-S-Common the tool reproduced, the app version the page sent against the profile's, and — when only the version moved — the value
to put in SIGN_PROFILES. A signing algorithm that changed is reported as such. Exit 0: every app covered and in step; 1: drift, not covered, or a page that did not load; 77: a login page.
`;

const PAGES_FILE = fileURLToPath(new URL('../../reference/sign-audit-pages.json', import.meta.url));

/** The app → landing page table (the `_note` key is not an app). */
export function loadPages(file = PAGES_FILE) {
    const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
    return Object.fromEntries(Object.entries(raw).filter(([k]) => !k.startsWith('_')));
}

const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const pathOf = (page) => {
    try { return new URL(page).pathname; } catch { return String(page ?? ''); }
};
/**
 * Which app a reason `capture` gave is about (reasons start with the app id), or null for a page-level one ("this tool reproduced 3 of 5 …", "could not be decoded"). Reasons about another app
 * seen on the same page are listed apart, never charged to the audited app.
 */
const REASON_APP = /^([\w-]+) (?:sign version|app version|x11 is|X-S-Common (?:keys|from)|XYS X-s|business request)/;
export const appOfReason = (reason) => REASON_APP.exec(String(reason).replace(/^re-encoding a /, ''))?.[1] ?? null;

/**
 * One app's verdict from the result of a capture of its page. Pure; exported for tests.
 * `capture` is capture.run()'s result ({ landing, requests, signature }), or null when the page could not be recorded.
 */
export function judgeApp({ app, page, captured }) {
    const profile = SIGN_PROFILES[app];
    const base = { app, label: profile?.label ?? null, page, profileVersion: profile?.appVersion ?? null };
    if (!profile) return { ...base, status: 'unknown-app', reasons: [`no signing profile "${app}"`] };
    if (!captured || !captured.signature) return { ...base, status: 'error', reasons: ['the page could not be recorded'] };
    const sig = captured.signature;
    const landed = pathOf(captured.landing?.page);
    const all = sig.reasons ?? [];
    const reasons = all.filter((r) => { const a = appOfReason(r); return a === null || a === app; });
    const others = all.filter((r) => { const a = appOfReason(r); return a !== null && a !== app; });
    const seenApp = (sig.xsCommon?.apps ?? []).find((a) => a.appId === app);
    const requests = seenApp?.requests ?? 0;
    // an app that sends no X-S-Common (promotionark) is seen through its md5 X-s
    const covered = requests > 0 || (profile.common === false && (sig.checked ?? 0) > 0);
    const versionReason = reasons.map((r) => new RegExp(`^${esc(app)} app version is (\\S+), the profile has (\\S+)$`).exec(r)).find(Boolean);
    const md5Full = (sig.checked ?? 0) === (sig.reproduced ?? 0);
    const xysFull = (sig.xys?.checked ?? 0) === (sig.xys?.structureOk ?? 0);
    const algorithmIntact = md5Full && xysFull;
    const drift = reasons.length > 0;
    const versionOnly = drift && algorithmIntact && reasons.every((r) => /app version is|re-encoding a /.test(r));
    let status = 'ok';
    if (drift) status = 'drift';
    else if (!covered) status = 'not-covered';
    let hint = null;
    if (status === 'drift') {
        if (versionOnly && versionReason) hint = `version only: set appVersion '${versionReason[1]}' for '${app}' in SIGN_PROFILES (src/sign.mjs) and update its seenOn, then re-run xhs sign-audit --app ${app}`;
        else if (!algorithmIntact) hint = 'the signing itself changed (an X-s or an XYS payload no longer reproduces): reverse-engineer it again, do not edit the profile (docs/REVERSE-ENGINEERING.md §二)';
        else hint = 'a constant other than the app version moved (sign version, mode, key set): check the launcher\'s header against the profile before editing it';
    } else if (status === 'not-covered') {
        hint = `none of ${app}'s own requests were seen on ${page}: pick another landing page in reference/sign-audit-pages.json`;
    }
    return {
        ...base, status, landed, redirected: landed !== '' && landed !== page.split('?')[0], requests: captured.requests ?? null, appRequests: requests, covered,
        md5: { checked: sig.checked ?? 0, reproduced: sig.reproduced ?? 0 },
        xys: { checked: sig.xys?.checked ?? 0, structureOk: sig.xys?.structureOk ?? 0 },
        xsCommon: { checked: sig.xsCommon?.checked ?? 0, reproduced: sig.xsCommon?.reproduced ?? 0 },
        versionSeen: versionReason ? versionReason[1] : (covered ? profile.appVersion : null),
        algorithmIntact, reasons: reasons.slice(0, 6), reasonCount: reasons.length, otherAppsDrift: others.slice(0, 3), hint,
    };
}

/** Audit the given apps one after another. `deps.capture` records a page and returns capture.run()'s { result, exitCode }. */
export async function auditApps({ apps, pages, seconds, ctx, opts = {}, deps = {} }) {
    const record = deps.capture ?? capture.run;
    const pause = deps.sleep ?? sleep;
    const results = [];
    for (let i = 0; i < apps.length; i += 1) {
        const app = apps[i];
        const page = pages[app];
        if (!page) { results.push({ app, label: SIGN_PROFILES[app]?.label ?? null, page: null, status: 'no-page', reasons: ['no landing page in reference/sign-audit-pages.json'] }); continue; }
        let out = null;
        try {
            out = await record({ url: page, seconds: String(seconds), 'no-open': opts['no-open'], site: opts.site }, ctx);
        } catch (err) {
            results.push({ app, label: SIGN_PROFILES[app]?.label ?? null, page, status: 'error', reasons: [String(err?.message ?? err).slice(0, 200)] });
            if (err?.exitCode === 77 || err?.code === 'RISK_CONTROL') return { results, stopped: { app, code: err.code ?? 'ERROR', exitCode: err.exitCode ?? 1 } };
            continue;
        }
        if (out.exitCode === 77) {
            results.push({ app, label: SIGN_PROFILES[app]?.label ?? null, page, status: 'error', reasons: ['the page landed on a login page'] });
            return { results, stopped: { app, code: 'NOT_LOGGED_IN', exitCode: 77 } };
        }
        if (out.result?.landing?.onCaptchaPage) {
            results.push({ app, label: SIGN_PROFILES[app]?.label ?? null, page, status: 'error', reasons: ['the page landed on a captcha page'] });
            return { results, stopped: { app, code: 'RISK_CONTROL', exitCode: 1 } };
        }
        results.push(judgeApp({ app, page, captured: out.result }));
        if (i < apps.length - 1) await pause(1000);
    }
    return { results, stopped: null };
}

export function summarize(results) {
    const by = (s) => results.filter((r) => r.status === s).length;
    return { apps: results.length, ok: by('ok'), drift: by('drift'), notCovered: by('not-covered'), errors: by('error') + by('no-page') + by('unknown-app') };
}

export async function run(opts, ctx, deps = {}) {
    const pages = deps.pages ?? loadPages();
    const profiled = Object.keys(SIGN_PROFILES).filter((a) => SIGN_PROFILES[a].format !== 'unsigned');
    const asked = listOption(opts.app);
    const unknown = asked.filter((a) => !profiled.includes(a));
    if (unknown.length) throw usageError(`no signing profile for: ${unknown.join(', ')} (profiles: ${profiled.join(', ')})`);
    const apps = asked.length ? asked : profiled;
    if (opts.list) {
        return { result: { pages: apps.map((a) => ({ app: a, label: SIGN_PROFILES[a].label, version: SIGN_PROFILES[a].appVersion, page: pages[a] ?? null })) }, exitCode: 0 };
    }
    const seconds = positiveInt(opts, 'seconds', 10);
    ctx.note(`auditing ${apps.length} app${apps.length === 1 ? '' : 's'}, ${seconds}s each, one background tab at a time (read only)`);
    const { results, stopped } = await auditApps({ apps, pages, seconds, ctx, opts, deps });
    const summary = summarize(results);
    for (const r of results) if (r.status === 'drift') ctx.note(`[SIGNATURE_DRIFT] ${r.app}: ${r.hint}`);
    const exitCode = stopped ? stopped.exitCode : summary.ok === results.length && results.length === apps.length ? 0 : 1;
    return {
        result: { seconds, summary, ...(stopped ? { stopped } : {}), results },
        exitCode,
    };
}
