// `activity-edit`: change ONE registration of a sub-activity — its 活动价 / 活动库存 / form (修改设置) — or send the page's 价格反馈 for it (--appeal), the way the 已报名商品 page's row
// links do (src/ark/activity-write.mjs).
//
// 修改设置: write, MONEY — the registration's committed price and locked stock are changed, and once 活动中 buyers see the new price. After approval the page lets 活动价 only go DOWN and
// 活动库存 only go UP, so a price cut cannot be raised again from this form (a 待审核 registration can be put back). Preview unless --execute: the request for the fields asked for,
// nothing read, nothing sent. With --execute the sub-activity (its form_config says which fields the page's form has) and the registered row are read first and the page's rules decide
// (judgeEdit): not 待审核 / 活动中, ended, a field the form has not, a price the wrong way after approval, a stock above the SKU's sellable stock → STATE_CONFLICT, nothing sent; already
// the requested values → NO_CHANGE_NEEDED. The page submits the form's WHOLE value set (the unchanged editable fields at their current value), so does this: a form with a field this
// command cannot carry is refused rather than half-sent. Then ONE PUT, never retried, then the row is read again and every changed field must read back at its value.
//
// 价格反馈 (--appeal): write, internal — text and 1–9 uploaded images handed to the platform's staff for a 混资活动 registration whose price check failed; no price changes. The images
// must be uploaded by the page's uploader first: this command only takes the URLs it returned (--image-url) and never uploads a file; without them the run is STATE_CONFLICT.
//
// NOT run on the real platform until docs/VALIDATION.md says so (the write registry's `live`): the account has no registered row at all, so the row shape is the page code's.

import { requireOption } from '../args.mjs';
import { usageError } from '../errors.mjs';
import {
    ACTIVITY_WRITE_APP, ACTIVITY_WRITE_PATHS, ACTIVITY_WRITE_UNITS, APPEAL_LIMITS, STATUS_NAMES, appealBody, appealObserved, appealRequested, checkItemId, checkSubActivityId, checkTargetId, editBody,
    editObserved, editRequested, judgeAppeal, judgeEdit, parseAppeal, parseFormJson, parsePrice, parseStock, refusalOf,
} from '../ark/activity-write.mjs';
import { DEFAULT_SITE, getSite } from '../sites.mjs';
import { beijingSeconds, keyedBy, notFoundText, readRegistered, readSubActivityState, withActivityReader } from './activity-registered.mjs';
import { PAGE_OPTIONS, WRITE_OPTIONS, WRITE_PAGE_HELP, req, requirePageTransport } from './named.mjs';
import { runWriteCommand } from './write-run.mjs';

/** The registered writes this command is (src/write-guard.mjs): 修改设置 and 价格反馈. */
export const WRITE_IDS = Object.freeze(['activity.registration.edit', 'activity.price.appeal']);

export const options = {
    ...PAGE_OPTIONS, ...WRITE_OPTIONS,
    'sub-activity-id': { type: 'string' }, 'target-id': { type: 'string' }, 'item-id': { type: 'string' },
    price: { type: 'string' }, stock: { type: 'string' }, 'form-json': { type: 'string' },
    appeal: { type: 'boolean' }, reason: { type: 'string' }, 'outer-shop-name': { type: 'string' }, 'outer-shop-url': { type: 'string' }, 'outer-product-link': { type: 'string' }, 'image-url': { type: 'list' },
    'read-current': { type: 'boolean' }, execute: { type: 'boolean' },
};

