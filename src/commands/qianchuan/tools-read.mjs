// Read-only tool objects; kept separate from the write transport boundary.
import { TRANSPORT_HELP } from '../../transports.mjs';
import { SITES } from '../../sites.mjs';
import { makeTransport } from '../request-options.mjs';
import { ACCOUNT_HELP, checkAccountOption, qianchuanContext } from './common.mjs';
import { id as inputId } from './tools-spec.mjs';
import { toolState } from './tools-state.mjs';
import { common, apiOptions, apiHelp, apiOf, toolEvidence } from './tools-options.mjs';
import { decodeRuleDetail } from './tools2-rule-results.mjs';
import { audienceSpecFromStored, ruleSpecFromDetail } from './tools2-as-spec.mjs';

export function readTool(kind, command, { adsOnly = false } = {}) {
    return {
        options: { ...common, ...apiOptions(kind), id: { type: 'string' }, ...(adsOnly ? {} : { 'as-spec': { type: 'boolean' } }) },
        help: `dy qianchuan ${command} — ${adsOnly ? 'linked plans' : 'definition and complete bindings'} (read only)

  --id <id>            one rule/package ID (exact digit string)
${adsOnly ? '' : `  --as-spec            also print asSpec: the ${kind === 'rule' ? 'rule' : 'package'} as the --spec that would save it unchanged, the starting point of ${kind === 'rule' ? 'auto-rule-update' : 'audience-package-update'}
                       (the page's edit form is filled from the stored object and re-saved from the form; this does the same on the tool's side: a field the page's form
                       does not read is listed in "ignored", what its save would change by itself in "rewrites", and anything the typed validator refuses in "problems")
`}${apiHelp(kind)}${ACCOUNT_HELP}${TRANSPORT_HELP}  --no-open            do not open a background tab
  --out <file>         save the result, including a fingerprint usable with --from

Reads the full object list before detail and bindings; at most 100 pages of 50 per list.
A changing total, duplicate ID or truncated list fails closed. HTTP is not newly sampled.
`,
        async run(opts, ctx) {
            checkAccountOption(opts); const id = inputId(opts.id); const api = apiOf(opts, kind);
            const t = await makeTransport(SITES.qianchuan, opts, ctx);
            try {
                const account = await qianchuanContext(t, opts);
                const state = await toolState(t, account, kind, id, api);
                return { result: { site: 'qianchuan', command, id, found: state !== null, evidence: toolEvidence(kind, api),
                    ...(adsOnly ? { rows: state?.linked ?? [], total: state?.linked.length ?? 0, fingerprint: state?.fingerprint ?? null } : { state }),
                    // A stored rule the way the page decodes it for its form: metric and target names, the ROI option of a deep-bid target (B; never seen non-empty).
                    ...(kind === 'rule' && state ? { decoded: decodeRuleDetail(state.detail) } : {}),
                    // The same object as the spec that saves it unchanged (B: the page's own readers and converters; never seen on a real rule or a complex package).
                    ...(opts['as-spec'] && state ? { asSpec: kind === 'rule' ? ruleSpecFromDetail(state) : await audienceSpecFromStored(state) } : {}) } };
            } finally { t.close(); }
        },
    };
}
