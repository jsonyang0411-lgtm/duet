// Native rule object selectors and run records. Search uses a signed POST for a
// read; it never submits a rule or changes bindings. Record rows remain raw.
import { usageError } from '../../errors.mjs';
import { readJson, readList, rowsField, objectField, totalField, LIST_OPTIONS, LIST_HELP, listOptions, dateOption, beijingDate } from '../../read.mjs';
import { SITES } from '../../sites.mjs';
import { makeTransport, TRANSPORT_HELP } from '../../transports.mjs';
import { qianchuanWriteContext, requireQianchuanToolsSdk } from '../../qianchuan-account.mjs';
import { ACCOUNT_HELP, checkAccountOption, qianchuanContext, mismatch } from './common.mjs';
import { common } from './tools-options.mjs';
import { RULE_BASE, get, answerId } from './tools-state.mjs';
import { id as inputId, object } from './tools-spec.mjs';
import { planWriteParts, buildPlanWrite } from './plan-common.mjs';
import { RECORD_FIELDS, projectRecord } from './tools2-rule-results.mjs';

const choices = (value, values, label) => {
    if (!values.includes(value)) throw usageError(`${label} must be ${values.join('|')}`);
    return value;
};
export function ruleQuery(kind, command) {
    const searching = kind === 'targets';
    return {
        options: { ...common, ...LIST_OPTIONS, keyword: { type: 'string' }, type: { type: 'string' },
            ...(searching ? { goal: { type: 'string' } } : { id: { type: 'string' }, start: { type: 'string' }, end: { type: 'string' } }) },
        help: `dy qianchuan ${command} — ${searching ? 'search native bindable rule targets' : 'native automatic-rule execution records'} (read only)

${searching ? '  --type <ad|campaign>  object selector (default ad)\n  --goal <all|product|live> native MarGoal 10/1/2 (default all)\n  Ad searches use the native initial status [13], CampaignType 0 and CampaignScene -1.\n' : '  --id <rule-id>       records for one rule; cannot combine with dates/type/keyword\n  --start <YYYY-MM-DD> default six days ago, Beijing time\n  --end <YYYY-MM-DD>   default today; inclusive end of day\n  --type <all|campaign|ad> optional native object filter (default all)\n'}  --keyword <text>     native search string
${ACCOUNT_HELP}${LIST_HELP}${TRANSPORT_HELP}  --no-open            do not open a background tab
  --out <file>         save raw platform rows

${searching ? 'A signed POST is a read-only search; no rule/binding is created. Requires the native Tools page SDK; HTTP is unsupported. Returned IDs are not permission approval.' : 'All-account records use runRecordList; --id uses runRecordByRuleId without date filters. Nonempty record rows and units are not yet verified; no stable record ID is assumed.'}
`,
        async run(opts, ctx) {
            checkAccountOption(opts);
            const paging = listOptions(opts, { defaultPageSize: searching ? 20 : 10, maxPageSize: 100 });
            const type = choices(opts.type ?? (searching ? 'ad' : 'all'), searching ? ['ad', 'campaign'] : ['all', 'campaign', 'ad'], '--type');
            const goal = searching ? choices(opts.goal ?? 'all', ['all', 'product', 'live'], '--goal') : null;
            const id = !searching && opts.id !== undefined ? inputId(opts.id) : null;
            if (id && ['start', 'end', 'type', 'keyword'].some(k => opts[k] !== undefined)) throw usageError('--id cannot combine with date/type/keyword filters; the native per-rule endpoint has none');
            const start = !searching && !id ? dateOption(opts, 'start', beijingDate(-6)) : null;
            const end = !searching && !id ? dateOption(opts, 'end', beijingDate()) : null;
            if (start && start > end) throw usageError('--start must not be after --end');
            const path = RULE_BASE + (searching ? type === 'ad' ? 'searchAds' : 'searchCampaigns' : id ? 'runRecordByRuleId' : 'runRecordList');
            const t = await makeTransport(SITES.qianchuan, opts, ctx);
            try {
                const account = await (searching ? qianchuanWriteContext(t, opts) : qianchuanContext(t, opts));
                if (searching) await requireQianchuanToolsSdk(t, path);
                const idKey = searching ? type === 'ad' ? 'adId' : 'campaignId' : null;
                const rowsKey = searching ? type === 'ad' ? 'adList' : 'campaignList' : 'records';
                const list = await readList({ name: command, ...paging, rowKey: idKey ? row => row[idKey] : null,
                    readPage: async (page, pageSize) => {
                        let json;
                        if (searching) {
                            const body = { MarGoal: { all: 10, product: 1, live: 2 }[goal], CampaignType: 0, CampaignScene: -1,
                                keyword: opts.keyword ?? '', Page: page, PageSize: pageSize, ...(type === 'ad' ? { Status: [13] } : {}), aavid: account.aavid };
                            json = await readJson(t, SITES.qianchuan, buildPlanWrite(planWriteParts(account, path, body)), { what: command });
                        } else {
                            const query = { page, pageSize, ...(id ? { ruleId: id } : { startTime: `${start} 00:00:00`, endTime: `${end} 23:59:59`,
                                ...(type !== 'all' ? { objectType: type === 'ad' ? 3 : 2 } : {}), ...(opts.keyword ? { keyword: opts.keyword } : {}) }) };
                            json = await get(t, account, path, query);
                        }
                        const data = objectField(json, 'data', command), rows = rowsField(data, rowsKey, command);
                        for (const row of rows) {
                            if (!object(row)) throw mismatch(command, 'row is not an object');
                            // A record row carries at least one of the fields the page's record tables read; an empty object is not a record.
                            if (!searching && !RECORD_FIELDS.some((k) => Object.hasOwn(row, k))) throw mismatch(command, 'row carries none of the fields the page\'s record tables read');
                            if (idKey) answerId(row[idKey], idKey);
                        }
                        return { list: rows, total: totalField(objectField(data, 'pagination', command), 'totalNum', command) };
                    } });
                return { result: { site: 'qianchuan', command, filters: searching ? { type, goal, keyword: opts.keyword ?? '', status: type === 'ad' ? [13] : null }
                    : { id, start, end, type, keyword: opts.keyword ?? '' }, ...list, rowShape: 'unverified',
                    // The fields the page's own record tables read (B): the raw rows above stay as sent; a field that is absent or of another type is null here.
                    ...(searching ? {} : { stableRecordIdVerified: false, records: list.rows.map(projectRecord),
                        recordFields: 'ruleId, ruleName, runTime, objectType, objectName, conditions, actions, status (1 Success, 2 Failed, 3 NotRun), message — from the page\'s record tables, never seen non-empty' }) } };
            } finally { t.close(); }
        },
    };
}
