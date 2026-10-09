// `buyin author-square-conf`: the 达人广场's dictionaries — the choices its filter panel fetches from the platform (主推类目 with their sub-categories, 内容类型, 黑马达人
// categories, 达人地区) and the shop's own 30-day crowds that its 人群包找达人 selector offers (function BY-06: the talent search filters; `buyin author-filters` is
// the panel's other half, its fields and fixed choices).
//
// THE REQUEST: GET /square_pc_api/common/square/squareConf?type=<n> — the square client's SquareConf; the page's shared helper asks type 2 unless it is given one, and
// the home page warms it with type 2 two seconds after it loads (the request this command was captured as); the 达人广场's own prefetch asks type 2 as well:
// CITE configs_api_6955da4a9a.js @559829 SquareConf(e,t){let r=(0,o.Xl)(e),a=`${this.uriPrefix}/square_pc_api/common/square/squareConf${r}`;return(0,i.Ro)(a,{method:o.UD,headers:o.A},t)}SearchProduct(e,t){let r=(0,o.Xl)(e),a=`${this.uriPrefi
// CITE smallShop_14614dd942.js @3817067 var e$=new Map,eN=(t,n)=>{var r=t||2,i=e$.get(r);if(i&&!n)return i;var o=C.tM.SquareConf(t?{type:t}:{type:2},{resolveType:x.E0.RESOLVE_WITH_NO_ERROR});return e$.set(r,o),o},eU=t=>{var n="RecommendConf",r=e$.get(n);if(r&&!t)return
// CITE 7587_28339b9ae6.js @877599 p&&(setTimeout(()=>{(0,c.Ne)(2,!0),(0,c.ez)(!0),(0,c.f9)(e,!0),Promise.all([n.e("6118"),n.e("2582")]).then(n.bind(n,"503582"))},2e3),p=!1)},I=(0,_.createStoreWi
// CITE main_b242a82ce4.js @4482267 "/dashboard/servicehall/daren-square":{prePath:"/",storageKey:"prefetch_squareConf_smallshop",request:[{url:"/square_pc_api/common/square/squareConf",requestConfig:{params:{type:2}}}]}};n.Z=(0,a._)((0
// The 人群包找达人 selector asks it by the square's content type — 全部 1, 直播 2, 视频 3 (the content-type enum ALL 0 / LIVE 1 / VIDEO 2 mapped) — and reads the crowds:
// CITE 9092_e2c347e4b7.js @103814 var e={[s.r3.ALL]:1,[s.r3.LIVE]:2,[s.r3.VIDEO]:3};(0,s.Ne)(e[j]).then(e=>{var{data:l}=e;y((null==l?void 0:l.user_group_info)||{})})}},[j]),S?(0,r.jsx)(_.Z,{visi
// CITE smallShop_14614dd942.js @3811874 var z=((p={})[p.ALL=0]="ALL",p[p.LIVE=1]="LIVE",p[p.VIDEO=2]="VIDEO",p[p.RECOMMEND=3]="RECOMMEND",p),X=new Map([[z.ALL,"\u5168\u90E8\u8FBE\u4EBA"],[z.LIVE,"\u76F4\u64AD\u8FBE\u4EBA"],[z.VIDEO,"\u89C6\
// EVIDENCE: the request was captured on the home page (2026-09-28: query key `type`, HTTP 200, code 0, a non-empty answer) — grade A for the endpoint, the key and the
// answer's shape; the capture keeps names, not values, so that it asked type 2 is what the page's code says (grade B), and types 1 and 3 are the selector's other
// values (grade B: never captured).
//
// THE ANSWER (seen once): { code, st, msg, log_id, data: { user_group_info: { all_purchased_cnt, live_purchased_cnt, video_purchased_cnt, product_interested_cnt }
// (whole numbers), smart_remind: { total_num, img_list: [] }, author_location: [35 × { province, city_list: [texts] }], main_cates: [22 × { id, name, sub_cates?: [{
// id, name }] }], content_types: [39 texts], dark_horse_cates: [22 × { id, name }] } }. Which filter reads which part (the page's own selector configurations):
//   main_cates → 主推类目 (selector key indus_cate, the categories with their sub-categories as children)
// CITE 6092_7ab7332543.js @25655 var D={title:"\u4E3B\u63A8\u7C7B\u76EE",selector_type:s.GD.HOVER_MULTI,selector_key:"indus_cate",all_select_config:{need_all_item:!0},value_items:_.wF,need_fold:!0,children_hover_menu:[],remote_items:(r=(0,n._)(function*(e){var t,l,{data:r}=yield(0,g.Ne)(e),i=null!==(l=null==r?void 0:null===(t=r.mai
//   content_types → 内容类型 (content_types)
// CITE 6092_7ab7332543.js @40635 var B={selector_type:s.GD.DROP_MULTI,selector_key:"content_types",selector_title:"\u5185\u5BB9\u7C7B\u578B",width_title:114,drop_list_tip:"\u5185\u5BB9\u7C7B\u578B",all_select_config:{need_all_item:!0},value_items:Object.keys(_.zv).map(e=>{var t=Number(e);return{label:_.zv[t],value:t}}),remote_items
//   dark_horse_cates → 黑马达人 (dark_horse: 「在某个行业下带货销售额增速较快的达人」)
// CITE 6092_7ab7332543.js @44898 ei={selector_type:s.GD.RADIO_DROP_MULTI,selector_tip:"\u5728\u67D0\u4E2A\u884C\u4E1A\u4E0B\u5E26\u8D27\u9500\u552E\u989D
// CITE 6092_7ab7332543.js @45281 remote_items:(0,n._)(function*(){var e,t,{data:l}=yield(0,g.Ne)(),r=null!==(t=null==l?void 0:null===(e=l.dark_horse_cates)||void 0===e?void 0:e.map(e=>({label:e.name,value:e.id})))&&void 0!==t?t:[];re
//   author_location → 达人地区 (author_location: provinces with their cities)
// CITE 6092_7ab7332543.js @43122 ee={selector_type:s.GD.ADDR,selector_key:"author_location",width_title:128,selector_title:"\u8FBE\u4EBA\u5730\u533A",need_show_selected_label:!1,valueFormatter:e=>e?{[ee.selector_key]:e}:{},labelForma
// CITE 9092_e2c347e4b7.js @50901 (0,o.useEffect)(()=>{(0,c.Ne)().then(e=>{var l;x([{label:"\u5168\u90E8",value:"",isLeaf:!1,children:[{label:"\u5168\u90E8",value:"",isLeaf:!0}]},...I(null===(l=e.data)||void 0===l?void 0:l.author_location)])})},[]),(0,o.useEffect)
//   user_group_info → 人群包找达人 (user_group): the shop's crowds, labelled by the page 全部购买人群 (近30日，购买过店铺商品的用户), 直播购买人群, 视频购买人群 and 商品兴趣人群
//   (近30日，有「商品点击/浏览店铺主页/浏览产品详情」的用户):
// CITE 9092_e2c347e4b7.js @98730 _=[{key:n.All,label:"\u5168\u90E8\u8D2D\u4E70\u4EBA\u7FA4",tips:"\u8FD130\u65E5\uFF0C\u8D2D\u4E70\u8FC7\u5E97\u94FA\u5546\u54C1\u7684\u7528\u6237",props:"all_purchased_cnt"},{key:n.Live,label:"\u76F4\u64AD\u8D2D\u4E70\u4EBA\u7FA4",tips:"\u8FD130\u5929\u76F4\u64AD\u6E20\u9053\u8D2D\u4E70\u5E97\u94FA\
// CITE 9092_e2c347e4b7.js @99276 {key:n.Interest,label:"\u5546\u54C1\u5174\u8DA3\u4EBA\u7FA4",tips:"\u8FD130\u65E5\uFF0C\u6709\u201C\u5546\u54C1\u70B9\u51FB/\u6D4F\u89C8\u5E97\u94FA\u4E3B\u9875/\u6D4F\u89C8\u4EA7\u54C1\u8BE6\u60C5\u201D\u7684\u7528\u6237",props:"product_interested_cnt"}],c={[
// smart_remind (the square's 智能提醒) is reported as its total_num only: its img_list (pictures) is left out (--raw keeps it).
//
// The contract: data must be an object carrying all six parts the captured answer had — main_cates a list of { id (a whole number), name (a text), sub_cates absent or
// a list of the same }, content_types a list of texts, dark_horse_cates a list of { id, name }, author_location a list of { province (a text), city_list (a list of
// texts) }, user_group_info an object carrying the four crowds as whole numbers of 0 or more, smart_remind an object with a whole-number total_num and a list
// img_list. Anything else is SCHEMA_MISMATCH: a missing part is never an empty dictionary and a missing crowd never a zero. Whether types 1 and 3 answer with the
// same parts is not established.
//
// The crowds are the shop's own 30-day figures (business numbers): printed in the result, never written into the repository.
//
// HTTP: the square family is mixed (its category lookup answered an unsigned request over HTTP, its ranking and peer lists were refused, 2026-09-29); this endpoint was
// not tried: an empty 200 is reported as SCHEMA_MISMATCH, never as an empty dictionary.

