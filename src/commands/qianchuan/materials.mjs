// `qianchuan materials`: the account's 素材库 — its own videos or images.
//
// Same requests the 素材库 pages send (captured 2026-09-28): GET /ad/api/creation/material/video-list and
// /image-list with page / pageSize (from 1), create_time descending, every filter empty, and the page's metric
// window (the 7 days before today). The page's own app headers (X-CSRFToken, qc-auth, qc-key, qc-sid, …) are not
// sent; the lists answered without them.
//
// Answer contract (seen live 2026-09-28): { data: { personalVideos | personalPictures: [material…], total: "<n>",
// hasMore, isHitWhiteList }, status_code, message }; each video carries materialId, each image materialid.
// The image list answered total "200" with hasMore true, so the read ends on hasMore, not on total; the platform's
// total is reported as reportedTotal and the read is complete only when the last answer said hasMore false.
// auditStatus and materialDeliveryStatus are returned as the platform's codes; their names are not mapped yet.
//
// --type audio (2026-10-13) is a different list: the account's 我的音频, GET /ad/api/creation/v1/library/get-my-audio-list, read from SAVED PAGE CODE and read three times for real (2026-10-14; an EMPTY list, so no row has been seen; audio-library.mjs has the contract,
// the evidence and what is not known: the keys of a row beyond audioId, fileName and source, and the order). It is not in TYPES: it has no metrics window, no total, no row id besides the VOD Vid,
// and the other commands that take a --type (material-detail, -rename, -tags-set, -delete) refuse it.

import { readJson, readList, rowsField, objectField, totalField, LIST_HELP, LIST_OPTIONS, listOptions, beijingDate } from '../../read.mjs';
import { DyError, usageError } from '../../errors.mjs';
import { buildRequest } from '../../request.mjs';
import { SITES } from '../../sites.mjs';
import { makeTransport } from '../request-options.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS, transportKind } from '../../transports.mjs';
import { ACCOUNT_HELP, ACCOUNT_OPTIONS, checkAccountOption, accountQuery, qianchuanContext } from './common.mjs';
import { audioRowView, readAudioPage } from './audio-library.mjs';
import { AUDIO } from './vod-protocol.mjs';

const METRICS = 'stat_cost,total_prepay_and_pay_order_roi2,total_cvr_rate_for_roi2,total_convert_rate_for_roi2,'
    + 'prepay_and_pay_order_roi,ctr,ecp_convert_rate';

export const TYPES = Object.freeze({
    video: { path: '/ad/api/creation/material/video-list', field: 'personalVideos', id: 'materialId', extra: { analysisType: '' } },
    image: { path: '/ad/api/creation/material/image-list', field: 'personalPictures', id: 'materialid', extra: {} },
});

export const options = {
    ...LIST_OPTIONS, ...ACCOUNT_OPTIONS, type: { type: 'string' }, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' },
};

export const help = `dy qianchuan materials — the account's 素材库 videos, images or audio (read only)

  --type <t>           video (default) | image | audio
${ACCOUNT_HELP}${LIST_HELP}  --no-open            do not open a background tab when no 千川 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file

Newest first. Metrics are the page's window (the 7 days before today). The read ends when the platform says
there is no more (hasMore false); reportedTotal is the platform's own count.

--type audio is 我的音频, the audio library of the 图文 form's background-music drawer (GET /ad/api/creation/v1/library/get-my-audio-list, signed the way the page's requests are). EVIDENCE
GRADE B, READ FOR REAL (three times, always an empty list, 2026-10-14): built from saved page code, so what is not in that code is not known — the keys of a row beyond audioId (the VOD Vid), fileName and source, and the order of the list.
Up to 20 rows a page (--page-size at most 20, the default), in the platform's order; no metrics window and no total. A row is shown with the keys the platform sent, in its order, with every
address in it replaced (--raw keeps the row as sent); the read ends on pageInfo.hasMore. There is no HTTP form (--transport http is refused for audio). An audio is added with
qianchuan asset-upload-audio; the library cannot be changed from the tool (the saved page code has no rename, tag or delete request for an audio).
`;

export function materialBody({ page, pageSize, start, end }) {
    return {
        page: String(page), pageSize: String(pageSize), orderBy: '2', field: 'create_time', queryString: '', source: '',
        tags: '', imageModes: '', from: '2', metrics: METRICS,
        metricsStartTime: `${start} 00:00:00`, metricsEndTime: `${end} 23:59:59`, auditStatuses: '', materialDeliveryStatus: '',
    };
}

