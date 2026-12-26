// `guarantee-programs`: the guarantee pages of the fourth order frontend (fulfillmentserviceark) — 假一赔四, 坏损包赔, 消费者权益, the 正品保障 agreement and (offline) 安心购. Read only.
//
//   --view fake-one    the 假一赔四 page: the program's status (and 假一赔十), the platform's conditions text, and the "may the shop open it" check with the page's reason table
//   --view damage      the 坏损包赔 page: the service state and whether the platform has it offline
//   --view agreement   the 正品保障商家服务条款 page: the agreement's version and link, and the shop's seal record (nothing is signed)
//   --view equity      the 消费者权益 page: the three cards (运费宝, 假一赔四, 坏损包赔) with their status as the page computes it, and the page's layout and words
//   --view all         (default) the four above; `pages` (the static table of the pages and their requests, 安心购 included) is always in the result
//
// Nothing is switched or signed (src/ark/guarantee-programs.mjs). What the 安心购 rights list holds for the shop is `fulfillment-programs --view overview`.

import { usageError, XhsError } from '../errors.mjs';
import { SERVICE_PATHS as FREIGHT_PATHS, kvQuery, readKv, readServiceStatus } from '../ark/freight-service.mjs';
import {
    EQUITY_KEY, GUARANTEE_APP, GUARANTEE_PATHS, GUARANTEE_UNITS, PAGES, agreementQuery, damageQuery, equityCards, readAgreementRecord, readAgreementTemplate, readDamageCompensate,
    readEquityConfig, readFakeOneCheck, readFakeOneStatus,
} from '../ark/guarantee-programs.mjs';
import { readPlatform } from '../platform.mjs';
import { PAGE_HELP, PAGE_OPTIONS, rawWarning, req, withPage } from './named.mjs';

const VIEWS = ['fake-one', 'damage', 'agreement', 'equity', 'all'];

export const options = { ...PAGE_OPTIONS, view: { type: 'string' }, raw: { type: 'boolean' } };

export const help = `xhs guarantee-programs — 假一赔四 / 坏损包赔 / 消费者权益 / 正品保障协议 (read only)

  --view <v>           fake-one | damage | agreement | equity | all (default)
  fake-one:            fake_one_compensate_four (status of 假一赔四 and 假一赔十, the conditions text, the two flags) and its /check (permitted + the page's reason words)
  damage:              get_seller_damage_compensate (the 坏损包赔 state; "offline" when the platform has taken the service offline)
  agreement:           the 正品保障 agreement's version and link, and the seal record (the page's signed-rule cannot be applied to the live answer: both facts are returned)
  equity:              the 消费者权益 page: its three cards and their status, computed from the three status reads as the page does, with the kv document's words
  --raw                the platform's answers as they are (kv documents included) — marks the result sensitive
${PAGE_HELP}
The 安心购 page (/app-order/relieved/shopping) is "业务已下线" in the page code and sends no request; \`pages\` in the result lists every page, its state and its requests.
Statuses are the page's constants (0 CLOSED, 1 OPEN, 2 EXCEPTION_CLOSED); the not-permitted codes are the page's table. Nothing is switched, signed or submitted.
`;

export function parseOptions(opts) {
    const view = String(opts.view ?? 'all');
    if (!VIEWS.includes(view)) throw usageError(`--view must be one of ${VIEWS.join(' | ')} (got "${view}")`);
    return { view, has: (v) => view === v || view === 'all' };
}