export const help = `xhs activity-edit — change one registration of a sub-activity, or send its 价格反馈 (preview unless --execute)

  --sub-activity-id <id>   the sub-activity (required)
  --target-id <id>         the registration's target id: the SKU id (SKU-level) or the item id (item-level) — the 已报名商品 row's id (required)

修改设置 (give at least one):
  --price <元>             the new 活动价, 元 with at most 2 decimals, at least 0.1 — only where the sub-activity has a 活动价 (types 1, 5, 10, 11, 16, 22, 26, 32)
  --stock <件>             the new 活动库存, a whole number of pieces — only where the sub-activity locks stock (lock_stock)
  --form-json <json>       a JSON object of the form's own "__" fields to set (they travel as the form's form_value, with the other "__" fields at their current value)

价格反馈 (--appeal; only a 混资活动 registration in 价格审核失败 13 / 价格反馈失败 15 / 需调整价格 16):
  --appeal                 send the page's 价格反馈 instead of an edit
  --item-id <id>           the item (required with --appeal; the registered row must say the same)
  --reason <text>          the feedback reason, 20 to ${APPEAL_LIMITS.textMax} characters (required)
  --outer-shop-name <t>    站外同店名称 (required, at most ${APPEAL_LIMITS.textMax} characters)
  --outer-shop-url <url>   站外店铺链接 (required)
  --outer-product-link <u> 站外同款商品链接 (required)
  --image-url <url>        a URL the page's uploader returned for an evidence image (repeatable, ${APPEAL_LIMITS.imagesMin} to ${APPEAL_LIMITS.imagesMax}); this command does not upload files

  --read-current           preview only: read the sub-activity and the registered row (read only) and show the whole body and what --execute would do; nothing is sent
  --execute                read, send ONE request, read the row again
${WRITE_PAGE_HELP}
修改设置 is MONEY-risk: the committed price / stock changes and buyers see a new price once 活动中. Units: 活动价 元 (≤ 2 decimals), 活动库存 件. After approval (活动中) 活动价 can only
go down and 活动库存 only up (the page's 仅支持下调活动价格 / 仅支持上调活动库存): a cut cannot be raised again here — withdrawing and registering again is other commands; an approved
registration may be reviewed again after a change (read it back). The page submits the form's whole value set and so does this command: the unchanged editable fields go with their
current value; the form's primary key (sku_id / item_id) is echoed as the page does (inferred from its code: not captured). Not built: 定金预售 (type 16: 定金 and 膨胀系数), 跨境含税
SKUs (税前 / 税后), 样品发货, the old PUT sub_activity/…, the spreadsheet batch edit. 价格反馈 changes no price; the platform keeps the text, so it reads back only as the row's status 14
价格反馈中 (never VERIFIED). Exit codes: 0 preview / VERIFIED / NO_CHANGE, 1 anything less (read the row's outcome too), 2 usage or refused before sending, 77 login.
`;

/** The options → what is wanted. Every usage mistake is found here, before anything is read or sent. */
function readWant(opts) {
    const subId = checkSubActivityId(requireOption(opts, 'sub-activity-id'));
    const targetId = checkTargetId(requireOption(opts, 'target-id'));
    if (opts['read-current'] && opts.execute) throw usageError('--read-current is for a preview (without --execute): --execute reads the registration first anyway');
    const given = (k) => opts[k] !== undefined;
    if (opts.appeal) {
        const stray = ['price', 'stock', 'form-json'].filter(given);
        if (stray.length) throw usageError(`--${stray.join(', --')} belong to 修改设置, not to --appeal`);
        const itemId = checkItemId(requireOption(opts, 'item-id'));
        const form = parseAppeal({
            reason: requireOption(opts, 'reason'), shopName: requireOption(opts, 'outer-shop-name'), shopUrl: requireOption(opts, 'outer-shop-url'),
            productLink: requireOption(opts, 'outer-product-link'), imageUrls: opts['image-url'] ?? [],
        });
        return { mode: 'appeal', subId, targetId, itemId, form, write: WRITE_IDS[1] };
    }
    const stray = ['reason', 'outer-shop-name', 'outer-shop-url', 'outer-product-link', 'image-url', 'item-id'].filter(given);
    if (stray.length) throw usageError(`--${stray.join(', --')} belong to --appeal (价格反馈), not to 修改设置`);
    const want = {};
    if (given('price')) want.price = parsePrice(opts.price);
    if (given('stock')) want.stock = parseStock(opts.stock);
    if (given('form-json')) want.formValue = parseFormJson(opts['form-json']);
    if (Object.keys(want).length === 0) throw usageError('give at least one of --price, --stock, --form-json (or --appeal for the 价格反馈)');
    return { mode: 'edit', subId, targetId, want, write: WRITE_IDS[0] };
}

