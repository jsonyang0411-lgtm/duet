// `compass rank-categories`: the category tree the 罗盘 市场榜单 / 搜索词 pages choose their category from, and the default they
// start on (CP-15 support: the ids the other rank commands take with --industry-id / --category-id).
//
// Same request the pages send (captured 2026-09-28, once per page load, before their rank request):
//   GET /compass_api/config_center/category/cate_list?level=4&scene=<n>&default_cate_to_level=2
// scene 4 is what the talent, live, short-video, product and product-card boards load, scene 6 the shop board, scene 9 the search
// word board (and, ahead of scene 4, the two product boards); scene 2 and the level-1 request other pages send were not
// captured with these parameters and are not offered. The scene-6 tree differs from the scene-4 one (the trees are per scene),
// the default category was the same on every scene of the page.
//
// Answer contract (seen 2026-09-28): { st: 0, msg: "", data: { industry_id, industry_name, cate_id, cate_name, cate_list:
//   [root…] } }, every node { cate_id (string of digits), cate_name, children: [node…] }. The tree of the captured shop was
//   root = the industry (its id is data.industry_id, one digit), first-level categories under it, second-level under those, and
//   deeper levels below (levels down to five nodes deep, hundreds of nodes; one id appears at several depths). data.cate_id is
//   the DEFAULT category the pages send: a second-level category (three nodes deep, once) under data.industry_id; on every
//   rank page captured the rank request carried exactly that id (alone for the shop board, after its first-level parent for
//   the others) and that industry id.
// Only industry → first level → second level are listed (the levels the default lives at); the number of nodes below is
// reported and --raw returns the whole answer. Which levels a rank request accepts other than the second was never
// captured: only the default category has been seen sent, so every other id is the caller's choice, unverified.
//
// Not seen: a shop with several industries (roots are all listed if it happens), a tree without a default. HTTP form: not yet checked.

import { usageError } from '../../errors.mjs';
import { SITES } from '../../sites.mjs';
import { makeTransport } from '../request-options.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';
import { defaultCategory, idText, isObject, mismatch, readCategories } from './market-common.mjs';

export const SCENES = Object.freeze({ 4: 'talent, live, short-video, product and product-card boards', 6: 'shop board', 9: 'search word board' });

export const options = { scene: { type: 'string' }, raw: { type: 'boolean' }, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' } };

export const help = `dy compass rank-categories — the category tree of the 罗盘 rank pages and their default category (read only)

  --scene <n>          4 (default: talent, live, short-video, product, product-card boards) | 6 (shop board) | 9 (search word board)
  --raw                keep the platform's whole answer
  --no-open            do not open a background tab when no 罗盘 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file

"default": the industry and category the pages start on and send (industryId; secondLevelId; firstLevelId; pair =
"<first-level id>,<second-level id>", the shape most rank commands take as --category-id; the shop board takes secondLevelId
alone). "industries": industry → firstLevel [{ id, name, secondLevel [{ id, name, pair }] }] — only these three levels are
listed; deeperNodes counts the nodes below them (--raw keeps them). Only the default category has been seen sent to a rank
list: any other id is your choice, and which levels a rank request accepts is not verified.
`;

const node = (n, what, level) => {
    const id = isObject(n) ? idText(n.cate_id) : null;
    if (!id) throw mismatch(what, `a ${level}-level node has no numeric cate_id`);
    if (typeof n.cate_name !== 'string' || n.cate_name === '') throw mismatch(what, `${level}-level node ${id} has no cate_name`);
    if (n.children !== undefined && !Array.isArray(n.children)) throw mismatch(what, `${level}-level node ${id} has "children" that is not a list`);
    return { id, name: n.cate_name, children: n.children ?? [] };
};

const countNodes = (nodes) => nodes.reduce((n, x) => n + 1 + (Array.isArray(x?.children) ? countNodes(x.children) : 0), 0);

/** The industries → first level → second level listing from a checked answer. Exported for tests. */
export function categoryListing(data, what = 'rank-categories') {
    let deeperNodes = 0;
    const industries = data.cate_list.map((root) => {
        const industry = node(root, what, 'industry');
        return {
            id: industry.id, name: industry.name,
            firstLevel: industry.children.map((f) => {
                const first = node(f, what, 'first');
                return {
                    id: first.id, name: first.name,
                    secondLevel: first.children.map((sn) => {
                        const second = node(sn, what, 'second');
                        deeperNodes += countNodes(second.children);
                        return { id: second.id, name: second.name, pair: `${first.id},${second.id}` };
                    }),
                };
            }),
        };
    });
    return { industries, deeperNodes };
}

export async function run(opts, ctx) {
    const site = SITES.compass;
    const scene = opts.scene ?? '4';
    if (!Object.hasOwn(SCENES, scene)) throw usageError(`--scene must be 4, 6 or 9 (the scenes the rank pages were seen to load; got "${scene}")`);
    const t = await makeTransport(site, opts, ctx);
    try {
        const found = await readCategories(t, site, { scene, label: '类目树' });
        const chosen = defaultCategory(found, { scene, parts: 2 });
        const listing = categoryListing(found.data);
        return {
            result: {
                site: site.id, command: 'rank-categories', scene: Number(scene),
                default: {
                    industryId: chosen.industryId, industryName: chosen.industryName, firstLevelId: chosen.firstLevelId,
                    secondLevelId: chosen.secondLevelId, categoryName: chosen.categoryName, pair: chosen.categoryId,
                },
                ...(opts.raw ? { response: found.json } : listing),
            },
        };
    } finally {
        t.close();
    }
}
