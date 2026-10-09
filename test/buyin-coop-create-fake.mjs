// A fake of the exclusive-plan create for test/buyin-coop-exclusive-create.test.mjs: the 推广管理 main table (captured shape) and createExclusivePlanProducts. Not a test file.
//
// `write` is a writeAnswer mode or:
//   'partial'       the first product is not created and named in self_manage_failed (at the top of the answer, keyed by product id)
//   'partial-new'   the first product is not created and named in data.failed_ids_new ({ product_id, reason })
//   'partial-anon'  the first product is not created and data.failed_ids_new says so without naming it
//   'partial-map'   … named in data.failed_ids_new as an object keyed by product id
//   'noshow'        every product is created but the main table never lists it (an exclusive plan may live in another table)
//   'other-cos'     the platform stores another commission than the one asked for
// `carrySell`: a created row carries the sell_score it was sent (no captured row does: the default is that a row carries neither sell_score nor sample_type, as every captured row).
// A created row stores a whole number for buy_volume_limit (a request that says null, as the form does for 买样返款 off, is stored as 0).
// Every id and number is made up.

import { answered, deliveredAnswer, deliveredRow, envelope, makePlatform, sampleConf, writeAnswer } from './buyin-coop-harness.mjs';

export const CREATE_PATH = '/api/exclusive/createExclusivePlanProducts';

export function createFake({ rows = [], write = 'ok', filter = true, carrySell = false, override = null } = {}) {
    return makePlatform({ rows: structuredClone(rows), hidden: [], write, filter, carrySell, override, n: 100 }, (payload, url, p, body) => {
        if (p.override) {
            const replaced = p.override(payload, url, p);
            if (replaced !== undefined) return replaced;
        }
        if (url.pathname === '/pc/api/promotion/getDeliveredProductList') { p.reads.push(Object.fromEntries(url.searchParams)); return deliveredAnswer(payload, p.rows, { filter: p.filter }); }
        if (payload.method === 'POST' && url.pathname === CREATE_PATH) {
            const sent = JSON.parse(body);
            p.writes.push({ path: url.pathname, body: sent, headers: payload.headers });
            const top = {};
            return writeAnswer(p, payload, (really) => {
                const ids = sent.product_ids.split(',');
                const cos = sent.cos_ratio.split(',');
                const failed = {};
                let data = {};
                ids.forEach((id, i) => {
                    if (p.write.startsWith('partial') && i === 0) { failed[id] = '商品佣金率超过上限'; return; }
                    if (!really) return;
                    const stored = { ...sent.product_sample_conf[i], buy_volume_limit: sent.product_sample_conf[i].buy_volume_limit ?? 0 };
                    if (!p.carrySell) delete stored.sell_score;
                    delete stored.sample_type;
                    const created = deliveredRow(p.n++, { ...sampleConf(stored) }, { product_id: id, cos_ratio: p.write === 'other-cos' ? 99 : Number(cos[i]) });
                    if (!p.carrySell) delete created.apply_sample_conf.sell_score;
                    if (p.write === 'noshow') p.hidden.push(created); else p.rows.push(created);
                });
                if (p.write === 'partial') top.self_manage_failed = failed;
                if (p.write === 'partial-new') data = { failed_ids_new: Object.entries(failed).map(([id, reason]) => ({ product_id: id, reason })) };
                if (p.write === 'partial-anon') data = { failed_ids_new: Object.values(failed).map((reason) => ({ reason })) };
                if (p.write === 'partial-map') data = { failed_ids_new: failed };
                return data;
            }, { top });
        }
        return undefined;
    });
}

export { answered, envelope };
