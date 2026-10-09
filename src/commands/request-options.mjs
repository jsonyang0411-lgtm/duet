// The request options shared by `api` and `sign-check`, and turning them into one built request.

import fs from 'node:fs';
import { requireOption, positiveInt } from '../args.mjs';
import { usageError } from '../errors.mjs';
import { buildRequest, parseHeaders, parseJsonOption } from '../request.mjs';
import { getSite } from '../sites.mjs';

// The transport a command uses (page or http) is chosen in transports.mjs; commands import it from here.
export { makeTransport, transportOptions } from '../transports.mjs';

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
    'no-open': { type: 'boolean' },
    'login-page': { type: 'boolean' },
    out: { type: 'string' },
};

export const REQUEST_HELP = `  --site <id>          qianchuan | compass | fxg | buyin | haohuo (required)
  --path <path|url>    path on the site's origin, or an absolute URL on an origin its page calls (required)
  --method <m>         GET (default without a body) | POST (default with a body) | PUT | DELETE | PATCH
  --query <json>       query fields as a JSON object, added to any query already in --path
  --body <json>        body as JSON; --body-file <file> reads it from a file instead
  --body-type <t>      json (default) | form (x-www-form-urlencoded) | raw
  --header "N: v"      extra request header; repeatable
  --credentials <c>    same-origin (default: cookies only to the tab's own origin, like fetch) | include
                       (also send cookies to another origin; that server must allow credentialed CORS)
  --timeout <ms>       per-request timeout (default 30000)
  --execute            send it; without this flag nothing is sent and no browser is touched
  --no-open            do not open a background tab when the site has none open
  --login-page         use a tab sitting on the site's login page (only for the public endpoints a login
                       page itself calls)
  --out <file>       write the JSON result to a file instead of stdout
`;

export function readRequestOptions(opts) {
    const site = getSite(requireOption(opts, 'site'));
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
    return { site, request, timeoutMs: positiveInt(opts, 'timeout', 30000), credentials };
}

/** The request as it will be sent, for previews. */
export function previewOf(request) {
    let body = request.body;
    if (body !== null && request.bodyType === 'json') {
        try { body = JSON.parse(body); } catch { /* keep text */ }
    }
    return { method: request.method, url: request.url, headers: Object.fromEntries(request.headers), bodyType: request.bodyType, body };
}
