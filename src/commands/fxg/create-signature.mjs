// The `request_extra` field of the 抖店 create-product request (POST /product/tproduct/addWithSchema). A helper, not a command:
// no options / help / run, so it is never registered.
//
// EVIDENCE GRADE B. What the 商品发布 page (/ffa/g/create) does before it posts a product, read in the local script store
// (ffa-goods, 2026-09-29; nothing of it has been seen on the wire): both submit paths of the publish store — `saveGoods` (check_status 1,
// 保存草稿) and `publishGoods` (check_status 2, 发布商品) — put a field `request_extra` into the request body, computed by a small routine:
//   50445.5912e03a.js, raw offset 25796 (`genSignatureNew`): `r={_signError:"1"};try{r={request_extra:A()}}catch(t){e=t}` — the body gets
//     `request_extra: A()`; if A() throws it gets `_signError: "1"` instead (that branch is not reproduced: this tool refuses instead).
//   50445.5912e03a.js, raw offset 26230 (`setSignatureConfig`): `this.goodsStore.updateShopId(),A.c(this.schemaForm.state.value)` — the routine
//     is configured from the shop id (`A.c("<shop id>")`, `updateShopId` at raw offset 35272) and from the form's value, whose `$global` member
//     is the `global` object of the getSchema answer (main.72e835e5.js, `resolveGlobal`, raw offset 276625).
//   50445.5912e03a.js, raw offset 10660 (module 93250, routine `P`): the routine itself. It hides the words it uses behind an index table
//     into the alphabet "plkghivbzqrstcuowxefyamdjnWPKUVRDIOBSTZFLGAMENCJYQHX=3647592081_$"; decoded they are: atob, btoa, $global,
//     edit_sign_info, p_id, p_key, and the default key name _msToken (atob of "X21zVG9rZW4="). What it computes:
//       key    = atob(reverse(edit_sign_info.p_key))            (default "_msToken" when the schema carries no edit_sign_info)
//       salt   = edit_sign_info.p_id                            (default "")
//       rounds = the LAST character of p_id that is a digit from 2 to 4, read from the end (default 2)
//       value  = btoa applied `rounds` times to (shopId + salt), then the character `rounds` inserted at index 5
//       request_extra = { [key]: value }
//     `p_id` and `p_key` come from the PLATFORM (the getSchema answer's `global.edit_sign_info`), so the key and the salt can change without a
//     new page build; the shop id is the logged-in shop (userInfo.shop_id || userInfo.id, main.72e835e5.js module 8930 `Cj`, raw offset 205445;
//     this tool reads the shop id from the identity endpoint, `IDENTITY_SOURCES.fxg`, which the identity plan found to carry the same shop
//     id — unverified for this use).
// The same page has the same idea for putting a product on sale (`batchLaunchProduct`, 50815.64301eb7.js raw offset 4619) with a different
// salt (derived from the product id); that is not this file's business.
//
// What this is, plainly: an integrity value the page attaches to the request from data that the client already holds (the shop id and what the
// platform's own schema answer told it). It carries no credential and no secret of the operator's: nothing here reads a cookie or a token. It is
// kept in its own file, with its own tests, so it can be reviewed — and removed — on its own. Without it (or with a value the platform does not
// accept) the create request is refused by the platform in the platform's own words; the tool never retries and never falls back.
//
// OFF BY DEFAULT. The commands that use this file (`fxg product-create`, `fxg product-edit`) build the page's request_extra only when the operator gives
// `--with-request-extra`. The default is the sibling write commands' stance (`fxg product-online` neither computes nor imitates the page's own token): the project's
// convention is that the page adds what the page's SDK signs, and this value is the page's BUSINESS code's, which the page SDK cannot add for us. Whether the tool
// should compute it at all, or only ever let the page do it (which needs the transport to call a page function), is the main agent's decision before a first real write
// (handoff D-1); the default is one line (`withRequestExtra` in readRequest / readEditRequest) once that is decided.
//
// Not verified: that the platform accepts this value (never seen on the wire); that userInfo.shop_id equals the shop id of the identity
// endpoint; what the platform does with a request whose signature is absent or wrong.

