// The `request_extra` field of the 抖店 LAUNCH request (POST /product/tproduct/batchLaunchProduct). A helper, not a command: no options / help / run, so it is never registered.
// `fxg product-online --with-request-extra` is the only thing that uses it. MODULE-MAP FX-03.
//
// EVIDENCE GRADE B, and checked against the page's own routine (below). What the 商品管理 page does before it posts a launch, read in the local script store (ffa-goods, 2026-09-30;
// raw character offsets in async/50815.64301eb7.js):
//   - the wrapper (@4372, `h`): `h=function(t){var r={_signError:"1"};try{var n=(0,a.Cj)();s.c("".concat(n),t,"==gblt2bUF2X"),r={request_extra:(0,o._)({},s())}}catch(t){}return r}` and the launch call
//     (@4610) `(0,i.bE)("/product/tproduct/batchLaunchProduct",(0,o._)({product_ids:t},r,h(t)),{dataType:"formData"})` — the body gets `request_extra: { <key>: <value> }` (the form encoder writes it as
//     `request_extra[<key>]=<value>`), or `_signError: "1"` when the routine throws; `n` is the logged-in shop's id (`Cj`, main.72e835e5.js module 8930: `userInfo.shop_id || userInfo.id`) and `t` the
//     product ids of the launch.
//   - the routine itself (the same file, the expression assigned to `l`, @1067-3818; it hides its words behind an index table into the alphabet "plkghivbzqrstcuowxefyamdjnWPKUVRDIOBSTZFLGAMENCJYQHX=3647592081_$":
//     [21,12,15,7] is "atob", [7,12,15,21] is "btoa"). What it computes, from `s.c(shopId, productIds, "==gblt2bUF2X")` and then `s()`:
//       key    = atob(reverse("==gblt2bUF2X"))                                  ("_aToken")
//       salt   = reverse(the first 11 characters of the FIRST product id) + String(8 * Number(the rest of that id))
//       rounds = the LAST character of salt that is a digit from 2 to 4, read from the end (the routine keeps its previous value when there is none: 2 on a fresh page)
//       value  = btoa applied `rounds` times to (shopId + salt), then the character `rounds` inserted at index 5
//       request_extra = { [key]: value }
//     It is deterministic: nothing in it depends on the time, on a cookie or on a secret. The one thing it does not say is the value of `rounds` when the salt has no digit from 2 to 4 (0.07 % of
//     random 19-digit ids): the page then keeps whatever the previous call left — its state, not its input. This function uses 2, the page's initial value; for such an id the value may differ from what
//     a page that has launched something else before would send.
//   - the same idea, in the same alphabet, guards the product-create request (fx-create's create-signature.mjs, whose salt comes from the platform's form instead of from the product id).
// Checked: the routine's text was cut out of the public script and run in a Node vm with a stub `window` (atob / btoa); for a few thousand random shop ids and product-id lists, `launchRequestExtra`
// made the same object as the page's routine every time (a scratch check — the scripts are not in this repository; the fixed vectors in test/fxg-shelf-token.test.mjs were made by it).
//
// What this is, plainly: an integrity value the page attaches to a launch from data the client already holds (the shop id and the id of the product). It carries no credential and no secret of the
// operator's — but it DOES encode the shop id (base64, undone by `unsignLaunch`), so it is an identifier and must never be printed: the command's preview shows a placeholder instead of it, and
// nothing of it enters a result, a note or an error. It is kept in its own file, with its own tests, so it can be reviewed — and removed — on its own.
//
// OFF BY DEFAULT. `fxg product-online` neither computes nor imitates the page's client-side token unless the operator gives --with-request-extra: the project's convention is that the page adds what the
// page's SDK signs, and this value is the page's BUSINESS code's, which the page SDK cannot add for us. Whether the platform requires it for a launch is NOT known (the page sends `_signError` when it
// cannot make it, so a request without either may or may not be accepted); the first real launch shows. Whether this tool should compute it at all, or only ever let the page do it (which needs the
// transport to call a page function), is the main agent's decision (the same one fx-create's handoff calls D-1); with the flag off nothing here runs.
//
// Not verified: that the platform accepts this value (never seen on the wire — the E-05 capture shows what the page sends, and the value can then be compared in memory with what this function makes for
// the same shop and products); that the identity endpoint's shop id (`IDENTITY_SOURCES.fxg`, data.shopId) is the id the page's `Cj` reads (the identity plan found the shop-id fields equal across
// the sites, which is not the same as this use); what the platform does with a request whose token is absent or wrong.

