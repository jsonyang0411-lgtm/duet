import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as invite from '../src/commands/buyin/author-invite.mjs';
import { POPWINDOW, inviteBody, parseRights } from '../src/commands/buyin/author-invite-common.mjs';
import { usageError } from '../src/errors.mjs';
import { SHOP, answered, assertWriteHelp, balanced, envelope, item, makePlatform, postCount, productId, run, writeAnswer } from './buyin-coop-harness.mjs';

// `buyin author-invite` (达人广场 › 邀约带货) against a fake platform that answers ONLY the shapes the page's code shows: nothing of this flow was ever captured. Every id, name, number and
// token is made up. The creator's uid is an opaque token the fake's search hands out afresh in every answer; the connection status, the gate and the drawer's reads are keyed by that token.

const SEEK = '/api/authorStatData/seekAuthor';
const CHECK = '/connection/pc/im/account_check';
const SENDER = '/connection/pc/im/card/sender/msg';
const AB = '/connection/pc/im/ab_param';
const PROMOS = '/connection/pc/im/promotion/list';
const STATUS = '/connection/pc/im/chat/batch/status';
const SEND = '/connection/pc/im/invite/card/send';

const DY = 'dy_test_creator';
const P1 = productId(1);
const P2 = productId(2);
const P3 = productId(3);
const TEXT = '你好，我们是测试店铺，想邀请你带货我们的测试商品。';

/**
 * The fake. `plaza`: the creators the search knows ({ aweme, nickname }); `status`: each creator's connection status by Douyin id; `gate`: the account_check data (or a function of the
 * creator and the read's number); `feed`: the defaults' product_feed (null: no invite_card_info); `ab`: the AB switch; `promos`: the products the picker lists ({ id, applyStyle });
 * `afterSend`: the status a sent card leaves (default 2); `write`: how the send answers (see the harness); `override(payload, url, p)` answers first.
 */
function fake(over = {}) {
    const state = {
        plaza: [{ aweme: DY, nickname: '测试达人昵称' }, { aweme: 'dy_test_other', nickname: '另一个测试达人' }],
        status: { [DY]: 1 }, gate: { is_passed: true, popwindow_type: -1, popwindow_text: '', rules_link: '', connection_type: 1, shop_sender_info: { auth_failed_list: [] } },
        feed: { is_show_feed: true, is_open_feed: true }, ab: false, promos: [{ id: P1, applyStyle: 1 }, { id: P2, applyStyle: 2 }, { id: P3, applyStyle: 1 }],
        afterSend: 2, sampleReason: null, tokens: new Map(), gateReads: 0, override: null, ...over,
    };
    return makePlatform(state, (payload, url, p, body) => {
        if (p.override) {
            const replaced = p.override(payload, url, p);
            if (replaced !== undefined) return replaced;
        }
        const query = Object.fromEntries(url.searchParams);
        const creatorOf = (uid) => p.tokens.get(uid);
        if (url.pathname === SEEK) {
            p.reads.push({ path: url.pathname, query });
            const hits = p.plaza.filter((c) => c.aweme.includes(query.query ?? ''));
            const list = hits.map((c) => {
                const uid = `opaque-uid-token-${c.aweme}-${p.tokens.size + 1}`;
                p.tokens.set(uid, c.aweme);
                return { author_base: { uid, nickname: c.nickname, aweme_id: c.aweme, author_level: 2, fans_num: 1234 }, author_contact: { phone: '', wechat: '' } };
            });
            return answered(payload, envelope({ has_more: false, list, total: list.length }));
        }
        if (url.pathname === CHECK) {
            p.reads.push({ path: url.pathname, query });
            p.gateReads += 1;
            const gate = typeof p.gate === 'function' ? p.gate(creatorOf(query.account_id), p.gateReads) : p.gate;
            return answered(payload, envelope(structuredClone(gate)));
        }
        if (url.pathname === SENDER) {
            p.reads.push({ path: url.pathname, query });
            const card = p.feed === null ? {} : { invite_card_info: { content: '上一次的邀约文案', rights_info: [{ right: 2 }], product_infos: [], product_feed: structuredClone(p.feed) } };
            return answered(payload, envelope({ ...card, contact_info: { phone: '13900000000', wechat: 'shop_test_wx' } }));
        }
        if (url.pathname === AB) {
            p.reads.push({ path: url.pathname, query });
            return answered(payload, envelope({ ab_params_map: { cos_ratio: p.ab ? '1' : '0', other: '1' } }));
        }
        if (url.pathname === PROMOS) {
            p.reads.push({ path: url.pathname, query });
            const rows = p.promos.filter((r) => r.id.includes(query.query ?? '')).map((r) => ({
                product_id: r.id, promotion_id: `9${r.id.slice(1)}`, title: `测试商品${r.id.slice(-2)}`, cover: 'https://example.invalid/c.jpg', real_price: 1990, cos_ratio: 20,
                sample: { apply_style: r.applyStyle, buy_style: 2, buy_volume_limit: 0 },
            }));
            return answered(payload, envelope({ promotion_list: rows, total_count: rows.length, has_more: false }));
        }
        if (payload.method === 'POST' && url.pathname === STATUS) {
            const sent = JSON.parse(body);
            p.reads.push({ path: url.pathname, body: sent });
            const list = sent.receivers.map((r) => ({ receiver: { account_id: r.account_id }, status: p.status[creatorOf(r.account_id)] ?? 1, hover_text: p.status[creatorOf(r.account_id)] === 99 ? '本周邀约次数已用完' : '', rules_link: '' }));
            return answered(payload, envelope(list));
        }
        if (payload.method === 'POST' && url.pathname === SEND) {
            const sent = JSON.parse(body);
            p.writes.push({ path: url.pathname, body: sent, raw: body, headers: payload.headers });
            return writeAnswer(p, payload, (really) => {
                if (really) p.status[creatorOf(sent.account_id)] = p.afterSend;
                return { target_account: { im_id: 'im-made-up', buyin_account_id: 4242 }, sample_failed_reason: p.sampleReason === null ? {} : { reason: p.sampleReason } };
            });
        }
        return undefined;
    });
}

