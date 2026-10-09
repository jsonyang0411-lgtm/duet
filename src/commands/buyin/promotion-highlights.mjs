// `buyin promotion-highlights`: SET the product highlight (商品亮点) of ONE promoted product — the 已推广商品 table's "商品亮点" cell and its 编辑商品亮点 modal: a selling-point TEXT of at most 100
// characters and a Douyin VIDEO LINK, both shown to creators in their 选品广场 / product detail page. Function BY-04.22. A content update that can be undone: the previous text and link
// are the restore. NOTHING IS UPLOADED (the video is a link to a video the operator has already published in the Douyin app).
// AVAILABILITY: implemented and previewable (a write is sent only with --execute); the execution path is verified
// OFFLINE against a fake platform that answers only in the shapes the page's code shows; real execution is NOT authorized and it has NEVER been run against the platform. Evidence
// grade B for the request (the page's own front-end code, bundle store, read offline 2026-09-30; its content type is the axios default for a string body, not confirmed on the wire);
// the read-back columns (`text_high_light`, `video_high_light` of the 已推广商品 table) were captured, both as an empty text on every row of 5 answers — a non-empty highlight was never seen.
//
// THE REQUEST (the 推广管理 chunk 1598_ba00bc86b5.js; every CITE line below is checked against the bundle store)
//   POST /api/promotion/productHighlights, application/x-www-form-urlencoded, body promotion_id=<id>&product_highlights=<text>&media_product_highlights=<link>
//   The modal submits ONE promotion (there is no batch form) with BOTH fields, each trimmed; the body is `qs.stringify` of that object (the page's axios helper `v_` stringifies a body that
//   is not JSON with `qs`, whose format is RFC 3986: every UTF-8 byte percent-encoded except A-Z a-z 0-9 - . _ ~ and the keys in the object's order). An axios POST of a string body carries
//   the content type application/x-www-form-urlencoded by default, which the page sets nowhere else for this call.
// CITE 1598_ba00bc86b5.js @200619 (0,h.k8)({promotion_id:b,product_highlights:null===(n=e.product_highlights)||void 0===n?void 0:n.trim(),media_product_highlights:null===(l=e.media_product_highlights)||void 0===l?void 0:l.trim()}).then(()=>{s.ZP.success("设置产品亮点成功！"),o(!1),null==y||y()}).finally(()=>w(!1)))},children:(0,n.jsxs)("div"
// CITE 481_ab448a41d8.js @89105 function G(e){return(0,h.v_)("".concat(f.pB2,"/api/promotion/productHighlights"),e).then(h.DB)}var V=((v={})[v.All=0]="All",v[v.NotSupport=2]="NotSupport",v[v.Free=1]="Free",v[v.Buy=3]="Buy",v[v.NotBuy=4]="NotBuy",v[v.NeedBuy=6]="NeedBuy",v
// CITE smallShop_14614dd942.js @3950240 d=(i=n,"application/json"===((null==(o=r)?void 0:null===(a=o.headers)||void 0===a?void 0:a["content-type"])||(null==o?void 0:null===(u=o.headers)||void 0===u?void 0:u["Content-Type"]))?JSON.stringify(i):(null==o?void 0:o.noStringify)?i:(0,c.stringify)(i)),f=(0,x.fE)(r),p=R.post(l,d,f).then(t=>{try{s
// CITE framework_24019a5306.js @195339 221216:function(t,r,n){"use strict";var e=n("310903"),o=n("617539"),i=n("777951");t.exports={formats:i,parse:o,stringify:e}},617539:function(t,r,n){"use strict";var e=n("847993"),o=Object.prototype.hasOwnProperty,i=Array.isArray,u={allowDots:!1,allowPrototypes
//   The modal opens with the row's current values (a row without a highlight opens with empty fields):
// CITE 1598_ba00bc86b5.js @199898 j.setFieldsValue({product_highlights:i.text,media_product_highlights:i.video});(0,v.b)("490").then(e=>{var i=(null==e?void 0:e.data["490"])&&(null==e?void 0:e.data["490"][0]);I(i.content),P(i.picture[0])})},[t]),(0,n.jsxs)(n.Fragment,{children:[(0,n.jsxs)(d.Z,
//
// WHAT THE PAGE CHECKS BEFORE IT SENDS (nothing else is enforced here; the platform has more, e.g. a sensitive-word check, and answers with its own words)
//   the text: at most 100 characters (a text area with limit and maxLength 100), shown "在达人侧的商品详情页中 / 选品广场":
// CITE 1598_ba00bc86b5.js @201482 c.Z.TextArea,{limit:100,maxLength:100,placeholder:"设置后，内容将展示在达人侧“选品广场”，商品详情页面。文字亮点可从该商品过往带货情况、商品材质、生产工艺、价格优势等方面进行介绍"})}),(0,n.jsxs)("div",{className:f.Z.highlight_title,children:[(0,n.jsx)("span",{className:f.Z.highlight_title_main,children:"视频亮点"}),(0,n.jsx)(
//   the video link: empty, or containing https://v.douyin.com/ ("先在抖音 App 发布短视频，再复制链接、粘贴在此处"); the submit is skipped for any other value:
// CITE 1598_ba00bc86b5.js @202397 rules:[{pattern:/https:\/\/v.douyin.com\//,message:"先在抖音 App 发布短视频，再复制链接、粘贴在此处"}],children:(0,n.jsx)(c.Z.TextArea,{style:{height:94},placeholder:"先在抖音 App 发布短视频，再复制链接、粘贴在此处"})})]})}),(0,n.jsxs)("div",{className:f.Z.highlight_preview,children:[(0,n.jsx)("div",{
//   The cell shows the video link when there is one, else the text, else "未设置"; every row offers the edit (no status is checked):
// CITE 4318_d53e11fdac.js @224149 es={title:"商品亮点",key:"product_highlight",lock:!1,width:120,render:(e,i)=>{var{text_high_light:o,video_high_light:t,eventHandler:l}=i;return t||o?(0,r.jsxs)(s.Z,{size:2,className:z.Z["column-space-item"],children:[(0,r.jsx)("img",{src:globalThis.xssNamespace.bu
//
// THE ANSWER: the page reads nothing from it (its success toast follows the call; a failure is the platform's own words). Success is `st` 0; a failure-looking part of `data` is an
// anomaly (the target is then unknown and the read-back decides).
// READ-BACK: the target's row in `buyin delivered-products` (the main table filtered by product id): `text_high_light` and `video_high_light` (absent or null read as ""), which
// must read the requested pair; status, cos_ratio, strategy_id and the close flags are watched. The platform may normalise what it stores (filter words, trim): a row that reads
// otherwise is reported as read, never as the request.
// RESTORE: the same command with the values it read before (the result's `restore` and `restoreAgreements` carry them as the JSON text this command takes). Not verified: the request
// itself (its content type in particular), the answer, what a stored highlight looks like, the platform's own limits and word checks.

