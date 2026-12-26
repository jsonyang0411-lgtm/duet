// `sms-template` (the 新建模板 modal's submit and the 删除 button of 短信管理) against a simulated platform: GET crm/sms_template lists the custom templates 20 a page, POST ?from=ark creates one
// (status 0, in review), DELETE ?from=ark&id= removes one. Asserted: the page's way of making the content (signature, forced spaces around {短链接}, the suffix, the placeholders), its
// limits, the body and the query, the list read in full before and after, the page's rule that only a 已拒绝 template is deleted, and the outcomes that are not clean. No row of this list
// has been seen live (the account has none): the rows here are the page code's, with invented values.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    LINK_VARIABLE, MIN_CHARS, NICKNAME_VARIABLE, NOT_OFFERED, SIGNATURE_MAX, STATUS, TEXT_MAX, TITLE_MAX, UNSUBSCRIBE, checkShopName, checkText, checkTitle, composeContent, createBody,
    createQuery, deleteQuery, judgeSmsTemplate, observedAfter, readSmsTemplates, requestedAfter, reviewNote, signatureOf, smsTemplateCreateProblem, smsTemplateDeleteProblem, toDisplay,
    toWire,
} from '../src/ark/sms-template-write.mjs';
import { assertWriteRequest, writeEntry } from '../src/write-guard.mjs';
import { isReadRequest } from '../src/read-guard.mjs';
import { decodeXsCommon, profileForPath } from '../src/sign.mjs';
import * as cmd from '../src/commands/sms-template.mjs';
import { cli, fakeChrome } from './support/cli.mjs';
import { harness, ok, usage } from './support/http-harness.mjs';

const PATH = '/api/edith/crm/sms_template';
const SHOP = '卖家A';
const SIGNATURE = `【小红书】「${SHOP}」`;
const refused = (e) => e.code === 'WRITE_GUARD' && e.requestNotSent === true;
const mismatch = (e) => e.code === 'SCHEMA_MISMATCH';

/** A template row as the page's table reads it (invented values). */
const row = (id, name, content, status = 0, extra = {}) => ({ id, name, content, status, createTime: 1760000000000, ...extra });
const CONTENT = `${SIGNATURE}您好 $nickname$，点击 $shortLink$ 领取 ${UNSUBSCRIBE}`;

/** The simulated platform: the list (20 a page), create (a new row in review, or as configured), delete; it can ignore a write, rewrite the stored text, or answer no. */
function platform({ templates = [], ignore = false, answer, storeAs, createStatus = 0, riskWords, lieCount, extraFields = {}, listFail } = {}) {
    const st = { templates: templates.map((t) => ({ ...t })), writes: [], next: 700, listCalls: [] };
    const handler = (r) => {
        if (r.pathname !== PATH) throw new Error(`unexpected request ${r.method} ${r.pathname}`);
        if (r.method === 'GET') {
            st.listCalls.push(r.query);
            if (listFail) return listFail;
            const size = Number(r.query.pageSize);
            const page = Number(r.query.pageNo);
            return ok({ smsTemplates: st.templates.slice((page - 1) * size, page * size), count: lieCount ?? st.templates.length });
        }
        st.writes.push({ method: r.method, body: r.body, query: r.query, rawBody: r.rawBody, search: r.search });
        if (answer) return answer;
        if (!ignore) {
            if (r.method === 'POST') {
                st.next += 1;
                st.templates.push({
                    id: `tpl-${st.next}`, name: r.body.name, content: storeAs ? storeAs(r.body.content) : r.body.content, status: createStatus, createTime: 1760000500000,
                    ...(riskWords !== undefined ? { riskWords } : {}), ...extraFields,
                });
            } else st.templates = st.templates.filter((t) => String(t.id) !== r.query.id);
        }
        return ok({});
    };
    return { st, handler };
}
const run = async (opts, cfg, ctxExtra = {}) => {
    const p = platform(cfg);
    const h = harness(p.handler);
    Object.assign(h.ctx, ctxExtra);
    const out = await cmd.run(opts, h.ctx);
    return { out, r: out.result, h, st: p.st };
};
const create = { action: 'create', title: 'xhs-test 加购提醒', text: '您好 {小红书昵称}，点击{短链接}领取', 'shop-name': SHOP };
const paths = (h) => h.seen.map((s) => `${s.method}${s.method === 'GET' ? `?pageNo=${s.query.pageNo}` : ` ?${s.search.slice(1)}`}`);

// ════════ the pure parts ════════