const doInvite = (argv, p) => run('author-invite', invite, argv, p);
const BASE = ['--aweme-id', DY, '--product', `${P1},${P2}`, '--content', TEXT, '--phone', '13800000000'];
const readsOf = (p, where) => p.reads.filter((r) => r.path === where);

test('a preview reads what the page reads — the search, the gate, the defaults, the AB switch, 添加商品 for each product, the status — prints the card it would send, and sends nothing', async () => {
    const p = fake();
    const r = await doInvite([...BASE, '--rights', 'free-sample,high-commission', '--wechat', 'shop_wx_1'], p);
    assert.equal(r.code, 0, r.err);
    assert.equal(postCount(p), 0);
    assert.deepEqual(p.log, [`GET ${SEEK}`, `GET ${CHECK}`, `GET ${SENDER}`, `GET ${AB}`, `GET ${PROMOS}`, `GET ${PROMOS}`, `POST ${STATUS}`]);
    assert.deepEqual(readsOf(p, SEEK)[0].query, { type: '1', page: '1', search_id: '', query: DY });
    const uid = readsOf(p, CHECK)[0].query.account_id;
    assert.match(uid, /^opaque-uid-token-dy_test_creator-\d+$/, 'the gate is asked about the uid the search just handed out');
    assert.deepEqual(readsOf(p, CHECK)[0].query, { account_id: uid, account_type: '1', account_app_id: '1128' });
    assert.deepEqual(Object.keys(readsOf(p, CHECK)[0].query), ['account_id', 'account_type', 'account_app_id']);
    assert.deepEqual(readsOf(p, SENDER)[0].query, { card_type: '0', uid });
    assert.deepEqual(readsOf(p, AB)[0].query, {});
    assert.deepEqual(readsOf(p, PROMOS).map((x) => x.query), [{ page: '1', page_size: '5', query: P1 }, { page: '1', page_size: '5', query: P2 }]);
    assert.deepEqual(readsOf(p, STATUS)[0].body, { receivers: [{ account_id: uid }] });
    const req = r.json().request;
    assert.equal(req.method, 'POST');
    assert.equal(req.path, SEND);
    assert.deepEqual(Object.keys(req.body), ['account_id', 'account_type', 'invite_card', 'contact_info', 'event_param', 'entry_point']);
    assert.equal(req.body.account_id, '<digits>', 'the uid token is not printed');
    assert.equal(req.body.invite_card.content, TEXT);
    assert.deepEqual(req.body.invite_card.rights, [{ right: 1 }, { right: 2 }], 'the ticked rights in the page\'s order, whatever order they were given in');
    assert.deepEqual(req.body.contact_info, { phone: '<digits>', wechat: 'shop_wx_1' }, 'the phone is a digit run and is not printed');
    assert.doesNotMatch(r.out + r.err, /opaque-uid-token|13800000000|13900000000|shop_test_wx|上一次的邀约文案/, 'no token, no phone, and nothing of the defaults (the shop\'s contact) is printed');
    const it = item(r, DY);
    assert.equal(it.outcome, 'PREVIEW');
    assert.deepEqual([it.currentValue, it.desiredValue], ['邀约带货 (status 1); gate -1', 'invited']);
    assert.match(it.detail, /^creator dy_test_creator would get a 邀约带货 card in 精选联盟 IM: the 邀约信息 \(25 characters\), 专属权益 专属高佣、免费申样, contact phone and WeChat id, 2 product\(s\) \(\S+ 免费申样 \(the platform reviews the application\); \S+ 买样 \(the product has no free sample\)\); the creator receives it at once and it cannot be taken back$/);
    assert.doesNotMatch(r.out, /测试达人昵称/, 'the nickname is not printed by default');
    assert.deepEqual(r.json().creator, { awemeId: DY });
    assert.deepEqual(r.json().gate, { popwindowType: -1, popwindow: 'NoPopWindow', connectionType: 1, isPassed: true, needStrongTemplate: false, remaining: null });
    assert.deepEqual(r.json().statusBefore, { status: 1, button: '邀约带货 (status 1)' });
    assert.deepEqual(r.json().platformRecommend, { shown: true, sent: false });
    assert.equal(r.json().abSwitch, false);
    assert.ok(balanced(r));
    const named = await doInvite([...BASE, '--names'], fake());
    assert.match(item(named, DY).detail, /^creator dy_test_creator \(测试达人昵称\) would get/);
    assert.deepEqual(named.json().creator, { awemeId: DY, nickname: '测试达人昵称' });
});