import { usageError } from '../../errors.mjs';
import { parseIdList, readAgreement } from '../../write-command.mjs';
import {
    AGREEMENT_HELP, AGREEMENT_OPTIONS, OUTCOME_HELP, TRANSPORT_HELP, TRANSPORT_NOTE, TRANSPORT_OPTIONS, WRITE_HELP, WRITE_OPTIONS,
    highlightsRequest, restoreAgreements, runPromotionWrite, statusWords,
} from './promotion-write-common.mjs';

/** The page's own limits: the text at most 100 characters; the link empty or containing this. */
export const TEXT_LIMIT = 100;
export const LINK_PART = 'https://v.douyin.com/';

export const options = {
    id: { type: 'string' }, text: { type: 'string' }, video: { type: 'string' }, from: { type: 'string' }, ...AGREEMENT_OPTIONS, ...WRITE_OPTIONS, ...TRANSPORT_OPTIONS,
    'no-open': { type: 'boolean' }, out: { type: 'string' },
};

export const help = `dy buyin promotion-highlights — set the product highlight (text and video link) of ONE promoted product (WRITE: a preview unless --execute)

  --id <id>            ONE product id (digits), as "buyin delivered-products" prints it (productId): the page's modal edits one promotion at a time
  --text <text>        the highlight text, at most ${TEXT_LIMIT} characters (trimmed); --text "" clears it. Left out: the text stays as it reads now
  --video <link>       the video highlight: a link to a video already published in the Douyin app — empty (clears it) or containing ${LINK_PART}. Left out: it stays as it reads now
  --from <json>        optional: the highlight you approved as the current one, as the JSON text a preview prints ({"text": "…", "video": "…"}) — a product that no longer reads it is not written
${AGREEMENT_HELP.replace('"to": …, "from": …', '"to": "{\\"text\\": \\"…\\", \\"video\\": \\"…\\"}", "from": "<the same form, optional>"')}${WRITE_HELP}${TRANSPORT_HELP}  --no-open            do not open a background tab when no 百应 tab is open
  --out <file>         write the JSON result to a file (checked before anything is sent: a write is not sent when its result cannot be saved)

Platform function: 推广管理 › 已推广商品, the 商品亮点 cell and its 编辑商品亮点 modal — the page's save of the product highlight. What it sets is content shown to creators (在达人侧的商品详情页 /
选品广场): a selling-point text and a Douyin video link. NOTHING IS UPLOADED: the link is to a video that is already published.
What it does: reads the target row (one request), then — with --execute — reads it once more, sends ONE request, POST /api/promotion/productHighlights (form-encoded: promotion_id,
product_highlights, media_product_highlights — both fields always, as the modal sends them), and reads the row back: the requested state is that text_high_light and video_high_light
read the requested pair (absent or null read as ""). A product whose highlight already reads it needs no change. The platform has more rules than the page's two (a sensitive-word
check, say) and answers with its own words; it may also store the text differently from what was sent: a row that reads otherwise is reported as read.
The state is printed as JSON text: {"text": "…", "video": "…"} — what the row holds now and what it would hold; that text is also what --from and an agreement's "to" / "from" take.
A half this run does not set goes out exactly as the row reads it, so it has to satisfy the page's own rules already (a text of at most ${TEXT_LIMIT} characters, a link that is empty or contains
${LINK_PART}, neither with surrounding whitespace — the modal trims): a row that holds something else is blocked and nothing is sent — give --text and --video both to replace it.
Restore: the same command with the values it read before; the result carries \`restoreAgreements\` (one agreement) ready for --agreement <file>. A previous pair this command could not
write back (a text over the limit, a link the page would refuse, surrounding whitespace) has no agreement: the result lists it in restoreNotWritable, and \`restore\` still holds the old values.
Not verified: the request itself (its content type is the axios default for a string body, not seen on the wire), what the platform answers, what a stored highlight looks like, the
platform's own limits.

${TRANSPORT_NOTE}

${OUTCOME_HELP}`;