test('the page\'s text rules: the rewrite table (case-insensitive, trimmed), the display variables back, the signature, and the content as the page puts it together', () => {
    assert.equal(toWire('你好 {短链接} {小红书昵称} {优惠券} {店铺名称}'), '你好 $shortLink$ $nickname$ $discount$ $shopName$');
    assert.equal(toWire('  {短链接}  '), '$shortLink$', 'trimmed');
    assert.equal(toWire(5), '');
    assert.equal(toDisplay(5), '');
    assert.equal(toDisplay('$shortLink$ $nickname$ $DISCOUNT$ $shopname$'), '{短链接} {小红书昵称} {优惠券} {店铺名称}', 'the list\'s display, case-insensitive');
    assert.equal(toDisplay(toWire('a {短链接} b')), 'a {短链接} b');
    assert.equal(signatureOf(SHOP), SIGNATURE);
    // exactly one space either side of the link, then " 拒收请回复R"
    assert.equal(composeContent({ signature: SIGNATURE, text: '您好{短链接}领取' }), `${SIGNATURE}您好 $shortLink$ 领取 ${UNSUBSCRIBE}`);
    assert.equal(composeContent({ signature: SIGNATURE, text: '您好   {短链接}   领取' }), `${SIGNATURE}您好 $shortLink$ 领取 ${UNSUBSCRIBE}`, 'the spaces around the link are forced to one each side');
    // a text that ENDS with the link keeps the page's two spaces (the forced one, then the suffix's own)
    assert.equal(composeContent({ signature: SIGNATURE, text: '点击{短链接}' }), `${SIGNATURE}点击 $shortLink$  ${UNSUBSCRIBE}`);
    assert.equal(composeContent({ signature: SIGNATURE, text: '{短链接}领取' }), `${SIGNATURE} $shortLink$ 领取 ${UNSUBSCRIBE}`, 'a leading link: the signature is followed by the forced space');
    assert.equal(composeContent({ signature: SIGNATURE, text: '您好 {小红书昵称}，{短链接}' }), `${SIGNATURE}您好 $nickname$， $shortLink$  ${UNSUBSCRIBE}`, 'only the link\'s spaces are forced');
    assert.equal(composeContent({ signature: SIGNATURE, text: 'a{短链接}b{短链接}c' }), `${SIGNATURE}a $shortLink$ b $shortLink$ c ${UNSUBSCRIBE}`);
    assert.deepEqual([LINK_VARIABLE, NICKNAME_VARIABLE, NOT_OFFERED], ['{短链接}', '{小红书昵称}', ['{店铺名称}', '{优惠券}']]);
    assert.deepEqual([TITLE_MAX, TEXT_MAX, SIGNATURE_MAX, MIN_CHARS, UNSUBSCRIBE], [20, 200, 20, 3, '拒收请回复R']);
});

test('--title / --text / --shop-name are held to the page\'s boxes: 3 to 20, at most 200 with {短链接} in it, no variable the modal does not offer, no placeholder typed by hand', () => {
    assert.equal(checkTitle('xhs-test 模板'), 'xhs-test 模板');
    assert.equal(checkTitle('abc'), 'abc');
    assert.equal(checkTitle('x'.repeat(20)).length, 20);
    for (const bad of [undefined, '', '   ', 'ab', 'x'.repeat(21), 'a\nb', 5]) assert.throws(() => checkTitle(bad), usage, String(bad));
    assert.equal(checkText('点击{短链接}'), '点击{短链接}');
    assert.equal(checkText(`${'字'.repeat(195)}{短链接}`).length, 200);
    for (const bad of [undefined, '', '   ', '没有链接变量', `${'字'.repeat(196)}{短链接}`, '点击{短链接} {优惠券}', '点击{短链接} {店铺名称}', '点击{短链接} $discount$', '$shortLink$', '点击{短链接}\u0007']) {
        assert.throws(() => checkText(bad), usage, JSON.stringify(bad));
    }
    assert.equal(checkText('第一行\n第二行 {短链接}').includes('\n'), true, 'a line break is what the page\'s box can hold');
    assert.equal(checkShopName(`  ${SHOP}  `), SHOP, 'trimmed');
    for (const bad of [undefined, '', '   ', 'a\nb']) assert.throws(() => checkShopName(bad), usage, String(bad));
    // the signature's 20 is a warning in the command, not a refusal: a longer name is accepted by the check, up to the tool's own sanity bound
    assert.equal(checkShopName('店'.repeat(30)).length, 30);
    assert.equal(checkShopName('店'.repeat(100)).length, 100);
    assert.throws(() => checkShopName('店'.repeat(101)), usage, 'a slip, not a shop name');
});

test('createBody is the page\'s body ({name, content} in that order); the queries carry from=ark (and id last) as the page\'s params do', () => {
    const b = createBody({ title: 'xhs-test 模板', content: CONTENT });
    assert.deepEqual(Object.keys(b), ['name', 'content']);
    assert.deepEqual(createQuery(), { from: 'ark' });
    assert.deepEqual(Object.keys(deleteQuery('tpl-1')), ['from', 'id']);
    assert.deepEqual(deleteQuery(55), { from: 'ark', id: '55' });
    for (const bad of [undefined, '', 'a b', 'a/b', 'x?y', null, {}]) assert.throws(() => deleteQuery(bad), usage, String(bad));
});