import { readJson, objectField, rowsField } from '../../read.mjs';
import { buildRequest } from '../../request.mjs';
import { SITES } from '../../sites.mjs';
import { makeTransport } from '../request-options.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';
import { mismatch } from './data-common.mjs';
import { choice } from './finance-common.mjs';

export const PATH = '/square_pc_api/common/square/squareConf';
/** The 达人广场's content types as the 人群包找达人 selector maps them to `type` (全部 1, 直播 2, 视频 3); 2 is what the page asks by default. */
export const TYPES = Object.freeze({ live: '2', all: '1', video: '3' });
export const TYPE_LABELS = Object.freeze({ live: '直播达人', all: '全部达人', video: '视频达人' });
/** The four crowds of 人群包找达人: the answer's key, this command's name, the page's label and tip. */
export const CROWDS = Object.freeze({
    all_purchased_cnt: ['allPurchased', '全部购买人群', '近30日，购买过店铺商品的用户'],
    live_purchased_cnt: ['livePurchased', '直播购买人群', '近30天直播渠道购买店铺商品的用户'],
    video_purchased_cnt: ['videoPurchased', '视频购买人群', '近30天视频渠道购买店铺商品的用户'],
    product_interested_cnt: ['productInterested', '商品兴趣人群', '近30日，有「商品点击/浏览店铺主页/浏览产品详情」的用户'],
});
/** The filter each dictionary feeds: the selector key the 达人广场 sends its choice under. */
export const FILTER_KEYS = Object.freeze({
    categories: 'indus_cate', contentTypes: 'content_types', darkHorseCategories: 'dark_horse', locations: 'author_location', crowds: 'user_group',
});

