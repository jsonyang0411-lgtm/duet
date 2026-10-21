// `fxg channel-goods-bind`: bind 达人 to a 渠道品 (channel product) of type 达人带货 / 专属达人带货 — the create flow's step 3 (绑定达人) and the 渠道商品管理 binding, as one write: add talents by UID, remove talents,
// or switch the channel product to 全部达人 (isSelfAll). A preview unless --execute. One channel product per run. The create command leaves the channel product UNBOUND; this is the step that says whose it is.
//
// AVAILABILITY, said plainly: registered and previewable once registered; the execution path is verified OFFLINE against a fake platform that answers only in the shapes the page's code reads; real execution is
// NOT authorized by anything here; never executed on the real platform — every request is grade B (built from the page's code, never seen on the wire; the CITE lines are in channel-goods-common.mjs).
//
// The reads (GETs; a preview makes only these): the channel product's row (list_channel_product: its channel_type and is_kol_exclusive), authors/detail (isSpecial, scope, channels, isCreated: which of the page's
// binding blocks applies and whether 全部达人 is refused), authors/bind (the talents bound now: the request carries the WHOLE list after the change), authors/byIds (the UIDs to add: the platform names the ones that fail
// its check, each with a reason the page shows when the operator hovers over the UID; a UID it says nothing about is a SCHEMA_MISMATCH), and, when the product has an
// exclusive plan in 联盟 (isSpecial), authors/special (a UID must be among its candidates, the only talents the page lets be chosen then).
// THE WRITE: POST authors/bind, once, never retried — the body of the page's block T { productID, channelID: String(channelId), channelType: 4, authorIDs: <every talent bound AFTER the change>, isSpecial:
// !!is_kol_exclusive, isSelfAll, addAuthorIDs, delAuthorIDs, is_new: !is_kol_exclusive }, or, for isSpecial, the page's block w { productID, channelID, channelType: 4, authorIDs: <the whole selection>, isSpecial:
// is_kol_exclusive, isSelfAll: false, is_new: false }. The answer: data.failed (the talents refused, with data.reasons and data.urls in the same order — the page's 「无法创建提示」: talents already bound to another channel product of the product or
// without an active commission plan; a preview cannot know them, only the write says): the page treats any as "the step is not done", and whether the
// platform applied the others is NOT known — those talents are FAILED, the rest are judged by the read-back (authors/bind again). Immediately before the send the bound list is read again: a list that changed
// since it was read (the request carries all of it, so a stale list would undo the change) is STATE_CONFLICT and nothing is sent.
//
// The page's own rules, applied before anything is sent: at most 200 UIDs added per run; a 专属达人带货 channel product takes exactly one talent, a new one only once the bound one is removed (the removals of the run are counted: a replacement is one run); a channel product whose scope reads 全部达人 (1 or 3, not 专属) is
// taken out of it only with --leave-all-creators (the page opens its radio on 全部达人 there and the operator switches it by hand);
// 全部达人 is refused for a 专属达人带货 channel product (the page has no such radio) and when scope is 2 with channels above 0 (「已设置全部达人生效的渠道商品，不可重复设置。」); 商家自卖 (channel_type 3) channel
// products bind shop accounts, not 达人, and are not handled here. A UID that is already bound is NO_CHANGE_NEEDED (its plan is named `already-bound:<uid>`: the request names every bound talent in authorIDs,
// which the base refuses for a target outside the batch); a UID to remove that is not bound is not found.
// The way back is the same write the other way round: the result's restoreAgreement (add and remove swapped) runs as --agreement. A 全部达人 switch has no restore: what the platform does to the existing bindings
// is not known. Not verified: every request, answer and read on the wire; what scope means; whether a partly refused request applied its valid part; the read-back of 全部达人 (read from scope 1 or 3, the values
// the page treats as 全部达人, and only a change from another scope is shown).
//
// The page's own code (CITE lines): the two authors/bind wrappers (the page's own request class), the bodies of block T and block w, the submit and its answer, how an added UID is held, the state that decides
// what the page offers (the exclusive one-talent rule, the 全部达人 radio's refusal), the read of the bound talents and of authors/detail, which block the page shows, the UID check and its answer, the constants:
// CITE 92020.51ccd339.js @150392 d=function(e){return(0,r._)(function(){return(0,i._)(this,function(n){return[2,(0,a.w)().get("/product/tproduct/authors/bind",e).then(o,o)]})})()},h=function(e){return(0,r._)(function(){return(0,i._)(
// CITE 92020.51ccd339.js @150687 m=function(e){return(0,r._)(function(){return(0,i._)(this,function(n){return[2,(0,a.w)().post("/product/tproduct/authors/bind",e).then(o,o)]})})()}},72071:function(e,n,t){t.d(n,{A:function(){return R}
// CITE 92020.51ccd339.js @161704 eh=(0,c.useMemo)(function(){return{productID:M,channelID:E,channelType:4,authorIDs:b.map(function(e){return e.authorID}),isSpecial:!!D,isSelfAll:Q,addAuthorIDs:Q?[]:null==en?void 0:en.map(function(e){return null==e?void 0:e.authorID}),delAuthorIDs:Q?[]:null==ei?void 0:ei.map(function(e){return null==e?void 0:e.authorID}),is_new:!D}},[M,E,b,D,Q,en,ei]);(0,c.useEffect)(function(){var n;null==(n=e.onChange)||n.call(e,eh)},[eh,e.onChange]),(0,c.useImperativeHandle)(n,function(){return{getParams:function(){return eh},su
// CITE 92020.51ccd339.js @157202 A=(0,c.useMemo)(function(){return{productID:null==F?void 0:F.productId,channelID:null==F?void 0:F.channelId,channelType:4,authorIDs:b.map(function(e){return e.authorID}),isSpecial:null==F?void 0:F.isDarenExclusive,isSelfAll:!1,is_new:!1}},[null==F?void 0:F.productId,null==F?void 0:F.channelId,null==F?void 0:F.isDarenExclusive,b]);return(0,c.useEffect)(functi
// CITE 92020.51ccd339.js @162222 submit:function(){return(0,r._)(function(){var e,n,t,r,i,l,o,c;return(0,a._)(this,function(a){switch(a.label){case 0:return a.trys.push([0,2,,3]),e=eh,[4,(0,s.qh)(e)];case 1:if(r=void 0===(t=(n=a.sent().data||{}).failed)?[]:t,i=n.reasons,l=n.urls,null==r?void 0:r.length)return o=Array.isArray(i)?i:[],c=Array.isArray(l)?l:[],r.forEach(function(e,n){e.reason=o[n],e.url=c[n]}),ed(r),[2,!1];return[2,!0];case 2:return a.sent(),[2,!1];case 3:return[2]}})})()}}})
// CITE 92020.51ccd339.js @164823 onClose:function(e){F(void 0),(null==e?void 0:e.length)&&(eu(e),y((0,j.A)((0,x._)(b).concat((0,x._)(e)),"authorID")))}})},children:"\u6DFB\u52A0\u8FBE\u4EBA"}),b.length>0&&es.showSearchUid&&(0,o.jsx)(
// CITE 92020.51ccd339.js @160484 es=(0,c.useMemo)(function(){return D?{isAddButtonDisabled:(null==b?void 0:b.length)>=1,showRadioGroup:!1,isSelfAllRadioDisabled:!1,showSearchUid:!1}:{isAddButtonDisabled:!1,showRadioGroup:!0,isSelfAllRadioDisabled:2===B&&W>0,showSearchUid:!0}},[C,b]),eu=function(e){var n=null==b?void 0:b.map(functio
// CITE 92020.51ccd339.js @160009 C=e.channelInfo,R=e.isBatchBinding,Z=C||{},W=Z.channels,D=Z.isDarenExclusive,M=Z.productId,E=Z.channelId,B=Z.scope,P=[1,3].includes(B),z=(0,l._)((0,c.useState)(!D&&P),2),Q=z[0],G=z[1],H=(0,l._)((0,c.useState)(""),2),L=H[0],J=H[1],Y=(0,l._)((0,c.useState)(!1),2),O=Y[0],X=Y[1],K=(0,l._)((0,c.useState)
// CITE 92020.51ccd339.js @162820 [4,(0,s.gL)({page:m.XB,pageSize:m.Nl,channelID:E,productID:M,channelType:4})];case 1:return(null==(n=t.sent().data)||null==(e=n.authors)?void 0:e.length)&&y(null==n?void 0:n.authors),_(!0),[3,3];case 2:return t.sent(),[3,3];case 3:return[2]}})})()},[]);var em=
// CITE 92020.51ccd339.js @171314 [4,(0,s.c)({channelID:p,productID:f,channelType:g})];case 2:n=t.sent().data,t.label=3;case 3:return d(Object.assign({},e
// CITE 92020.51ccd339.js @171860 3===g&&(0,o.jsx)(C,{ref:N,channelInfo:u,onChange:e.onChange}),4===g&&((null==u?void 0:u.isSpecial)&&!j?(0,o.jsx)(w,{ref:N,channelInfo:u,onChange:e.onChange}):(0
// CITE 92020.51ccd339.js @177835 (0,_.iu)({channelID:null==b?void 0:b.channelId,productID:null==b?void 0:b.productId,channelType:null==b?void 0:b.channelType,IDs:n.join(",")})];case 2:return c=
// CITE 92020.51ccd339.js @177993 c=(a=(null==(r=o.sent())?void 0:r.data)||{}).failed,s=a.legal,(u=Object.keys(c||{}).filter(function(e){return null==c?void 0:c[e]})).length?(d=t.map(function(e){return u.includes(e.value)?(0,l._)((0,i._)({},e),{onError:function(){return null==c?void 0:c[e.valu
// CITE 92020.51ccd339.js @179613 47930:function(e,n,t){t.d(n,{I1:function(){return r},Nl:function(){return o},XB:function(){return l},Zc:function(){return i},md:function(){return a}});var r=1128,i=13,l=1,a=20,o=-1},86877:function(e,n,t){t.d(n,{$:function(){return u}});var
// CITE 92020.51ccd339.js @151325 onOk:function(){n(t.map(function(e){return e.authorID}))},okText:"\u4E00\u952E\u79FB\u9664",children:[(0,o.jsx)(f.A,{mes
// CITE 92020.51ccd339.js @170776 y=e.blockStyle,j=e.isBatchBinding,k=e.channelDetail,N=(0,c.useRef)();return(0,c.useImperativeHandle)(n,function(){return{submit:fu
// CITE 82696.ce79c27d.js @22951 d=(null==(c=e.operations)||null==(o=c.find)||null==(r=o.call(c,function(n){return"edit"===n.key}))?void 0:r.status)==="enable";return(0,a.jsx)(nA,{name:null==e?void 0:e.name,channel_combined_name:null==e?void 0:e.channel_combined_name,img:null==e?void 0:e.img,channel_type:null==e?void 0:e.channel_type,channel_id:null==e?void 0:e.channel_id,kol_info:null==e?void 0:e.kol_info,is_kol_exclusive:null==e?void 0:e.is_kol_exclusive,has_mismatch_kol_channel_type:null==e?void 0:e.has_mismatch_kol_channel_type,migrateTips:null==e||null==(s=e.migrate_channel_info)?void 0:s.tips,editAuthor:d?function(){t((0,l._)((0,i._)({},e),{editType:4}))}:void 0})}},{title:"\u521B\u5EFA\u65F6\u95F4",dataIndex:"create_time",sorter:!0,sortDirections:["descend","ascend"],width:16

