// Run with the configured Douyin CLI as cwd. Only the requested accounts leave this process.
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const load = name => import(pathToFileURL(resolve('src', name + '.mjs')).href);
const { SITES } = await load('sites');
const { makeTransport } = await load('commands/request-options');
const { readStrategyRows } = await load('commands/buyin/promotion-strategy-common');
const { readKolList, APP_ID, LONG_TERM, TYPE } = await load('commands/buyin/promotion-layered-common');
const [product, shop, ...uids] = process.argv.slice(2);
function check(ok) {
    if (!ok) throw new Error('Incomplete or ambiguous designated commission membership');
}
check(uids.length >= 2 && [product, shop, ...uids].every(v => /^\d+$/.test(v)));
const t = await makeTransport(SITES.buyin, { 'expect-shop-id': shop, 'no-open': true },
    { env: process.env, command: 'promotion-strategy-list', note: () => {} });
try {
    const list = await readStrategyRows(t, product);
    check(list.complete && !list.duplicates.length);
    const rows = [];
    for (const s of list.rows) {
        if ([2, 3].includes(s.status) || [1, 3].includes(s.kind)) continue;
        check(s.kind === 2 && [1, 4].includes(s.status));
        const members = await readKolList(t, product, s.strategyId);
        check(members.complete && members.total === members.creators.length);
        for (const k of members.creators) {
            check(/^\d+$/.test(k.uid));
            if (!uids.includes(k.uid)) continue;
            check(k.appId === APP_ID.douyin && k.delTime === LONG_TERM && k.addTime && k.nowTime &&
                k.addTime <= k.nowTime && s.status === 1 && s.cosRatioType === TYPE.fixed &&
                !s.removalNextDay && !s.isNextDayClose && !s.isOneDayClose && !s.pendingCos && !s.pendingCosAd &&
                s.endTime === LONG_TERM);
            rows.push({ uid: k.uid, strategy: s.strategyId, rate: s.cosRatio });
        }
    }
    console.log(JSON.stringify({ product, shop, uids, rows, complete: true }));
} finally {
    await t.close();
}
