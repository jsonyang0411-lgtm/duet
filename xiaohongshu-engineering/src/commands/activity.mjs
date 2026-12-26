// `activity`: one 营销活动 with its sub-activities (子活动), and optionally one sub-activity's detail and enrolment
// requirements. Read only: four GETs by id. Checked live 2026-09-29 (docs/VALIDATION.md).

import { XhsError } from '../errors.mjs';
import { requireOption } from '../args.mjs';
import { ACTIVITIES_APP, activityDetailRow, activityPath, assertId, subActivitiesPath, subActivityPath, subActivityRequirementPath, subActivityRow } from '../ark/marketing.mjs';
import { readPlatform } from '../platform.mjs';
import { PAGE_HELP, PAGE_OPTIONS, listField, noteIncomplete, readPages, req, withPage } from './named.mjs';

export const options = { ...PAGE_OPTIONS, 'activity-id': { type: 'string' }, 'sub-activity-id': { type: 'string' }, raw: { type: 'boolean' } };

export const help = `xhs activity — one 营销活动 with its sub-activities (read only)

  --activity-id <id>      the activity (required); ids come from "xhs activities"
  --sub-activity-id <id>  also read this sub-activity's detail and its enrolment requirements
  --raw                   every field, as the platform sends it (the agreement text and form config are left out otherwise)
${PAGE_HELP}
The answer's id is checked against the id asked for; a different one is refused. Times are epoch SECONDS (ten digits, e.g. 1790000000 — read live 2026-10-13 on an activity and its sub-activity; not milliseconds).
`;

/** A record read by id: its data object, whose id must be the one asked for (an unknown id comes back as a default object without one). */
export function objectData(r, what, id) {
    const d = r.data;
    if (d === null || d === undefined || typeof d !== 'object' || Array.isArray(d)) {
        throw new XhsError('SCHEMA_MISMATCH', `${what} answered without a data object; nothing was returned`, { hint: 'The response shape may have changed.' });
    }
    if (id !== undefined && d.id === undefined) {
        // Seen live: an unknown activity id is answered 200 ok with a default object that has no id (only recruit_obj).
        throw new XhsError('NOT_FOUND', `${what} for id ${id} came back without an id: the platform answered ok but has no such record; nothing was returned`,
            { hint: 'Check the id against "xhs activities". (An unknown sub-activity id is answered with an HTTP 500 and the platform\'s own message.)' });
    }
    if (id !== undefined && d.id !== id) {
        throw new XhsError('SCHEMA_MISMATCH', `${what} answered for a different id than the one asked for; nothing was returned`);
    }
    return d;
}

export async function run(opts, ctx) {
    const activityId = assertId(requireOption(opts, 'activity-id'), 'activity-id');
    const subId = opts['sub-activity-id'] === undefined ? null : assertId(opts['sub-activity-id'], 'sub-activity-id');
    return withPage(opts, ctx, async ({ site, t, timeoutMs }) => {
        const read = (path, extra = {}) => readPlatform(t, req(site, path, extra), { timeoutMs, app: ACTIVITIES_APP });
        const detail = objectData(await read(activityPath(activityId)), 'the activity', activityId);
        const subs = await readPages({
            name: 'sub-activities', pageSize: 20, maxPages: 10, rowKey: (row) => row?.id,
            readPage: async (pageNo) => {
                const data = (await read(subActivitiesPath(activityId), { query: { page_no: pageNo, page_size: 20 } })).data;
                return { list: listField(data, 'sub_activities', 'sub-activities'), total: data.total };
            },
        });
        noteIncomplete(ctx, 'sub-activities', subs);
        const result = {
            site: site.id,
            activity: opts.raw ? detail : activityDetailRow(detail),
            subActivities: { total: subs.total, read: subs.read, pages: subs.pages, complete: subs.complete, stop: subs.stop, problems: subs.problems, rows: opts.raw ? subs.rows : subs.rows.map(subActivityRow) },
        };
        if (subId !== null) {
            const sub = objectData(await read(subActivityPath(subId)), 'the sub-activity', subId);
            if (sub.activity_id !== undefined && sub.activity_id !== activityId) {
                throw new XhsError('SCHEMA_MISMATCH', 'the sub-activity belongs to a different activity than --activity-id; nothing was returned');
            }
            const requirement = objectData(await read(subActivityRequirementPath(subId)), 'the requirements');
            result.subActivity = { detail: opts.raw ? sub : subActivityRow(sub), requirement };
        }
        return { result };
    });
}