export async function run(opts, ctx) {
    const w = readWant(opts);
    const { subId, targetId } = w;
    const site = getSite(opts.site ?? DEFAULT_SITE);
    const nowMs = (ctx.now ? ctx.now() : new Date()).getTime();
    const edit = w.mode === 'edit';

    // ── what is known without reading: the fields asked for (--execute adds the unchanged editable fields; --read-current shows the whole body) ──
    const previewRequest = () => (edit
        ? req(site, ACTIVITY_WRITE_PATHS.edit(subId, targetId), {
            method: 'PUT', body: editBody({ subActivityId: subId, targetId, send: { activityPrice: w.want.price, activityStock: w.want.stock }, sendForm: w.want.formValue ?? null }),
        })
        : req(site, ACTIVITY_WRITE_PATHS.appeal, { body: appealBody({ subActivityId: subId, itemId: w.itemId, form: w.form }) }));
    const target = {
        kind: edit ? 'registration-edit' : 'price-appeal', id: targetId, request: previewRequest(), requested: edit ? editRequested(w.want) : appealRequested(),
        unverifiable: edit ? [] : [{ field: 'appealParam', reason: 'the platform keeps the feedback text, links and images on its own side; no list shows them back' }],
    };

    // ── the reads before a send; the same function serves --execute and --read-current ──
    const gather = async (read) => {
        if (!edit && w.form.imageUrls.length === 0) {
            return { judged: { conflict: `the page requires ${APPEAL_LIMITS.imagesMin} to ${APPEAL_LIMITS.imagesMax} evidence images, uploaded by its own uploader; this command does not upload files — give --image-url (the URLs the uploader returned)` } };
        }
        const sub = await readSubActivityState(read, subId);
        const found = await readRegistered(read, { sub, targetId });
        if (found.unsupported) {
            return { sub, found, row: null, judged: { conflict: `the sub-activity's registrations are keyed by ${keyedBy(sub)}: this command acts on SKU-level (sku_id) and item-level (item_id) registrations` } };
        }
        if (found.row === null) return { sub, found, row: null, judged: { conflict: notFoundText(found, targetId) } };
        const judged = edit ? judgeEdit({ sub, row: found.row, want: w.want, nowMs }) : judgeAppeal({ sub, row: found.row, itemId: w.itemId });
        return { sub, found, row: found.row, judged };
    };
    /** Settle the target from what was read: the whole body that goes out and the fields a read-back must show. */
    const settleTarget = (tg, g) => {
        const j = g.judged;
        if (!j.ready) return;
        if (edit) {
            tg.request = req(site, ACTIVITY_WRITE_PATHS.edit(subId, targetId), {
                method: 'PUT', body: editBody({ subActivityId: subId, targetId, send: j.send, sendForm: j.sendForm, primary: g.sub.form.primary }),
            });
        } else {
            tg.request = req(site, ACTIVITY_WRITE_PATHS.appeal, { body: appealBody({ subActivityId: subId, itemId: j.itemId, form: w.form }) });
        }
    };
    const shown = (g) => ({
        ...(g.sub ? { subActivity: { type: g.sub.activityType, endsAt: beijingSeconds(g.sub.endTime), lockStock: g.sub.lockStock, formFields: g.sub.form?.fields ?? null } } : {}),
        registration: g.row === null || g.row === undefined ? null : {
            status: g.row.status, statusName: STATUS_NAMES[g.row.status], itemId: g.row.itemId, activityPrice: g.row.activityPrice, activityStock: g.row.activityStock, sellableStock: g.row.sellableStock,
        },
    });

    const header = {
        object: edit ? 'registration' : 'price-appeal', subActivityId: subId, targetId, does: edit ? 'change the registration (修改设置)' : 'send 价格反馈',
        ...(edit ? {
            change: {
                ...(w.want.price !== undefined ? { activityPrice: `${w.want.price} 元` } : {}), ...(w.want.stock !== undefined ? { activityStock: `${w.want.stock} 件` } : {}),
                ...(w.want.formValue !== undefined ? { formFields: Object.keys(w.want.formValue) } : {}),
            },
        } : {
            itemId: w.itemId, images: w.form.imageUrls.length, reasonLength: [...w.form.reasonText].length,
        }),
        units: ACTIVITY_WRITE_UNITS,
    };
    let previewNote = edit
        ? 'nothing was read or sent; this body has only the fields asked for — with --execute the sub-activity and the row are read, the form\'s unchanged editable fields go with their current value, and the request is sent only when the page would let the change be made (--read-current shows the whole body now). The whole-form set and the primary-key echo of this body are inferred from the page code, not captured: capture the page PUT before the first real run'
        : 'nothing was read or sent; with --execute the sub-activity and the row are read and the feedback is sent only when the page would offer 价格反馈 for the row';
    if (!opts.execute && opts['read-current']) {
        requirePageTransport(opts, ctx);
        ctx.note('[READ] --read-current: reading the sub-activity and the registered row (read only); nothing is sent');
        const g = await withActivityReader(opts, ctx, (read) => gather(read), { pageOnly: true });
        settleTarget(target, g);
        header.current = shown(g);
        const j = g.judged;
        header.executeWould = j.conflict ? { outcome: 'STATE_CONFLICT', why: j.conflict } : j.atDesired ? { outcome: 'NO_CHANGE_NEEDED', why: j.why } : { outcome: 'SEND', ...(j.reviewAgain ? { note: j.reviewAgain } : {}) };
        previewNote = 'the sub-activity and the registered row were read (read only); nothing was sent — the request shown is what --execute would send if they are still as they were read';
    }

    const restoreCommand = (before) => {
        if (!edit || !before?.row || before.row.status !== 2) return null;
        const parts = [`xhs activity-edit --sub-activity-id ${subId} --target-id ${targetId}`];
        if (w.want.price !== undefined && before.row.activityPrice !== null) parts.push(`--price ${before.row.activityPrice}`);
        if (w.want.stock !== undefined && before.row.activityStock !== null) parts.push(`--stock ${before.row.activityStock}`);
        return parts.length > 1 ? `${parts.join(' ')} --execute   (the registration was 待审核: its old values may be put back; once 活动中 the page only lets 活动价 go down and 活动库存 up)` : null;
    };

    return runWriteCommand(opts, ctx, {
        site, write: w.write, app: ACTIVITY_WRITE_APP, targets: [target], header, previewNote,
        announce: `the sub-activity and its registered row read, ONE ${edit ? `PUT v2/sub_activity/<id>/target/<id>` : 'POST enroll/item_price_appeal'}, the registered row read again`,
        undo: (tg, after, before) => restoreCommand(before),
        recheck: () => `xhs activity-signup --sub-activity-id ${subId} --view registered   (the registered rows as the platform has them now) — read before sending anything again`,
        settle: { attempts: 3, delayMs: 2000 },
        hooks: ({ read }) => ({
            readBefore: async (tg) => {
                const g = await gather(read);
                settleTarget(tg, g);
                return g;
            },
            atDesired: (tg, before) => Boolean(before.judged.atDesired),
            conflict: (tg, before) => before.judged.conflict ?? null,
            refusal: (tg, answer) => refusalOf(answer.data),
            readAfter: async (tg, answer, before) => {
                const found = await readRegistered(read, { sub: before.sub, targetId });
                const row = found.row;
                const status = row === null ? null : { status: row.status, name: STATUS_NAMES[row.status] };
                if (row === null) return { id: targetId, observed: {}, info: { rowInList: false, listComplete: found.complete, rowsRead: found.rows.length } };
                return {
                    id: targetId, observed: edit ? editObserved(row, w.want) : appealObserved(row),
                    info: { status, activityPrice: row.activityPrice, activityStock: row.activityStock, pendingCancel: row.pendingCancel },
                };
            },
            report: (tg, before, after) => ({
                registration: {
                    status: { before: before.row.status, after: after.info.status?.status ?? null },
                    ...(edit ? { activityPrice: { before: before.row.activityPrice, after: after.info.activityPrice ?? null }, activityStock: { before: before.row.activityStock, after: after.info.activityStock ?? null } } : {}),
                },
            }),
        }),
    });
}