const pairText = (text, video) => JSON.stringify({ text, video });

/** A highlight value as this command takes it, checked against the page's own rules: a text of at most TEXT_LIMIT characters after trimming, no NUL, no lone surrogate. */
function textOf(v, where) {
    if (typeof v !== 'string') throw usageError(`${where}: the highlight text must be a text`);
    const t = v.trim();
    if (t.length > TEXT_LIMIT) throw usageError(`${where}: the highlight text is ${t.length} characters; the page's text area allows at most ${TEXT_LIMIT}`);
    if (t.includes('\u0000') || !t.isWellFormed()) throw usageError(`${where}: the highlight text holds a character that cannot be sent (NUL or half of a surrogate pair)`);
    return t;
}

/** The video link: empty, or containing the Douyin short-link prefix (the page's pattern; the submit is skipped for anything else). */
function linkOf(v, where) {
    if (typeof v !== 'string') throw usageError(`${where}: the video highlight must be a text`);
    const t = v.trim();
    if (t !== '' && !t.includes(LINK_PART)) throw usageError(`${where}: the video highlight must be empty or a Douyin link containing ${LINK_PART} (the page: 先在抖音 App 发布短视频，再复制链接、粘贴在此处)`);
    if (t.includes('\u0000') || !t.isWellFormed()) throw usageError(`${where}: the video highlight holds a character that cannot be sent (NUL or half of a surrogate pair)`);
    return t;
}