test('a real send: the plan reads, the gate and the status again, ONE JSON POST in the page\'s shape, the status again — 邀约带货 before, 继续沟通 after: VERIFIED_SUCCESS; nothing to restore', async () => {
    const p = fake();
    const r = await doInvite([...BASE, '--rights', 'video-boost,free-sample,video-material,high-commission', '--execute', '--expect-shop-id', SHOP], p);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(p.log, ['GET /index/getUser', `GET ${SEEK}`, `GET ${CHECK}`, `GET ${SENDER}`, `GET ${AB}`, `GET ${PROMOS}`, `GET ${PROMOS}`, `POST ${STATUS}`, `GET ${CHECK}`, `POST ${STATUS}`, `POST ${SEND}`, `POST ${STATUS}`]);
    assert.equal(p.writes.length, 1);
    const w = p.writes[0];
    assert.deepEqual(w.headers, [['Content-Type', 'application/json']]);
    const uid = readsOf(p, CHECK)[0].query.account_id;
    assert.deepEqual(w.body, {
        account_id: uid, account_type: 1,
        invite_card: {
            content: TEXT, rights: [{ right: 1 }, { right: 2 }, { right: 4 }, { right: 3 }], product_ids: [P1, P2],
            product_setting: [{ product_id: P1, author_sample_status: 1 }, { product_id: P2, author_sample_status: 0 }], is_open_feed: false,
        },
        contact_info: { phone: '13800000000', wechat: '' },
        event_param: { client_form: 'pc', web_did: '', seraph_did: '', x_pigeon_did: '' },
        entry_point: 1,
    });
    assert.equal(w.raw, `{"account_id":"${uid}","account_type":1,"invite_card":{"content":"${TEXT}","rights":[{"right":1},{"right":2},{"right":4},{"right":3}],`
        + `"product_ids":["${P1}","${P2}"],"product_setting":[{"product_id":"${P1}","author_sample_status":1},{"product_id":"${P2}","author_sample_status":0}],"is_open_feed":false},`
        + '"contact_info":{"phone":"13800000000","wechat":""},"event_param":{"client_form":"pc","web_did":"","seraph_did":"","x_pigeon_did":""},"entry_point":1}',
    'the body as it went on the wire, in the page\'s key order');
    assert.equal(readsOf(p, STATUS).every((x) => x.body.receivers[0].account_id === uid), true, 'every status read is about the same uid');
    const it = item(r, DY);
    assert.equal(it.outcome, 'VERIFIED_SUCCESS');
    assert.equal(it.observedValue, 'invited (继续沟通 · 待回复 (status 2))');
    assert.deepEqual(r.json().restore, []);
    const notes = r.json().notes.join('\n');
    assert.match(notes, /restore is empty on purpose \(restorable: false\)/);
    assert.match(notes, /cannot be recalled by this tool/);
    assert.match(notes, /weekly contact allowance/);
    assert.doesNotMatch(notes, /samples:/, 'no sample note when the platform said nothing about them');
    assert.equal(r.json().transport.identity.verdict, 'MATCH');
    assert.doesNotMatch(r.out + r.err, /opaque-uid-token|13800000000/);
    assert.ok(balanced(r));
});

test('the product picker: the normal search is { page, page_size 5, query }; with the AB switch on it is { page_size 20, query, cursor 0, uid } — the per-creator list', async () => {
    const p = fake({ ab: true });
    const r = await doInvite(BASE, p);
    assert.equal(r.code, 0, r.err);
    const uid = readsOf(p, CHECK)[0].query.account_id;
    assert.deepEqual(readsOf(p, PROMOS).map((x) => x.query), [{ page_size: '20', query: P1, cursor: '0', uid }, { page_size: '20', query: P2, cursor: '0', uid }]);
    assert.deepEqual(Object.keys(readsOf(p, PROMOS)[0].query), ['page_size', 'query', 'cursor', 'uid']);
    assert.equal(r.json().abSwitch, true);
});