test('readSmsTemplates is strict: count and the list must be there, every row needs id, name, content and a numeric status; the names of the fields it does not know are reported, never values', () => {
    const good = readSmsTemplates({ count: 3, smsTemplates: [row('tpl-1', '甲乙丙', CONTENT, 1, { sellerId: 'SELLER-MARKER', riskWords: null }), row(7, '丁戊己', CONTENT, 2, { comment: '含敏感词' }), row(1, '庚辛壬', CONTENT, 0)] });
    assert.deepEqual([good.total, good.rows.map((r) => [r.id, r.status, r.statusName])], [3, [['tpl-1', 1, '已通过'], [7, 2, '已拒绝'], [1, 0, '待审核']]], 'a whole-number id of 1 is an id');
    assert.deepEqual(good.rows.slice(0, 2).map((r) => [r.comment, r.riskWords, r.createTime]), [[null, null, 1760000000000], ['含敏感词', null, 1760000000000]], 'the table\'s columns and the status cell\'s two reasons');
    assert.deepEqual(good.otherFields, ['sellerId'], 'a field name, not its value');
    assert.equal(JSON.stringify(good).includes('SELLER-MARKER'), false, 'the account\'s own id is not in the reading');
    assert.equal(readSmsTemplates({ count: 0, smsTemplates: [] }).rows.length, 0, 'a present empty list is "no template"');
    assert.equal(readSmsTemplates({ count: 1, smsTemplates: [row('t1', 'abc', CONTENT, 9)] }).rows[0].statusName, null, 'a status the page has no word for is kept as a number');
    for (const bad of [
        null, [], { smsTemplates: [] }, { count: 1 }, { count: -1, smsTemplates: [] }, { count: '2', smsTemplates: [] }, { count: 0, smsTemplates: 'x' },
        { count: 1, smsTemplates: [null] }, { count: 1, smsTemplates: [{ name: 'a', content: 'b', status: 0 }] }, { count: 1, smsTemplates: [{ id: 'a b', name: 'a', content: 'b', status: 0 }] },
        { count: 1, smsTemplates: [{ id: 't', content: 'b', status: 0 }] }, { count: 1, smsTemplates: [{ id: 't', name: 'a', status: 0 }] }, { count: 1, smsTemplates: [{ id: 't', name: 'a', content: 'b' }] },
        { count: 1, smsTemplates: [{ id: 't', name: 'a', content: 'b', status: '0' }] },
        { count: 2, smsTemplates: [row('t', 'a', 'b'), row('t', 'c', 'd')] },
        { count: 1, smsTemplates: [row(0, 'a', 'b')] },          // the page: a falsy id is "要删除的模板缺少id"
    ]) assert.throws(() => readSmsTemplates(bad), mismatch, JSON.stringify(bad)?.slice(0, 70));
});

test('reviewNote is the page\'s sensitiveText: the comment, else the sensitive words of riskWords (a JSON list), else 未知原因; only for a 已拒绝 template', () => {
    const base = { status: STATUS.REJECTED, comment: null, riskWords: null };
    assert.equal(reviewNote({ ...base, comment: '内容不合规' }), '内容不合规');
    assert.equal(reviewNote({ ...base, riskWords: JSON.stringify([{ word_value: '词甲' }, { word_value: '词乙' }, { word_value: '' }]) }), '包含敏感词： 词甲,词乙');
    assert.equal(reviewNote({ ...base, riskWords: [{ word_value: '词丙' }] }), '包含敏感词： 词丙', 'a list that is not text');
    assert.equal(reviewNote({ ...base, comment: '  ', riskWords: 'not json' }), '未知原因');
    assert.equal(reviewNote({ ...base }), '未知原因');
    assert.equal(reviewNote({ ...base, status: STATUS.PENDING, comment: 'x' }), null);
    assert.equal(reviewNote({ ...base, status: STATUS.APPROVED }), null);
});

test('judgeSmsTemplate: the same title and text in review or approved is already there (a rejected one is not); a delete of an id that is not there is already gone; only a 已拒绝 template is deleted', () => {
    const rows = [row('t1', 'xhs-test 甲', CONTENT, 0), row('t2', 'xhs-test 乙', CONTENT, 1), row('t3', 'xhs-test 丙', CONTENT, 2)];
    assert.equal(judgeSmsTemplate('create', { rows, title: 'xhs-test 甲', content: CONTENT }).atDesired, true);
    assert.equal(judgeSmsTemplate('create', { rows, title: 'xhs-test 乙', content: CONTENT }).atDesired, true);
    assert.deepEqual(judgeSmsTemplate('create', { rows, title: 'xhs-test 丙', content: CONTENT }), {}, 'the same words that were rejected may be submitted again');
    assert.deepEqual(judgeSmsTemplate('create', { rows, title: 'xhs-test 甲', content: `${CONTENT}x` }), {}, 'the same title over other words is another template');
    assert.equal(judgeSmsTemplate('create', { rows: [row('t9', 'xhs-test 甲', toDisplay(CONTENT), 0)], title: 'xhs-test 甲', content: CONTENT }).atDesired, true, 'a stored text shown in its display form is the same text');
    assert.equal(judgeSmsTemplate('delete', { rows, id: 'gone' }).atDesired, true);
    assert.equal(judgeSmsTemplate('delete', { rows, id: 't3' }).row.id, 't3');
    assert.match(judgeSmsTemplate('delete', { rows, id: 't1' }).conflict, /待审核.*删除 only for a 已拒绝/);
    assert.match(judgeSmsTemplate('delete', { rows, id: 't2' }).conflict, /已通过/);
    assert.match(judgeSmsTemplate('delete', { rows: [row('t4', 'abc', CONTENT, 7)], id: 't4' }).conflict, /status 7/);
    assert.equal(judgeSmsTemplate('delete', { rows: [row(5, 'abc', CONTENT, 2)], id: '5' }).row.id, 5, 'ids are compared as text');
});