export function materialRow(m, type) {
    return {
        materialId: m.materialId ?? m.materialid,
        ...(type === 'video' ? { title: m.title ?? null, videoId: m.itemId ?? null, duration: m.duration ?? null } : { fileName: m.fileName ?? null, imageId: m.imageId ?? null }),
        width: m.width ?? null,
        height: m.height ?? null,
        imageMode: m.imageMode ?? null,
        source: m.source ?? null,
        auditStatus: m.auditStatus ?? null,
        deliveryStatus: m.materialDeliveryStatus ?? null,
        aigc: typeof m.aigc === 'boolean' ? m.aigc : null,
        createTime: m.createTime ?? null,
    };
}

/** One answer: rows, the platform's total and hasMore, checked against the contract above. */
export function materialPage(json, type, what) {
    const t = TYPES[type];
    const data = objectField(json, 'data', what);
    const list = rowsField(data, t.field, what, { id: t.id });
    if (typeof data.hasMore !== 'boolean') throw new DyError('SCHEMA_MISMATCH', `${what}: "hasMore" is not true/false; the answer's shape is not the one this command was built on`);
    return { list, reportedTotal: totalField(data, 'total', what), hasMore: data.hasMore };
}

/** `--type audio`: the pages of 我的音频 (see the header). */
async function runAudio(opts, ctx) {
    const site = SITES.qianchuan;
    // 20 rows a page is what the page asks for; no other limit is known to work.
    const paging = listOptions(opts, { defaultPageSize: AUDIO.pageSize, maxPageSize: AUDIO.pageSize });
    checkAccountOption(opts);
    if (transportKind(opts, ctx.env, { read: true }) === 'http') {
        throw usageError('audio has no HTTP form yet: the audio list is built from saved page code and has been read for real only over the page (an empty list), so the two have not been compared', 'Run it with --transport page.');
    }
    const t = await makeTransport(site, opts, ctx);
    try {
        const account = await qianchuanContext(t, opts);
        let seen = 0;
        let hasMore = null;
        const list = await readList({
            name: '千川素材 audio', ...paging, firstPage: 1,
            readPage: async (page, pageSize) => {
                const answer = await readAudioPage(t, account, { page, pageSize });
                seen += answer.list.length;
                hasMore = answer.hasMore;
                return { list: answer.list, total: answer.hasMore ? null : seen };
            },
            rowKey: (m) => m.audioId,
            project: opts.raw ? null : audioRowView,
        });
        return { result: { site: site.id, command: 'materials', type: 'audio', ...list, complete: list.complete && hasMore === false } };
    } finally {
        t.close();
    }
}

export async function run(opts, ctx) {
    const site = SITES.qianchuan;
    const type = opts.type ?? 'video';
    // Only the table's own entries are types (and audio, which is not in the table): "constructor" / "__proto__" are not (a prototype key is refused, before any transport).
    if (type !== 'audio' && !Object.hasOwn(TYPES, type)) throw usageError('--type must be video, image or audio');
    if (type === 'audio') return runAudio(opts, ctx);
    // 50 a page answered; 100 answered status_code 2001 「服务器开小差」 (image list, 2026-09-28).
    const paging = listOptions(opts, { defaultPageSize: 20, maxPageSize: 50 });
    const start = beijingDate(-7);
    const end = beijingDate(-1);
    // A malformed --aavid is refused before any transport exists (qianchuanContext checks it again, but only afterwards).
    checkAccountOption(opts);
    const t = await makeTransport(site, opts, ctx);
    try {
        const account = await qianchuanContext(t, opts);
        let seen = 0;
        let reportedTotal = null;
        let hasMore = null;
        const list = await readList({
            name: `千川素材 ${type}`, ...paging, firstPage: 1,
            readPage: async (page, pageSize) => {
                const what = `素材 ${type} page ${page}`;
                const request = buildRequest({
                    site, path: TYPES[type].path,
                    query: { ...materialBody({ page, pageSize, start, end }), ...TYPES[type].extra, ...accountQuery(account) },
                });
                const answer = materialPage(await readJson(t, site, request, { what }), type, what);
                seen += answer.list.length;
                reportedTotal = answer.reportedTotal;
                hasMore = answer.hasMore;
                // hasMore ends the read; the rows read so far are the total once the platform says there is no more.
                return { list: answer.list, total: answer.hasMore ? null : seen };
            },
            rowKey: (m) => m[TYPES[type].id],
            project: opts.raw ? null : (m) => materialRow(m, type),
        });
        return {
            result: {
                site: site.id, command: 'materials', type, metricsWindow: { start, end }, reportedTotal,
                ...list, complete: list.complete && hasMore === false,
            },
        };
    } finally {
        t.close();
    }
}