import { usageError } from '../../errors.mjs';
import { readJson } from '../../read.mjs';
import { SITES } from '../../sites.mjs';
import { sleep } from '../../cdp.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';
import {
    AGREEMENT_OPTIONS, WRITE_HELP, WRITE_OPTIONS, finishWrite, identityAdvice, makeWriteTransport, mapLimit, parseIdList,
} from '../../write-command.mjs';
import { parseWriteResponse, runWritePlan, sendWrite, writeAttempts } from '../../write-plan.mjs';
import { GOODS_QUERY, NOT_SENT_HELP, PAGE_ONLY_PARTS } from './product-shelf-common.mjs';
import {
    KOL_CHANNEL_TYPE, PATH, authorsBoundRequest, authorsByIdsRequest, authorsDetailRequest, authorsSpecialRequest, bindBody, bindBodySpecial, bindRequest, idText, parseAuthorsDetail,
    parseBoundAuthors, parseByIds, parseSpecialAuthors, readAgreementObject, readChannelRow, readPatiently, statusName, watchRefusal,
} from './channel-goods-common.mjs';

/** The page's limit of UIDs added in one go (the add modal's placeholder: 「…每次最多支持<k>个」 with k = 200 unless the caller says otherwise). */
export const MAX_UIDS = 200;
/** This tool's own ceiling on the isSpecial path: each UID there is looked up by a read of its own. */
export const MAX_SPECIAL_UIDS = 50;
const ROW_PARTS = { need: ['main_product_id', 'channel_id', 'channel_type', 'is_kol_exclusive', 'status'] };
const AGREEMENT_KEYS = ['productId', 'channelId', 'add', 'remove', 'allCreators', 'leaveAllCreators', 'note'];
const FLAGS_REPLACED = ['product-id', 'channel-id', 'uid', 'remove-uid', 'all-creators', 'leave-all-creators'];
export const BOUND = 'bound';
export const NOT_BOUND = 'not-bound';
export const ALL = 'all-creators';
export const KEPT = 'already-bound:';
/** The values of authors/detail's scope the page treats as 全部达人 (its radio starts on it for 1 and 3). */
const ALL_SCOPES = [1, 3];