test('observedAfter / requestedAfter: a create shows a NEW template with the title and the stored text and one more; a delete shows the id gone and one less', () => {
    const before = [row('t1', 'xhs-test 甲', CONTENT, 1)];
    const mine = row('t2', 'xhs-test 乙', CONTENT, 0);
    assert.deepEqual(requestedAfter('create', { before, title: 'xhs-test 乙', content: CONTENT }), { nameOfNew: 'xhs-test 乙', contentOfNew: CONTENT, count: 2 });
    const seen = observedAfter('create', { before, after: [...before, mine], title: 'xhs-test 乙', content: CONTENT });
    assert.deepEqual([seen.id, seen.observed, seen.info.status, seen.info.statusName], ['t2', { nameOfNew: 'xhs-test 乙', contentOfNew: CONTENT, count: 2 }, 0, '待审核']);
    assert.deepEqual(observedAfter('create', { before, after: before, title: 'xhs-test 乙', content: CONTENT }).observed, { nameOfNew: undefined, contentOfNew: undefined, count: 1 });
    assert.equal(observedAfter('create', { before, after: [...before, { ...mine, name: 'other' }], title: 'xhs-test 乙', content: CONTENT }).id, null, 'a new template with another title is not this one');
    const altered = observedAfter('create', { before, after: [...before, { ...mine, content: `${CONTENT}x` }], title: 'xhs-test 乙', content: CONTENT });
    assert.deepEqual([altered.id, altered.observed.nameOfNew, altered.observed.contentOfNew], ['t2', 'xhs-test 乙', `${CONTENT}x`], 'a new template with the title and other text is the one just made, read back differently');
    const pair = observedAfter('create', { before, after: [...before, { ...mine, id: 't3', content: `${CONTENT}x` }, mine], title: 'xhs-test 乙', content: CONTENT });
    assert.equal(pair.id, 't2', 'with two new templates of the title, the one with the text asked for');
    assert.equal(observedAfter('create', { before: [mine], after: [mine], title: 'xhs-test 乙', content: CONTENT }).id, null, 'a template that was already there is not the one just made');
    const rejected = observedAfter('create', { before, after: [...before, row('t3', 'xhs-test 乙', CONTENT, 2, { comment: '不合规' })], title: 'xhs-test 乙', content: CONTENT });
    assert.equal(rejected.info.reviewNote, '不合规');
    assert.deepEqual(requestedAfter('delete', { before }), { present: false, count: 0 });
    assert.deepEqual(observedAfter('delete', { before, after: [], id: 't1' }), { id: 't1', observed: { present: false, count: 0 } });
    assert.equal(observedAfter('delete', { before, after: before, id: 't1' }).observed.present, true);
});

// ════════ the registry ════════

test('the registry: the create is held to the page\'s body and query (the signature, the suffix, $shortLink$, nothing the modal does not offer), the delete to ?from=ark&id= with no body; neither is a read; the path is signed as ark', () => {
    const url = (qs) => `https://ark.xiaohongshu.com${PATH}${qs}`;
    const post = (body, qs = '?from=ark') => ({ method: 'POST', url: url(qs), body: JSON.stringify(body) });
    const good = createBody({ title: 'xhs-test 模板', content: CONTENT });
    assert.equal(assertWriteRequest(post(good), 'users.sms_template.create').id, 'users.sms_template.create');
    assert.equal(assertWriteRequest(post(createBody({ title: 'abc', content: `${SIGNATURE}$shortLink$ ${UNSUBSCRIBE}` })), 'users.sms_template.create').id, 'users.sms_template.create');
    for (const [bad, why] of [
        [{ ...good, id: 'x' }, 'a key the page does not send'], [{ ...good, name: '' }, 'no title'], [{ ...good, name: '  ' }, 'a blank title'], [{ ...good, name: 'ab' }, 'a title under 3'],
        [{ ...good, name: 'x'.repeat(21) }, 'a title over 20'], [{ ...good, name: 'a\nb' }, 'a two-line title'], [{ ...good, name: 5 }, 'a title that is not text'], [{ ...good, content: 5 }, 'content that is not text'],
        [{ ...good, content: `您好 $shortLink$ ${UNSUBSCRIBE}` }, 'no signature'], [{ ...good, content: '【小红书】「」点击 $shortLink$ 拒收请回复R' }, 'an empty shop name in the signature'],
        [{ ...good, content: `${SIGNATURE}点击 $shortLink$` }, 'no suffix'], [{ ...good, content: `${SIGNATURE}点击 $shortLink$ ${UNSUBSCRIBE} ` }, 'untrimmed'],
        [{ ...good, content: `${SIGNATURE}点击 ${UNSUBSCRIBE}` }, 'no short-link placeholder'], [{ ...good, content: `${SIGNATURE}点击 {短链接} $shortLink$ ${UNSUBSCRIBE}` }, 'a display variable left in'],
        [{ ...good, content: `${SIGNATURE}点击 {小红书昵称} $shortLink$ ${UNSUBSCRIBE}` }, 'the nickname variable left in'], [{ ...good, content: `${SIGNATURE}点击 $discount$ $shortLink$ ${UNSUBSCRIBE}` }, 'a placeholder the modal does not offer'],
        [{ ...good, content: `${SIGNATURE}点击 $shopName$ $shortLink$ ${UNSUBSCRIBE}` }, 'the shop-name placeholder'], [{ ...good, content: `${SIGNATURE}点击 {优惠券} $shortLink$ ${UNSUBSCRIBE}` }, 'the coupon variable'],
    ]) assert.throws(() => assertWriteRequest(post(bad), 'users.sms_template.create'), refused, why);
    for (const qs of ['', '?from=other', '?from=ark&x=1', '?x=1', '?from=ark&from=ark']) assert.throws(() => assertWriteRequest(post(good, qs), 'users.sms_template.create'), refused, qs);
    assert.throws(() => assertWriteRequest({ method: 'PUT', url: url('?from=ark'), body: JSON.stringify(good) }, 'users.sms_template.create'), refused);
    const del = (qs, body) => ({ method: 'DELETE', url: url(qs), ...(body !== undefined ? { body } : {}) });
    assert.equal(assertWriteRequest(del('?from=ark&id=tpl-1'), 'users.sms_template.delete').id, 'users.sms_template.delete');
    assert.equal(assertWriteRequest(del('?id=tpl-1&from=ark'), 'users.sms_template.delete').id, 'users.sms_template.delete', 'the key order is not the guard\'s business');
    for (const bad of [del(''), del('?from=ark'), del('?id=tpl-1'), del('?from=ark&id='), del('?from=ark&id=a%2Fb'), del('?from=other&id=tpl-1'), del('?from=ark&id=t&id=u'), del('?from=ark&id=t&x=1'), del('?from=ark&id=t', '{}')]) {
        assert.throws(() => assertWriteRequest(bad, 'users.sms_template.delete'), refused, bad.url);
    }
    // the same path is a read only by GET; the writes are not reads
    for (const m of ['POST', 'DELETE', 'PUT']) assert.equal(isReadRequest(m, PATH, '{}'), false, m);
    assert.equal(isReadRequest('GET', PATH), true);
    assert.equal(isReadRequest('POST', '/api/edith/crm/sms_test_send', '{}'), false, 'the test send is no read, and no write is registered for it');
    assert.equal(profileForPath(PATH).appId, 'ark');
    const create_ = writeEntry('users.sms_template.create');
    const delete_ = writeEntry('users.sms_template.delete');
    // the create has a real run (2026-10-15, VALIDATION F54: a test template, in review); the delete has none (the page offers it only for a 已拒绝 template)
    assert.deepEqual([create_.risk, create_.undo, delete_.risk, delete_.undo, create_.live, delete_.live], ['internal', 'users.sms_template.delete', 'internal', null, { date: '2026-10-15', section: '三十四' }, null]);
    assert.deepEqual([create_.read, delete_.read, create_.query, delete_.query], ['sms-templates', 'sms-templates', ['from'], ['from', 'id']]);
    assert.equal(smsTemplateCreateProblem(good, { from: 'ark' }), null);
    assert.equal(smsTemplateDeleteProblem({ from: 'ark', id: 'tpl_1-A' }), null);
    // the check on its own (the registry's key list would refuse an extra key too)
    assert.match(smsTemplateCreateProblem({ ...good, extra: 1 }, { from: 'ark' }), /carries extra/);
    assert.match(smsTemplateCreateProblem({ ...good, content: 5 }, { from: 'ark' }), /content must be a text/);
    assert.equal(smsTemplateCreateProblem({ ...good, name: 'x'.repeat(20) }, { from: 'ark' }), null, 'a title of exactly the box\'s 20');
    assert.match(smsTemplateCreateProblem({ ...good, name: 'x'.repeat(21) }, { from: 'ark' }), /takes 20/);
    assert.match(smsTemplateDeleteProblem({ from: 'ark' }), /id must be/);
    assert.match(smsTemplateDeleteProblem({ id: 't1' }), /from=ark/);
});

