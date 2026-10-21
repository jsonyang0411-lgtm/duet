// `buyin author-filters`: the filter dictionary of the creator pages — what the 达人榜 offers as its 行业 (industry) categories, and the filter panel of the 达人广场 (fans,
// categories, sales bands, …): each filter's field name, its label, its kind and its choices (function BY-06: the talent search filters).
//
// THE REQUEST: GET /square_pc_api/square/filter?type=<content type>&req_scene=<scene> — the square client's GetAuthorSquareFilter; the 达人榜 page asks type 1 (ContentType
// All) with req_scene 8 (kol_rank) and reads data.headers[0].header as its industry list; the 达人广场's quick filter asks type 1 with the scene of its mode (find_kol 1 for
// the plain 达人广场) and reads every header group:
// CITE configs_api_6955da4a9a.js @564086 GetAuthorSquareFilter(e,t){let r=(0,o.Xl)(e),a=`${this.uriPrefix}/square_pc_api/square/filter${r}`;return(0,i.Ro)(a,{method:o.UD,headers:o.A},t)}SearchFeedSquareAuthorList(e,t){let r=`${this.uriPrefix
// CITE 2874_3c4d4e9dbe.js @72579 X.square_api_serviceClient.GetAuthorSquareFilter({type:K.ContentType.All,req_scene:q.AuthorSquareReqScene.kol_rank}),{auto:!0}),{classifyList:Mw,classifyDict:Mm}=(0,l.useMemo)(()=>{var M,e,i,N=(null==MS?void 0:null===(i=MS.data)||void 0===i?void 0:null===(e=i.headers)||void 0===e?void 0:null===(M=e[
// CITE 5001_653a20d7f3.js @28134 P=(0,r.useMemo)(()=>({type:1,req_scene:D}),[D]);(0,r.useEffect)(()=>{!(null==k?void 0:k.length)&&q(!0),z(P).then(e=>{var l,t,{data:n}=e;!(null==k?void 0:k.lengt
// CITE 5904_8ae0f4828b.js @46830 var em=((o={})[o.FindDaren=et.AuthorSquareReqScene.find_kol]="FindDaren",o[o.FindSimilarDaren=et.AuthorSquareReqScene.similar_kol]="FindSimilarDaren",o[o.ProductFindDaren=et.AuthorSquareReqScene.prd_2_kol]="ProductFindDaren",o[o.CrowdFindDaren=et.AuthorSquareReqScene.crowd_pack_rec_kol]="CrowdFindDa
// CITE smallShop_14614dd942.js @3615300 let a={unknown:0,find_kol:1,similar_kol:2,selection_square_clue:3,selection_square_clue_download:4,prd_2_kol:5,crowd_pack_rec_kol:6,find_kol_by_ai:7,kol_rank:8,shop_peer_find_kol:9,find_kol_cpts:10001,doulink_author:10002,doulink_shop:10003,main_cate_only:10004,multi_level_strategy:10006,multi_level
// CITE smallShop_14614dd942.js @3617330 g={All:1,Live:2,Video:3,ImageText:4,Window:5},y={Weekly_Rec:1,Product_Rec:2,Crowd_Pack_Rec:3},_={Rel
// The query keys go out in that order (type, then req_scene), as both captures show. The client writes the query itself (key=value, undefined left out).
//
// EVIDENCE: the request was captured on both pages (2026-09-28, HTTP 200, code 0) — grade A for the endpoint and the two keys; the capture keeps names, not values, so
// the values 1 / 8 and 1 / 1 are what the pages' code sends (grade B). The 达人榜 answer was captured whole: { st, code, msg, log_id, data: { headers: [1 × { name, header:
// [23 × { name, type, field_name, value, children?: [{ name, type, field_name, value }], child_types?: [text] }] }] } } (scene `rank`, grade A). The 达人广场 answer was
// larger than the capture keeps (it was cut, so its shape was never read): for scene `square` the shape is what the quick filter's code reads (grade B) — a group
// { name, header }, a field { type (bool | ratio | checkbox | cascade | text | agg), name, field_name, value, tooltip, child_types, children } with children of the same
// kind, nested:
// CITE 5001_653a20d7f3.js @35129 g=e=>{var l,t,{header:n=[],name:a=""}=e,r=(0,i.uniq)(null!==(s=n.map(e=>e.field_name))&&void 0!==s?s:[]),u=r.length>1||n.length<=1;if(!u&&r[0]&&(o[r[0]]=a),"\u4E3B\u63A8\u7C7B\u76EE"===a){var c,s,d,v,
// CITE 5001_653a20d7f3.js @33966 p=e=>{var{type:l,name:t,children:n,tooltip:i,field_name:s,child_types:d,value:p}=e;switch(s&&(o[s]=t,(null==d?void 0:d.includes("reset_when_switch"))&&c.add(s)),l){case"bool":case"ratio":case"checkbox":return{type:"enum"
// The contract: data must be an object and data.headers a list of groups; a group an object with a text name and a list header; a field (and every child, at any depth)
// an object with a text name; type, field_name, value and tooltip texts when present; child_types a list of texts and children a list when present. Anything else is
// SCHEMA_MISMATCH. The 达人榜's industry ids are the `value`s of its one group (the page passes the chosen one as indus_cate to the ranking; `buyin authors-rank` does
// not take one yet).
//
// The scene `strategy` is the one the 推广管理 create page's 公开分层佣金 mode asks for its 圈选达人 conditions (the page's multi_level_strategy_v2, 10007; type 1 again): the request is
// what the page's code builds, grade B, and its ANSWER HAS NEVER BEEN CAPTURED — the contract below is the square scene's, the same reading of the same endpoint. `buyin
// promotion-strategy-create` reads it for the circle conditions of its agreement (the field names listed here are the keys a circle's conditions use there).
// CITE 9124_c283a38c2f.js @5376 GetAuthorSquareFilter({req_scene:o.AuthorSquareReqScene.multi_level_strategy_v2,type:a.ContentType.All})
// CITE smallShop_14614dd942.js @3615562 multi_level_strategy:10006,multi_level_strategy_v2:10007}
// The other scenes in the page's enum (similar creators, product-to-creator, crowd packs, …) are not offered: their requests were not
// captured. HTTP: the square family is mixed (its category lookup answered an unsigned request over HTTP, its ranking and peer lists were refused, 2026-09-29); this
// endpoint was not tried: an empty 200 is reported as SCHEMA_MISMATCH, never as no data.