export const options = {
    'product-id': { type: 'string' }, 'channel-id': { type: 'string' }, uid: { type: 'string' }, 'remove-uid': { type: 'string' }, 'all-creators': { type: 'boolean' }, 'leave-all-creators': { type: 'boolean' },
    ...AGREEMENT_OPTIONS, ...WRITE_OPTIONS, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' },
};

export const help = `dy fxg channel-goods-bind — bind 达人 to a 渠道品 (WRITE: a preview unless --execute)

  --product-id <id>    the MAIN product the channel product belongs to (digits)
  --channel-id <id>    the channel product (digits): a 达人带货 or 专属达人带货 one (商家自卖 binds shop accounts, which this command does not do)
  --uid <a,b,…>        the 达人 to ADD (their UIDs, digits), at most ${MAX_UIDS} a run (the page's own limit). A 专属达人带货 channel product takes exactly ONE talent: a new one only once the bound one is removed (in the same run: --uid <new> --remove-uid <old>)
  --remove-uid <a,b,…> the 达人 to REMOVE (UIDs of talents that are bound now)
  --all-creators       switch the channel product to 全部达人 (isSelfAll): any 达人 may sell it. Refused for 专属达人带货 and when the platform says another channel product already is (scope 2 with channels
                       above 0: 「已设置全部达人生效的渠道商品，不可重复设置。」); takes no UID
  --leave-all-creators say that a run with --uid / --remove-uid may take the channel product OUT of 全部达人: where authors/detail's scope reads 全部达人 (1 or 3, not 专属) the page opens its radio
                       on 全部达人 and the operator switches it by hand, and a list of UIDs is sent with isSelfAll false. Without this flag such a run is refused; with it the preview and the result say that
                       the channel product leaves 全部达人, and the way back is --all-creators (the swapped lists of \`restoreAgreement\` alone would not bring it back)
  --agreement <file>   the written agreement, JSON: { "productId": "…", "channelId": "…", "add": ["uid", …], "remove": ["uid", …], "allCreators": false, "leaveAllCreators": false, "note": "…" } — what a run's \`restoreAgreement\` is
                       (add and remove swapped, or allCreators after a run that left 全部达人); unknown or repeated keys, and ${FLAGS_REPLACED.map((f) => `--${f}`).join(', ')} next to it, are refused
${WRITE_HELP}  --no-open            do not open a background tab when no 抖店 tab is open
${TRANSPORT_HELP}                       (a write takes the page transport only: --transport http is a usage error)
  --out <file>         write the JSON result to a file (refused if it exists: it may hold the way back)

What it drives: the create page's step 3 — POST /product/tproduct/authors/bind, JSON (the page's block T for 达人带货 and 专属达人带货, block w when the product has an exclusive plan in 联盟 and the talents
must be chosen from its candidates). It reads first: the channel product's row (GET list_channel_product), authors/detail, the talents bound now (authors/bind), authors/byIds for the UIDs to add (the platform
names the UIDs that fail its check and says why: that UID is blocked with its words), and, on the 联盟 exclusive-plan path,
authors/special (every added UID must be one of its candidates; at most ${MAX_SPECIAL_UIDS} a run there). The request carries the WHOLE list of talents bound after the change: the list is read again right
before the send, and a list that changed since (it would be undone) is STATE_CONFLICT with nothing sent. It is sent ONCE and never retried; the talents are read back (authors/bind again, repeated after short
waits while nothing has changed yet). The platform's answer to the write lists the talents it refused (data.failed, with reasons — the page's 「无法创建提示」: already bound to another channel product of the
product, or no active commission plan; a preview cannot know those): those UIDs are FAILED with its words (a refused request may or may not have applied the others:
the read-back decides, each UID has its own outcome); a UID that is bound and was asked to be is VERIFIED_SUCCESS only when the list shows it. A UID that is already bound is NO_CHANGE_NEEDED (target
already-bound:<uid>); a UID to remove that is not bound is not found and is never sent. 全部达人 is read back from authors/detail's scope (1 and 3 are what the page treats as 全部达人; a scope that already read so
before the write shows nothing of this write).
The way back: the result's restoreAgreement (add and remove swapped) — write it to a file and run \`dy fxg channel-goods-bind --agreement <file> --execute\`; a 全部达人 switch has no restore (what the platform does
to the existing bindings is not known). ${NOT_SENT_HELP}Evidence, stated plainly: registered and previewable; the execution path is verified against a fake platform only; every request is grade B (built from
the page's code, never seen on the wire) and every answer of the five reads and the write was never captured: they are checked strictly and a missing or retyped part is SCHEMA_MISMATCH; real execution is not
authorized and this command has never run against the platform.
`;