test('the gate: popwindow types that only show an error block the creator, with the platform\'s words, and nothing of the drawer is read or sent; an unknown type blocks too', async () => {
    for (const type of [1, 3, 5, 7, 99, 42]) {
        const p = fake({ gate: { popwindow_type: type, popwindow_text: '测试门槛原话', connection_type: 1 } });
        const r = await doInvite([...BASE, '--execute'], p);
        assert.equal(r.code, 1, `type ${type}`);
        assert.equal(postCount(p), 0, `type ${type}`);
        assert.deepEqual(p.log, [`GET ${SEEK}`, `GET ${CHECK}`, `POST ${STATUS}`], `type ${type}: no drawer read`);
        const detail = item(r, DY).detail;
        assert.match(detail, /^blocked \(/, `type ${type}`);
        assert.match(detail, /「测试门槛原话」/, `type ${type}`);
        if (type === 42) assert.match(detail, /popwindow_type 42, which the page's code does not know/);
        else assert.match(detail, new RegExp(POPWINDOW[type].why.replace(/[()]/g, '\\$&')));
        assert.ok(balanced(r));
    }
});

test('the gate: 2, 4 and 6 ask the operator to confirm and then go on — the preview prints the confirmation (with the weekly count for 4), and approving the write answers it', async () => {
    const remain = { popwindow_type: 4, popwindow_text: '', connection_type: 1, shop_sender_info: { remaining_connect_cnt: 17, connect_author_level: [0, 1] } };
    const r4 = await doInvite(BASE, fake({ gate: remain }));
    assert.equal(r4.code, 0, r4.err);
    assert.match(item(r4, DY).detail, /; the page first asks to confirm \(PopRemainTimes: 本周还剩 17 次 for LV0 \/ LV1\) — approving this write answers it$/);
    assert.equal(r4.json().gate.remaining, 17);
    for (const type of [2, 6]) {
        const r = await doInvite([...BASE, '--execute'], fake({ gate: { popwindow_type: type, popwindow_text: '建联提醒原话', connection_type: 1 } }));
        assert.equal(r.code, 0, `type ${type}: ${r.err}`);
        assert.equal(item(r, DY).outcome, 'VERIFIED_SUCCESS', `type ${type}`);
    }
    const first = await doInvite(BASE, fake({ gate: { popwindow_type: 2, popwindow_text: '建联提醒原话', connection_type: 1 } }));
    assert.match(item(first, DY).detail, /the page first asks to confirm \(PopFirstTime\): 「建联提醒原话」 — approving this write answers it$/);
});

test('the gate: a connection type that is not ShopContactType (the page would open the chat) and the category template are blocked; a missing popwindow_type is the page\'s default -1', async () => {
    for (const [label, gate, why] of [
        ['type 2', { connection_type: 2 }, /connection_type is 2, not 1 \(ShopContactType\): the page would open the IM chat/],
        ['absent', {}, /connection_type is absent, not 1/],
        ['template', { connection_type: 1, need_strong_template: true }, /category template \(need_strong_template\)/],
    ]) {
        const p = fake({ gate });
        const r = await doInvite([...BASE, '--execute'], p);
        assert.equal(postCount(p), 0, label);
        assert.match(item(r, DY).detail, why, label);
        assert.deepEqual(p.log, [`GET ${SEEK}`, `GET ${CHECK}`, `POST ${STATUS}`], `${label}: the drawer is not opened`);
    }
    const r = await doInvite(BASE, fake({ gate: { connection_type: 1 } }));
    assert.equal(r.json().gate.popwindowType, -1);
    assert.equal(item(r, DY).outcome, 'PREVIEW');
});

test('the status: a disabled button (99 or 101) blocks with the platform\'s words; a creator already in a conversation is sent but cannot be verified by its status — ACCEPTED_UNVERIFIED, never a success', async () => {
    const off = fake({ status: { [DY]: 99 } });
    const r99 = await doInvite([...BASE, '--execute'], off);
    assert.equal(postCount(off), 0);
    assert.match(item(r99, DY).detail, /the square shows this creator's button disabled \(邀约带货 \(disabled\) \(status 99\)\): 「本周邀约次数已用完」/);
    const off101 = fake({ status: { [DY]: 101 } });
    const r101 = await doInvite([...BASE, '--execute'], off101);
    assert.equal(postCount(off101), 0, 'the row\'s button is disabled for 101 too');
    assert.match(item(r101, DY).detail, /button disabled \(在线沟通 \(disabled\) \(status 101\)\)/);
    const talking = fake({ status: { [DY]: 3 } });
    const preview = await doInvite(BASE, talking);
    assert.match(item(preview, DY).detail, /the creator reads 继续沟通 · 达人已拒绝 \(status 3\) now, not 邀约带货 \(status 1\), so the read-back cannot show the invitation: a sent card would end ACCEPTED_UNVERIFIED$/);
    const sent = await doInvite([...BASE, '--execute'], fake({ status: { [DY]: 3 } }));
    assert.equal(postCount(sent.platform), 1);
    assert.equal(item(sent, DY).outcome, 'ACCEPTED_UNVERIFIED');
    assert.equal(sent.code, 1);
    // a card accepted but the status not moving on, or moving somewhere else: not a success either
    for (const after of [1, 100]) {
        const odd = await doInvite([...BASE, '--execute'], fake({ afterSend: after }));
        assert.equal(item(odd, DY).outcome, 'ACCEPTED_UNVERIFIED', `after ${after}`);
        assert.match(item(odd, DY).observedValue ?? item(odd, DY).detail, /not shown as invited/, `after ${after}`);
    }
});

test('the products: one the picker does not list, or lists twice, blocks the creator; a product whose sample is free goes as 免费申样 (1), any other as 买样 (0)', async () => {
    const missing = fake({ promos: [{ id: P1, applyStyle: 1 }] });
    const r = await doInvite([...BASE, '--execute'], missing);
    assert.equal(postCount(missing), 0);
    assert.match(item(r, DY).detail, /product <digits> is not listed by 添加商品 for this creator/, 'a product id is a digit run: the printed detail hides it');
    assert.deepEqual(r.json().products.map((x) => x.productId), [P1, P2], 'the products list of the result names them');
    const twice = fake();
    twice.override = (payload, url) => (url.pathname === PROMOS
        ? answered(payload, envelope({ promotion_list: [{ product_id: P1, sample: { apply_style: 1 } }, { product_id: P1, sample: { apply_style: 2 } }], total_count: 2 })) : undefined);
    const r2 = await doInvite(['--aweme-id', DY, '--product', P1, '--content', TEXT, '--wechat', 'shop_wx_1', '--execute'], twice);
    assert.equal(postCount(twice), 0);
    assert.match(item(r2, DY).detail, /product <digits> is listed 2 times by 添加商品/);
    // a product id the platform answers as an exact JSON number is the same product
    const asNumber = fake({ promos: [] });
    asNumber.override = (payload, url) => (url.pathname === PROMOS ? answered(payload, envelope({ promotion_list: [{ product_id: 12345678, sample: { apply_style: 1 } }] })) : undefined);
    const r3 = await doInvite(['--aweme-id', DY, '--product', '12345678', '--content', TEXT, '--wechat', 'shop_wx_1', '--execute'], asNumber);
    assert.equal(item(r3, DY).outcome, 'VERIFIED_SUCCESS', r3.err);
    assert.deepEqual(asNumber.writes[0].body.invite_card.product_setting, [{ product_id: '12345678', author_sample_status: 1 }]);
    // a sample without apply_style, or no sample at all: 买样
    const bare = fake({ promos: [] });
    bare.override = (payload, url) => (url.pathname === PROMOS ? answered(payload, envelope({ promotion_list: [{ product_id: P3 }] })) : undefined);
    const r4 = await doInvite(['--aweme-id', DY, '--product', P3, '--content', TEXT, '--wechat', 'shop_wx_1', '--execute'], bare);
    assert.deepEqual(bare.writes[0].body.invite_card.product_setting, [{ product_id: P3, author_sample_status: 0 }], r4.err);
});

test('使用平台推荐商品: OFF when the page shows the switch; as the defaults have it when the page does not show it (absent stays absent); defaults that turn it on with no switch are blocked', async () => {
    const cases = [
        [{ is_show_feed: true, is_open_feed: true }, false],
        [{ is_show_feed: true, is_open_feed: false }, false],
        [{ is_show_feed: false, is_open_feed: false }, false],
        [{ is_show_feed: false }, undefined],
        [null, undefined],
    ];
    for (const [feed, sent] of cases) {
        const p = fake({ feed });
        const r = await doInvite([...BASE, '--execute'], p);
        assert.equal(item(r, DY).outcome, 'VERIFIED_SUCCESS', `${JSON.stringify(feed)}: ${r.err}`);
        const card = p.writes[0].body.invite_card;
        if (sent === undefined) assert.equal(Object.hasOwn(card, 'is_open_feed'), false, JSON.stringify(feed));
        else assert.equal(card.is_open_feed, sent, JSON.stringify(feed));
    }
    const forced = fake({ feed: { is_show_feed: false, is_open_feed: true } });
    const r = await doInvite([...BASE, '--execute'], forced);
    assert.equal(postCount(forced), 0);
    assert.match(item(r, DY).detail, /the defaults turn 使用平台推荐商品 on and the page shows no switch to turn it off/);
});

test('the search must answer exactly one row with exactly this Douyin id: none, only look-alikes, or two block the creator — nothing else is read and nothing is sent', async () => {
    const none = fake({ plaza: [{ aweme: 'dy_test_creator_2', nickname: '相似' }] });
    const r = await doInvite([...BASE, '--execute'], none);
    assert.deepEqual(none.log, [`GET ${SEEK}`]);
    assert.match(item(r, DY).detail, /answered 1 row\(s\) and none carries exactly the Douyin id dy_test_creator/);
    assert.equal(r.json().platformWrites, 0);
    const two = fake({ plaza: [{ aweme: DY, nickname: 'a' }, { aweme: DY, nickname: 'b' }] });
    const r2 = await doInvite([...BASE, '--execute'], two);
    assert.deepEqual(two.log, [`GET ${SEEK}`]);
    assert.match(item(r2, DY).detail, /2 rows of the creator search carry exactly the Douyin id/);
    assert.ok(balanced(r) && balanced(r2));
});

test('just before the send the gate and the status are read again: a gate or a status that changed since the preview stops the send', async () => {
    const gate = fake({ gate: (creator, n) => ({ popwindow_type: n === 1 ? -1 : 2, popwindow_text: '', connection_type: 1 }) });
    const r = await doInvite([...BASE, '--execute'], gate);
    assert.equal(postCount(gate), 0);
    assert.match(JSON.stringify(r.json()), /the gate changed since the preview \(popwindow_type -1 → 2/);
    const moved = fake();
    let statusReads = 0;
    moved.override = (payload, url, p) => {
        if (url.pathname !== STATUS) return undefined;
        statusReads += 1;
        if (statusReads === 2) p.status[DY] = 2; // someone else invited the creator meanwhile
        return undefined;
    };
    const r2 = await doInvite([...BASE, '--execute'], moved);
    assert.equal(postCount(moved), 0);
    assert.match(JSON.stringify(r2.json()), /the creator's status changed since the preview \(邀约带货 \(status 1\) → 继续沟通 · 待回复 \(status 2\)\)/);
    assert.ok(balanced(r) && balanced(r2));
});

test('the send\'s answer: refusal / lost / empty 200 / st / strange part / wall / login / cannot-start end as the framework says — one send, never retried; the platform\'s words about samples become a note', async () => {
    const args = [...BASE, '--execute'];
    const refuse = await doInvite(args, fake({ write: 'refuse' }));
    assert.equal(item(refuse, DY).outcome, 'FAILED');
    const lost = await doInvite(args, fake({ write: 'lost' }));
    assert.equal(item(lost, DY).outcome, 'OBSERVED_DESIRED_STATE');
    assert.match(lost.err, /OUTCOME_UNKNOWN/);
    const empty = await doInvite(args, fake({ write: 'empty' }));
    assert.match(item(empty, DY).detail, /the answer is not JSON \(HTTP 200, 0 bytes\)/);
    const st = await doInvite(args, fake({ write: 'st' }));
    assert.match(item(st, DY).detail, /st is 2001, not 0/);
    const strange = await doInvite(args, fake({ write: 'strange' }));
    assert.match(item(strange, DY).detail, /"error_list"/);
    const wall = await doInvite(args, fake({ write: 'wall' }));
    assert.equal(wall.code, 76);
    const login = await doInvite(args, fake({ write: 'login' }));
    assert.equal(login.code, 77);
    const unsent = await doInvite(args, fake({ write: 'unsent' }));
    assert.equal(item(unsent, DY).notSent, true);
    const ignored = await doInvite(args, fake({ write: 'ignored' }));
    assert.equal(item(ignored, DY).outcome, 'ACCEPTED_UNVERIFIED');
    for (const x of [refuse, lost, empty, st, strange, wall, login, ignored]) assert.equal(postCount(x.platform), 1, 'sent once, never retried');
    for (const x of [refuse, lost, empty, st, strange, wall, login, unsent, ignored]) assert.ok(balanced(x));
    const reason = await doInvite(args, fake({ sampleReason: '部分商品未开启免费申样' }));
    assert.equal(item(reason, DY).outcome, 'VERIFIED_SUCCESS');
    assert.match(reason.json().notes.join('\n'), /the platform said about the products' samples: 「部分商品未开启免费申样」/);
    const badReason = fake();
    badReason.override = (payload, url, p) => (url.pathname === SEND
        ? (p.writes.push({ path: SEND, body: JSON.parse(payload.body) }), p.status[DY] = 2, answered(payload, envelope({ target_account: {}, sample_failed_reason: 'x' }))) : undefined);
    const rb = await doInvite(args, badReason);
    assert.equal(item(rb, DY).outcome, 'OBSERVED_DESIRED_STATE', 'an answer that cannot be read is never a clean success, even when the read-back shows the card');
});

test('another login: exit 79 and nothing else is asked', async () => {
    const p = fake({ shop: '9100000000000002' });
    const r = await doInvite([...BASE, '--execute', '--expect-shop-id', SHOP], p);
    assert.equal(r.code, 79);
    assert.deepEqual(p.log, ['GET /index/getUser']);
    assert.ok(balanced(r));
});

test('answers that changed shape stop the run before any write: SCHEMA_MISMATCH, nothing sent, every transport closed', async () => {
    const broken = [
        ['gate data a list', CHECK, (payload) => answered(payload, envelope([]))],
        ['popwindow_type a text', CHECK, (payload) => answered(payload, envelope({ popwindow_type: '1', connection_type: 1 }))],
        ['connection_type a text', CHECK, (payload) => answered(payload, envelope({ connection_type: '1' }))],
        ['shop_sender_info a list', CHECK, (payload) => answered(payload, envelope({ connection_type: 1, shop_sender_info: [] }))],
        ['is_open_feed a number', SENDER, (payload) => answered(payload, envelope({ invite_card_info: { product_feed: { is_show_feed: true, is_open_feed: 1 } } }))],
        ['ab map a list', AB, (payload) => answered(payload, envelope({ ab_params_map: [] }))],
        ['promotion_list an object', PROMOS, (payload) => answered(payload, envelope({ promotion_list: {} }))],
        ['popwindow_type null', CHECK, (payload) => answered(payload, envelope({ popwindow_type: null, connection_type: 1 }))],
        ['two status entries for the creator', STATUS, (payload) => { const id = JSON.parse(payload.body).receivers[0].account_id; return answered(payload, envelope([{ receiver: { account_id: id }, status: 1 }, { receiver: { account_id: id }, status: 2 }])); }],
        ['product_id a text', PROMOS, (payload) => answered(payload, envelope({ promotion_list: [{ product_id: 'abc' }] }))],
        ['apply_style a text', PROMOS, (payload) => answered(payload, envelope({ promotion_list: [{ product_id: P1, sample: { apply_style: '1' } }] }))],
        ['status data an object', STATUS, (payload) => answered(payload, envelope({}))],
        ['status for someone else', STATUS, (payload) => answered(payload, envelope([{ receiver: { account_id: 'someone-else' }, status: 1 }]))],
        ['status a text', STATUS, (payload) => answered(payload, envelope([{ receiver: { account_id: JSON.parse(payload.body).receivers[0].account_id }, status: '1' }]))],
    ];
    for (const [label, where, answer] of broken) {
        const p = fake();
        p.override = (payload, url) => (url.pathname === where ? answer(payload) : undefined);
        const r = await doInvite([...BASE, '--execute'], p);
        assert.equal(r.code, 1, label);
        assert.match(r.err, /SCHEMA_MISMATCH/, label);
        assert.equal(postCount(p), 0, label);
        assert.ok(balanced(r), label);
    }
});

test('usage errors are decided before any transport exists (exit 2, nothing made)', async () => {
    const bad = [
        [['--product', P1, '--content', TEXT, '--phone', '13800000000'], /--aweme-id <Douyin id> is required/],
        [['--aweme-id', 'a b', '--product', P1, '--content', TEXT, '--phone', '13800000000'], /--aweme-id must be a Douyin id/],
        [['--aweme-id', DY, '--content', TEXT, '--phone', '13800000000'], /--product <ids> is required/],
        [['--aweme-id', DY, '--product', [1, 2, 3, 4, 5, 6].map(productId).join(','), '--content', TEXT, '--phone', '13800000000'], /at most 5 at a time/],
        [['--aweme-id', DY, '--product', `${P1},${P1}`, '--content', TEXT, '--phone', '13800000000'], /the same id twice/],
        [['--aweme-id', DY, '--product', P1, '--phone', '13800000000'], /--content <text> is required/],
        [['--aweme-id', DY, '--product', P1, '--content', '   ', '--phone', '13800000000'], /--content must say something/],
        [['--aweme-id', DY, '--product', P1, '--content', 'x'.repeat(151), '--phone', '13800000000'], /at most 150 characters .*this one has 151/],
        [['--aweme-id', DY, '--product', P1, '--content', 'a\tb', '--phone', '13800000000'], /control character/],
        [['--aweme-id', DY, '--product', P1, '--content', TEXT, '--rights', 'free'], /--rights: "free" is not one of/],
        [['--aweme-id', DY, '--product', P1, '--content', TEXT, '--rights', 'free-sample,免费申样'], /names free-sample twice/],
        [['--aweme-id', DY, '--product', P1, '--content', TEXT], /give --phone, --wechat or both/],
        [['--aweme-id', DY, '--product', P1, '--content', TEXT, '--phone', '10800000000'], /--phone must be an 11-digit mobile number/],
        [['--aweme-id', DY, '--product', P1, '--content', TEXT, '--phone', '1380000000'], /--phone must be an 11-digit/],
        [['--aweme-id', DY, '--product', P1, '--content', TEXT, '--wechat', '1abcdef'], /--wechat must be 6 to 20/],
        [['--aweme-id', DY, '--product', P1, '--content', TEXT, '--wechat', 'abc'], /--wechat must be 6 to 20/],
    ];
    for (const [argv, why] of bad) {
        const p = fake();
        const r = await doInvite(argv, p);
        assert.equal(r.code, 2, `${argv.join(' ')}: ${r.err}`);
        assert.match(r.err, why, argv.join(' '));
        assert.equal(r.made, 0, argv.join(' '));
        assert.deepEqual(p.log, []);
    }
    // line breaks, 150 characters, the page's names for the rights, none: all fine
    const ok = await doInvite(['--aweme-id', DY, '--product', P1, '--content', `${'好'.repeat(148)}\n好`, '--wechat', '_shop-wx_2', '--rights', '专属高佣,视频素材支持'], fake());
    assert.equal(ok.code, 0, ok.err);
    assert.deepEqual(ok.json().request.body.invite_card.rights, [{ right: 1 }, { right: 4 }]);
    assert.deepEqual(parseRights('none', usageError), []);
    assert.deepEqual(parseRights('VIDEO-BOOST', usageError), [3]);
});

test('the request builder alone: the key order of the page, product_setting without orient_cos_ratio_detail (a product picked from the list has none), is_open_feed left out when undefined', () => {
    const body = inviteBody({ uid: 'u', content: 'c', rights: [2], products: [{ productId: '1', sampleStatus: 0 }], isOpenFeed: undefined, phone: undefined, wechat: 'w' });
    assert.equal(JSON.stringify(body), '{"account_id":"u","account_type":1,"invite_card":{"content":"c","rights":[{"right":2}],"product_ids":["1"],"product_setting":[{"product_id":"1","author_sample_status":0}]},"contact_info":{"phone":"","wechat":"w"},"event_param":{"client_form":"pc","web_did":"","seraph_did":"","x_pigeon_did":""},"entry_point":1}');
});

test('the help says what the command is: evidence grade B, an outward write, no http, never run against the real platform, the one deliberate difference', () => {
    assertWriteHelp(invite.help, 'author-invite');
    assert.match(invite.help, /OUTWARD: the creator receives it at once/);
    assert.match(invite.help, /EXCEPT event_param/);
    assert.match(invite.help, /restorable: false/);
});

// ------------------------------------------------------------------------------------------------------------------ the evidence

const ROOT = path.resolve(import.meta.dirname, '..');
const STORE = path.join(os.homedir(), 'Desktop', 'douyin-engineering-evidence', 'bundles', 'buyin');
const CITE = /^\/\/ CITE (\S+) @(\d+) (.+)$/gm;
const citesOf = (f) => [...fs.readFileSync(path.join(ROOT, 'src/commands/buyin', f), 'utf8').matchAll(CITE)].map((m) => ({ file: m[1], offset: Number(m[2]), excerpt: m[3] }));
const scripts = (() => {
    if (!fs.existsSync(STORE)) return null;
    const out = new Map();
    const walk = (d) => {
        for (const e of fs.readdirSync(d, { withFileTypes: true })) {
            const p = path.join(d, e.name);
            if (e.isDirectory()) walk(p); else if (p.endsWith('.js')) out.set(e.name, p);
        }
    };
    walk(STORE);
    return out;
})();

test('the helper cites the page\'s code: at least 50 lines, none twice, each a real excerpt of at most 300 characters', () => {
    const cites = citesOf('author-invite-common.mjs');
    assert.ok(cites.length >= 50, `${cites.length} cites`);
    const keys = cites.map((c) => `${c.file}@${c.offset}`);
    assert.equal(new Set(keys).size, keys.length, 'no line is cited twice');
    for (const c of cites) {
        assert.match(c.file, /^[\w.@-]+\.js$/, c.file);
        assert.ok(c.excerpt.length >= 20 && c.excerpt.length <= 300, `${c.file}@${c.offset}: ${c.excerpt.length} characters`);
        assert.doesNotMatch(c.excerpt, /\s$/);
    }
});

test('every CITE line is what the bundle store holds at that offset, word for word', (t) => {
    if (scripts === null) { t.skip('the bundle store is not on this machine'); return; }
    const wrong = [];
    for (const c of citesOf('author-invite-common.mjs')) {
        const file = scripts.get(c.file);
        if (!file) { wrong.push(`no script ${c.file} in the store`); continue; }
        const text = fs.readFileSync(file, 'utf8');
        if (!text.startsWith(c.excerpt, c.offset)) wrong.push(`${c.file} @${c.offset} does not hold "${c.excerpt.slice(0, 60)}…"`);
    }
    assert.deepEqual(wrong, []);
});

test('a preview and its execution are bound: --expect-status and --expect-popwindow from the preview stop the send (STATE_CONFLICT) when the status or the gate reads otherwise now', async () => {
    const bound = ['--expect-status', '1', '--expect-popwindow', '-1', '--execute'];
    const ok = await doInvite([...BASE, ...bound], fake());
    assert.equal(item(ok, DY).outcome, 'VERIFIED_SUCCESS', ok.err);
    // the gate now asks for a confirmation the preview did not show
    const gate = fake({ gate: { popwindow_type: 4, popwindow_text: '本周还剩3次', connection_type: 1, shop_sender_info: { remaining_connect_cnt: 3 } } });
    const g = await doInvite([...BASE, ...bound], gate);
    assert.equal(postCount(gate), 0);
    assert.equal(item(g, DY).outcome, 'STATE_CONFLICT');
    assert.match(item(g, DY).detail, /the approved baseline was 邀约带货 \(status 1\); gate -1, but this target currently reads 邀约带货 \(status 1\); gate 4/);
    // someone else invited the creator meanwhile
    const moved = fake({ status: { [DY]: 2 } });
    const m = await doInvite([...BASE, ...bound], moved);
    assert.equal(postCount(moved), 0);
    assert.equal(item(m, DY).outcome, 'STATE_CONFLICT');
    // and the same baseline between the plan read and the re-read just before the send
    const late = fake();
    let reads = 0;
    late.override = (payload, url, p) => { if (url.pathname === STATUS && (reads += 1) === 2) p.status[DY] = 2; return undefined; };
    const l = await doInvite([...BASE, ...bound], late);
    assert.equal(postCount(late), 0);
    assert.equal(item(l, DY).outcome, 'STATE_CONFLICT');
    for (const [argv, why] of [
        [['--expect-status', '1'], /together/],
        [['--expect-popwindow', '-1'], /together/],
        [['--expect-status', 'one', '--expect-popwindow', '-1'], /whole numbers/],
    ]) {
        const r = await doInvite([...BASE, ...argv], fake());
        assert.equal(r.code, 2, argv.join(' '));
        assert.match(r.err, why);
        assert.equal(r.made, 0);
    }
    for (const x of [ok, g, m, l]) assert.ok(balanced(x));
});

test('the page\'s own leniency: a failed defaults read is swallowed (the run goes on without defaults), a wall there still stops; an empty product list and an AB answer without data are read as the page reads them', async () => {
    const refused = fake();
    refused.override = (payload, url) => (url.pathname === SENDER ? answered(payload, { st: 2001, code: 2001, msg: '系统繁忙', data: {} }) : undefined);
    const r = await doInvite([...BASE, '--execute'], refused);
    assert.equal(item(r, DY).outcome, 'VERIFIED_SUCCESS', r.err);
    assert.equal(Object.hasOwn(refused.writes[0].body.invite_card, 'is_open_feed'), false, 'no defaults: the switch state is undefined, the key is left out');
    assert.match(r.json().readNotes.join('\n'), /the card defaults could not be read .*the page goes on without them/);
    // what else the page swallows (an error status, an answer that is not JSON, an empty 200), and what still stops (a login problem)
    for (const [label, answer] of [
        ['HTTP 500 with a refusal in the body', (payload) => answered(payload, { st: 500, code: 500, msg: 'x' }, { status: 500 })],
        ['HTTP 502 with no business code', (payload) => answered(payload, {}, { status: 502 })],
        ['not JSON', (payload) => answered(payload, null, { text: '<html>busy</html>' })],
        ['empty 200', (payload) => answered(payload, null, { text: '' })],
        ['data null', (payload) => answered(payload, envelope(null))],
        ['containers that are not objects', (payload) => answered(payload, envelope({ invite_card_info: 'x' }))],
        ['product_feed a text', (payload) => answered(payload, envelope({ invite_card_info: { product_feed: 'on' } }))],
    ]) {
        const p = fake();
        p.override = (payload, url) => (url.pathname === SENDER ? answer(payload) : undefined);
        const x = await doInvite([...BASE, '--execute'], p);
        assert.equal(item(x, DY).outcome, 'VERIFIED_SUCCESS', `${label}: ${x.err}`);
        assert.equal(Object.hasOwn(p.writes[0].body.invite_card, 'is_open_feed'), false, label);
    }
    const gone = fake();
    gone.override = (payload, url) => (url.pathname === SENDER ? answered(payload, { st: 10008, code: 10008, msg: '登录信息已失效，请重新登录', data: {} }) : undefined);
    const g77 = await doInvite([...BASE, '--execute'], gone);
    assert.equal(g77.code, 77, 'a login problem on the defaults read is not swallowed');
    assert.equal(postCount(gone), 0);
    const walled = fake();
    walled.override = (payload, url) => (url.pathname === SENDER ? answered(payload, {}, { status: 429 }) : undefined);
    const w = await doInvite([...BASE, '--execute'], walled);
    assert.equal(w.code, 76);
    assert.equal(postCount(walled), 0);
    const empty = fake();
    empty.override = (payload, url) => (url.pathname === PROMOS ? answered(payload, envelope({ promotion_list: null, total_count: 0 })) : undefined);
    const e = await doInvite([...BASE, '--execute'], empty);
    assert.equal(postCount(empty), 0);
    assert.match(item(e, DY).detail, /is not listed by 添加商品/);
    const noAb = fake({ ab: true });
    noAb.override = (payload, url) => (url.pathname === AB ? answered(payload, envelope(null)) : undefined);
    const a = await doInvite(BASE, noAb);
    assert.equal(a.json().abSwitch, false);
    assert.deepEqual(readsOf(noAb, PROMOS)[0].query, { page: '1', page_size: '5', query: P1 });
    // the counts the page only shows never stop a run: a count as a text is shown, a strange one is not
    const shown = await doInvite(BASE, fake({ gate: { popwindow_type: 4, connection_type: 1, shop_sender_info: { remaining_connect_cnt: '12', connect_author_level: [0, { x: 1 }, '1'] }, invite_notice_info: 'x' } }));
    assert.equal(shown.code, 0, shown.err);
    assert.equal(shown.json().gate.remaining, 12);
    assert.match(item(shown, DY).detail, /本周还剩 12 次 for LV0 \/ LV1/);
    const odd = await doInvite(BASE, fake({ gate: { popwindow_type: 4, connection_type: 1, shop_sender_info: { remaining_connect_cnt: { n: 1 } } } }));
    assert.equal(odd.code, 0, odd.err);
    assert.equal(odd.json().gate.remaining, null);
});