export async function run(opts, ctx) {
    const parsed = parseOptions(opts);
    const { has } = parsed;
    const raw = Boolean(opts.raw);
    const now = ctx.now ? ctx.now() : new Date();
    if (raw) rawWarning(ctx, 'the platform\'s answers as sent, with the kv documents of the page\'s words');
    return withPage(opts, ctx, async ({ site, t, timeoutMs }) => {
        const get = async (path, query) => (await readPlatform(t, req(site, path, { method: 'GET', ...(query ? { query } : {}) }), { timeoutMs, app: GUARANTEE_APP })).data;
        const result = { site: site.id, view: parsed.view, pages: PAGES };
        const rawAnswers = {};
        const keep = (key, data) => { if (raw) rawAnswers[key] = data; return data; };
        const problems = [];
        const notes = [];
        const cache = {};

        const fakeOne = async () => {
            cache.fakeOne ??= readFakeOneStatus(keep('fakeOneCompensateFour', await get(GUARANTEE_PATHS.fakeOne)), now);
            return cache.fakeOne;
        };
        // the damage page asks for the texts and the consumer-equity page does not: an answer with the texts serves both (it carries the same state), so each is read at most once
        const damageWithText = async () => {
            cache.damageWithText ??= readDamageCompensate(keep('getSellerDamageCompensate(include_text_info=true)', await get(GUARANTEE_PATHS.damage, damageQuery({ withText: true }))));
            return cache.damageWithText;
        };
        const damageForEquity = async () => {
            if (cache.damageWithText) return cache.damageWithText;
            cache.damagePlain ??= readDamageCompensate(keep('getSellerDamageCompensate(include_text_info=false)', await get(GUARANTEE_PATHS.damage, damageQuery({ withText: false }))));
            return cache.damagePlain;
        };

        if (has('fake-one')) {
            const status = await fakeOne();
            const check = readFakeOneCheck(keep('fakeOneCompensateFourCheck', await get(GUARANTEE_PATHS.fakeOneCheck)));
            result.fakeOne = { status, check };
            if (status.four.name === null) problems.push(`fake_one_compensate_four_status ${status.four.code} is not one of the page's constants`);
        }

        if (has('damage')) {
            result.damage = await damageWithText();
            if (result.damage.offline?.offline === true && result.damage.sellerBlock === null) notes.push('damage: the platform answers offline: true and no seller block — the service is offline; its enabled flag is not answered (not "false")');
        }

        if (has('agreement')) {
            const template = readAgreementTemplate(keep('agreementTemplate', await get(GUARANTEE_PATHS.agreementTemplate, agreementQuery())));
            const record = readAgreementRecord(keep('agreementSealRecord', await get(GUARANTEE_PATHS.agreementRecord, agreementQuery())));
            const crossChecks = [];
            if (record.agreement) {
                crossChecks.push({ check: 'the seal record\'s agreement version equals the template\'s version', template: template.version, record: record.agreement.version, agree: template.version === record.agreement.version });
                crossChecks.push({ check: 'the seal record\'s agreement link equals the template\'s link', agree: template.href === record.agreement.href });
                if (template.version !== record.agreement.version) problems.push('the seal record names another agreement version than the template');
            }
            result.agreement = { type: 'authenticGuarantee', template, sealRecord: record, crossChecks, signs: 'nothing: the signing POST is neither built nor registered' };
        }

        if (has('equity')) {
            const kv = readKv(keep('kvConsumerEquity', await get(FREIGHT_PATHS.kv, kvQuery([EQUITY_KEY]))), [EQUITY_KEY]);
            if (kv.docs[EQUITY_KEY] === null) {
                throw new XhsError('SCHEMA_MISMATCH', `kv/common did not answer ${EQUITY_KEY}: the consumer-equity page's cards cannot be read`, { hint: 'The response shape may have changed.' });
            }
            const config = readEquityConfig(kv.docs[EQUITY_KEY]);
            const freight = readServiceStatus(keep('serviceStatus', await get(FREIGHT_PATHS.status)), now);
            const four = await fakeOne();
            const dmg = await damageForEquity();
            const cards = equityCards(config, { freightEnabled: freight.enabled, fakeOneStatus: four.four.code, damage: dmg });
            const hideSpecial = dmg.offline?.offline === true;
            const groups = config.groups
                .filter((g) => !(hideSpecial && g.title === '特色权益'))
                .map((g) => (hideSpecial ? { ...g, hideTitle: true } : g));
            result.equity = {
                header: config.header,
                banner: config.banner,
                cards,
                groups,
                ...(hideSpecial ? { hidden: ['特色权益 (the page removes this group while damage_offline_info.offline is true, and hides the other groups\' titles)'] } : {}),
                statusWords: config.statusWords,
            };
        }

        result.problems = problems;
        if (notes.length) result.notes = notes;
        result.units = GUARANTEE_UNITS;
        if (raw) result.raw = rawAnswers;
        return { sensitive: raw, result };
    });
}