// -------------------------------------------------------------------------------------------------------------------------
// What was asked

/** A list of UIDs from a flag (text) or an agreement (a list of texts or numbers): digit texts, no repeat, at most MAX_UIDS; a usage error otherwise. */
function uidList(value, label) {
    if (value === undefined || value === null) return [];
    let text = value;
    if (Array.isArray(value)) {
        if (value.length === 0) return [];
        text = value.map((v, i) => {
            const one = typeof v === 'number' && Number.isSafeInteger(v) ? String(v) : v;
            if (typeof one !== 'string' || one.includes(',')) throw usageError(`${label}[${i}] must be one UID (digits, as a string)`);
            return one;
        }).join(',');
    }
    return parseIdList(text, { name: label.replace(/^--/, ''), max: MAX_UIDS });
}

/** Every usage error of a run, before the transport exists. */
export function readBindRequest(opts) {
    const fromFile = opts.agreement !== undefined;
    let src;
    if (fromFile) {
        const flagged = FLAGS_REPLACED.filter((k) => opts[k] !== undefined);
        if (flagged.length) throw usageError(`give --agreement or ${flagged.map((k) => `--${k}`).join(', ')}, not both: the agreement carries what those flags say`);
        src = readAgreementObject(opts.agreement, AGREEMENT_KEYS);
    } else {
        src = { productId: opts['product-id'], channelId: opts['channel-id'], add: opts.uid, remove: opts['remove-uid'], allCreators: opts['all-creators'] === true, leaveAllCreators: opts['leave-all-creators'] === true };
    }
    const label = (flag, key) => (fromFile ? `agreement "${key}"` : `--${flag}`);
    const one = (value, flag, key) => {
        const text = typeof value === 'number' && Number.isSafeInteger(value) ? String(value) : value;
        if (typeof text !== 'string' || text === '') throw usageError(`${label(flag, key)} is required (digits)`);
        if (text.includes(',')) throw usageError(`${label(flag, key)} names several ids: this command binds ONE channel product per run`);
        return parseIdList(text, { name: fromFile ? key : flag, max: 1 })[0];
    };
    const productId = one(src.productId, 'product-id', 'productId');
    const channelId = one(src.channelId, 'channel-id', 'channelId');
    if (src.allCreators !== undefined && typeof src.allCreators !== 'boolean') throw usageError('agreement "allCreators" must be true or false');
    const allCreators = src.allCreators === true;
    if (src.leaveAllCreators !== undefined && typeof src.leaveAllCreators !== 'boolean') throw usageError('agreement "leaveAllCreators" must be true or false');
    const leaveAllCreators = src.leaveAllCreators === true;
    if (leaveAllCreators && allCreators) throw usageError('--leave-all-creators and --all-creators contradict each other: the first takes the channel product out of 全部达人, the second puts it there');
    const add = uidList(src.add, fromFile ? 'agreement "add"' : '--uid');
    const remove = uidList(src.remove, fromFile ? 'agreement "remove"' : '--remove-uid');
    if (allCreators && (add.length > 0 || remove.length > 0)) throw usageError('全部达人 (--all-creators) takes no UID: the page sends empty add / del lists with isSelfAll, so a list given with it would be dropped');
    if (!allCreators && add.length === 0 && remove.length === 0) throw usageError('nothing to do: give --uid and / or --remove-uid, or --all-creators');
    const both = add.filter((u) => remove.includes(u));
    if (both.length > 0) throw usageError(`the same UID is to be added and removed (${both.slice(0, 3).join(', ')}${both.length > 3 ? ', …' : ''})`);
    return { productId, channelId, add, remove, allCreators, leaveAllCreators, note: fromFile && typeof src.note === 'string' ? src.note : null, fromAgreement: fromFile };
}