/** Raised when the token cannot be made from what it was given. The command turns it into a blocker; nothing is sent. */
export class SignatureError extends Error {
    constructor(message) {
        super(message);
        this.name = 'SignatureError';
    }
}

const DIGITS = /^\d{1,32}$/;

/** The key of the field: atob of the page's reversed text (see the header), so that its provenance is in the code. */
export const LAUNCH_KEY = atob('==gblt2bUF2X'.split('').reverse().join(''));
const DEFAULT_ROUNDS = 2;

/** The page's own scan: from the END of the salt, the first character that is a digit from 2 to 4 (`!isNaN(Number(c)) && 2<=Number(c) && 4>=Number(c)`). */
function roundsOf(salt) {
    const chars = salt.split('');
    while (chars.length > 0) {
        const c = chars.pop();
        if (!Number.isNaN(Number(c)) && Number(c) >= 2 && Number(c) <= 4) return Number(c);
    }
    return DEFAULT_ROUNDS;
}

/** The salt of a launch: the first product id's first 11 characters reversed, then eight times the number the rest reads as (the page's `Number(rest)`: an empty rest is 0). */
export function launchSalt(firstProductId) {
    const head = firstProductId.slice(0, 11);
    const rest = firstProductId.slice(11);
    return `${head.split('').reverse().join('')}${8 * Number(rest)}`;
}

/**
 * The `request_extra` object for one launch request.
 * @param {object} p
 * @param {string} p.shopId      the logged-in shop's id, digits (kept in memory: the value below decodes back to it, so it must never be printed)
 * @param {string[]} p.productIds the products of the launch, as the request lists them (only the first one enters the value, as in the page)
 * @returns {{ extra: Record<string, string>, key: string, rounds: number }}  `extra` is what goes into the body
 * @throws {SignatureError} the shop id or a product id is not digits, there is no product, or a value cannot be encoded
 */
export function launchRequestExtra({ shopId, productIds }) {
    if (typeof shopId !== 'string' || !DIGITS.test(shopId)) throw new SignatureError('the shop id is missing or is not a string of digits');
    if (!Array.isArray(productIds) || productIds.length === 0) throw new SignatureError('there is no product to make the launch token for');
    for (const id of productIds) if (typeof id !== 'string' || !DIGITS.test(id)) throw new SignatureError('a product id is not a string of digits');
    const salt = launchSalt(productIds[0]);
    const rounds = roundsOf(salt);
    let text = `${shopId}${salt}`;
    try {
        for (let i = 0; i < rounds; i += 1) text = btoa(text);
    } catch {
        throw new SignatureError('the shop id and salt cannot be base64-encoded (not Latin-1 text)');
    }
    const chars = text.split('');
    chars.splice(5, 0, String(rounds));
    return { extra: { [LAUNCH_KEY]: chars.join('') }, key: LAUNCH_KEY, rounds };
}

/**
 * The inverse, for tests and diagnostics: from a value back to what it encodes — `{ rounds, plain }` (plain = shopId + salt). Never used to send anything.
 * @param {string} value
 */
export function unsignLaunch(value) {
    const rounds = Number(value[5]);
    if (!Number.isInteger(rounds) || rounds < 1) throw new SignatureError('not a launch token: no round count at index 5');
    let plain = `${value.slice(0, 5)}${value.slice(6)}`;
    for (let i = 0; i < rounds; i += 1) plain = atob(plain);
    return { rounds, plain };
}
