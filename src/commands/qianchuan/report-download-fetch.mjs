// `qianchuan report-download-fetch` (read only): bring the FILE of a finished export task home — what the 下载 button of the 下载任务 page does, written to a local file
// instead of the browser's downloads (QC-15).
//
// The commands before it only handled the TASK: report-export-submit creates one, report-downloads lists them, report-download-status says where one stands and whether its
// file can be fetched (it can show the link with --show-url), report-download-delete removes one. Nothing fetched the generated file. This does: it finds the task, refuses it
// unless it is finished, takes its link, downloads the file with ONE plain GET, checks what came (host, status, size, content type, magic bytes, the archive's structure) and
// saves it with mode 0600 outside every git working tree. `qianchuan report-file-parse` then reads it.
//
// HOW THE PAGE DOWNLOADS — read in the front-end code (public bundles; GRADE B, nothing of it seen on the wire): the link is the `downloadUrl` the platform gave, in the row of
// the task list (the 下载任务 page: tools index~18 @18479) or in the answer of get_download_url (the data pages' button, polled every second: index~104 @99492-100595, uni-pmc
// index~165 @95788-96653; the plan table's variant POSTs report/get_download_url). The page rewrites a leading http:// to https://, puts the link in an <a href> and clicks it: a
// browser NAVIGATION, with no request of the page's own, no header, no signature. So the bytes are the answer of a plain GET of the link, and this command makes exactly that
// from this process — no cookie, no session. What the code does not say: the HOST of the link (no host for a generated file is named anywhere; the allowed hosts are this
// tool's list, and the result names the host the link had), whether the host wants a cookie (a refusal is reported as it is, nothing is retried), the redirects (up
// to four are followed, each checked), the content type, and the kind of file (the one real task, 2026-10-01, had a file name ending in .xlsx; the reader handles .xlsx,
// .csv, and a ZIP of one of them). Reading the bytes inside the page was considered and not built: the page itself never reads them (it navigates), and a cross-origin read
// from the page would meet CORS.
//
// SEEN ON THE WIRE ONCE (2026-10-09, docs/VALIDATION.md section 35, through `qianchuan report-export`, which runs this same fetch with --source list): the link of a finished task was fetched by ONE plain
// GET with no login state and answered with an .xlsx; its host was under oceanengine.com, which the default list allows (no --download-host was needed). Not recorded then: the redirects and the content
// type of that answer. Still not seen: a host that wants a cookie, a link of another host, --source poll, a file that is not an .xlsx — and this command run on its own.
//
// ONE PLATFORM READ and one GET: --source list reads the task list until the task is found (one request when it is among the newest ten), --source poll asks get_download_url
// once; then the file host is asked once. Nothing is retried; a wall (429, the verification headers) at either is exit 76, a login problem 77. The result never holds the link:
// it names the host, the size and the checksum of the file.

import { usageError } from '../../errors.mjs';
import { samePlace } from '../../private-file.mjs';
import { SITES } from '../../sites.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';
import { makeTransport } from '../request-options.mjs';
import { ACCOUNT_HELP, ACCOUNT_OPTIONS, checkAccountOption, qianchuanContext } from './common.mjs';
import { checkOutOption } from './report-common.mjs';
import { FETCH_HELP, FETCH_OPTIONS, fetchTaskFile, readFetchPlan } from './report-file-common.mjs';

export const options = { ...FETCH_OPTIONS, ...ACCOUNT_OPTIONS, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' } };

export const help = `dy qianchuan report-download-fetch — save the file of a finished export task to a local file (read only)

  --id <id>            the task's downloadId (a row of qianchuan report-downloads) — required
${FETCH_HELP}${ACCOUNT_HELP}  --no-open            do not open a background tab when no 千川 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file

What the 下载 button of the 下载任务 page does, to a file: the task must be FINISHED (an unfinished, stopped, expired or unknown task is refused before anything is fetched), its
link is taken from the task list (or from get_download_url with --source poll), and the file is downloaded by ONE plain GET from this process — no cookie, no session, no header
that identifies you. The link points at a host this tool must allow (the default list, or --download-host); the answer must be a 200 of at most --max-bytes whose body arrives
whole, is not an error page (content type and bytes are both looked at), and is a spreadsheet (.xlsx, or an old .xls), a ZIP archive that is not damaged, or delimited text. The
file is written with mode 0600, complete or not at all, to a path outside every git working tree and outside this tool's directory; it is never written over unless --force.
The link is a credential and never leaves this process: the result names the HOST, the size, the SHA-256 and the kind of the file, and nothing else about it. A redirect to a
login page, a wall (exit 76), an HTTP error, an HTML or JSON page, an Office file that is no spreadsheet, an empty or cut-short body and a host that is not allowed are each their own
[CODE]; none saves anything.
Read the file with: qianchuan report-file-parse --file <the file>.
Evidence: how the page downloads is grade B (its code: a browser navigation to the link, nothing else). Seen on the wire once, inside qianchuan report-export, which runs this same fetch (2026-10-09,
docs/VALIDATION.md section 35): a real link, fetched by one plain GET with no login state, answered with an .xlsx; the host was under oceanengine.com, which the default list allows. NOT recorded then:
its redirects and its content type. NOT seen: a host that wants a cookie, a link of another host, --source poll, a file that is not an .xlsx. Otherwise verified against a fake platform and a fake file
host. This command run on its own has not been run on the real platform.
`;

export async function run(opts, ctx) {
    const site = SITES.qianchuan;
    checkAccountOption(opts);
    const nowMs = (ctx.now ?? Date.now)();
    const plan = readFetchPlan(opts, nowMs);
    if (opts.out !== undefined && samePlace(opts.out, plan.destination.path)) throw usageError('--out is the same file as --to: the result would replace the report');
    checkOutOption(opts);
    const t = await makeTransport(site, opts, ctx);
    try {
        const account = await qianchuanContext(t, opts);
        const fetched = await fetchTaskFile(t, account, plan, ctx);
        return {
            result: {
                site: site.id, command: 'report-download-fetch', ...fetched,
                evidence: { grade: 'B', basis: 'the download buttons\' code (a navigation to the task\'s link, no request of the page\'s own); no link, file or answer captured' },
                note: 'the link is not shown (it is a credential); the file is saved with mode 0600; read it with qianchuan report-file-parse --file <file>',
            },
        };
    } finally {
        t.close();
    }
}