test('the page\'s "continue / bypass" flags are never carried: a body or a query with one is refused by the guard, whatever the rest of it is', () => {
    const url = (qs) => `https://ark.xiaohongshu.com${PATH}${qs}`;
    const good = createBody({ title: 'xhs-test 模板', content: CONTENT });
    for (const flag of ['confirmDelivery', 'confirm_delivery', 'bypassExpressNoVerification', 'bypass_express_no_verification', 'ignoreWarning', 'ignore_warning', 'ignoreNotice', 'ignore_notice', 'force', 'skipCheck', 'skip_check']) {
        assert.throws(() => assertWriteRequest({ method: 'POST', url: url('?from=ark'), body: JSON.stringify({ ...good, [flag]: true }) }, 'users.sms_template.create'), refused, `body ${flag}`);
        assert.throws(() => assertWriteRequest({ method: 'POST', url: url(`?from=ark&${flag}=true`), body: JSON.stringify(good) }, 'users.sms_template.create'), refused, `query ${flag}`);
        assert.throws(() => assertWriteRequest({ method: 'DELETE', url: url(`?from=ark&id=t1&${flag}=true`) }, 'users.sms_template.delete'), refused, `delete ${flag}`);
    }
});

test('no registered write is the test send, and the only plan writes are the two of operation-plan: nothing in this command\'s code builds a path of sms_test_send or of crm/activity', async () => {
    const { WRITES } = await import('../src/write-guard.mjs');
    assert.equal(WRITES.some((w) => /sms_test_send/.test(w.path)), false);
    assert.deepEqual(WRITES.filter((w) => /\/crm\/activity/.test(w.path)).map((w) => w.id).sort(), ['users.plan.cancel', 'users.plan.create']);
    const fs = await import('node:fs');
    for (const f of ['../src/commands/sms-template.mjs', '../src/ark/sms-template-write.mjs']) {
        const code = fs.readFileSync(new URL(f, import.meta.url), 'utf8').split('\n').filter((l) => !/^\s*\/\//.test(l)).join('\n');
        assert.equal(/(edith:\/|\/api\/edith\/)crm\/(sms_test_send|activity)/.test(code), false, `${f} builds no path of the test send or of a plan`);
    }
});

// ════════ the command ════════

test('preview: the exact create (the content as the page composes it, ?from=ark) or the DELETE with its id; nothing read, nothing sent; the limits and the reach are said', async () => {
    const c = await run({ ...create }, {});
    assert.deepEqual([c.h.seen.length, c.r.summary.overall, c.r.write.id, c.r.executed], [0, 'PREVIEW_ONLY', 'users.sms_template.create', false]);
    const it = c.r.items[0];
    assert.equal(it.request.url, 'https://ark.xiaohongshu.com/api/edith/crm/sms_template?from=ark');
    assert.deepEqual(it.request.body, { name: 'xhs-test 加购提醒', content: `${SIGNATURE}您好 $nickname$，点击 $shortLink$ 领取 ${UNSUBSCRIBE}` });
    assert.deepEqual([c.r.title, c.r.contentLength, c.r.signatureLength], ['xhs-test 加购提醒', [...it.request.body.content].length, [...SIGNATURE].length]);
    assert.match(c.r.reaches, /nobody/);
    assert.equal('warnings' in c.r, false);
    assert.equal('undo' in it, false, 'no id yet: no undo hint in a preview');
    const d = await run({ action: 'delete', id: 'tpl-9' }, {});
    assert.deepEqual([d.h.seen.length, d.r.write.id, d.r.items[0].request], [0, 'users.sms_template.delete', { method: 'DELETE', url: 'https://ark.xiaohongshu.com/api/edith/crm/sms_template?from=ark&id=tpl-9' }]);
    assert.equal(it.targetId, null, 'a create has no id yet');
    assert.match(c.r.note, /new template is reviewed by the platform/);
    assert.equal(d.r.items[0].targetId, 'tpl-9');
    assert.match(d.r.note, /sends the delete only for a 已拒绝 template/);
    const long = await run({ ...create, 'shop-name': '店'.repeat(30) }, {});
    assert.match(long.r.warnings[0], /店铺签名 box says 20/);
    // 【小红书】「」 is 7 characters: a shop name of 13 makes the 20 the box says, one more is over
    assert.equal('warnings' in (await run({ ...create, 'shop-name': '店'.repeat(13) }, {})).r, false);
    assert.equal('warnings' in (await run({ ...create, 'shop-name': '店'.repeat(14) }, {})).r, true);
});

test('create: the whole list is read (two pages of 20), ONE POST is sent as the page sends it, the list is read again; a NEW template with the title and the stored text and one more → VERIFIED_SUCCESS, the review state reported, and the undo is the delete', async () => {
    const existing = Array.from({ length: 21 }, (_, i) => row(`E${i}`, `existing ${i}`, `${SIGNATURE}别的 $shortLink$ ${UNSUBSCRIBE}`, 1));
    const { r, h, st, out } = await run({ ...create, execute: true }, { templates: existing });
    assert.deepEqual(paths(h), ['GET?pageNo=1', 'GET?pageNo=2', 'POST ?from=ark', 'GET?pageNo=1', 'GET?pageNo=2'], '21 templates are two pages of 20; a create reads nothing else');
    assert.deepEqual(h.seen[0].query, { pageNo: '1', pageSize: '20', name: '', custom: 'true', from: 'ark' });
    assert.equal(h.seen[2].rawBody, JSON.stringify({ name: 'xhs-test 加购提醒', content: `${SIGNATURE}您好 $nickname$，点击 $shortLink$ 领取 ${UNSUBSCRIBE}` }));
    const it = r.items[0];
    assert.deepEqual([it.outcome, out.exitCode, st.templates.length, it.targetId], ['VERIFIED_SUCCESS', 0, 22, `tpl-${st.next}`]);
    assert.deepEqual(it.readBack.matched, ['nameOfNew', 'contentOfNew', 'count']);
    assert.deepEqual(it.state, { templates: { before: 21, after: 22 }, review: '待审核' });
    assert.match(it.undo, /^xhs sms-template --action delete --id tpl-701 --execute/);
    assert.match(it.undo, /once the review has rejected the template/, 'the undo says it is only available once the review rejected the template');
    assert.equal(h.notes.some((n) => /^\[WRITE\]/.test(n)), true);
});

test('create: the platform keeping the stored text in its display form is the same text; another stored text is not what was asked; a platform that ignores the write → ACCEPTED_UNVERIFIED with the recheck', async () => {
    const shown = await run({ ...create, execute: true }, { storeAs: toDisplay });
    assert.equal(shown.r.items[0].outcome, 'VERIFIED_SUCCESS');
    const other = await run({ ...create, execute: true }, { storeAs: (c) => `${c}!` });
    assert.equal(other.r.items[0].outcome, 'ACCEPTED_UNVERIFIED');
    assert.deepEqual(other.r.items[0].readBack.matched, ['nameOfNew', 'count']);
    assert.deepEqual(other.r.items[0].readBack.mismatched.map((m) => m.field), ['contentOfNew'], 'the new template is found by its title; its text is not what was asked');
    assert.equal(other.r.items[0].targetId, `tpl-${other.st.next}`, 'and its id is known');
    assert.match(other.r.items[0].undo, /--id tpl-/);
    const ignored = await run({ ...create, execute: true }, { ignore: true });
    assert.equal(ignored.r.items[0].outcome, 'ACCEPTED_UNVERIFIED');
    assert.equal(ignored.out.exitCode, 1);
    assert.match(ignored.r.items[0].recheck, /xhs sms-templates --raw/);
    assert.deepEqual(ignored.h.sleeps, [2000, 2000, 2000], 'a read-back that is not at the request is read again (only reads), up to three times, two seconds apart');
    assert.equal(ignored.st.writes.length, 1, 'the write is never repeated');
});

test('create: a template the platform rejects at once is still the template just made (VERIFIED, with the platform\'s reasons in the result); in review or approved already → NO_CHANGE_NEEDED; the same words once rejected are submitted again', async () => {
    const rejected = await run({ ...create, execute: true }, { createStatus: 2, riskWords: JSON.stringify([{ word_value: '词甲' }]) });
    assert.equal(rejected.r.items[0].outcome, 'VERIFIED_SUCCESS');
    assert.equal(rejected.r.items[0].readBack.info.reviewNote, '包含敏感词： 词甲');
    assert.equal(rejected.r.items[0].state.review, '已拒绝');
    for (const status of [0, 1]) {
        const same = await run({ ...create, execute: true }, { templates: [row('t1', 'xhs-test 加购提醒', `${SIGNATURE}您好 $nickname$，点击 $shortLink$ 领取 ${UNSUBSCRIBE}`, status)] });
        assert.deepEqual([same.r.items[0].outcome, same.st.writes.length], ['NO_CHANGE_NEEDED', 0], `status ${status}`);
    }
    const again = await run({ ...create, execute: true }, { templates: [row('t1', 'xhs-test 加购提醒', `${SIGNATURE}您好 $nickname$，点击 $shortLink$ 领取 ${UNSUBSCRIBE}`, 2)] });
    assert.deepEqual([again.r.items[0].outcome, again.st.writes.length, again.st.templates.length], ['VERIFIED_SUCCESS', 1, 2]);
});

test('create: a platform that says no → FAILED with its words (nothing else is sent); a success with a code not seen is not a refusal: the read-back decides', async () => {
    const no = await run({ ...create, execute: true }, { answer: { code: -1, success: false, msg: '短信内容不合规' } });
    assert.equal(no.r.items[0].outcome, 'FAILED');
    assert.match(no.r.items[0].detail, /短信内容不合规/);
    assert.deepEqual([no.out.exitCode, no.st.writes.length, no.st.templates.length], [1, 1, 0]);
    const odd = await run({ ...create, execute: true }, { answer: { code: 100, success: true, msg: '提交成功' } });
    // the platform did not apply it (no new row) and its answer carried no clear verdict: not a success
    assert.notEqual(odd.r.items[0].outcome, 'VERIFIED_SUCCESS');
    assert.equal(odd.st.writes.length, 1);
});

test('delete: the last template of the list leaves zero — the state says after 0, not "unknown"', async () => {
    const { r, st } = await run({ action: 'delete', id: 't1', execute: true }, { templates: [row('t1', 'xhs-test 甲', CONTENT, 2)] });
    assert.deepEqual([r.items[0].outcome, st.templates.length, r.items[0].state], ['VERIFIED_SUCCESS', 0, { templates: { before: 1, after: 0 } }]);
});

test('delete: only a 已拒绝 template — ONE DELETE with from and id in the URL and no body, the list read again; the id gone and one less → VERIFIED_SUCCESS (the id as the list gave it, a number stays a number)', async () => {
    const { r, h, st, out } = await run({ action: 'delete', id: '4401', execute: true }, { templates: [row(4401, 'xhs-test 甲', CONTENT, 2, { comment: '不合规' }), row('t8', 'xhs-test 乙', CONTENT, 1)] });
    assert.deepEqual(paths(h), ['GET?pageNo=1', 'DELETE ?from=ark&id=4401', 'GET?pageNo=1']);
    assert.equal(h.seen[1].rawBody, null);
    assert.deepEqual([r.items[0].outcome, out.exitCode, st.templates.map((t) => t.id)], ['VERIFIED_SUCCESS', 0, ['t8']]);
    assert.equal('undo' in r.items[0], false, 'a deleted template has no undo (a create makes a new one for a new review)');
    assert.deepEqual(r.items[0].state, { templates: { before: 2, after: 1 } });
});

test('delete: a template in review or approved is STATE_CONFLICT (the page offers no 删除 for it), an id that is not there is NO_CHANGE_NEEDED — nothing is sent for either', async () => {
    for (const [status, word] of [[0, '待审核'], [1, '已通过']]) {
        const x = await run({ action: 'delete', id: 't1', execute: true }, { templates: [row('t1', 'xhs-test 甲', CONTENT, status)] });
        assert.equal(x.r.items[0].outcome, 'STATE_CONFLICT', word);
        assert.match(x.r.items[0].detail, new RegExp(`${word}.*删除 only for a 已拒绝`));
        assert.deepEqual([x.st.writes.length, x.st.templates.length, x.out.exitCode], [0, 1, 1]);
    }
    const gone = await run({ action: 'delete', id: 'nope', execute: true }, { templates: [row('t1', 'xhs-test 甲', CONTENT, 2)] });
    assert.deepEqual([gone.r.items[0].outcome, gone.st.writes.length, gone.out.exitCode], ['NO_CHANGE_NEEDED', 0, 0]);
});

test('delete: a platform that says no → FAILED with its words; one that says ok without applying it → ACCEPTED_UNVERIFIED with the recheck', async () => {
    const templates = [row('t1', 'xhs-test 甲', CONTENT, 2)];
    const no = await run({ action: 'delete', id: 't1', execute: true }, { templates, answer: { code: -1, success: false, msg: '模板正在使用' } });
    assert.equal(no.r.items[0].outcome, 'FAILED');
    assert.match(no.r.items[0].detail, /模板正在使用/);
    const ignored = await run({ action: 'delete', id: 't1', execute: true }, { templates, ignore: true });
    assert.equal(ignored.r.items[0].outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(ignored.r.items[0].recheck, /xhs sms-templates/);
});

test('a list that cannot be read whole, or whose rows are not the page\'s, stops the run before anything is sent', async () => {
    const existing = Array.from({ length: 21 }, (_, i) => row(`E${i}`, `existing ${i}`, CONTENT, 1));
    for (const opts of [{ ...create }, { action: 'delete', id: 'E1' }]) {
        const { r, st, out } = await run({ ...opts, execute: true }, { templates: existing, lieCount: 50 });
        assert.deepEqual([r.items[0].outcome, r.items[0].notSent, st.writes.length, out.exitCode], ['FAILED', true, 0, 1], opts.action);
        assert.match(r.items[0].detail, /not read whole/);
    }
    // the table is read up to 50 pages of 20: a longer list is not read whole, and nothing is sent
    const huge = Array.from({ length: 1001 }, (_, i) => row(`E${i}`, `existing ${i}`, CONTENT, 1));
    const cap = await run({ ...create, execute: true }, { templates: huge });
    assert.deepEqual([cap.r.items[0].outcome, cap.r.items[0].notSent, cap.st.writes.length, cap.st.listCalls.length], ['FAILED', true, 0, 50]);
    const shape = await run({ ...create, execute: true }, { templates: [{ id: 't1', name: 'abc', content: CONTENT }] });
    assert.deepEqual([shape.r.items[0].outcome, shape.r.items[0].notSent, shape.st.writes.length], ['FAILED', true, 0]);
    assert.match(shape.r.items[0].detail, /numeric status/);
});

test('the unknown fields of the rows are reported by name only, and the account\'s own ids and people are in no result', async () => {
    const t = row('t1', 'xhs-test 甲', CONTENT, 1, { sellerId: 'SELLER-MARKER-9', createUser: { userId: 'USER-MARKER-9', nickname: 'NICK-MARKER-9' } });
    const { r } = await run({ ...create, title: 'xhs-test 乙', execute: true }, { templates: [t], extraFields: { sellerId: 'SELLER-MARKER-9' } });
    assert.equal(r.items[0].outcome, 'VERIFIED_SUCCESS');
    assert.deepEqual(r.items[0].state.otherRowFields, ['createUser', 'sellerId']);
    const text = JSON.stringify(r);
    for (const marker of ['SELLER-MARKER-9', 'USER-MARKER-9', 'NICK-MARKER-9']) assert.equal(text.includes(marker), false, marker);
});

test('every request of the command (the list reads and the write) is signed as ark, the application of the page', async () => {
    const { h } = await run({ ...create, execute: true }, {});
    assert.equal(h.seen.length, 3);
    for (const s of h.seen) assert.equal(decodeXsCommon(s.headers['x-s-common']).x3, 'ark', `${s.method} ${s.pathname}`);
});

test('usage is checked before anything is read or sent; a write never goes over direct HTTP', async () => {
    const bad = [
        {}, { ...create, site: '' }, { action: 'edit' }, { action: 'edit', id: 't1' }, { ...create, action: 'edit' }, { action: 'create' }, { action: 'create', title: 'xhs-test 甲' }, { action: 'create', title: 'xhs-test 甲', text: '点击{短链接}' }, { ...create, title: 'ab' }, { ...create, title: 'x'.repeat(21) },
        { ...create, text: '没有变量' }, { ...create, text: `${'字'.repeat(200)}{短链接}` }, { ...create, text: '点击{短链接}{优惠券}' }, { ...create, 'shop-name': '' }, { ...create, id: 't1' },
        { action: 'delete' }, { action: 'delete', id: 'a b' }, { action: 'delete', id: 't1', title: 'xhs-test 甲' }, { action: 'delete', id: 't1', text: '{短链接}' }, { action: 'delete', id: 't1', 'shop-name': SHOP },
    ];
    for (const opts of bad) {
        const h = harness(() => { throw new Error('nothing should be sent'); });
        await assert.rejects(() => cmd.run({ ...opts, execute: true }, h.ctx), usage, JSON.stringify(opts));
        assert.equal(h.seen.length, 0);
    }
    const h = harness(() => { throw new Error('nothing should be sent'); });
    await assert.rejects(() => cmd.run({ ...create, site: '' }, h.ctx), usage, 'a preview names a site too');
    await assert.rejects(() => cmd.run({ ...create, execute: true, transport: 'http' }, h.ctx), usage);
    await assert.rejects(() => cmd.run({ action: 'delete', id: 't1', execute: true }, { ...h.ctx, env: { XHS_TRANSPORT: 'http' } }), usage);
    assert.deepEqual([h.seen.length, h.notes], [0, []]);
});

test('through the CLI: bad options exit 2 without touching the browser; the previews need no browser; the command is listed', async () => {
    const chrome = await fakeChrome();
    try {
        for (const argv of [['sms-template'], ['sms-template', '--action', 'create'], ['sms-template', '--action', 'create', '--title', 'xhs-test 甲', '--text', '没有变量', '--shop-name', SHOP], ['sms-template', '--action', 'delete'],
            ['sms-template', '--action', 'delete', '--id', 't1', '--bogus', '1']]) {
            assert.equal((await cli(argv, { XHS_CDP_ENDPOINT: chrome.endpoint })).code, 2, argv.join(' '));
        }
        const pre = await cli(['sms-template', '--action', 'create', '--title', 'xhs-test 甲乙', '--text', '点击{短链接}', '--shop-name', SHOP], { XHS_CDP_ENDPOINT: chrome.endpoint });
        assert.equal(pre.code, 0);
        assert.equal(JSON.parse(pre.stdout).items[0].request.body.content, `${SIGNATURE}点击 $shortLink$  ${UNSUBSCRIBE}`);
        assert.equal(chrome.count(), 0);
        assert.match((await cli(['--help'], {})).stdout, /\n  sms-template /);
    } finally { await chrome.close(); }
});
