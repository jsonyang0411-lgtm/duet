// `qianchuan audience-packages`: the account's 定向包 (saved audience packages).
//
// Same request the 定向包 page sends (captured 2026-09-28): GET /ad/api/creation/agw/targetPkg/getPkgList with
// NeedRelatedAdCount=true, page / pageSize (from 1) and campaignType=1, the page's only campaign type.
//
// Answer contract (seen live 2026-09-28, empty only): { data: { audiencePackageInfos: [], pagination: { page,
// pageSize, totalNum: "<n>", totalPage }, upperLimit: "<n>" }, status_code, message }. The account had no
// packages, so the row fields and paging past one page have not been seen: rows are returned as the platform
// sends them, and an empty result means "this account, campaignType 1, answered no packages".

import { readJson, readList, rowsField, objectField, totalField, LIST_HELP, LIST_OPTIONS, listOptions } from '../../read.mjs';
import { buildRequest } from '../../request.mjs';
import { SITES } from '../../sites.mjs';
import { makeTransport } from '../request-options.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';
import { ACCOUNT_HELP, ACCOUNT_OPTIONS, checkAccountOption, accountQuery, qianchuanContext } from './common.mjs';

export const options = { ...LIST_OPTIONS, ...ACCOUNT_OPTIONS, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' } };

export const help = `dy qianchuan audience-packages — the account's 定向包 (read only)

${ACCOUNT_HELP}${LIST_HELP}  --no-open            do not open a background tab when no 千川 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file

Only an empty list has been seen live: rows are the platform's own, their fields not yet known.
`;

/** One answer's packages and total, checked against the contract above. */
export function packagePage(json, what) {
    const data = objectField(json, 'data', what);
    return {
        list: rowsField(data, 'audiencePackageInfos', what),
        total: totalField(objectField(data, 'pagination', what), 'totalNum', what),
        upperLimit: data.upperLimit ?? null,
    };
}

export async function run(opts, ctx) {
    const site = SITES.qianchuan;
    const paging = listOptions(opts, { defaultPageSize: 10, maxPageSize: 100 });
    // A malformed --aavid is refused before any transport exists (qianchuanContext checks it again, but only afterwards).
    checkAccountOption(opts);
    const t = await makeTransport(site, opts, ctx);
    try {
        const account = await qianchuanContext(t, opts);
        let upperLimit = null;
        const list = await readList({
            name: '千川定向包', ...paging, firstPage: 1,
            readPage: async (page, pageSize) => {
                const what = `定向包 page ${page}`;
                const request = buildRequest({
                    site, path: '/ad/api/creation/agw/targetPkg/getPkgList',
                    query: { NeedRelatedAdCount: 'true', page: String(page), pageSize: String(pageSize), campaignType: '1', ...accountQuery(account) },
                });
                const answer = packagePage(await readJson(t, site, request, { what }), what);
                upperLimit = answer.upperLimit;
                return { list: answer.list, total: answer.total };
            },
        });
        return { result: { site: site.id, command: 'audience-packages', campaignType: 1, upperLimit, ...list } };
    } finally {
        t.close();
    }
}
