// `custom-crowd`: create or delete one 自定义人群 of 人群运营 (src/ark/crowd-write.mjs).
//
// Write, internal: a custom crowd is a rule the seller keeps in the back office (shop tags joined by 且 / 或). It reaches no buyer and costs nothing; sending something TO a crowd (an
// 运营计划: an SMS, a coupon) is a different write that is not built. Preview unless --execute. With --execute the custom list and the official list are read first (create of a crowd
// with the same name and rule → NO_CHANGE_NEEDED; delete of an official crowd → STATE_CONFLICT; delete of an id that is not there → NO_CHANGE_NEEDED; nothing sent for any of them), then
// ONE request, never retried, then the custom list is read again: a create must show a NEW crowd with that name, that rule and that description and one more in the list; a delete must show
// the id gone and one less. The page says a deleted crowd cannot be brought back (creating it again makes a new one).

import { usageError } from '../errors.mjs';
import { CROWD_TABS, PATHS, crowdsQuery, readCrowds } from '../ark/users.mjs';
import { CROWD_APP, CROWD_WRITE_PATH, RELATIONS, SHOP_LABELS, WINDOWS, WINDOW_TAGS, buildCondition, createBody, deleteQuery, describeCrowd, judgeCrowd, observedAfter, parseTags, requestedAfter } from '../ark/crowd-write.mjs';
import { DEFAULT_SITE, getSite } from '../sites.mjs';
import { PAGE_OPTIONS, WRITE_OPTIONS, WRITE_PAGE_HELP, listOption, readPages, req } from './named.mjs';
import { runWriteCommand } from './write-run.mjs';

/** The registered writes this command is (src/write-guard.mjs): one per action. */
export const WRITE_IDS = Object.freeze(['users.crowd.create', 'users.crowd.delete']);
const WRITE_OF = Object.freeze({ create: WRITE_IDS[0], delete: WRITE_IDS[1] });

export const options = { ...PAGE_OPTIONS, ...WRITE_OPTIONS, action: { type: 'string' }, name: { type: 'string' }, tag: { type: 'list' }, relation: { type: 'string' }, id: { type: 'string' }, execute: { type: 'boolean' } };

export const help = `xhs custom-crowd — create or delete a 自定义人群 of 人群运营 (preview unless --execute)

  --action <a>      create | delete (required)
  --name <name>     the crowd's name (create)
  --tag <t,t>       the shop tags (create), repeatable or comma-separated:
                      ${Object.keys(SHOP_LABELS).join(' ')}      (at most one of 新客 老客 流失)
                      ${Object.keys(WINDOW_TAGS).filter((k) => k !== '支付').map((k) => `${k}:<${WINDOWS.join('|')}>`).join(' ')}   (days)
                      支付:<days>:<min>-<max>   (paid between min and max times in those days; whole numbers 1 to 100)
  --relation <r>    and (全且, default) | or (全或): how the tags join
  --id <id>         the custom crowd to delete ("xhs crowds --tab custom" lists the ids)
  --execute         read both crowd lists, send ONE request, read the custom list back
${WRITE_PAGE_HELP}
A crowd is a saved rule: it reaches no buyer and costs nothing. The page says a deleted crowd cannot be brought back; creating the same rule again makes a new crowd with a new id.
The official crowds have no delete, and the 编辑老客 write (the same path with overrideCrowdId) is not built. Exit codes: 0 preview / VERIFIED / NO_CHANGE, 1 anything less, 2 usage, 77 login.
`;

export async function run(opts, ctx) {
    const action = String(opts.action ?? '');
    if (!Object.hasOwn(WRITE_OF, action)) throw usageError('--action must be create or delete');
    const site = getSite(opts.site ?? DEFAULT_SITE);
    let body = null;
    let rule = null;
    let crowdDesc = null;
    let name = null;
    let id = null;
    if (action === 'create') {
        if (opts.id !== undefined) throw usageError('create takes --name and --tag (and no --id)');
        name = String(opts.name ?? '');
        const relation = String(opts.relation ?? 'and');
        if (!Object.hasOwn(RELATIONS, relation)) throw usageError('--relation must be and or or');
        const tags = parseTags(listOption(opts.tag));
        body = createBody({ name, relation, tags });
        rule = buildCondition(relation, tags);
        crowdDesc = describeCrowd(relation, tags);
    } else {
        if (opts.name !== undefined || (opts.tag ?? []).length || opts.relation !== undefined) throw usageError('delete takes --id (and no --name, --tag or --relation)');
        id = String(opts.id ?? '').trim();
        deleteQuery(id);
    }
    const target = {
        kind: 'custom-crowd', id,
        request: action === 'create' ? req(site, CROWD_WRITE_PATH, { body }) : req(site, CROWD_WRITE_PATH, { method: 'DELETE', query: deleteQuery(id) }),
        requested: {}, unverifiable: [],
    };
    const undo = (tg, after, before) => {
        if (action === 'create') return after?.id !== undefined && after?.id !== null ? `xhs custom-crowd --action delete --id ${after.id} --execute` : null;
        return null;     // the page: 删除后不可恢复
    };

    return runWriteCommand(opts, ctx, {
        site, write: WRITE_OF[action], app: CROWD_APP, targets: [target],
        header: { object: 'custom-crowd', action, ...(name !== null ? { name, crowdDesc, baseCondition: rule } : {}), ...(id ? { id } : {}) },
        announce: `the custom and recommended crowd lists read, one ${action}, the custom list read again`,
        undo,
        recheck: () => 'xhs crowds --tab custom   (the custom crowds as the platform has them now) — read before sending anything again: a second create makes a second crowd',
        hooks: ({ read }) => {
            const readTab = async (tab) => {
                const { custom } = CROWD_TABS[tab];
                const r = await readPages({
                    name: CROWD_TABS[tab].label, pageSize: 12, maxPages: 50, rowKey: (row) => String(row.id),
                    readPage: async (page) => {
                        const x = readCrowds((await read(PATHS.crowds, { query: crowdsQuery({ custom, page, size: 12 }) })).data, { custom });
                        return { list: x.rows, total: x.total };
                    },
                });
                if (!r.complete) throw new Error(`the ${CROWD_TABS[tab].label} list was not read whole (${r.problems.join('; ') || 'incomplete'}): the write could not be judged or read back`);
                return r.rows;
            };
            return {
                readBefore: async (tg) => {
                    const custom = await readTab('custom');
                    const recommended = action === 'delete' ? await readTab('recommended') : [];
                    const judged = judgeCrowd(action, { custom, recommended, name, rule, id });
                    tg.requested = requestedAfter(action, { before: custom, rule, crowdDesc });
                    return { custom, row: judged.row ?? null, judged };
                },
                atDesired: (tg, before) => Boolean(before.judged.atDesired),
                conflict: (tg, before) => before.judged.conflict ?? null,
                readAfter: async (tg, answer, before) => observedAfter(action, { before: before.custom, after: await readTab('custom'), name, rule, id }),
                report: (tg, before, after) => ({ customCrowds: { before: before.custom.length, after: after.observed.count ?? null } }),
            };
        },
    });
}
