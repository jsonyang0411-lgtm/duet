// The links between an audience package and plans (QC-12): the page's 添加关联计划 (bind) and 解除关联 (unbind). Two WRITE commands, default preview,
// one POST, per-plan verdicts, an independent read-back of the package's complete link list.
//
// The requests, copied from the page's own code (front-end code, grade B, read 2026-09-30; nothing was captured on the wire, nothing answered yet):
//   bind     POST /ad/ecom/marketing/api/v1/audience/batchBindPkg   { AudiencePackageID, AdIds: [...] }  (+ aavid, added by the Tools request wrapper
//            module 3449 `ZP`, exactly as for the package writes)   async_Create.e50fa825.js @280800 (onSave), module 63183 `v` (5808.1031394b.js @11900).
//            The page takes at most 50 plans per run and at most 1500 linked plans per package (maxAddAdsCount = min(min(max(1500 - relatedAdCount, 0), 50), 50),
//            @261900), offers only 日常销售 · 通投 · 自定义 plans (the CampaignScene 0 list of getPkgAdList), and says: a package that holds invalidated crowds
//            is cleaned of them when it is linked, "此操作将影响绑定该定向包的所有计划".
//   unbind   POST /ad/ecom/marketing/api/v1/audience/adUnBindPkg   { adId, pkgId }  (+ aavid)   async_PkgDetail.4c7b2566.js @25340 (adUnBindPkg), module 63183 `u`.
//            ONE plan per request (the page has no batch), so this command takes one plan per run. The page's words: "解除关联后计划中的定向设置保持不变，后续
//            定向包的更新不会同步至计划中".
// What the platform does on a link is not observed. The page says a package update is synchronised to every linked plan by the server (its confirmation
// says so; there is no per-plan request), and that unlinking leaves the plan's targeting as it is. So unlinking is NOT the way back from a link: it stops the
// synchronisation and keeps whatever targeting the plan has by then. This tool cannot read a plan's own targeting (the 标准计划 detail is another app), so the
// effect on the plans is not verified: only the package's link list, definition and other links are.
//
// The answer of both writes was never seen. The page treats any answer with status_code 0 as success and shows no per-plan result, so no per-plan attribution
// is read from the answer; the read-back of the link list decides each plan.

import { usageError } from '../../errors.mjs';
import { SITES } from '../../sites.mjs';
import { WRITE_OPTIONS, WRITE_HELP, finishWrite, identityAdvice, makeWriteTransport, parseIdList } from '../../write-command.mjs';
import { runWritePlan, sendWrite, stopOf, writeAttempts } from '../../write-plan.mjs';
import { qianchuanWriteContext, requireQianchuanToolsSdk } from '../../qianchuan-account.mjs';
import { checkAccountOption } from './common.mjs';
import { WRITE_ACCOUNT_HELP, WRITE_TRANSPORT_HELP, planWriteParts, buildPlanWrite } from './plan-common.mjs';
import { fingerprint, id as inputId } from './tools-spec.mjs';
import { AUD_BASE, toolsList, toolState } from './tools-state.mjs';
import { apiHelp, apiOf, apiOptions, common } from './tools-options.mjs';
import { fetchInactiveCrowds, findBindable } from './tools2-audience-reads.mjs';

export const BIND_PATH = `${AUD_BASE}batchBindPkg`;
export const UNBIND_PATH = `${AUD_BASE}adUnBindPkg`;
/** The page's own ceilings (async_Create @261900, @290292 "单次可关联50个计划，最多支持关联1500个计划"). */
export const MAX_BIND_PER_RUN = 50;
export const MAX_LINKED_PER_PACKAGE = 1500;

export const LINK_EVIDENCE = Object.freeze({
    grade: 'B', nativeWriteCaptured: false, liveWriteVerified: false,
    source: 'front-end code: 5808.1031394b.js module 63183 (paths), async_Create.e50fa825.js @280800 (bind body), async_PkgDetail.4c7b2566.js @25340 (unbind body)',
    unverified: 'the answer of both writes, the effect on the plans\' own targeting, whether the platform refuses a plan that is not bindable',
});

/** Run an informational read; a wall or a login problem still stops the run, any other failure is reported and the run goes on. */
async function informational(fn) {
    try {
        return await fn();
    } catch (err) {
        if (stopOf(err) !== null) throw err;
        return { unavailable: String(err?.message ?? err).slice(0, 300) };
    }
}

