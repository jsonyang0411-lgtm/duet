// Run inside a short-lived child in the configured JST checkout. Keep main's
// session, --expect-uid, client and errors. The public summaries omit pic.
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const [uid, kind, value] = process.argv.slice(2);
const shop = ['DY', 'XHS', 'TB'].includes(kind);
const detail = kind === 'detail';
if (!uid?.trim() || (!shop && !detail && kind !== 'goods') ||
    (detail ? !value?.trim() : !/^[1-9]\d{0,3}$/.test(value))) throw Error('invalid catalogue request');
const { COMMANDS, main } = await import(pathToFileURL(resolve('src/cli.mjs')).href);
const name = shop ? 'shop-goods' : detail ? 'goods-detail' : 'goods';
const command = COMMANDS.find(c => c.name === name);
const run = command.run;
const route = '/api/goods/' + (shop ? 'shopManage/queryShopItemSpuListForDaren'
    : detail ? 'erpGoods/queryErpItemDetailInfo' : 'erpGoods/queryErpSpuPageForDaren');
command.run = async ctx => {
    let raw;
    const client = { async post(path, body) {
        if (/^\/api\/goods\/erpGoods\/queryErp(Spu)?ItemStockInfo$/.test(path)) return {data: []};
        if (path !== route || raw) throw Error('unexpected catalogue route');
        const response = await ctx.client.post(path, shop ? {...body, pageNum: Number(value)} : body);
        raw = response.data;
        return response;
    }};
    const result = await run({...ctx, client});
    if (shop) return result;
    if (detail && raw?.erpStyleCode && String(raw.erpStyleCode) !== value) throw Error('wrong style');
    const key = detail ? 'itemCode' : 'styleCode';
    const entries = detail ? raw?.itemSkuList : raw;
    const pictures = new Map((entries || []).map(r => [r[key], r.pic || null]));
    for (const row of result.skus || result.rows) row.pic = pictures.get(row[key]);
    return result;
};
const flags = shop ? ['--platform=' + kind, '--all', '--pages=1']
    : detail ? ['--style-code=' + value] : ['--page=' + value, '--page-size=100'];
process.exitCode = await main([name, '--expect-uid=' + uid, ...flags]);
