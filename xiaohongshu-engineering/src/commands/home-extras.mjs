// `home-extras`: 首页 (/app-system/home; frontend systemark, src/ark/home-extras.mjs) — the cards `home` does not read. Read only: 平台活动 and 首页横幅, 新帆计划 (with the popup queue
// and the activity-pool check the page asks only for a plan seller), 友好（优质）商家权益, 入驻审核 / 新商引导 / 加入社群, the 新商引导 page's tasks, and the 优秀账号榜. Nothing is claimed,
// opened, dismissed or applied; the cards' buttons are not touched.
//
//   --view activities  the platform activity cards (HomePlatformActivity) and the banners (PromoBanner)
//   --view plan        the 新帆计划 card (phases, tasks, rewards, countdown) and the layout the page picks from it
//   --view benefits    the friendly-merchant identity and its benefit lists (query_quality_merchant_type)
//   --view status      入驻审核 banner state, whether the new-seller guide replaces the dashboard, the 加入社群 card (count only)
//   --view guide       the new-seller guide page's tasks and its story card (counts only for the third-party stories)
//   --view rank        the 优秀账号 · 成交榜 card (counts and metric names; the accounts are third parties)

import { usageError } from '../errors.mjs';
import {
    EXTRAS_APP, PATHS, REQUESTS, pageLayout, readApplyStatus, readBannerActivities, readCardContent, readCrm, readNewGuide, readNewSellerTasks, readPlan,
    readPlatformActivities, readPool, readQuality, readRank, specOf,
} from '../ark/home-extras.mjs';
import { readPlatform } from '../platform.mjs';
import { PAGE_HELP, PAGE_OPTIONS, rawWarning, req, withPage } from './named.mjs';

const VIEWS = ['all', 'activities', 'plan', 'benefits', 'status', 'guide', 'rank'];
export const options = { ...PAGE_OPTIONS, view: { type: 'string' }, raw: { type: 'boolean' } };

export const help = `xhs home-extras — 首页的其余卡片 (read only)

  --view <v>             all (default) | activities (平台活动卡、首页横幅) | plan (新帆计划) | benefits (友好商家身份与权益) | status (入驻审核、新商引导、加入社群)
                         | guide (新商引导页的任务与故事卡) | rank (优秀账号·成交榜)
  --raw                  the platform's answers (data) as sent: they carry third-party accounts, seller stories and the CRM card's contact — marks the result sensitive
${PAGE_HELP}
Everything is what the home page's code does with the answer: a card says whether the page would show it (shownByPage). The plan's numbers are in the platform's own units
(countdown_time is seconds; a reward is a count of 流量卡, each worth 500 曝光 by the platform's tip; a platform activity's countdown_end_time is a millisecond epoch, and daysLeft is
the page's own rounding). A plan phase the page does not know (4 after the 30 days) is reported as it is: the page then shows the default layout. The popup queue and the activity-pool
check are asked only for a plan seller, as the page does. The guide's two reads are the page's own, which it asks only when the guide replaces the dashboard; the platform answers them
for any seller, so they are read either way (shownByPage says whether the guide is the page's). Nothing is claimed, opened or dismissed; an avatar, the CRM card's contact and the stories of
other sellers are not returned.
Over --transport http the platform refuses an endpoint that wants the page's signature (HTTP 406, seen for query_hit_new_guide): that card is reported as refused (read: false) and the run
is marked incomplete; the other cards are still read. Use the page transport (the default) for it.
`;

function parseOptions(opts) {
    const view = String(opts.view ?? 'all');
    if (!VIEWS.includes(view)) throw usageError(`--view must be one of ${VIEWS.join(' | ')} (got "${view}")`);
    return { view, raw: Boolean(opts.raw) };
}

