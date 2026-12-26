// `sms-template`: create or delete one custom 短信模板 of 短信管理 (src/ark/sms-template-write.mjs).
//
// Write, internal: a template is the words of a message the seller keeps for a later 运营计划; it goes to the platform's review (工作日 24 小时内) and nothing is sent to a buyer and nothing is
// charged by creating, keeping or deleting one. Preview unless --execute. With --execute the whole template list is read first (a create of the same title and text that is in review or
// approved, or a delete of an id that is not there → NO_CHANGE_NEEDED; a delete of a template that is not 已拒绝 → STATE_CONFLICT — the page offers 删除 only for those; nothing is sent
// for any of them), then ONE request, never retried, then the list is read again: a create must show a NEW template with that title and that stored text and one more in the list (its
// review state is reported), a delete must show the id gone and one less.
//
// Never built or called: the test send (POST crm/sms_test_send), which sends a REAL message to the phone numbers typed; an 运营计划, which sends and charges.

import { usageError } from '../errors.mjs';
import { PATHS, smsTemplatesQuery } from '../ark/users.mjs';
import {
    LINK_VARIABLE, MIN_CHARS, NICKNAME_VARIABLE, SIGNATURE_MAX, SMS_APP, SMS_TEMPLATE_PATH, TEXT_MAX, TITLE_MAX, UNSUBSCRIBE, checkShopName, checkText, checkTitle, composeContent,
    createBody, createQuery, deleteQuery, judgeSmsTemplate, observedAfter, readSmsTemplates, requestedAfter, signatureOf,
} from '../ark/sms-template-write.mjs';
import { DEFAULT_SITE, getSite } from '../sites.mjs';
import { PAGE_OPTIONS, WRITE_OPTIONS, WRITE_PAGE_HELP, readPages, req } from './named.mjs';
import { runWriteCommand } from './write-run.mjs';

/** The registered writes this command is (src/write-guard.mjs): one per action. */
export const WRITE_IDS = Object.freeze(['users.sms_template.create', 'users.sms_template.delete']);
const WRITE_OF = Object.freeze({ create: WRITE_IDS[0], delete: WRITE_IDS[1] });

const PAGE_SIZE = 20;      // the 短信管理 table's page size
const MAX_PAGES = 50;

export const options = {
    ...PAGE_OPTIONS, ...WRITE_OPTIONS, action: { type: 'string' }, title: { type: 'string' }, text: { type: 'string' }, 'shop-name': { type: 'string' }, id: { type: 'string' }, execute: { type: 'boolean' },
};

export const help = `xhs sms-template — create or delete one custom 短信模板 of 短信管理 (preview unless --execute)

  --action <a>      create | delete (required)
  --title <t>       the 模板标题 (create): ${MIN_CHARS} to ${TITLE_MAX} characters. A test template is named "xhs-test…"
  --text <t>        the 短信内容 as typed in the page's box (create): at most ${TEXT_MAX} characters; it must contain ${LINK_VARIABLE} and may contain ${NICKNAME_VARIABLE}
  --shop-name <n>   the shop name the page signs the template with (create): the page prefills 【小红书】「<店铺名>」 from the login's shop name, which this tool does not look up
  --id <id>         the template to delete (delete) — "xhs sms-templates --raw" lists the ids; only a 已拒绝 template
  --execute         read the template list, send ONE request, read the list back
${WRITE_PAGE_HELP}
The page puts the content together as <signature><text> ${UNSUBSCRIBE} (exactly one space either side of ${LINK_VARIABLE}) and rewrites ${LINK_VARIABLE} / ${NICKNAME_VARIABLE} to $shortLink$ / $nickname$; this
does the same. A new template goes into the platform's review (the page: 工作日 24 小时内, 待审核 → 已通过 / 已拒绝): creating, keeping or deleting one sends nothing to anyone and costs nothing.
A message goes out only when an 运营计划 uses an approved template — a plan is not built here, and the test send (sms_test_send, a real message) is never called.
The page offers 删除 only for a 已拒绝 template: a template in review or approved is STATE_CONFLICT (nothing sent) — whether the platform would delete it is not known and this tool does not try.
The same title and text already in review or approved, or a delete of an id that is not in the list, is NO_CHANGE_NEEDED. The signature box says ${SIGNATURE_MAX} characters; a longer one is sent as the page
sends it (a warning is given). The list shows no template of this account yet, so its row shape is the page code's: a row that does not fit is SCHEMA_MISMATCH.
Standing authorization (CLAUDE.md): only a template this tool made, named "xhs-test…" (nothing reaches a buyer); an existing template of the account is not covered and needs its own agreement.
This command adds no name rule of its own — the caller names the object. Exit codes: 0 preview / VERIFIED / NO_CHANGE, 1 anything less (read the row's outcome too), 2 usage or refused before sending, 77 login.
`;

