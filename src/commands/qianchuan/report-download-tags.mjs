// `qianchuan report-download-tags`: the 文件场景 dictionary of the 下载任务 page (QC-15) — which scenes an export file can belong to (全域投放数据-推直播, 素材分析 …),
// keyed by the tag value the task list carries in downloadTags and its filter takes as `tag`.
//
// Same request as the page (tools index~100.a8a2bbe6.js @55679, query key `download-task-params`; the wrapper in module 23418 @39011-39300): GET /ad/api/tool/v1/task/download/tags with
// aavid / gfversion only. The page parses the answer's `data` with JSON.parse — so `data` is a JSON TEXT, an object whose keys are the tag values and whose
// entries carry `label` (the page renames it `text`) — and looks a task's first tag up in it. GRADE B: no answer was ever captured; the shape is what that code reads.
// Checked: `data` is text that parses to an object, every key is a tag value (digits), every entry is an object with a text `label`. Anything else is
// SCHEMA_MISMATCH. The platform's own labels are returned; the page's own table of six scenes (module 75810 `iZ`) is not applied and not compared: the dictionary
// the platform answers is the authority, and an empty dictionary is a result with no scenes, not an error.
// Not seen: any answer (the number of scenes, the keys, other fields of an entry — --raw keeps them). The HTTP form has not been sampled.

import { SITES } from '../../sites.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';
import { makeTransport } from '../request-options.mjs';
import { ACCOUNT_HELP, ACCOUNT_OPTIONS, checkAccountOption, qianchuanContext } from './common.mjs';
import { readTagDictionary } from './report-common.mjs';

export const options = { raw: { type: 'boolean' }, ...ACCOUNT_OPTIONS, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' } };

export const help = `dy qianchuan report-download-tags — the 文件场景 dictionary of the 下载任务 page: the scenes an export file can belong to (read only)

${ACCOUNT_HELP}  --raw                keep the platform's whole entry of each scene instead of tag + label
  --no-open            do not open a background tab when no 千川 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file

One request: GET /ad/api/tool/v1/task/download/tags. The answer's data is a JSON text of an object keyed by the scene's tag value; each entry has a label. The tag
value is what qianchuan report-downloads --tag takes and what a task's tags carry. An empty dictionary is a result with no scenes.
Evidence: grade B (the page's front-end code); no answer has been captured. The HTTP form has not been sampled.
`;

export async function run(opts, ctx) {
    const site = SITES.qianchuan;
    checkAccountOption(opts);
    const t = await makeTransport(site, opts, ctx);
    try {
        const account = await qianchuanContext(t, opts);
        const scenes = await readTagDictionary(t, account);
        return {
            result: {
                site: site.id, command: 'report-download-tags', total: scenes.length,
                scenes: opts.raw ? scenes.map((s) => ({ tag: s.tag, ...s.raw })) : scenes.map((s) => ({ tag: s.tag, label: s.label })),
                empty: scenes.length === 0,
                evidence: { grade: 'B', basis: 'the 下载任务 page\'s code (tools index~100 @55679); no answer captured' },
            },
        };
    } finally {
        t.close();
    }
}
