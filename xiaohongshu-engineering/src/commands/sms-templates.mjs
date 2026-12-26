// `sms-templates`: 用户 / 用户运营 / 短信管理 (/ark/ecrm/short_messages; the legacy frontend ark, src/ark/users.mjs). Read only: the custom SMS templates (GET crm/sms_template, as
// the page asks it). The same path creates (POST) and deletes (DELETE) a template, and crm/sms_test_send sends one: never sent. The page's deduction records (crm/sms_order)
// are asked with the seller's id, which this tool does not look up: not read.
//
// One real row has been seen (2026-10-15, VALIDATION F54: a template this tool made under the standing authorization, in review): sellerId, status, id, name, content, bizType,
// createTime, updateTime, custom. The rows are read by the same strict reader the write uses (readSmsTemplates) and shown without the account's own id; --raw returns them as sent.

import { PATHS, SMS_APP, smsTemplatesQuery } from '../ark/users.mjs';
import { readSmsTemplates } from '../ark/sms-template-write.mjs';
import { readPlatform } from '../platform.mjs';
import { PAGE_HELP, PAGE_OPTIONS, PAGING_HELP, PAGING_OPTIONS, noteIncomplete, pagingOptions, rawWarning, readPages, req, withPage } from './named.mjs';

export const options = { ...PAGE_OPTIONS, ...PAGING_OPTIONS, raw: { type: 'boolean' } };

export const help = `xhs sms-templates — 用户 / 短信管理: the custom SMS templates (read only)

  --raw                the templates as the platform sends them — INCLUDING the account's own id (sellerId) — marks the result sensitive
${PAGING_HELP.replace('(default 20)', '(default 20, as the page)')}${PAGE_HELP}
The list is the page's (custom templates, no name filter, from ark) with its count. Each row: id, name, content, status (0 待审核 · 1 已通过 · 2 已拒绝; the page offers 删除 only for
a 已拒绝 one), the review's own words when it was rejected (comment, riskWords), bizType, custom, and createTime / updateTime in epoch milliseconds with the Beijing time.
Nothing is created, deleted or sent; the deduction records are not read.
`;

const beijing = (ms) => (Number.isFinite(ms) ? new Date(ms + 8 * 3_600_000).toISOString().replace('T', ' ').slice(0, 19) : null);

/** A typed row of the list, without the account's id. Pure; exported for tests. */
export function templateView(r) {
    const when = (ms) => (ms === null ? null : { epochMs: ms, beijing: beijing(ms) });
    return {
        id: r.id, name: r.name, content: r.content, status: r.status, statusName: r.statusName, comment: r.comment, riskWords: r.riskWords,
        bizType: r.bizType, custom: r.custom, createdAt: when(r.createTime), updatedAt: when(r.updateTime),
    };
}

export async function run(opts, ctx) {
    const { pageSize, maxPages } = pagingOptions(opts, { defaultSize: 20, maxSize: 50 });
    const raw = Boolean(opts.raw);
    return withPage(opts, ctx, async ({ site, t, timeoutMs }) => {
        const pages = [];
        const r = await readPages({
            name: '短信模板', pageSize, maxPages,
            readPage: async (page) => {
                const data = (await readPlatform(t, req(site, PATHS.smsTemplates, { query: smsTemplatesQuery({ page, size: pageSize }) }), { timeoutMs, app: SMS_APP })).data;
                const l = readSmsTemplates(data);
                pages.push(l);
                return { list: raw ? data.smsTemplates : l.rows, total: l.total };
            },
        });
        noteIncomplete(ctx, '短信模板', r);
        if (raw && r.rows.length) rawWarning(ctx, 'the SMS templates as the platform sends them (they carry the account\'s own id)');
        const otherFields = [...new Set(pages.flatMap((l) => l.otherFields))].sort();
        return {
            result: {
                site: site.id, total: r.total, read: r.read, complete: r.complete, problems: r.problems,
                templates: raw ? r.rows : r.rows.map(templateView),
                ...(otherFields.length ? { otherFields } : {}),
                notes: ['the deduction records of the page (crm/sms_order) are asked with the seller\'s id: not read', 'a row\'s own id (sellerId) is not shown without --raw'],
            },
            sensitive: raw && r.rows.length > 0,
        };
    });
}