export async function run(opts, ctx) {
    const action = String(opts.action ?? '');
    if (!Object.hasOwn(WRITE_OF, action)) throw usageError('--action must be create or delete');
    const site = getSite(opts.site ?? DEFAULT_SITE);
    let title;
    let content;
    let signature;
    let id;
    if (action === 'create') {
        if (opts.id !== undefined) throw usageError('create takes --title, --text and --shop-name (and no --id)');
        title = checkTitle(opts.title);
        const text = checkText(opts.text);
        const shopName = checkShopName(opts['shop-name']);
        signature = signatureOf(shopName);
        content = composeContent({ signature, text });
    } else {
        if (opts.title !== undefined || opts.text !== undefined || opts['shop-name'] !== undefined) throw usageError('delete takes --id (and no --title, --text or --shop-name)');
        id = String(opts.id ?? '').trim();
        deleteQuery(id);
    }

    const request = action === 'create'
        ? req(site, SMS_TEMPLATE_PATH, { query: createQuery(), body: createBody({ title, content }) })
        : req(site, SMS_TEMPLATE_PATH, { method: 'DELETE', query: deleteQuery(id) });
    const target = { kind: 'sms-template', id: action === 'delete' ? id : null, request, requested: {}, unverifiable: [] };
    const warnings = signature !== undefined && [...signature].length > SIGNATURE_MAX
        ? [`the signature is ${[...signature].length} characters; the page's 店铺签名 box says ${SIGNATURE_MAX} (it is prefilled, and the page sends it as it is) — whether the platform accepts it is not known`]
        : [];

    const undo = (tg, after) => {
        if (action !== 'create') return null;
        return after?.id !== undefined && after?.id !== null
            ? `xhs sms-template --action delete --id ${after.id} --execute   (the page offers 删除 only once the review has rejected the template: before that this is STATE_CONFLICT)`
            : null;
    };

    return runWriteCommand(opts, ctx, {
        site, write: WRITE_OF[action], app: SMS_APP, targets: [target],
        header: {
            object: 'sms-template', action,
            ...(action === 'create' ? { title, contentLength: [...content].length, signatureLength: [...signature].length, ...(warnings.length ? { warnings } : {}) } : { id }),
            reaches: 'nobody: a template is reviewed by the platform and nothing is sent to a buyer; a message goes out only when an 运营计划 uses an approved template (not built)',
        },
        announce: `the template list read, one ${action}, the template list read again`,
        previewNote: action === 'create'
            ? 'nothing was read or sent; --execute reads the template list and sends ONE request; the new template is reviewed by the platform (工作日 24 小时内) before it can be used, and nothing is sent to anyone'
            : 'nothing was read or sent; --execute reads the template list and sends the delete only for a 已拒绝 template (the page offers 删除 for no other)',
        undo,
        recheck: () => 'xhs sms-templates --raw   (the templates as the platform has them now; the rows are shown only with --raw, which marks the result sensitive) — read before sending anything again: a second create makes a second template',
        settle: { attempts: 3, delayMs: 2000 },
        hooks: ({ read }) => {
            const readAll = async () => {
                const otherFields = new Set();
                const r = await readPages({
                    name: '短信模板', pageSize: PAGE_SIZE, maxPages: MAX_PAGES, rowKey: (row) => String(row.id),
                    readPage: async (page) => {
                        const x = readSmsTemplates((await read(PATHS.smsTemplates, { query: smsTemplatesQuery({ page, size: PAGE_SIZE }) })).data);
                        for (const f of x.otherFields) otherFields.add(f);
                        return { list: x.rows, total: x.total };
                    },
                });
                if (!r.complete) throw new Error(`the template list was not read whole (${r.problems.join('; ') || 'incomplete'}): the write could not be judged or read back`);
                return { rows: r.rows, otherFields: [...otherFields].sort() };
            };
            return {
                readBefore: async (tg) => {
                    const { rows, otherFields } = await readAll();
                    const judged = judgeSmsTemplate(action, { rows, title, content, id });
                    // (the id of a delete is a text in the URL and the list's id is compared as text, so the request built from --id is the request that goes out)
                    tg.requested = requestedAfter(action, { before: rows, title, content });
                    return { rows, otherFields, row: judged.row ?? null, judged };
                },
                atDesired: (tg, before) => Boolean(before.judged.atDesired),
                conflict: (tg, before) => before.judged.conflict ?? null,
                readAfter: async (tg, answer, before) => observedAfter(action, { before: before.rows, after: (await readAll()).rows, title, content, id }),
                report: (tg, before, after) => ({
                    templates: { before: before.rows.length, after: after.observed.count ?? null },
                    ...(after.info?.statusName ? { review: after.info.statusName } : {}),
                    // the names (never the values) of the row fields this reading does not know: no row of this list had been seen before the first run
                    ...(before.otherFields.length ? { otherRowFields: before.otherFields } : {}),
                }),
            };
        },
    });
}