export const options = { type: { type: 'string' }, raw: { type: 'boolean' }, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' } };

export const help = `dy buyin author-square-conf — the 达人广场's dictionaries: 主推类目, 内容类型, 黑马达人 categories, 达人地区, and the shop's crowds of 人群包找达人 (read only)

  --type <t>           live (default: type 2, what the page asks unless told otherwise) | all (type 1) | video (type 3) — the square's content
                       type, as the 人群包找达人 selector maps it
  --raw                return the platform's whole answer instead of the projection
  --no-open            do not open a background tab when no 百应 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file

Result: categories (主推类目: id, name, subCategories), contentTypes (内容类型, texts), darkHorseCategories (黑马达人: id, name), locations (达人地区:
province, cities), crowds (人群包找达人: the shop's own allPurchased, livePurchased, videoPurchased and productInterested — 30-day user counts, with the
page's labels), smartRemind (the 智能提醒 total), counts, and filterKeys (the key each dictionary's choice is sent under: indus_cate, content_types,
dark_horse, author_location, user_group). A missing part, a category without a whole-number id or a crowd that is not a count is SCHEMA_MISMATCH.
Evidence: the request was captured on the home page (non-empty answer; the page's code says it asks type 2); types all and video are the selector's other
values, never captured. Not verified: the answers of types all and video, and the HTTP form (an empty 200 is reported as SCHEMA_MISMATCH).
`;

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const kindOf = (v) => (v === undefined ? 'missing' : v === null ? 'null' : Array.isArray(v) ? 'a list' : typeof v === 'object' ? 'an object' : `a ${typeof v}`);

/** The list at data.<key>, each element checked by `check(element, where)` and projected by it. */
function listOf(data, key, what, check) {
    return rowsField(data, key, what).map((v, i) => check(v, `data.${key}[${i}]`));
}

/** An { id, name } entry: a whole-number id and a text name. */
function idName(v, what, where) {
    if (!isObject(v)) throw mismatch(what, `${where} is ${kindOf(v)}, not an object`);
    if (!Number.isSafeInteger(v.id)) throw mismatch(what, `${where} has "id" as ${kindOf(v.id)}, not a whole number`);
    if (typeof v.name !== 'string') throw mismatch(what, `${where} has "name" as ${kindOf(v.name)}, not a text`);
    return { id: v.id, name: v.name };
}

/** A text entry. */
function text(v, what, where) {
    if (typeof v !== 'string') throw mismatch(what, `${where} is ${kindOf(v)}, not a text`);
    return v;
}

/** A 主推类目 entry with its sub-categories (absent or null: none). */
function category(v, what, where) {
    const own = idName(v, what, where);
    if (v.sub_cates === undefined || v.sub_cates === null) return { ...own, subCategories: null };
    if (!Array.isArray(v.sub_cates)) throw mismatch(what, `${where} has "sub_cates" as ${kindOf(v.sub_cates)}, not a list`);
    return { ...own, subCategories: v.sub_cates.map((s, j) => idName(s, what, `${where}.sub_cates[${j}]`)) };
}

/** A 达人地区 entry: a province and its cities. */
function location(v, what, where) {
    if (!isObject(v)) throw mismatch(what, `${where} is ${kindOf(v)}, not an object`);
    if (typeof v.province !== 'string') throw mismatch(what, `${where} has "province" as ${kindOf(v.province)}, not a text`);
    if (!Array.isArray(v.city_list)) throw mismatch(what, `${where} has "city_list" as ${kindOf(v.city_list)}, not a list`);
    return { province: v.province, cities: v.city_list.map((c, j) => text(c, what, `${where}.city_list[${j}]`)) };
}

/** The four crowds of user_group_info, each a whole number of 0 or more. */
function crowdsOf(data, what) {
    const info = objectField(data, 'user_group_info', what);
    const out = {};
    for (const [key, [name]] of Object.entries(CROWDS)) {
        const v = info[key];
        if (!Number.isSafeInteger(v) || v < 0) throw mismatch(what, `"data.user_group_info.${key}" is ${kindOf(v)}${typeof v === 'number' ? ` (${v})` : ''}, not a count`);
        out[name] = v;
    }
    return out;
}

/** smart_remind: its total_num (a whole number) and its img_list (a list, not reported). */
function smartRemindOf(data, what) {
    const remind = objectField(data, 'smart_remind', what);
    if (!Number.isSafeInteger(remind.total_num)) throw mismatch(what, `"data.smart_remind.total_num" is ${kindOf(remind.total_num)}, not a whole number`);
    if (!Array.isArray(remind.img_list)) throw mismatch(what, `"data.smart_remind.img_list" is ${kindOf(remind.img_list)}, not a list`);
    return { totalNum: remind.total_num };
}

/** The whole answer, checked and projected. */
export function confOf(json, what) {
    const data = objectField(json, 'data', what);
    const categories = listOf(data, 'main_cates', what, (v, where) => category(v, what, where));
    const contentTypes = listOf(data, 'content_types', what, (v, where) => text(v, what, where));
    const darkHorseCategories = listOf(data, 'dark_horse_cates', what, (v, where) => idName(v, what, where));
    const locations = listOf(data, 'author_location', what, (v, where) => location(v, what, where));
    const crowds = crowdsOf(data, what);
    const smartRemind = smartRemindOf(data, what);
    return {
        categories, contentTypes, darkHorseCategories, locations, crowds, smartRemind,
        counts: {
            categories: categories.length, subCategories: categories.reduce((n, c) => n + (c.subCategories?.length ?? 0), 0), contentTypes: contentTypes.length,
            darkHorseCategories: darkHorseCategories.length, provinces: locations.length, cities: locations.reduce((n, l) => n + l.cities.length, 0),
        },
    };
}

export async function run(opts, ctx) {
    const site = SITES.buyin;
    const type = choice(opts, 'type', TYPES, 'live');
    const t = await makeTransport(site, opts, ctx);
    try {
        const what = `达人广场字典 ${type}`;
        const json = await readJson(t, site, buildRequest({ site, path: PATH, query: { type: TYPES[type] } }), { what });
        const conf = confOf(json, what); // checked whether or not --raw: a changed answer is never handed on as if it were the known one
        return {
            result: {
                site: site.id, command: 'author-square-conf', page: '/dashboard/servicehall/daren-square', type: { name: type, value: Number(TYPES[type]), label: TYPE_LABELS[type] },
                ...(opts.raw ? { response: json } : {
                    ...conf, crowdLabels: Object.fromEntries(Object.values(CROWDS).map(([name, label, tip]) => [name, `${label}（${tip}）`])), filterKeys: FILTER_KEYS,
                }),
            },
        };
    } finally {
        t.close();
    }
}
