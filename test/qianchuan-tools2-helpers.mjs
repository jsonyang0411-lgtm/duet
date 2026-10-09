// Shared by the qianchuan-tools2 tests (not a test file: no ".test." in the name). A stand-in for the 千川 Tools platform behind the REAL page
// transport (see qianchuan-write-helpers.mjs): audience packages with their links and the plans a package may take, answering only in
// shapes the page's code or a live capture shows. Every id, name and number is made up.
import assert from 'node:assert/strict';
import { main } from '../src/cli.mjs';
import { AAVID, identityAnswer, lostConnection, raw } from './qianchuan-write-helpers.mjs';
import { AUD_BASE, audiencePaths } from '../src/commands/qianchuan/tools-state.mjs';
import { BIND_PATH, UNBIND_PATH } from '../src/commands/qianchuan/tools2-links.mjs';
import { BINDABLE_PATH, DISTRICT_REVERSE_PATH, packagePaths } from '../src/commands/qianchuan/tools2-audience-reads.mjs';
import { tools2Commands } from '../src/commands/qianchuan/tools2-commands.mjs';

export const ok = (data) => ({ status_code: 0, message: 'success', data });
export const PKG = '9300000000000401';
export const NEW_PKG = '9300000000000499';
export const ADS = ['9300000000000601', '9300000000000602', '9300000000000603', '9300000000000604'];

/** What the server stores and reads back for an audience, as seen live on 2026-09-30 for standalone basic packages (and nothing more). */
export function represent(audience) {
    const out = structuredClone(audience);
    if (out.audienceType === 0) out.audienceType = 2;
    if (typeof out.gender === 'number') out.gender = String(out.gender);
    if (out.district === 'all') {
        out.locationType = 0;
        if (out.qcLimitedRegion === 1) delete out.qcLimitedRegion;
    }
    return out;
}

export function newState(extra = {}) {
    return {
        packages: [], candidates: ADS.map((id, i) => ({ id, name: `plan-${i + 1}` })), writes: [], reads: [],
        represent, inactive: { inActiveRetargetingTags: [] }, districtsReverse: (codes) => codes.slice().reverse(), nameTaken: false, nextId: NEW_PKG,
        ...extra,
    };
}
export const addPackage = (s, { id = PKG, name = 'Fixture-pkg', desc = 'Synthetic', audience, linked = [] }) => {
    s.packages.push({ id, name, desc, audience, linked: [...linked] });
    return s.packages.at(-1);
};

const page = (url, key) => ({ page: Number(url.searchParams.get(key === 'Page' ? 'Page' : 'page') ?? 1), pageSize: Number(url.searchParams.get(key === 'Page' ? 'PageSize' : 'pageSize') ?? 10) });
const paged = (rows, p) => rows.slice((p.page - 1) * p.pageSize, p.page * p.pageSize);
const pagination = (n, p) => ({ page: p.page, pageSize: p.pageSize, totalPage: Math.ceil(n / p.pageSize), totalNum: String(n) });

/**
 * The platform: `hook(request, state)` may answer first (a string of a raw answer, an object) — `undefined` lets the fake answer. A write
 * asserts what the page's wrapper adds (the account in query AND body, the request layer's signature) and counts itself in `state.writes`.
 */