// -------------------------------------------------------------------------------------------------------------------------
// What the page's binding step would do, and what stops it

/** The UIDs of the request sorted by what is bound now. */
export function splitTargets(req, bound) {
    const have = new Set(bound.map((a) => a.id));
    return {
        alreadyBound: req.add.filter((u) => have.has(u)), toAdd: req.add.filter((u) => !have.has(u)),
        toRemove: req.remove.filter((u) => have.has(u)), notBound: req.remove.filter((u) => !have.has(u)),
    };
}

/** Why 全部达人 cannot be set (the page's own refusals; a list of reasons, empty when none). */
export function allCreatorsProblems({ exclusive, detail }) {
    const problems = [];
    if (exclusive) problems.push('the page offers no 全部达人 for a 专属达人带货 channel product (its radio is absent: such a channel product takes exactly one talent)');
    if (detail.isSpecial) problems.push('the product has an exclusive plan in 联盟 (authors/detail isSpecial), so the page\'s binding step is its block w, which lets only the 专属达人 candidates be chosen and has no 全部达人 (only the batch binding page does)');
    if (detail.scope === null || detail.channels === null) problems.push('the platform did not say scope and channels (authors/detail), which the page reads to refuse 全部达人 where it is already set: it cannot be checked, so nothing is sent');
    else if (detail.scope === 2 && detail.channels > 0) problems.push('the page refuses 全部达人 here (scope 2 with channels above 0): 「已设置全部达人生效的渠道商品，不可重复设置。」');
    return problems;
}

/** Why each UID to add is stopped: the platform's refusal, the exclusive rules, the 联盟 candidates (Map uid → reasons; a UID that is not in it is not stopped). */
export function addProblems({ toAdd, authors, exclusive, remaining, special, candidates }) {
    const problems = new Map();
    const add = (uid, why) => problems.set(uid, [...(problems.get(uid) ?? []), why]);
    for (const uid of toAdd) if (authors.reasons.has(uid)) add(uid, `the platform refuses this UID (authors/byIds): ${authors.reasons.get(uid).slice(0, 300)}`);
    if (exclusive) {
        if (toAdd.length > 1) for (const uid of toAdd) add(uid, 'a 专属达人带货 channel product takes exactly one 达人 (the page: 「最多支持1个」), and this run adds several');
        else if (toAdd.length === 1 && remaining.length >= 1) add(toAdd[0], 'a 专属达人带货 channel product already has its one 达人 bound (the page disables 添加达人 then); remove it in the same run to replace it');
    }
    if (special) {
        if (toAdd.length > MAX_SPECIAL_UIDS) for (const uid of toAdd) add(uid, `on this path every UID is looked up by a read of its own: at most ${MAX_SPECIAL_UIDS} a run`);
        else for (const [uid, found] of candidates) if (!found) add(uid, 'the product has an exclusive plan in 联盟, so the page lets only the 专属达人 candidates be chosen, and this UID is not one of them');
    }
    return problems;
}

const sameSet = (a, b) => a.length === b.length && a.every((x) => b.includes(x));
const STALE_LIST = 'the list of talents bound to this channel product changed after it was read; the request carries the whole list, so a stale one would undo that change. Nothing was sent; run the preview again.';
const memo = (fn) => { let p; return () => { p ??= fn(); return p; }; };
const scopeText = (d) => `scope ${d.scope ?? '?'}, channels ${d.channels ?? '?'}`;

/**
 * The plans of a run, the body of its request for the plans the base accepts, and what the preview shows of the choices. `read` holds the re-reads made right before the send (`bound()`, `detail()`).
 * A UID that is bound already is a plan that needs no change and is named `already-bound:<uid>`: the request names every bound talent, which a target outside the batch may not be named by.
 */
