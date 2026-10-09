// `qianchuan report-download-status`: where one export task stands and whether its file can be fetched (QC-15) — the poll the 下载 button of the 千川 data pages
// and the plan table makes every second after it asked for an export.
//
// The request is that button's (tools index~104.1043921f.js @99775 and uni-pmc index~165.a32c4fb8.js @95887, the same component; the plan table's variant uni-pmc
// index~142.36946386.js @17998 `q`): by default GET /ad/api/data/v1/common/get_download_url with download_id, or — --form plan — POST /ad/marketing/data/api/v1/report/
// get_download_url { downloadId } (the plan table's own spelling). Plus aavid / gfversion. The answer's `data` is read as { downloadStatus, downloadUrl, downloadMode }:
// SUCCESS (2) → the page downloads downloadUrl; otherwise, when downloadMode is OffLine (1), the page says the task was generated offline and points to the task center.
// GRADE B: no answer of either endpoint is described here. The default form (`--form report`) was run once on the real account (2026-10-01, acceptance run 2, invocation 11 of its eleven, in start order: on the export task that batch had made;
// the read was OK), but what its answer carried (status, mode, link) is not recorded, and the `--form plan` endpoint was not run. Checked: `data` is an object; downloadStatus / downloadMode are integers when present, downloadUrl is text when
// present. Enumerations as the button's own code names them: status 1 PENDING, 2 SUCCESS, 3 FAILED, 4 EXPIRED (the task LIST calls code 3 已终止: two tables of the page's
// own); mode 0 Line, 1 OffLine. A code outside them keeps its number with name null. `ready` is true when the status is SUCCESS and a link is there — it does not fetch it.
// The link is a signed URL to the account's own data: it is NOT in the projection unless --show-url (the result says hasUrl); --raw keeps the platform's whole data object, the link
// included. Nothing here downloads the file.
// Not recorded: the fields of any real answer, what an unknown or deleted id answers (a business error is passed through with its words), the plan form. The HTTP form has not been sampled.

import { usageError } from '../../errors.mjs';
import { SITES } from '../../sites.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';
import { parseIdList } from '../../write-command.mjs';
import { readJson } from '../../read.mjs';
import { makeTransport } from '../request-options.mjs';
import { ACCOUNT_HELP, ACCOUNT_OPTIONS, checkAccountOption, qianchuanContext } from './common.mjs';
import { downloadLink, downloadUrlRequest } from './report-common.mjs';

export const FORMS = Object.freeze(['report', 'plan']);

export const options = {
    id: { type: 'string' }, form: { type: 'string' }, 'show-url': { type: 'boolean' }, raw: { type: 'boolean' },
    ...ACCOUNT_OPTIONS, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' },
};

export const help = `dy qianchuan report-download-status — where one export task stands and whether its file is ready (read only)

  --id <id>            the task's downloadId (a row of qianchuan report-downloads)
  --form <f>           report (default): GET /ad/api/data/v1/common/get_download_url — the data pages' download button
                       plan: POST /ad/marketing/data/api/v1/report/get_download_url — the plan table's variant
  --show-url           include the download link (a signed link to the account's own data; off by default in the projection — the result says hasUrl; --raw also keeps the link)
${ACCOUNT_HELP}  --raw                keep the platform's whole data object instead of the projection (the signed download link included)
  --no-open            do not open a background tab when no 千川 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file

One request per run — the poll the page's 下载 button makes. status: 1 PENDING, 2 SUCCESS, 3 FAILED, 4 EXPIRED (the task list's own table calls 3 已终止); mode: 0 Line,
1 OffLine (the page then says the task was generated offline). ready is true when the status is SUCCESS and the answer carries a link; this command never fetches the
file. A business error (an unknown id …) passes through with the platform's words. --raw keeps the whole data object, the signed download link included: treat a --raw output
like the link itself. Evidence: grade B (the button's front-end code). The default form was read once on the real account (2026-10-01, on the export task the second acceptance batch had made): the read was OK; what its answer
carried (status, mode, link) is not recorded here, and the plan form was not run.
`;

export async function run(opts, ctx) {
    const site = SITES.qianchuan;
    checkAccountOption(opts);
    if (opts.id === undefined || opts.id === '') throw usageError('--id is required: the downloadId of a task (see qianchuan report-downloads)');
    const [id] = parseIdList(opts.id, { name: 'id', max: 1 });
    const form = opts.form ?? 'report';
    if (!FORMS.includes(form)) throw usageError(`--form must be ${FORMS.join(' or ')}`);
    const t = await makeTransport(site, opts, ctx);
    try {
        const account = await qianchuanContext(t, opts);
        const what = `下载链接 ${form === 'plan' ? 'POST report/get_download_url' : 'GET get_download_url'}`;
        const json = await readJson(t, site, downloadUrlRequest(account, id, form), { what });
        const link = downloadLink(json, what, { withUrl: Boolean(opts['show-url']) });
        return {
            result: {
                site: site.id, command: 'report-download-status', downloadId: id, form,
                ...(opts.raw ? { data: json.data } : link),
                ...(opts.raw ? {} : { evidence: { grade: 'B', basis: 'the download button\'s code (tools index~104 @99775); no answer captured' } }),
                note: opts.raw
                    ? 'the file itself is not fetched; --raw keeps the signed download link (a bearer link to the account\'s own data), as it keeps every other field of data'
                    : 'the file itself is not fetched; the link is shown only with --show-url',
            },
        };
    } finally {
        t.close();
    }
}