/** Raised when the schema's own signing information cannot be used. The command turns it into a blocker; nothing is sent. */
export class SignatureError extends Error {
    constructor(message) {
        super(message);
        this.name = 'SignatureError';
    }
}

/** The key the page uses when the schema carries no `edit_sign_info` (atob of "X21zVG9rZW4="). */
export const DEFAULT_KEY = '_msToken';
const DEFAULT_ROUNDS = 2;
const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

const isPlainObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

/** The page's own scan: from the END of p_id, the first character that is a digit from 2 to 4 (`!isNaN(Number(c)) && 2<=Number(c) && 4>=Number(c)`). */
function roundsOf(salt) {
    const chars = salt.split('');
    while (chars.length > 0) {
        const c = chars.pop();
        if (!Number.isNaN(Number(c)) && Number(c) >= 2 && Number(c) <= 4) return Number(c);
    }
    return DEFAULT_ROUNDS;
}

/**
 * The `request_extra` object for one create request.
 * @param {object} p
 * @param {string} p.shopId  the logged-in shop's id, digits (kept in memory: the value below can be decoded back to it, so it must never be printed)
 * @param {object|null} [p.global]  the `global` object of the getSchema answer (its `edit_sign_info` member is read); null / undefined: none
 * @returns {{ extra: Record<string, string>, key: string, rounds: number, degraded: boolean }}
 *   `extra` is what goes into the body; `degraded` is true when the schema carried no edit_sign_info (the page then signs the shop id alone).
 * @throws {SignatureError} the shop id is not digits, edit_sign_info is present but unusable, or a value cannot be encoded
 */
export function requestExtra({ shopId, global = null }) {
    if (typeof shopId !== 'string' || !/^\d{1,32}$/.test(shopId)) throw new SignatureError('the shop id is missing or is not a string of digits');
    const info = isPlainObject(global) ? global.edit_sign_info : undefined;
    let salt = '';
    let rounds = DEFAULT_ROUNDS;
    let key = DEFAULT_KEY;
    let degraded = true;
    if (info !== undefined && info !== null) {
        if (!isPlainObject(info)) throw new SignatureError('global.edit_sign_info is not an object');
        const pid = info.p_id;
        const pkey = info.p_key;
        if (pid !== undefined && pid !== null && pid !== '') {
            if (typeof pid !== 'string') throw new SignatureError('edit_sign_info.p_id is not text');
            salt = pid;
            rounds = roundsOf(salt);
        }
        if (typeof pkey !== 'string' || pkey === '') throw new SignatureError('edit_sign_info.p_key is missing or is not text');
        try {
            key = atob(pkey.split('').reverse().join(''));
        } catch {
            throw new SignatureError('edit_sign_info.p_key is not a reversed base64 text');
        }
        degraded = false;
    }
    if (key === '' || key.length > 64 || FORBIDDEN_KEYS.has(key) || !/^[\x21-\x7e]+$/.test(key)) {
        throw new SignatureError('the signature key the schema names is not usable (empty, too long, not printable ASCII, or a reserved name)');
    }
    let text = `${shopId}${salt}`;
    try {
        for (let i = 0; i < rounds; i += 1) text = btoa(text);
    } catch {
        throw new SignatureError('the shop id and salt cannot be base64-encoded (not Latin-1 text)');
    }
    const chars = text.split('');
    chars.splice(5, 0, String(rounds));
    return { extra: { [key]: chars.join('') }, key, rounds, degraded };
}

/**
 * The inverse, for tests and diagnostics: from a value back to what it encodes — `{ rounds, plain }` (plain = shopId + salt). Never used to send anything.
 * @param {string} value
 */
export function unsign(value) {
    const rounds = Number(value[5]);
    if (!Number.isInteger(rounds) || rounds < 1) throw new SignatureError('not a signature value: no round count at index 5');
    let plain = `${value.slice(0, 5)}${value.slice(6)}`;
    for (let i = 0; i < rounds; i += 1) plain = atob(plain);
    return { rounds, plain };
}