export function linkTool(operation) {
    const binding = operation === 'bind';
    const command = binding ? 'audience-package-bind' : 'audience-package-unbind';
    const path = binding ? BIND_PATH : UNBIND_PATH;
    return {
        options: { ...common, ...apiOptions('audience'), ...WRITE_OPTIONS, id: { type: 'string' }, [binding ? 'ads' : 'ad']: { type: 'string' }, from: { type: 'string' } },
        help: `dy qianchuan ${command} — ${binding ? '关联计划: link plans to an audience package' : '解除关联: unlink one plan from an audience package'} (WRITE: a preview unless --execute)

  --id <id>            the package (exact digit string)
${binding ? `  --ads <id,id,…>      the plans to link (exact digit strings, at most ${MAX_BIND_PER_RUN} per run: the page's own limit)` : '  --ad <id>            the plan to unlink (exactly one: the page unlinks one plan per request)'}
  --from <sha256>      optional: the fingerprint of the package (definition + links) as \`audience-package-detail\` or a preview printed it; refused when it changed
${apiHelp('audience')}${WRITE_ACCOUNT_HELP}${WRITE_HELP}${WRITE_TRANSPORT_HELP}  --no-open            do not open a background tab
  --out <file>         save the full result

Platform function: 定向包管理 › ${binding ? '添加关联计划 (POST audience/batchBindPkg { AudiencePackageID, AdIds })' : '定向包详情 › 关联计划 › 解除关联 (POST audience/adUnBindPkg { adId, pkgId })'}.
${binding
        ? `What the platform does (the page's words): the package's targeting is kept in step with every plan linked to it — an update of the package is synchronised
to the linked plans by the server; a package that holds invalidated crowds is cleaned of them when it is linked, which affects ALL plans linked to it.
The page offers only 日常销售 · 通投 · 自定义 plans not linked yet (qianchuan audience-package-bindable-ads reads that list); 全域 plans are not among the ones it offers.
The preview reads the package, its complete link list, the plans it may take and its invalidated crowds, and checks the page's own limits (${MAX_BIND_PER_RUN} per run,
${MAX_LINKED_PER_PACKAGE} linked plans per package). A plan that is already linked is NO_CHANGE_NEEDED; one the platform's complete list does not offer is refused (not sent).`
        : `What the platform does (the page's words): the plan's targeting stays as it is, and later updates of the package are no longer synchronised to it. This is NOT the
way back from ${'`audience-package-bind`'}: the plan keeps the targeting it has at that moment. A plan that is not linked is NO_CHANGE_NEEDED.`}
Undo: ${binding ? 'unlinking (audience-package-unbind) stops the synchronisation but does not give a plan its former targeting back; there is no restore, and restorable is false.' : 'linking again (audience-package-bind) puts the plan under the package\'s synchronisation again (the platform\'s exact effect on the plan\'s targeting is not verified); there is no restore, and restorable is false.'}
One POST only; afterwards the package's complete link list, its definition and its other links are read again and each plan gets its own outcome
(VERIFIED_SUCCESS = acknowledged and ${binding ? 'listed as linked' : 'no longer listed'}; a package definition or another plan's link that moved is CHANGED_WITH_SIDE_EFFECT).
No retry, no rollback. HTTP writes are unsupported; the native Tools CSRF protection must be present in the tab (the home app has none).
Availability: registered and previewable; execution path verified OFFLINE against a fake platform. Grade B (page code), never seen on the wire, never run against the
real platform. The effect on the plans' own targeting is NOT verified.
`,
        async run(opts, ctx) {
            checkAccountOption(opts);
            const pkgId = inputId(opts.id);
            const adIds = binding ? parseIdList(opts.ads, { name: 'ads', max: MAX_BIND_PER_RUN }) : parseIdList(opts.ad, { name: 'ad', max: 1 });
            if (opts.from !== undefined && !/^[a-f0-9]{64}$/.test(opts.from)) throw usageError('--from must be the SHA-256 fingerprint printed by audience-package-detail or a preview');
            const api = apiOf(opts, 'audience');
            const t = await makeWriteTransport(SITES.qianchuan, opts, ctx);
            try {
                identityAdvice(opts, ctx, t);
                const account = await qianchuanWriteContext(t, opts);
                const list = await toolsList(t, account, 'audience', api);
                const before = await toolState(t, account, 'audience', pkgId, api, list);
                const wanted = new Set(adIds);
                const linkedNow = new Set(before?.linkedIds ?? []);
                const missing = binding ? adIds.filter((x) => !linkedNow.has(x)) : [];
                // What the platform offers for linking (only when a plan still needs it) and what a link does to the package (invalidated crowds).
                const offered = before && missing.length > 0 ? await findBindable(t, account, pkgId, new Set(missing)) : null;
                const inactive = binding && before && missing.length > 0 ? await informational(() => fetchInactiveCrowds(t, account, pkgId, api)) : null;
                const drift = before && opts.from !== undefined && opts.from !== before.fingerprint
                    ? 'the approved fingerprint no longer matches the package (its definition or links changed); nothing would be sent' : null;
                const overCap = before && binding && linkedNow.size + missing.length > MAX_LINKED_PER_PACKAGE
                    ? `the package would hold ${linkedNow.size + missing.length} linked plans; the page's limit is ${MAX_LINKED_PER_PACKAGE}` : null;
                const otherLinks = (state, own) => fingerprint(state.linkedIds.filter((x) => !own.has(x)));
                // The package's own definition. `relatedAd` (whether it has linked plans) moves with a link by its nature, so it is not part of it.
                const definitionOf = (state) => fingerprint({ name: state.detail.name, desc: state.detail.desc, audience: state.detail.audience });
                const want = binding ? 'linked' : 'unlinked';
                const plans = adIds.map((adId) => {
                    const linked = linkedNow.has(adId);
                    let blocked = false;
                    if (!before) blocked = 'the package is not in the complete package list';
                    else if (drift) blocked = drift;
                    else if (binding && !linked && overCap) blocked = overCap;
                    else if (binding && !linked && offered?.complete && !offered.found.has(adId)) {
                        blocked = 'the platform\'s complete list of plans this package can take does not contain it (only 日常销售 · 通投 · 自定义 plans not linked yet are offered)';
                    }
                    const previewDetail = binding && !linked && offered && !offered.found.has(adId) && !offered.complete
                        ? `not seen among the first ${offered.pages * 10} plans the platform offers (${offered.total} in all); the platform decides` : '';
                    return {
                        id: adId, current: linked ? 'linked' : 'unlinked', desired: want, blocked, previewDetail,
                        noChange: !blocked && (binding ? linked : !linked), matches: (v) => v === want,
                        ...(before ? { watched: { definition: definitionOf(before), otherLinks: otherLinks(before, wanted) } } : {}),
                    };
                });
                const body = (accepted) => (binding
                    ? { AudiencePackageID: pkgId, AdIds: accepted.map((p) => p.id), aavid: account.aavid }
                    : { adId: accepted[0].id, pkgId, aavid: account.aavid });
                const request = (accepted) => planWriteParts(account, path, body(accepted));
                let after = null;
                const run = await runWritePlan({
                    execute: opts.execute, plans, idKind: 'adId', endpointName: path, maxTargets: binding ? MAX_BIND_PER_RUN : 1, restorable: false,
                    attempts: () => writeAttempts(t), describeRequest: request,
                    preSendCheck: async () => {
                        await requireQianchuanToolsSdk(t, path);
                        const fresh = await toolState(t, account, 'audience', pkgId, api);
                        if (!fresh || fresh.fingerprint !== before.fingerprint) return { reason: 'the package definition or its links changed after the preview snapshot; nothing was sent' };
                        return null;
                    },
                    send: (accepted) => sendWrite(t, SITES.qianchuan, buildPlanWrite(request(accepted))),
                    verify: async (checked) => {
                        after = await toolState(t, account, 'audience', pkgId, api);
                        const linkedAfter = new Set(after?.linkedIds ?? []);
                        return new Map(checked.map((p) => [p.id, after === null ? null
                            : { value: linkedAfter.has(p.id) ? 'linked' : 'unlinked', definition: definitionOf(after), otherLinks: otherLinks(after, wanted) }]));
                    },
                    readValue: (observed) => observed?.value,
                    watchFields: ['definition', 'otherLinks'],
                });
                const bound = run.items.filter((it) => it.outcome === 'VERIFIED_SUCCESS').map((it) => it.targetId);
                return finishWrite({ site: SITES.qianchuan, command, execute: opts.execute, run, ctx, extra: {
                    evidence: LINK_EVIDENCE, path,
                    package: before ? { id: pkgId, linkedBefore: before.linkedIds.length, fingerprint: before.fingerprint } : null,
                    limits: { perRun: binding ? MAX_BIND_PER_RUN : 1, perPackage: MAX_LINKED_PER_PACKAGE },
                    ...(binding ? { offered: offered === null ? null : { seen: offered.found.size, wanted: missing.length, total: offered.total, complete: offered.complete, pagesRead: offered.pages }, inactiveCrowds: inactive } : {}),
                    impact: binding
                        ? { effect: 'the server keeps the linked plans\' targeting in step with the package; a package with invalidated crowds is cleaned of them when linked, affecting all linked plans',
                            planTargetingVerified: false,
                            // The bind page shows this line when the package holds the 抖音号粉丝 exclusion (async_Create @274426 `isSelectedMall && filterOwnAwemeFansVTwo`); its text leaves the plan kind blank.
                            warnings: before && [true, 1, '1'].includes(before.detail.audience?.filterOwnAwemeFansVTwo)
                                ? ['the page warns that the 「平台精选-抖音号粉丝」 exclusion (this package has it) does not apply to some kind of the chosen plans; the page\'s text leaves the kind blank and this tool cannot tell which plans are that kind'] : [] }
                        : { effect: 'the plan\'s targeting stays as it is; later package updates are no longer synchronised to it', planTargetingVerified: false },
                    before: before ? { linkedIds: before.linkedIds } : null,
                    after: after ? { linkedIds: after.linkedIds } : null,
                    undo: binding && bound.length > 0
                        ? { command: `dy qianchuan audience-package-unbind --id ${pkgId} --ad <one plan id of ${bound.join(',')}>`, restoresPlanTargeting: false,
                            note: 'unlinking stops the synchronisation; the plan keeps the targeting it has by then' }
                        : null,
                } });
            } finally { t.close(); }
        },
    };
}