export function planBind({ req, row, detail, bound, authors, candidates, read }) {
    const exclusive = row.kolExclusive === true;
    const special = detail.isSpecial;
    const boundIds = bound.map((a) => a.id);
    const boundOf = new Map(bound.map((a) => [a.id, a]));
    const facts = {
        path: req.allCreators ? 'all creators (the page\'s 全部达人: isSelfAll true)' : special ? 'chosen from the 专属达人 candidates (the page\'s block w: the product has an exclusive plan in 联盟)' : 'custom talents (the page\'s block T)',
        detail, exclusive, boundBefore: boundIds.length, leavesAllCreators: false,
    };
    if (req.allCreators) {
        const problems = allCreatorsProblems({ exclusive, detail });
        const plan = {
            id: req.channelId, kind: 'all', current: scopeText(detail), desired: ALL, approvedCurrent: scopeText(detail), idInRequest: true, ...(problems.length ? { blocked: problems } : {}),
            // the request names the talents bound when it was read (authorIDs): a list that changed since is a conflict as it is for a list of UIDs, and so is a scope that moved
            conflictCheck: async () => {
                const again = await read.detail();
                if (!sameSet((await read.bound()).map((a) => a.id), boundIds)) return { value: 'changed', conflictDetail: STALE_LIST };
                return scopeText(again);
            },
        };
        const bodyFor = () => bindBody({ productId: row.mainProductIdRaw, channelId: req.channelId, authorIds: bound.map((a) => a.raw), exclusive, isSelfAll: true, added: [], removed: [] });
        return { plans: [plan], bodyFor, facts };
    }
    const { alreadyBound, toAdd, toRemove, notBound } = splitTargets(req, bound);
    Object.assign(facts, { alreadyBound, notBound });
    const blockers = addProblems({ toAdd, authors, exclusive, remaining: boundIds.filter((u) => !toRemove.includes(u)), special, candidates });
    // where the page opens its radio on 全部达人 (scope 1 or 3, not 专属; the 联盟 block w has no such radio) a list of UIDs is sent with isSelfAll false: that takes the channel product OUT of 全部达人, which the
    // operator must say (--leave-all-creators) and which the result says again
    const leavesAll = !special && !exclusive && ALL_SCOPES.includes(detail.scope);
    facts.leavesAllCreators = leavesAll;
    const leaveBlock = leavesAll && !req.leaveAllCreators ? [`the channel product reads 全部达人 (authors/detail scope ${detail.scope}): the page opens its radio on 全部达人 there and the operator switches it by hand, and a list of UIDs is sent with isSelfAll false, which takes it out of 全部达人 for that list. Pass --leave-all-creators to say you mean that (the way back to 全部达人 is --all-creators)`] : [];
    // replacing the one talent of a 专属 channel product is one change: when the addition is refused the removal is not sent alone (it would leave the channel product without its talent)
    const replaceRefused = exclusive && toAdd.length === 1 && toRemove.length > 0 && blockers.has(toAdd[0]);
    // the request carries the whole list: one that changed since it was read would be undone by it
    const own = (uid) => async () => {
        const again = await read.bound();
        if (!sameSet(again.map((a) => a.id), boundIds)) {
            return { value: 'changed', conflictDetail: STALE_LIST };
        }
        // whether this list takes the channel product out of 全部达人 was decided from the first authors/detail: a scope that moved since then is a conflict too, as it is for a 全部达人 request
        if (!special && !exclusive) {
            const now = await read.detail();
            if (ALL_SCOPES.includes(now?.scope) !== leavesAll) {
                return { value: 'changed', conflictDetail: `the channel product's scope moved between the first read and the send (authors/detail scope ${detail.scope} then, ${now?.scope} now), which decides whether this list takes it out of 全部达人; nothing was sent` };
            }
        }
        return again.some((a) => a.id === uid) ? BOUND : NOT_BOUND;
    };
    const plans = [
        ...toAdd.map((uid) => {
            const why = [...(blockers.get(uid) ?? []), ...leaveBlock];
            return { id: uid, kind: 'add', current: NOT_BOUND, desired: BOUND, approvedCurrent: NOT_BOUND, idInRequest: true, ...(why.length ? { blocked: why } : {}), conflictCheck: own(uid) };
        }),
        ...toRemove.map((uid) => {
            const why = [...(replaceRefused ? ['the talent that was to replace this one is refused (see its own item), and a 专属达人带货 channel product must not be left without its talent: the removal is not sent alone'] : []), ...leaveBlock];
            return { id: uid, kind: 'remove', current: BOUND, desired: NOT_BOUND, approvedCurrent: BOUND, idInRequest: !special, conflictCheck: own(uid), ...(why.length ? { blocked: why } : {}) };
        }),
        ...alreadyBound.map((uid) => ({ id: `${KEPT}${uid}`, current: BOUND, desired: BOUND, noChange: true })),
        ...notBound.map((uid) => ({ id: uid, current: NOT_BOUND, desired: NOT_BOUND, located: false, previewDetail: 'this UID is not bound to this channel product, so there is nothing to remove; nothing is sent for it' })),
    ];
    const authorOf = (uid) => authors.accepted.get(uid).raw;
    const bodyFor = (accepted) => {
        const adds = accepted.filter((p) => p.kind === 'add').map((p) => p.id);
        const dels = accepted.filter((p) => p.kind === 'remove').map((p) => p.id);
        const after = [...bound.filter((a) => !dels.includes(a.id)).map((a) => a.raw), ...adds.map(authorOf)];
        if (special) return bindBodySpecial({ productId: row.mainProductIdRaw, channelId: req.channelId, authorIds: after, exclusive: row.kolExclusive });
        return bindBody({ productId: row.mainProductIdRaw, channelId: req.channelId, authorIds: after, exclusive, isSelfAll: false, added: adds.map(authorOf), removed: dels.map((u) => boundOf.get(u).raw) });
    };
    return { plans, bodyFor, facts };
}

// -------------------------------------------------------------------------------------------------------------------------
// The answer, and the run

/**
 * The answer of authors/bind as the base attributes it: data.failed lists the talents the platform refused (the page reads data.failed, data.reasons and data.urls, parallel lists). A talent it names
 * is FAILED with its reason; every other target is accepted, not confirmed — the read-back decides. A failed entry without an id the answer cannot be tied to makes every target INDETERMINATE.
 */