/** The JSON text of a pair ({"text": "…", "video": "…"}, exactly these two keys, both texts) as { text, video }. */
function pairOf(json, where) {
    let v;
    try {
        v = JSON.parse(json);
    } catch {
        throw usageError(`${where}: must be the JSON text {"text": "…", "video": "…"} (as a preview prints it)`);
    }
    if (v === null || typeof v !== 'object' || Array.isArray(v) || Object.keys(v).sort().join(',') !== 'text,video') {
        throw usageError(`${where}: must be a JSON object with exactly the keys "text" and "video"`);
    }
    return { text: textOf(v.text, `${where} (text)`), video: linkOf(v.video, `${where} (video)`) };
}

/** The target of a run: one product, and what it is to hold ({ text: null | text, video: null | link }: null keeps what the row reads), and the approved current pair when given. */
function readInput(opts) {
    if (opts.agreement !== undefined) {
        if (opts.id !== undefined || opts.text !== undefined || opts.video !== undefined || opts.from !== undefined) throw usageError('give --agreement, or --id with --text / --video (and --from), not both');
        const [x] = readAgreement(opts.agreement, { max: 1 });
        if (typeof x.to !== 'string') throw usageError(`target ${x.id}: "to" must be the JSON text {"text": "…", "video": "…"}`);
        const to = pairOf(x.to, `target ${x.id}: to`);
        return { id: x.id, to, from: x.from === null ? null : pairOf(String(x.from), `target ${x.id}: from`) };
    }
    if (opts.id === undefined) throw usageError('--id (one product id, as "buyin delivered-products" prints it) or --agreement is required');
    const [id] = parseIdList(opts.id, { name: 'id', max: 1 });
    if (opts.text === undefined && opts.video === undefined) throw usageError('--text and/or --video is required (what the highlight is to say)');
    return {
        id,
        to: { text: opts.text === undefined ? null : textOf(opts.text, '--text'), video: opts.video === undefined ? null : linkOf(opts.video, '--video') },
        from: opts.from === undefined ? null : pairOf(opts.from, '--from'),
    };
}

/** An error's words without the `[CODE] ` the error class puts in front of them. */
const plain = (err) => String(err?.message ?? err).replace(/^\[[A-Z_]+\] /, '');

/**
 * Why a value the row holds cannot be sent again as it is — the page's own rules for a submit (a text of at most TEXT_LIMIT characters, a link that is empty or holds the Douyin prefix,
 * nothing half-encoded) and the modal's trim (it sends both fields trimmed) — or null when it can. `kind` is 'text' or 'video'. A half this run does not set is carried forward exactly
 * as the row reads it, so it has to pass this; the messages name lengths and rules, never the content.
 */
function carryProblem(kind, value) {
    try {
        const clean = kind === 'text' ? textOf(value, `the row's stored ${kind}`) : linkOf(value, `the row's stored ${kind}`);
        return clean === value ? null : `the row's stored ${kind} has leading or trailing whitespace, which the page's modal trims before it sends`;
    } catch (err) {
        return plain(err);
    }
}

/** Why a previous pair (the JSON text a restore would write back) cannot be written by this command, or null: it must pass the page's rules and read back exactly. */
function restoreProblem(to) {
    let pair;
    try {
        pair = pairOf(to, 'the previous highlight');
    } catch (err) {
        return plain(err);
    }
    return pairText(pair.text, pair.video) === to ? null : 'the previous highlight has leading or trailing whitespace, which a write trims';
}

/** What a row holds now as a pair, or why it cannot be read as one. */
function nowOf(s) {
    const bad = [s.highlightKinds.text !== null ? `text_high_light is ${s.highlightKinds.text}` : null, s.highlightKinds.video !== null ? `video_high_light is ${s.highlightKinds.video}` : null].filter(Boolean);
    return bad.length ? { problem: bad.join(' and ') } : { text: s.textHighlight ?? '', video: s.videoHighlight ?? '' };
}