import { readJson, objectField, rowsField } from '../../read.mjs';
import { buildRequest } from '../../request.mjs';
import { SITES } from '../../sites.mjs';
import { makeTransport } from '../request-options.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';
import { mismatch } from './data-common.mjs';
import { choice } from './finance-common.mjs';

export const PATH = '/square_pc_api/square/filter';
/** The scenes offered, as { type, req_scene } (ContentType All 1; AuthorSquareReqScene kol_rank 8 / find_kol 1 / multi_level_strategy_v2 10007). */
export const SCENES = Object.freeze({
    rank: { type: '1', req_scene: '8', label: '达人榜 (its 行业 categories)', evidence: 'answer captured (A)' },
    square: { type: '1', req_scene: '1', label: '达人广场 quick filter', evidence: 'request captured, answer read from the page code (B)' },
    strategy: { type: '1', req_scene: '10007', label: '策略圈选达人 (the circle conditions of 公开分层佣金)', evidence: 'request built from the page code (B); the answer was never captured' },
});
/** How deep children may nest before the answer is taken for a changed shape. */
const MAX_DEPTH = 8;

export const options = { scene: { type: 'string' }, raw: { type: 'boolean' }, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' } };

export const help = `dy buyin author-filters — the creator pages' filter dictionary: the 达人榜 industry categories or the 达人广场 filter panel (read only)

  --scene <s>          rank (default: the 达人榜's 行业 categories — req_scene 8) | square (the 达人广场 quick filter — req_scene 1) | strategy (the circle
                       conditions of the create page's 公开分层佣金 mode — req_scene 10007: the request is the page's code, the answer was never captured)
  --raw                return the platform's whole answer instead of the projection
  --no-open            do not open a background tab when no 百应 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file

Result: groups [{ name, fields: [{ name (the label), field (field_name: the key a filter sends), type, value, tooltip, childTypes, options: [the same,
nested] }] }] and counts. For rank the one group's field values are the industry ids the 达人榜 page sends as indus_cate. A field without a text name, a
list that is not a list or a nesting deeper than ${MAX_DEPTH} is SCHEMA_MISMATCH. Evidence: both requests were captured; the rank answer was captured whole (one
group of 23 categories), the square answer only as the page's code reads it (the capture had cut it), the strategy answer not at all (its request is the page's code;
the field names it lists are the keys of a circle's conditions in "buyin promotion-strategy-create"). Not verified: the square and strategy answers' real shapes, other
content types and scenes, and the HTTP form (an empty 200 is reported as SCHEMA_MISMATCH).
`;

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const kindOf = (v) => (v === undefined ? 'missing' : v === null ? 'null' : Array.isArray(v) ? 'a list' : typeof v === 'object' ? 'an object' : `a ${typeof v}`);
const optionalText = (v, what, where) => {
    if (v === undefined || v === null) return null;
    if (typeof v !== 'string') throw mismatch(what, `${where} is ${kindOf(v)}, not a text`);
    return v;
};

/** One field (or child) of the dictionary, checked and projected; children recursively. */
export function fieldOf(f, what, where, depth = 0) {
    if (depth > MAX_DEPTH) throw mismatch(what, `${where} nests more than ${MAX_DEPTH} levels deep`);
    if (!isObject(f)) throw mismatch(what, `${where} is ${kindOf(f)}, not an object`);
    if (typeof f.name !== 'string') throw mismatch(what, `${where} has "name" as ${kindOf(f.name)}, not a text`);
    let childTypes = null;
    if (f.child_types !== undefined && f.child_types !== null) {
        if (!Array.isArray(f.child_types) || !f.child_types.every((c) => typeof c === 'string')) throw mismatch(what, `${where} has "child_types" that is not a list of texts`);
        childTypes = f.child_types;
    }
    let options = null;
    if (f.children !== undefined && f.children !== null) {
        if (!Array.isArray(f.children)) throw mismatch(what, `${where} has "children" as ${kindOf(f.children)}, not a list`);
        options = f.children.map((c, i) => fieldOf(c, what, `${where}.children[${i}]`, depth + 1));
    }
    return {
        name: f.name, field: optionalText(f.field_name, what, `${where}.field_name`), type: optionalText(f.type, what, `${where}.type`),
        value: optionalText(f.value, what, `${where}.value`), tooltip: optionalText(f.tooltip, what, `${where}.tooltip`), childTypes, options,
    };
}

/** The dictionary: data.headers as groups of fields. */
export function dictionaryOf(json, what) {
    const data = objectField(json, 'data', what);
    return rowsField(data, 'headers', what).map((g, i) => {
        const where = `data.headers[${i}]`;
        if (!isObject(g)) throw mismatch(what, `${where} is ${kindOf(g)}, not an object`);
        if (typeof g.name !== 'string') throw mismatch(what, `${where} has "name" as ${kindOf(g.name)}, not a text`);
        if (!Array.isArray(g.header)) throw mismatch(what, `${where} has "header" as ${kindOf(g.header)}, not a list`);
        return { name: g.name, fields: g.header.map((f, j) => fieldOf(f, what, `${where}.header[${j}]`)) };
    });
}

/** How many fields and options the dictionary holds (options counted at every depth). */
const countOptions = (fields) => fields.reduce((n, f) => n + (f.options ? f.options.length + countOptions(f.options) : 0), 0);

export async function run(opts, ctx) {
    const site = SITES.buyin;
    const scene = choice(opts, 'scene', SCENES, 'rank');
    const { type, req_scene: reqScene } = SCENES[scene];
    const t = await makeTransport(site, opts, ctx);
    try {
        const what = `达人筛选 ${scene}`;
        const json = await readJson(t, site, buildRequest({ site, path: PATH, query: { type, req_scene: reqScene } }), { what });
        const groups = dictionaryOf(json, what); // checked whether or not --raw
        return {
            result: {
                site: site.id, command: 'author-filters', scene, label: SCENES[scene].label, request: { type: Number(type), req_scene: Number(reqScene) },
                evidence: SCENES[scene].evidence,
                ...(opts.raw ? { response: json } : {
                    counts: { groups: groups.length, fields: groups.reduce((n, g) => n + g.fields.length, 0), options: groups.reduce((n, g) => n + countOptions(g.fields), 0) },
                    groups,
                }),
            },
        };
    } finally {
        t.close();
    }
}