function makeParse(refused) {
    return function parseBindAnswer(data, { expectedIds, idKind, endpointName, contract, knownNotices }) {
        const anomalies = [];
        let failed = [];
        if (data?.failed !== undefined && data.failed !== null) {
            if (Array.isArray(data.failed)) failed = data.failed;
            else anomalies.push('data.failed is present but is not a list');
        }
        const reasons = Array.isArray(data?.reasons) ? data.reasons : [];
        const urls = Array.isArray(data?.urls) ? data.urls : [];
        const idOf = (a) => (a !== null && typeof a === 'object' ? a.authorID : undefined);
        // (the key is the run's idKind: a UID run names talents, a 全部达人 run has no talent among its targets, so a talent the answer names there is a stranger and the answer is not trusted)
        const errorDetails = failed.map((a, i) => ({ [idKind]: idOf(a), msg: typeof reasons[i] === 'string' ? reasons[i] : undefined }));
        failed.forEach((a, i) => refused.push({ uid: idText(idOf(a)), reason: typeof reasons[i] === 'string' ? reasons[i] : null, url: typeof urls[i] === 'string' ? urls[i] : null }));
        const parsed = parseWriteResponse({ errorCount: failed.length, errorDetails }, { expectedIds, idKind, endpointName, contract, knownNotices });
        parsed.anomalies.push(...anomalies);
        parsed.trustworthy = parsed.anomalies.length === 0 && !parsed.hasUnattributedError;
        return parsed;
    };
}

/** The plans of a request whose channel product cannot be bound here: every target is not found, or blocked with the reason. */
function stoppedPlans(req, { located, reason }) {
    const base = (id, desired) => (located ? { id, current: '(not bindable here)', desired, blocked: [reason] } : { id, current: '(not found)', desired, located: false, previewDetail: reason });
    return req.allCreators ? [base(req.channelId, ALL)] : [...req.add.map((u) => base(u, BOUND)), ...req.remove.map((u) => base(u, NOT_BOUND))];
}

