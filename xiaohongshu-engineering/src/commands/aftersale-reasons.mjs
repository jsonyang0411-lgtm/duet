// `aftersale-reasons`: the platform's return-reason dictionary (退货原因), as the after-sales workbench loads it. Read only; a platform dictionary — no personal data. The platform
// IGNORES the return_types parameter the page sends (every value, no value and garbage all answer the same list), so --return-type and --name are applied HERE, on the rows, and
// reported as such. See src/ark/aftersale-service.mjs.
//
//   GET after-sales/returns/return-reasons/v1?return_types=1   (fulfillmentaftersaleark)

import { RETURN_TYPE } from '../ark/aftersales.mjs';
import { AFTERSALE_APP, SERVICE_PATHS, reasonFilters, reasonGroups, reasonList, reasonsQuery, selectReasons } from '../ark/aftersale-service.mjs';
import { readPlatform } from '../platform.mjs';
import { PAGE_HELP, PAGE_OPTIONS, req, withPage } from './named.mjs';

export const options = { ...PAGE_OPTIONS, 'return-type': { type: 'string' }, name: { type: 'string' }, full: { type: 'boolean' } };

export const help = `xhs aftersale-reasons — the platform's return-reason dictionary (read only, one request)

  --return-type <n>    ${Object.entries(RETURN_TYPE).map(([k, v]) => `${k} ${v}`).join(' · ')}
                       (applied on the rows: the platform ignores the parameter the page sends and always answers every reason)
  --name <text>        reasons whose name contains this text
  --full               every field of each reason (default: value, name, group, category id, return types)
${PAGE_HELP}
result.total is the dictionary's size; result.matched the reasons that satisfy the filters. A reason with no return_types (legacy entries) is offered for no type, so it is not in
a type-filtered list (result.notes says how many). Nothing is set or changed.
`;

export async function run(opts, ctx) {
    const f = reasonFilters(opts);
    return withPage(opts, ctx, async ({ site, t, timeoutMs }) => {
        const answer = await readPlatform(t, req(site, SERVICE_PATHS.reasons, { query: reasonsQuery() }), { timeoutMs, app: AFTERSALE_APP });
        const all = reasonList(answer.data);
        const { reasons, filtersChecked, notes } = selectReasons(all, f);
        const brief = (r) => ({ value: r.value, name: r.name, group: r.upper ?? '', categoryId: r.reason_category_id ?? null, returnTypes: r.return_types ?? null });
        return {
            result: {
                site: site.id, filters: { returnType: f.returnType, name: f.name || null }, filtersChecked, notes,
                total: all.length, matched: reasons.length, groups: reasonGroups(reasons),
                reasons: opts.full ? reasons : reasons.map(brief),
                units: { returnTypes: RETURN_TYPE, note: 'return_types uses the same codes as the after-sales list\'s return_type' },
            },
        };
    });
}
