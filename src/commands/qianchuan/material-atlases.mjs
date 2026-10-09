// `qianchuan material-atlases`: the account's 素材库 图文 (atlas / image-set materials) — the listing the 图文库 page reads (QC-10).
//
// THE REQUEST is built from the page's own front-end code, NOT from a capture (the 图文库 page's own request was never captured): the tools app's
// `index~17.75579972.js` @52679 / @55423 — GET /ad/api/creation/v1/material/personal-carousels-list with page, pageSize (from 1), orderBy=2,
// field=create_time, queryString, source, tags (all empty), from=2, metrics, the 7-day window the video and image libraries send, and the
// account (aavid, gfversion). See material-state.mjs for the quotes. Evidence grade B for the request's keys; the `metrics` VALUE is NOT from
// this page: it is the video / image libraries' list copied, while the 图文库 page takes its own from the metric selector of its module
// (CAROUSEL_LIBRARY_LIST), which no capture has shown — unverified. The page's signature parameter and app
// headers are not sent (the other two libraries answered without them; whether this one does has not been seen).
//
// ANSWER CONTRACT, as the page's code reads it: { data: { personalCarousels: [row…], total?, hasMore? }, status_code, message }. The platform answered this request on the real account on 2026-10-01
// (the read-backs of asset-create-atlas and material-delete, and the acceptance run's baseline, read it): its rows carry an `images` list whose entries carry `webUri`; what else a real row carries
// was not recorded. Every row must carry `materialId` and a text `fileName` (what the page shows and renames); at least one of `hasMore` (a boolean)
// and `total` (a count) must be present so that the end of the listing is known. Anything else is SCHEMA_MISMATCH — a changed answer is never "no
// atlases". An empty result means "this account, this page size, answered no atlas".
//
// PROJECTION (default): materialId, fileName, imageCount (the length of the row's `images` list), hasTags / tags (the platform's own value, never
// interpreted here), aigc (a boolean or null), createTime (as sent). imageCount, aigc and createTime are fields the page's code reads from an atlas; the real rows of 2026-10-01 were read
// for their name and `images` only, so these three were not recorded: UNVERIFIED. --raw keeps the platform's rows.
//
// Units and enumerations: none. Not recorded: imageCount / aigc / createTime of a real row, the values of hasMore / total. Not seen: an atlas row with tags (a non-empty tags list).
// The HTTP form has not been sampled.

import { LIST_HELP, LIST_OPTIONS, beijingDate, listOptions, readList } from '../../read.mjs';
import { SITES } from '../../sites.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';
import { makeTransport } from '../request-options.mjs';
import { ACCOUNT_HELP, ACCOUNT_OPTIONS, checkAccountOption, mismatch, qianchuanContext } from './common.mjs';
import { MAX_PAGE_SIZE, listingPage, materialFacts } from './material-state.mjs';

export const options = { ...LIST_OPTIONS, ...ACCOUNT_OPTIONS, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' } };

export const help = `dy qianchuan material-atlases — the account's 素材库 图文 (read only)

${ACCOUNT_HELP}${LIST_HELP}  --no-open            do not open a background tab when no 千川 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file

Newest first (orderBy 2, create_time), 20 a page by default, at most ${MAX_PAGE_SIZE}. The request is the 图文库 page's own, read from its front-end code,
except that the metrics of the request is COPIED from the video and image libraries: the 图文库 page takes its own from the metric selector of its module
(CAROUSEL_LIBRARY_LIST), which no capture has shown — unverified; the platform answered this request on the real account on 2026-10-01 (rows carrying an images list of webUri entries),
but the 图文库 page's own request was never captured, so whether its metrics are these is not known. Rows must carry materialId and a text fileName;
the read ends when the platform says there is no more (hasMore false, or the total reached); reportedTotal is the platform's own count.
imageCount, aigc and createTime are read from the page's code; the real rows were read for their name and images only: unverified. An empty result means this account answered no atlas.
Not seen: an atlas row with tags; not recorded: the values of hasMore / total. The HTTP form has not been sampled.
`;

/** The projection of one atlas row (see the header): the contract of the row is checked first, so a changed row is never returned as data. */
export function atlasRow(m, what = '图文 row') {
    const facts = materialFacts(m, 'atlas', what);
    return {
        materialId: facts.materialId,
        fileName: facts.name,
        imageCount: Array.isArray(m.images) ? m.images.length : null,
        hasTags: facts.hasTags,
        tags: facts.hasTags ? facts.tags : null,
        aigc: typeof m.aigc === 'boolean' ? m.aigc : null,
        createTime: m.createTime ?? null,
    };
}

export async function run(opts, ctx) {
    const site = SITES.qianchuan;
    // The account option first (like every 千川 command), then the paging options; nothing is made before all of them pass.
    checkAccountOption(opts);
    const paging = listOptions(opts, { defaultPageSize: 20, maxPageSize: MAX_PAGE_SIZE });
    const start = beijingDate(-7);
    const end = beijingDate(-1);
    const t = await makeTransport(site, opts, ctx);
    try {
        const account = await qianchuanContext(t, opts);
        let seen = 0;
        let reportedTotal = null;
        let hasMore = null;
        const list = await readList({
            name: '千川素材 atlas', ...paging, firstPage: 1,
            readPage: async (page, pageSize) => {
                const answer = await listingPage(t, account, 'atlas', { page, pageSize, start, end });
                // The row contract is checked whether or not --raw is given.
                answer.list.forEach((row, i) => materialFacts(row, 'atlas', `素材 atlas page ${page} row ${i}`));
                if (answer.list.length === 0 && answer.hasMore === true) throw mismatch(`素材 atlas page ${page}`, '"hasMore" is true but the page has no rows');
                seen += answer.list.length;
                reportedTotal = answer.reportedTotal;
                hasMore = answer.hasMore;
                // hasMore ends the read where the platform sends it (the rows read so far are the total once it says no more); else its total does.
                return { list: answer.list, total: answer.hasMore === true ? null : answer.hasMore === false ? seen : answer.reportedTotal };
            },
            rowKey: (m) => m.materialId,
            project: opts.raw ? null : (m) => atlasRow(m),
        });
        return {
            result: {
                site: site.id, command: 'material-atlases', metricsWindow: { start, end }, reportedTotal,
                ...list, complete: list.complete && hasMore !== true,
            },
        };
    } finally {
        t.close();
    }
}