export async function run(opts, ctx) {
    const site = SITES.fxg;
    const req = readBindRequest(opts); // every usage error is raised here, before the transport exists
    const t = await makeWriteTransport(site, opts, ctx);
    try {
        identityAdvice(opts, ctx, t);
        const row = await readChannelRow(t, site, { productId: req.productId, channelId: req.channelId }, ROW_PARTS);
        const refused = []; // the talents the answer refused (filled by the parse)
        const readState = { bound: async () => [], detail: async () => null };
        let plans;
        let bodyFor = () => null;
        let facts = {};
        let detailBefore = null;
        if (row === null) {
            plans = stoppedPlans(req, { located: false, reason: 'no channel product with this id under this main product (a complete answer of the list does not hold it); nothing is sent for it' });
        } else if (row.channelType !== KOL_CHANNEL_TYPE) {
            plans = stoppedPlans(req, {
                located: true,
                reason: `this is a channel product of type ${row.channelType}${row.channelType === 3 ? ' (商家自卖)' : ''}: it binds the shop's own accounts, not 达人, which the page does in another block (this command binds 达人 to type ${KOL_CHANNEL_TYPE})`,
            });
        } else {
            const ids = { productId: req.productId, channelId: req.channelId, channelType: KOL_CHANNEL_TYPE };
            const detailWhat = `达人绑定详情 ${req.channelId}`;
            const boundWhat = `已绑定达人 ${req.channelId}`;
            const readDetail = async () => parseAuthorsDetail(await readJson(t, site, authorsDetailRequest(site, ids), { what: detailWhat }), detailWhat);
            const readBound = async () => parseBoundAuthors(await readJson(t, site, authorsBoundRequest(site, ids), { what: boundWhat }), boundWhat);
            const detail = await readDetail();
            const bound = await readBound();
            detailBefore = detail;
            readState.bound = memo(readBound);
            readState.detail = memo(readDetail);
            let authors = { reasons: new Map(), accepted: new Map() };
            let candidates = [];
            if (!req.allCreators) {
                const { toAdd } = splitTargets(req, bound);
                const byIdsWhat = `达人UID校验 ${req.channelId}`;
                if (toAdd.length > 0) authors = parseByIds(await readJson(t, site, authorsByIdsRequest(site, ids, toAdd), { what: byIdsWhat }), toAdd, byIdsWhat);
                if (detail.isSpecial && toAdd.length <= MAX_SPECIAL_UIDS) {
                    candidates = await mapLimit(toAdd.filter((u) => authors.accepted.has(u)), async (uid) => {
                        const what = `专属达人候选 ${uid}`;
                        return [uid, parseSpecialAuthors(await readJson(t, site, authorsSpecialRequest(site, ids, uid), { what }), what).some((a) => a.id === uid)];
                    });
                }
            }
            ({ plans, bodyFor, facts } = planBind({ req, row, detail, bound, authors, candidates, read: readState }));
            // The 渠道商品管理 page offers 编辑达人 only where the row's own `edit` operation is enabled. The create page's binding step (which this command also serves, right after a create, while the channel
            // product is in review) does not look at it, so it is told here and not enforced: the platform's own answer to the write decides.
            if (facts.leavesAllCreators && req.leaveAllCreators) {
                facts.warnings = [`this run takes the channel product OUT of 全部达人 (authors/detail scope ${detail.scope}): the request is sent with isSelfAll false and the list after the change; the way back is --all-creators (the swapped lists of restoreAgreement alone do not bring 全部达人 back)`];
                for (const line of facts.warnings) ctx.note?.(`warning: ${line}`);
            }
            const edit = row.operations === null ? undefined : row.operations.find((o) => o.key === 'edit');
            facts.editOperation = row.operations === null ? null : edit === undefined ? { present: false } : { status: edit.status, reason: edit.reason };
            if (row.operations !== null && edit?.status !== 'enable') {
                const line = `the platform's operation list for this channel product ${edit === undefined ? 'has no "edit" operation' : `marks "edit" as ${edit.status ?? 'not enabled'}${edit.reason.trim() !== '' ? ` (${edit.reason.trim().slice(0, 200)})` : ''}`}: the 渠道商品管理 page would not offer 编辑达人 for it; the create page's binding step does not ask, so this is a warning and the write is not stopped by it (the platform may still refuse)`;
                facts.warnings = [...(facts.warnings ?? []), line];
                ctx.note?.(`warning: ${line}`);
            }
        }
        const sending = watchRefusal((accepted) => sendWrite(t, site, bindRequest(site, bodyFor(accepted))));
        const pause = ctx.sleep ?? sleep;
        const run = await runWritePlan({
            execute: opts.execute, plans, idKind: req.allCreators ? 'channel_id' : 'author_id', endpointName: PATH.bind, attempts: () => writeAttempts(t), maxTargets: 2 * MAX_UIDS, restorable: !req.allCreators,
            parse: makeParse(refused),
            describeRequest: (accepted) => ({ method: 'POST', path: PATH.bind, query: GOODS_QUERY, body: bodyFor(accepted) }),
            send: sending.send,
            verify: async (asked) => {
                const ids = { productId: req.productId, channelId: req.channelId, channelType: KOL_CHANNEL_TYPE };
                if (req.allCreators) {
                    const readDetail = async () => parseAuthorsDetail(await readJson(t, site, authorsDetailRequest(site, ids), { what: `达人绑定详情 ${req.channelId}` }), `达人绑定详情 ${req.channelId}`);
                    const was = ALL_SCOPES.includes(detailBefore.scope);
                    const { result } = await readPatiently(readDetail, (d) => sending.flag.refused || was || ALL_SCOPES.includes(d.scope), { pause });
                    const is = ALL_SCOPES.includes(result.scope);
                    facts.scopeAfter = result.scope;
                    const value = is && !was ? ALL : is ? `(scope ${result.scope}: it already read 全部达人 before the write, so this read does not show the write)` : `(scope ${result.scope}: not 全部达人)`;
                    return new Map(asked.map((p) => [p.id, value]));
                }
                const readBound = async () => parseBoundAuthors(await readJson(t, site, authorsBoundRequest(site, ids), { what: `已绑定达人 ${req.channelId}` }), `已绑定达人 ${req.channelId}`);
                // a talent that data.failed named is FAILED whatever the list shows, so it is no reason to wait
                const named = new Set(refused.map((f) => f.uid));
                const settled = (list) => sending.flag.refused || asked.every((p) => named.has(p.id) || list.some((a) => a.id === p.id) === (p.kind === 'add'));
                const { result } = await readPatiently(readBound, settled, { pause });
                facts.boundAfter = result.length;
                return new Map(asked.map((p) => [p.id, result.some((a) => a.id === p.id) ? BOUND : NOT_BOUND]));
            },
        });
        // the way back as the agreement this command reads (add and remove swapped), for the talents that may have changed
        let restoreAgreement = { productId: req.productId, channelId: req.channelId, add: [], remove: [] };
        for (const { targetId, to } of run.restore) {
            if (to === NOT_BOUND) restoreAgreement.remove.push(targetId);
            else if (to === BOUND) restoreAgreement.add.push(targetId);
        }
        const hasRestore = restoreAgreement.add.length + restoreAgreement.remove.length > 0;
        // a run that took the channel product out of 全部达人 is put back by --all-creators; its swapped lists alone would not
        const leftAll = facts.leavesAllCreators === true && req.leaveAllCreators && !req.allCreators;
        if (leftAll && hasRestore) restoreAgreement = { productId: req.productId, channelId: req.channelId, allCreators: true };
        const sendable = plans.filter((p) => p.blocked === undefined && p.located !== false && p.noChange !== true);
        return finishWrite({
            site, command: 'channel-goods-bind', execute: opts.execute, run, ctx,
            extra: {
                channelGoods: {
                    channel: row === null ? null : { productId: req.productId, channelId: req.channelId, channelType: row.channelType, kolExclusive: row.kolExclusive, status: row.status, statusName: statusName(row.status) },
                    ...facts,
                    failedTalents: refused,
                    ...(leftAll && hasRestore ? { restoreCommand: `dy fxg channel-goods-bind --product-id ${req.productId} --channel-id ${req.channelId} --all-creators --execute` } : {}),
                    requestBody: sendable.length > 0 ? bodyFor(sendable) : null,
                    note: req.note,
                },
                requestContentType: 'application/json (the page\'s own request; channelGoods.requestBody is the body)',
                evidence: `B: every request is built from the page's code and has not been compared with one captured on the wire; the platform has never been sent them. ${PAGE_ONLY_PARTS}`,
                ...(hasRestore ? { restoreAgreement } : {}),
                restoreNote: req.allCreators
                    ? 'a 全部达人 switch has no restore: what the platform does to the existing bindings is not known'
                    : leftAll
                        ? 'this run took the channel product out of 全部达人 (isSelfAll false): `restoreAgreement` of this result is the way back to 全部达人 (it runs as `dy fxg channel-goods-bind --agreement <file> --execute`, or use `channelGoods.restoreCommand`); the swapped add / remove lists in `restore` alone would not bring 全部达人 back, and what the platform does with the custom list when 全部达人 is set again is not known; it is a real write too'
                        : 'when a talent may have changed, write `restoreAgreement` of this result to a file as JSON and run `dy fxg channel-goods-bind --agreement <file> --execute` to put the binding back (add and remove are swapped; it is a real write too)',
            },
        });
    } finally {
        t.close();
    }
}
