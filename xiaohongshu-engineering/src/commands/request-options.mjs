// The request options shared by `api` and `sign-check`, and turning them into one built request.

import fs from 'node:fs';
import { requireOption, positiveInt } from '../args.mjs';
import { cdpEndpoint } from '../cdp.mjs';
import { usageError } from '../errors.mjs';
import { buildRequest, parseHeaders, parseJsonOption } from '../request.mjs';
import { DEFAULT_SITE, getSite } from '../sites.mjs';
import { SIGN_PROFILES, profileForPath } from '../sign.mjs';

export const REQUEST_OPTIONS = {
    site: { type: 'string' },
    path: { type: 'string' },
    method: { type: 'string' },
    query: { type: 'string' },
    body: { type: 'string' },
    'body-file': { type: 'string' },
    'body-type': { type: 'string' },
    header: { type: 'list' },
    credentials: { type: 'string' },
    timeout: { type: 'string' },
    execute: { type: 'boolean' },
    app: { type: 'string' },
    'no-open': { type: 'boolean' },
    out: { type: 'string' },
};

export const REQUEST_HELP = `  --site <id>          ark (default: ark)
  --path <path|url>    path on the site's origin; "ad:/x" is short for /api/edith/ad/x (the 乘风 app),
                       "edith:/x" for /api/edith/x; or an absolute URL on the site's origin (required)
  --method <m>         GET (default without a body) | POST (default with a body) | PUT | DELETE | PATCH
  --query <json>       query fields as a JSON object, added to any query already in --path
  --body <json>        body as JSON; --body-file <file> reads it from a file instead
  --body-type <t>      json (default) | form (x-www-form-urlencoded) | raw
  --header "N: v"      extra request header; repeatable (the signing headers are set by the tool)
  --credentials <c>    same-origin (default) | include
  --app <id>           whose signing to use: ads-cf (乘风) | fulfillmentorderark (订单) | fulfillmentlogisticsark (仓库) | fulfillmentaftersaleark (售后) | app-merchant-ticket (投诉纠纷) | datacenterark (数据中心) |
                       itemark (商品) | systemark (首页) | activityark (营销活动) |
                       promotionark (优惠券/营销工具/优惠风险/营销数据) | ark-app-promotion (晒单有礼) |
                       ark (老版营销：满减/赠品/分期免息；短信管理) | ark-app-merchant (货款资金/国补结算) | biz-finance (保证金/结算账单) |
                       ark-app-circle (人群运营/运营计划) | ark-app-item (评价管理) | noteark (搜索运营) | themisark (店铺体检/举报/发货负反馈) |
                       ark-distribution (买手合作);
                       default: chosen from the path (docs/REVERSE-ENGINEERING.md §二).
                       promotion/groups is asked by two frontends (promotionark, ark), finance/accountforweb/* by two (ark-app-merchant,
                       biz-finance), crm/* by three (promotionark, ark-app-circle, ark): name the app.
  --timeout <ms>       per-request timeout (default 30000)
  --execute            send it; without this flag nothing is sent and no browser is touched
  --no-open            do not open a background tab when the site has none open
  --out <file>         write the JSON result to a file instead of stdout
`;

export function readRequestOptions(opts) {
    const site = getSite(opts.site ?? DEFAULT_SITE);
    const bodyType = opts['body-type'] ?? 'json';
    const query = parseJsonOption('query', opts.query) ?? {};
    let body = parseJsonOption('body', opts.body);
    if (opts['body-file'] !== undefined) {
        if (body !== undefined) throw usageError('give --body or --body-file, not both');
        let text;
        try {
            text = fs.readFileSync(opts['body-file'], 'utf8');
        } catch (err) {
            throw usageError(`cannot read --body-file ${opts['body-file']} (${err.code || err.message})`);
        }
        body = bodyType === 'json' ? parseJsonOption('body-file', text) : text;
    }
    const method = opts.method ?? (body === undefined ? 'GET' : 'POST');
    const request = buildRequest({
        site, path: requireOption(opts, 'path'), method, query, body, bodyType, headers: parseHeaders(opts.header),
    });
    const credentials = opts.credentials ?? 'same-origin';
    if (!['same-origin', 'include'].includes(credentials)) throw usageError('--credentials must be same-origin or include');
    let app = opts.app;
    let appGuessed = false;
    if (app !== undefined && !SIGN_PROFILES[app]) throw usageError(`unknown --app "${app}"`, `Known: ${Object.keys(SIGN_PROFILES).join(', ')}.`);
    if (app === undefined) ({ appId: app, guessed: appGuessed } = profileForPath(new URL(request.url).pathname));
    return { site, request, app, appGuessed, timeoutMs: positiveInt(opts, 'timeout', 30000), credentials };
}

/** Transport options every page command takes from its flags. */
export function transportOptions(opts, ctx) {
    return {
        endpoint: cdpEndpoint(ctx.env),
        openIfMissing: !opts['no-open'],
        note: ctx.note,
    };
}

/** The request as it will be sent (before signing), for previews. */
export function previewOf(request) {
    let body = request.body;
    if (body !== null && request.bodyType === 'json') {
        try { body = JSON.parse(body); } catch { /* keep text */ }
    }
    return { method: request.method, url: request.url, headers: Object.fromEntries(request.headers), bodyType: request.bodyType, body };
}