export function packagePlatform(s, hook = () => undefined) {
    const up = audiencePaths('upgraded');
    const legacy = audiencePaths('legacy');
    return async (request) => {
        const { url, method } = request;
        const custom = await hook(request, s);
        if (custom !== undefined) return custom;
        const p = url.pathname;
        if (p === '/ad/api/v1/account/user/info') { s.reads.push(p); return identityAnswer({ aavid: url.searchParams.get('aavid') }); }
        if (method === 'GET') s.reads.push(p);
        if (p === up.list || p === legacy.list) {
            const pg = page(url, 'page');
            return ok({ audiencePackageInfos: paged(s.packages, pg).map((x) => ({ id: x.id, name: x.name, relatedAdCount: String(x.linked.length), desc: x.desc, audience: null })), pagination: pagination(s.packages.length, pg), ...(s.upperLimit === 'omit' ? {} : { upperLimit: s.upperLimit === undefined ? '100' : s.upperLimit }) });
        }
        if (p === up.detail || p === legacy.detail) {
            const pkg = s.packages.find((x) => x.id === url.searchParams.get('id'));
            assert.ok(pkg, 'detail of a package that exists');
            return ok({ relatedAd: pkg.linked.length > 0, audience: s.represent(pkg.audience), name: pkg.name, desc: pkg.desc });
        }
        if (p === `${AUD_BASE}adList`) {
            const pkg = s.packages.find((x) => x.id === url.searchParams.get('pkgId'));
            const pg = page(url, 'page');
            return ok({ audiencePackageRelatedAds: paged(pkg.linked, pg).map((adId) => ({ adId, name: `linked-${adId.slice(-3)}` })), pagination: pagination(pkg.linked.length, pg) });
        }
        if (p === BINDABLE_PATH) {
            const pkg = s.packages.find((x) => x.id === url.searchParams.get('pkgId'));
            assert.equal(url.searchParams.get('CampaignScene'), '0', 'only 日常销售 plans are offered');
            const pg = page(url, 'Page');
            const rows = s.candidates.filter((c) => !pkg.linked.includes(c.id));
            return ok({ audiencePackageNotRelatedAds: paged(rows, pg), pagination: pagination(rows.length, pg) });
        }
        if (p === packagePaths('upgraded').inactive || p === packagePaths('legacy').inactive) return ok(s.inactive);
        if (p === packagePaths('upgraded').nameCheck || p === packagePaths('legacy').nameCheck) return ok({ isExisted: s.nameTaken });
        if (p === DISTRICT_REVERSE_PATH) return ok(s.districtsReverse(url.searchParams.get('codes').split(','), url.searchParams.get('version')));
        assert.equal(method, 'POST', p);
        assert.equal(url.searchParams.get('aavid'), AAVID);
        const { aavid: bodyAccount, ...body } = request.body ?? {};
        assert.equal(bodyAccount, AAVID, 'the Tools request wrapper appends the account to POST data');
        assert.ok(request.headers['qc-auth'], 'the request layer signs the POST');
        s.writes.push({ path: p, body });
        const find = (id) => s.packages.find((x) => x.id === id);
        // What the platform does to a package besides the write itself (a test switches it on): the definition moves, or a link nobody asked for appears.
        const aside = (pkg) => {
            if (s.sideEffect === 'definition') pkg.audience = { ...pkg.audience, gender: pkg.audience.gender === 1 ? 2 : 1 };
            if (s.sideEffect === 'others' && !pkg.linked.includes(ADS[3])) pkg.linked.push(ADS[3]);
        };
        // The answer of a write that took effect: as a healthy platform, or lost on the way, or empty (a test switches it on).
        const answered = (answer) => {
            if (s.lost) throw lostConnection();
            if (s.emptyAnswer) return raw({ sent: true, status: 200, contentType: 'application/json', text: '' });
            return answer;
        };
        if (p === up.create) {
            assert.equal(body.marGoal, 0); assert.equal(body.campaignType, 1);
            const id = s.nextId;
            if (!s.noCreate) s.packages.push({ id, name: body.name, desc: body.desc, audience: body.audience, linked: [] });
            return answered(ok({ audiencePackageId: id }));
        }
        if (p === up.update) {
            const pkg = find(body.pkgId); Object.assign(pkg, { name: body.name, desc: body.desc, audience: body.audience });
            return answered(ok({ audiencePackageId: pkg.id }));
        }
        if (p === up.delete) { s.packages.splice(s.packages.findIndex((x) => x.id === body.pkgId), 1); return answered(ok({})); }
        if (p === BIND_PATH) {
            const pkg = find(body.AudiencePackageID);
            if (!s.noApply) for (const adId of body.AdIds) if (s.candidates.some((c) => c.id === adId) && !pkg.linked.includes(adId)) pkg.linked.push(adId);
            aside(pkg);
            return answered(ok({}));
        }
        if (p === UNBIND_PATH) {
            const pkg = find(body.pkgId);
            if (!s.noApply) pkg.linked = pkg.linked.filter((x) => x !== body.adId);
            aside(pkg);
            return answered(ok({}));
        }
        assert.fail(`unexpected POST ${p}`);
        return undefined;
    };
}

/** `dy qianchuan <name> …argv` through the real dispatch; the tools2 commands are handed in (they are not registered yet), the registered ones need nothing. */
export async function runQc(name, argv, factory, { env = {} } = {}) {
    const out = [];
    const err = [];
    const code = await main(['qianchuan', name, ...argv], {
        stdout: { write: (s) => out.push(s) }, stderr: { write: (s) => err.push(s) }, env,
        makeTransport: factory.make, commands: { qianchuan: tools2Commands },
    });
    return { code, out: out.join(''), err: err.join(''), json: () => JSON.parse(out.join('')) };
}