export async function run(opts, ctx) {
    const { view, raw } = parseOptions(opts);
    const now = ctx.now ? ctx.now() : new Date();
    const nowMs = now.getTime();
    const wants = (v) => view === 'all' || view === v;
    return withPage(opts, ctx, async ({ site, t, timeoutMs, transport }) => {
        const answers = {};
        const sent = [];
        const refused = [];
        // One request. Over --transport http an endpoint may want the page's own signature (HTTP 406, code -1: the platform refuses an unsigned request): that card is reported as
        // refused and the others are still read. Any other failure — a login stop, risk control, a platform error — stops the run as everywhere else.
        const call = async (name) => {
            const r = REQUESTS[name];
            try {
                const out = await readPlatform(t, req(site, r.path, specOf(name)), { timeoutMs, app: EXTRAS_APP });
                sent.push(name);
                answers[name] = out.data;
                return out.data;
            } catch (err) {
                if (transport === 'http' && err?.code === 'PLATFORM_ERROR' && err.httpStatus === 406) {
                    sent.push(name);
                    refused.push({ request: `${r.method} ${r.path}`, httpStatus: 406, why: 'the endpoint enforces the XYS signature, whose x3 only the page\'s window.mnsv2 can make; use the page transport' });
                    return undefined;
                }
                throw err;
            }
        };
        const readWith = async (name, reader, args) => {
            const data = await call(name);
            return data === undefined ? null : reader(data, args);
        };
        const notRead = (name) => ({ read: false, refused: refused.find((x) => x.request === `${REQUESTS[name].method} ${REQUESTS[name].path}`) ?? null });
        const observations = [];
        const result = { site: site.id, view, asOf: new Date(nowMs + 8 * 3600 * 1000).toISOString().replace('T', ' ').slice(0, 19) };
        let guideRead = false;
        let newGuide = null;
        const guideFlag = async () => {
            if (!guideRead) {
                newGuide = await readWith('newGuide', readNewGuide);
                guideRead = true;
            }
            return newGuide;
        };

        if (wants('activities')) {
            const platform = await readWith('platformActivities', readPlatformActivities, { nowMs });
            const banners = await readWith('banners', readBannerActivities);
            for (const r of platform?.rows ?? []) if (r.layout === null) observations.push(`platform activity ${r.activityId ?? '(no id)'}: display_type ${r.displayType} is not in the page's enum (1 whole image, 2 image + text)`);
            result.activities = { platform: platform ?? notRead('platformActivities'), banners: banners ?? notRead('banners') };
        }

        if (wants('plan')) {
            const plan = await readWith('plan', readPlan, { nowMs });
            if (plan === null) {
                result.plan = notRead('plan');
            } else {
                if (!plan.meta.phaseKnownToPage) {
                    observations.push(`new sail plan phase_code ${plan.meta.phaseCode} is not in the page's enum (1 NotStarted, 2 InProgress, 3 Completed): the page shows the card only for 2 (with phases) or 3, so it is not shown`);
                }
                for (const p of plan.phases) {
                    if (p.stageName === null) observations.push(`plan stage "${p.stageCode}" is not in the page's enum (foundations, advanced, transition)`);
                    for (const task of p.tasks) if (!task.statusKnown) observations.push(`plan task ${task.strategyId}: status "${task.status}" is not in the page's enum (completed, in_progress, not_started)`);
                }
                // the page asks the pool only for a plan seller (the popup queue it also asks is NOT read here: whether the platform counts the read as an exposure could not be confirmed)
                let pool = null;
                if (plan.isNewSailPlanTask) pool = await readWith('pool', readPool);
                const guide = view === 'all' ? await guideFlag() : null;
                const why = 'the page asks only when the plan is in progress (phase 2 with phases) or completed (phase 3)';
                result.plan = {
                    ...plan,
                    pool: plan.isNewSailPlanTask ? (pool ?? notRead('pool')) : { asked: false, why },
                    popups: { asked: false, why: 'not read by this tool: the popup queue (xinfan/homepage-popup) may count a read as an exposure and that could not be confirmed (docs/VALIDATION.md §三十四 F17)' },
                    layout: pageLayout({ plan, pool, newGuide: guide ? guide.show : null }),
                };
            }
        }

        if (wants('benefits')) {
            result.benefits = (await readWith('quality', readQuality)) ?? notRead('quality');
        }

        if (wants('status')) {
            const applyStatus = await readWith('applyStatus', readApplyStatus);
            const guide = await guideFlag();
            const crm = await readWith('crm', readCrm);
            result.status = { applyStatus: applyStatus ?? notRead('applyStatus'), newGuide: guide ?? notRead('newGuide'), crm: crm ?? notRead('crm') };
        }

        if (wants('guide')) {
            const guide = await guideFlag();
            const tasks = await readWith('newSellerTask', readNewSellerTasks);
            const card = await readWith('cardContent', readCardContent);
            for (const task of tasks?.tasks ?? []) if (!task.statusKnown) observations.push(`guide task ${task.type}: status "${task.status}" is not in the page's enum (TODO, FINISHED, FAIL, PROCESSING)`);
            result.guide = { shownByPage: guide ? guide.show : null, tasks: tasks ?? notRead('newSellerTask'), card: card ?? notRead('cardContent') };
        }

        if (wants('rank')) {
            result.rank = (await readWith('rank', readRank, { pageSize: REQUESTS.rank.body.pageSize })) ?? notRead('rank');
        }

        result.requests = sent.map((n) => `${REQUESTS[n].method} ${PATHS[n]}`);
        result.refused = refused;
        result.observations = observations;
        result.problems = refused.map((x) => `${x.request}: HTTP 406 over --transport http — ${x.why}`);
        result.complete = refused.length === 0;
        if (refused.length) ctx.note(`[INCOMPLETE] ${refused.length} read(s) were refused over --transport http (HTTP 406, the page's signature is required): ${refused.map((x) => x.request).join('; ')}`);
        result.units = {
            times: 'Beijing time; asOf is this process\'s clock; countdown_end_time is a millisecond epoch, daysLeft = ceil((end - now) / 1 day) as the page computes it',
            plan: 'countdown_time is seconds (the page adds countdown_time * 1000 to Date.now(); -1 or 0 is no countdown); a reward amount and traffic_card_count count 流量卡 (the platform\'s tip: 每张面额 500 曝光); total_claimed_note_quota is shown by the page as 累计奖励 N 曝光',
            rank: 'metric values are the platform\'s text ranges (e.g. "10万以上"), not numbers; the board is the page\'s 成交榜, 近7日, accounts as rows',
        };
        result.notes = [
            'shownByPage is the page\'s own rule (module 52045 / 38355 of the systemark index chunk), not a statement about the account',
            'the default layout is rendered first and every card asks its data; the plan layout replaces it once the plan and the pool check have answered (the page\'s loadConfig)',
            'checkinpool is asked only for a plan seller (phase 2 with phases, or 3) — the page\'s rule, kept so that nothing is asked that the page would not ask; the popup queue (xinfan/homepage-popup) is never read',
            'not read although the home page asks them, because their page code is not in the downloaded bundles: home/get_shop_score, message/query_pop_window(_am), deliver/resource/data, search/pagekeyword, agentplatform/ark/mio/showbanner (it has a fatigue counter), ark/ai/list_quick_point',
        ];
        result.withheld = ['image and avatar links', 'the CRM card\'s text, avatar, description and QR code', 'the third-party accounts of the rank board', 'the other sellers\' stories of the guide card', 'the third-party avatars of today_publish_data'];
        if (raw) {
            rawWarning(ctx, 'third-party accounts, other sellers\' stories and (if any) the CRM card\'s contact');
            result.raw = answers;
        }
        return { result, sensitive: raw };
    });
}