export async function run(opts, ctx) {
    const input = readInput(opts);
    const targets = [{ id: input.id, to: input.to, from: input.from === null ? null : pairText(input.from.text, input.from.video) }];
    return runPromotionWrite({
        command: 'promotion-highlights', endpointName: 'promotion/productHighlights', answerKey: 'promotion_id', answer: () => 'highlights',
        maxTargets: 1, restorable: true, targets,
        platformId: (s) => s.promotionId,
        evaluate(s) {
            const now = nowOf(s);
            if (now.problem) {
                return {
                    current: `(${now.problem})`, desired: `(the row's highlight cannot be read)`, noChange: false,
                    blocked: [`the row's highlight cannot be read (${now.problem}), so a change could be neither checked nor undone`],
                    previewDetail: `blocked — the row's highlight cannot be read (${now.problem}); nothing is sent for it (promotion ${s.promotionId}, ${statusWords(s.status)})`,
                };
            }
            const want = { text: input.to.text === null ? now.text : input.to.text, video: input.to.video === null ? now.video : input.to.video };
            const current = pairText(now.text, now.video);
            const desired = pairText(want.text, want.video);
            const noChange = current === desired;
            // A half this run does not set goes out exactly as the row reads it, so it has to satisfy the page's own rules: a stored text over the limit, a stored link the page would
            // refuse, or either with surrounding whitespace (the modal trims) is not sent on — only where a write would otherwise go out (a run that changes nothing needs no carry).
            const carried = noChange ? [] : [input.to.text === null ? carryProblem('text', now.text) : null, input.to.video === null ? carryProblem('video', now.video) : null].filter((x) => x !== null);
            if (carried.length > 0) {
                const why = `${carried.join('; ')}: the half this run does not set would be sent as it reads, so nothing is sent — give --text and --video both to replace it`;
                return {
                    current, desired, noChange: false, blocked: [why],
                    previewDetail: `blocked — ${why} (promotion ${s.promotionId}, ${statusWords(s.status)})`,
                };
            }
            return {
                current, desired, noChange, blocked: [],
                previewDetail: `promotion ${s.promotionId}, ${statusWords(s.status)}: highlight ${current} -> ${desired}${want.text === now.text ? ' (the text stays)' : ''}${want.video === now.video ? ' (the video link stays)' : ''}. It is shown to creators`,
                watched: { status: s.status, promotionId: s.promotionId, cosRatio: s.cosRatio, strategyId: s.strategyId, isNextDayClose: s.isNextDayClose, isOneDayClose: s.isOneDayClose },
            };
        },
        readValue: (s) => { const n = nowOf(s); return n.problem ? `(${n.problem})` : pairText(n.text, n.video); },
        watchFields: ['status', 'promotionId', 'cosRatio', 'strategyId', 'isNextDayClose', 'isOneDayClose'],
        request: (promotionIds, accepted) => {
            // what goes out is what the (re-read) row will hold: the requested part, the unspecified part as it reads now
            const wanted = JSON.parse(accepted[0].desired);
            return highlightsRequest(promotionIds[0], wanted.text, wanted.video);
        },
        extra: (_read, res) => {
            // a previous pair this command could not write back (a text over the limit, a link the page would refuse, surrounding whitespace) has no agreement: `restore` still holds it
            const usable = [];
            const notWritable = [];
            for (const r of res.restore) {
                const why = restoreProblem(r.to);
                if (why === null) usable.push(r); else notWritable.push({ targetId: r.targetId, reason: why });
            }
            return {
                shownToCreators: 'the highlight is shown to creators (在达人侧的商品详情页 / 选品广场)',
                ...(usable.length > 0 ? { restoreAgreements: restoreAgreements(usable) } : {}),
                ...(notWritable.length > 0 ? { restoreNotWritable: notWritable } : {}),
            };
        },
    }, opts, ctx);
}
