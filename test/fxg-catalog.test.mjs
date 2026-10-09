import { test } from 'node:test';
import assert from 'node:assert/strict';
import { main } from '../src/cli.mjs';
import { LOGOUT_PAGES } from '../src/sites.mjs';
import * as menu from '../src/commands/fxg/menu.mjs';
import * as categories from '../src/commands/fxg/categories.mjs';
import * as freightTemplates from '../src/commands/fxg/freight-templates.mjs';
import { logoutLabelOf, menuTree } from '../src/commands/fxg/menu.mjs';
import { categoryPage, categoryRow } from '../src/commands/fxg/categories.mjs';
import { templatePage, templateRow } from '../src/commands/fxg/freight-templates.mjs';
import { fakeFetch, run as httpRun, sessionAt } from './http-helpers.mjs';

// fxg menu (and, further down, categories and freight-templates). The commands are run through the real dispatch by the
// io.commands hook, so they do not have to be registered in src/cli.mjs. The platform is a stand-in transport or fetch;
// every id, name and number here is made up.

const COMMANDS = { fxg: { menu, categories, 'freight-templates': freightTemplates } };

/** A transport that answers from a handler and records what was asked; `made` counts how often one was created, `closed` how often one was closed. */
function fakeTransport(handler) {
    const sent = [];
    const fake = {
        sent,
        made: 0,
        closed: 0,
        make: () => {
            fake.made += 1;
            return {
                async request(req) {
                    sent.push(req);
                    const out = handler(req, sent.length);
                    const text = typeof out === 'string' ? out : JSON.stringify(out);
                    return { sent: true, status: 200, text, responseURL: req.url, signing: {} };
                },
                async evaluate() { return {}; },
                close() { fake.closed += 1; },
            };
        },
    };
    return fake;
}

async function run(argv, fake) {
    const out = [];
    const err = [];
    const code = await main(argv, {
        stdout: { write: (s) => out.push(s) }, stderr: { write: (s) => err.push(s) }, env: {},
        makeTransport: fake?.make, commands: COMMANDS,
    });
    return { code, out: out.join(''), err: err.join(''), json: () => JSON.parse(out.join('')) };
}

const untouched = () => fakeTransport(() => { throw new Error('a request was sent'); });

// ---------------------------------------------------------------------------------------------------------------
// fxg menu

const LOGOUT = LOGOUT_PAGES[0];
const page = (over = {}) => ({
    name: '测试页面', url: '/ffa/test/page', is_tab: false, encrypt_url: '', id: '9100', status: 1, source_type: 1,
    open_in_new_blank: false, show_top_navigate: true, show_left_menu: true, action: null, extra: {}, show_menu_path: false, ...over,
});
const entry = (over = {}) => ({
    id: '100', name: '测试分组', url: '', pid: 0, status: 1, desc: '测试说明', icon: '', source_type: 1, children: null, permission: null,
    page_list: [], encrypt_url: '', open_in_new_blank: false, show_top_navigate: true, show_left_menu: true, red_flag: false,
    promote_tag: false, promote_icon: '', action: null, sub_menu_show_type: '', show_menu_path: false, menu_label: null,
    is_freq_menu: false, is_default_collapse: false, icon_default: '', icon_hover: '', icon_disabled: '', menu_not_show: false, extra: {}, ...over,
});
const menuAnswer = (list, data = {}) => ({ msg: 'success', code: 0, data: { menu_list: list, track_info: { shop_level: 'SECRET-LEVEL', shop_type: 'SECRET-TYPE' }, ...data } });

/** A small tree with the shapes the captured one has: a group, leaves (children null), a repeated entry, the logout page. */
function tree() {
    const list = entry({
        id: '110', name: '测试商品', url: '/ffa/test/list', status: 1,
        page_list: [page({ id: '9101', name: '测试详情', url: '/ffa/test/detail?from_source=x' }), page({ id: '', name: '', url: '/ffa/test/hidden', extra: null })],
    });
    return [
        entry({
            id: '100', name: '测试一级', children: [
                list,
                entry({
                    id: '120', name: '测试报备', url: LOGOUT.path, status: 2, menu_not_show: true,
                    page_list: [page({ id: '9201', name: '测试报备详情', url: `${LOGOUT.path}/detail` }), page({ id: '9202', name: '别处', url: '/ffa/test/elsewhere' })],
                }),
                entry({ id: '130', name: '测试报备说明', url: '/ffa/test/report-help', status: 0 }),
            ],
        }),
        entry({ id: '200', name: '测试二级', url: '/ffa/test/other', open_in_new_blank: true, children: [list] }),
        entry({ id: '300', name: '别的站点', url: `https://other.example.test${LOGOUT.path}` }),
    ];
}

test('menu: sends the page\'s request (GET menu/list/v2, appid and _bid) and projects the tree; children only where there are some', async () => {
    const fake = fakeTransport(() => menuAnswer(tree()));
    const r = await run(['fxg', 'menu'], fake);
    assert.equal(r.code, 0, r.err);
    assert.equal(fake.sent.length, 1);
    const req = fake.sent[0];
    const url = new URL(req.url);
    assert.equal(req.method, 'GET');
    assert.equal(req.body, null);
    assert.equal(url.origin + url.pathname, 'https://fxg.jinritemai.com/byteshop/menu/list/v2');
    assert.deepEqual([...url.searchParams], [['appid', '1'], ['_bid', 'ffa_menu']]);
    for (const added of ['a_bogus', 'verifyFp', 'fp', '__token', '_lid', '_', 's', 'aid']) assert.equal(url.searchParams.has(added), false, added);

    const res = r.json();
    assert.equal(res.site, 'fxg');
    assert.equal(res.command, 'menu');
    // Nodes 100, 110, 120, 130, 200, 110 again (under 200) and 300 are 7 entries with 6 distinct ids. The repeated entry 110
    // carries its 2 pages each time it appears and 120 has 2: 6 pages. Only the group 100 has no url. Two levels deep.
    assert.deepEqual(res.counts, { entries: 7, topLevel: 3, maxDepth: 2, distinctIds: 6, pages: 6, withoutUrl: 1 });
    const [a, d, other] = res.menu;
    assert.deepEqual(Object.keys(a), ['id', 'name', 'url', 'status', 'showLeftMenu', 'showTopNavigate', 'openInNewBlank', 'menuNotShow', 'pageCount', 'children']);
    assert.deepEqual([a.id, a.name, a.url, a.status, a.pageCount], ['100', '测试一级', null, 1, 0], 'a group without a page has url null');
    assert.equal(a.children.length, 3);
    const [list, report, help] = a.children;
    assert.deepEqual(list, {
        id: '110', name: '测试商品', url: '/ffa/test/list', status: 1, showLeftMenu: true, showTopNavigate: true, openInNewBlank: false, menuNotShow: false, pageCount: 2,
    });
    assert.equal('children' in list, false, 'a leaf has no children key (the platform sends null)');
    assert.equal(report.status, 2, 'the platform\'s status code is passed on as it is');
    assert.equal(report.menuNotShow, true);
    assert.equal(help.status, 0);
    assert.equal(d.openInNewBlank, true);
    assert.deepEqual(d.children.map((c) => c.id), ['110'], 'the same entry under a second parent is listed there too');
    assert.equal(other.url, `https://other.example.test${LOGOUT.path}`, 'an absolute url is passed on as it is');
    // Fields that are not projected stay out, and so does the shop's own track_info.
    assert.doesNotMatch(r.out, /SECRET-LEVEL|SECRET-TYPE|track_info|encrypt_url|测试说明/);
});

test('menu: the logout page is flagged by its path on the 抖店 origin only, never by name, and only read — never opened', async () => {
    const fake = fakeTransport(() => menuAnswer(tree()));
    const r = await run(['fxg', 'menu'], fake);
    const res = r.json();
    assert.equal(fake.sent.length, 1, 'the menu was read and no page was opened');
    assert.deepEqual(res.logoutPages, [
        { label: LOGOUT.label, kind: 'menu', id: '120', name: '测试报备', url: LOGOUT.path, trail: ['100', '120'] },
        { label: LOGOUT.label, kind: 'page', id: '9201', name: '测试报备详情', url: `${LOGOUT.path}/detail`, trail: ['100', '120'] },
    ]);
    const [, report, help] = res.menu[0].children;
    assert.equal(report.opensLogoutPage, LOGOUT.label);
    assert.equal(help.opensLogoutPage, undefined, 'an entry whose name mentions 报备 but whose path is elsewhere is not flagged');
    assert.equal(res.menu[2].opensLogoutPage, undefined, 'the same path on another site\'s origin is another site\'s page');
    assert.equal(JSON.stringify(res.menu).split('opensLogoutPage').length - 1, 1, 'exactly one entry is flagged without --pages');
    assert.equal(res.notes.length, 1);
    assert.match(res.notes[0], new RegExp(`^${LOGOUT.label} logs the operator out when its page is opened`));
    assert.match(res.notes[0], /only reads the menu and never opens a page/);
    // Without a logout entry there are no notes at all.
    const clean = await run(['fxg', 'menu'], fakeTransport(() => menuAnswer([entry({ id: '1', name: '测试', url: '/ffa/test/x' })])));
    assert.deepEqual(clean.json().logoutPages, []);
    assert.equal('notes' in clean.json(), false);
});

test('menu: a logout entry deep in the tree keeps the whole trail of ancestors, and the depth is counted', async () => {
    const deep = entry({
        id: '1', name: '测试一', children: [entry({
            id: '2', name: '测试二', children: [entry({
                id: '3', name: '测试三', children: [entry({ id: '4', name: '测试四', url: LOGOUT.path, page_list: [page({ id: '9', name: '测试子页', url: `${LOGOUT.path}/x` })] })],
            })],
        })],
    });
    const r = await run(['fxg', 'menu'], fakeTransport(() => menuAnswer([deep])));
    assert.equal(r.code, 0, r.err);
    const res = r.json();
    assert.equal(res.counts.maxDepth, 4);
    assert.deepEqual(res.logoutPages.map((p) => [p.kind, p.id, p.trail]), [['menu', '4', ['1', '2', '3', '4']], ['page', '9', ['1', '2', '3', '4']]]);
    const four = res.menu[0].children[0].children[0].children[0];
    assert.equal(four.opensLogoutPage, LOGOUT.label);
    assert.equal(res.menu[0].opensLogoutPage, undefined, 'the ancestors of a flagged entry are not flagged themselves');
});

test('menu --pages: each entry lists its own pages (ids and names may be empty: null), the logout page inside a page list is flagged too', async () => {
    const r = await run(['fxg', 'menu', '--pages'], fakeTransport(() => menuAnswer(tree())));
    assert.equal(r.code, 0, r.err);
    const [a] = r.json().menu;
    const [list, report] = a.children;
    assert.equal('pageCount' in list, false);
    assert.deepEqual(list.pages, [
        { id: '9101', name: '测试详情', url: '/ffa/test/detail?from_source=x', isTab: false, status: 1 },
        { id: null, name: null, url: '/ffa/test/hidden', isTab: false, status: 1 },
    ]);
    assert.deepEqual(report.pages.map((p) => [p.url, p.opensLogoutPage ?? null]), [[`${LOGOUT.path}/detail`, LOGOUT.label], ['/ffa/test/elsewhere', null]]);
    assert.equal(r.json().logoutPages.length, 2, 'the same list with and without --pages');
});

test('menu: an empty menu_list is an empty menu; a same-origin absolute url and a url with a query are still recognised', async () => {
    const empty = await run(['fxg', 'menu'], fakeTransport(() => menuAnswer([])));
    assert.equal(empty.code, 0, empty.err);
    assert.deepEqual(empty.json(), {
        site: 'fxg', command: 'menu', counts: { entries: 0, topLevel: 0, maxDepth: 0, distinctIds: 0, pages: 0, withoutUrl: 0 }, logoutPages: [], menu: [],
    });
    const forms = [`https://fxg.jinritemai.com${LOGOUT.path}`, `${LOGOUT.path}?from=menu`, `${LOGOUT.path}/`];
    for (const url of forms) {
        const r = await run(['fxg', 'menu'], fakeTransport(() => menuAnswer([entry({ id: '5', name: '测试报备', url })])));
        assert.equal(r.json().logoutPages.length, 1, url);
    }
    for (const url of [`${LOGOUT.path}_x`, `${LOGOUT.path}x/y`, `//other.example.test${LOGOUT.path}`, '/ffa/test/x']) {
        const r = await run(['fxg', 'menu'], fakeTransport(() => menuAnswer([entry({ id: '5', name: '测试', url })])));
        assert.equal(r.json().logoutPages.length, 0, url);
    }
});

test('menu: an answer of another shape is SCHEMA_MISMATCH, never a shorter or empty tree', async () => {
    const one = (over) => menuAnswer([entry({ id: '1', name: '测试', ...over })]);
    const noChildrenKey = entry({ id: '1', name: '测试' });
    delete noChildrenKey.children;
    const bad = [
        ['no data', { msg: 'success', code: 0 }, /"data" is missing, not an object/],
        ['data a list', { msg: 'success', code: 0, data: [] }, /"data" is a list, not an object/],
        ['no menu_list', { msg: 'success', code: 0, data: { track_info: {} } }, /"menu_list" is missing, not a list/],
        ['menu_list null', menuAnswer(null), /"menu_list" is null, not a list/],
        ['menu_list an object', menuAnswer({ a: entry() }), /"menu_list" is an object, not a list/],
        ['top entry without id', menuAnswer([entry({ id: '' })]), /row 0 of "menu_list" has no id/],
        ['top entry not an object', menuAnswer(['x']), /row 0 of "menu_list" has no id/],
        ['id a rounded number', one({ id: 2 ** 60 }), /menu entry 0 has no id/],
        ['name missing', one({ name: undefined }), /menu entry 0 has no name text/],
        ['url null', one({ url: null }), /menu entry 0 has no url text/],
        ['children an object', one({ children: {} }), /"children" of menu entry 0 is an object, not a list or null/],
        ['children a string', one({ children: 'x' }), /"children" of menu entry 0 is string, not a list or null/],
        ['children key missing', menuAnswer([noChildrenKey]), /"children" of menu entry 0 is missing, not a list or null/],
        ['page_list null', one({ page_list: null }), /"page_list" of menu entry 0 is null, not a list/],
        ['page_list missing', one({ page_list: undefined }), /"page_list" of menu entry 0 is missing, not a list/],
        ['page not an object', one({ page_list: ['x'] }), /page 0 of menu entry 0 is string, not a page/],
        ['page without url', one({ page_list: [page({ url: undefined })] }), /page 0 of menu entry 0 has no url text/],
        ['child not an object', one({ children: [null] }), /child 0 of menu entry 0 is null, not an entry/],
        ['deep child without id', one({ children: [entry({ id: '2', name: 'b', children: [entry({ id: '', name: 'c' })] })] }), /child 0 of child 0 of menu entry 0 has no id/],
        ['deep page without url', one({ children: [entry({ id: '2', name: 'b', page_list: [page({ url: 3 })] })] }), /page 0 of child 0 of menu entry 0 has no url text/],
    ];
    for (const [name, answer, message] of bad) {
        const r = await run(['fxg', 'menu'], fakeTransport(() => answer));
        assert.equal(r.code, 1, `${name}: ${r.err}`);
        assert.match(r.err, /\[SCHEMA_MISMATCH\]/, name);
        assert.match(r.err, message, name);
        assert.equal(r.out, '', `${name}: nothing is printed as a result`);
    }
});

test('menu: a status or flag the platform did not send is null, never invented; one it sent in another type is SCHEMA_MISMATCH (not a null), and --raw hands the answer on as it is', async () => {
    // Not sent (absent or null): unknown.
    const r = await run(['fxg', 'menu'], fakeTransport(() => menuAnswer([entry({
        id: '1', name: '测试', url: '/ffa/test/x', status: undefined, show_left_menu: null, show_top_navigate: undefined, open_in_new_blank: null, menu_not_show: undefined,
    })])));
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.json().menu[0], {
        id: '1', name: '测试', url: '/ffa/test/x', status: null, showLeftMenu: null, showTopNavigate: null, openInNewBlank: null, menuNotShow: null, pageCount: 0,
    });
    // Sent, in a type the capture never showed: a value the platform did send is not thrown away as a null.
    const odd = [
        ['status a string', { status: 'open' }, /menu entry 0 has "status" string "open", not a whole number/],
        ['status a fraction', { status: 1.5 }, /menu entry 0 has "status" number 1\.5, not a whole number/],
        ['status beyond 2^53', { status: 2 ** 60 }, /menu entry 0 has "status" number \d+, not a whole number/],
        ['show_left_menu a string', { show_left_menu: 'yes' }, /menu entry 0 has "show_left_menu" string "yes", not true or false/],
        ['show_top_navigate an object', { show_top_navigate: {} }, /menu entry 0 has "show_top_navigate" an object, not true or false/],
        ['open_in_new_blank a number', { open_in_new_blank: 1 }, /menu entry 0 has "open_in_new_blank" number 1, not true or false/],
        ['menu_not_show a string', { menu_not_show: 'no' }, /menu entry 0 has "menu_not_show" string "no", not true or false/],
    ];
    for (const [name, over, message] of odd) {
        const answer = menuAnswer([entry({ id: '1', name: '测试', url: '/ffa/test/x', ...over })]);
        const bad = await run(['fxg', 'menu'], fakeTransport(() => answer));
        assert.equal(bad.code, 1, `${name}: ${bad.err}`);
        assert.match(bad.err, /\[SCHEMA_MISMATCH\]/, name);
        assert.match(bad.err, message, name);
        assert.match(bad.err, /hint: .*--raw hands on the platform's answer as it is/, `${name}: the hint says where the value can be read`);
        assert.equal(bad.out, '', `${name}: nothing is printed as a result`);
        // --raw is the platform's own answer: the odd value is in it and nothing is refused.
        const raw = await run(['fxg', 'menu', '--raw'], fakeTransport(() => answer));
        assert.equal(raw.code, 0, `${name} --raw: ${raw.err}`);
        assert.deepEqual(raw.json().response, answer, name);
    }
});

test('menu: the same rule holds deeper in the tree; a page\'s own fields are held to it exactly when they are projected (--pages)', async () => {
    const deep = menuAnswer([entry({ id: '1', name: '测试一', children: [entry({ id: '2', name: '测试二', status: '2' })] })]);
    const d = await run(['fxg', 'menu'], fakeTransport(() => deep));
    assert.equal(d.code, 1);
    assert.match(d.err, /\[SCHEMA_MISMATCH\].*child 0 of menu entry 0 has "status" string "2", not a whole number/);

    const withPage = (over) => menuAnswer([entry({ id: '1', name: '测试', page_list: [page({ id: '9', name: '测试页', url: '/ffa/test/p' }), page({ ...over })] })]);
    const odd = [
        ['is_tab a string', { is_tab: 'x' }, /page 1 of menu entry 0 has "is_tab" string "x", not true or false/],
        ['status a string', { status: '1' }, /page 1 of menu entry 0 has "status" string "1", not a whole number/],
        ['id an object', { id: {} }, /page 1 of menu entry 0 has "id" an object, not an id/],
        ['id a fraction', { id: 1.5 }, /page 1 of menu entry 0 has "id" number 1\.5, not an id/],
        ['name a number', { name: 5 }, /page 1 of menu entry 0 has "name" number 5, not text/],
    ];
    for (const [name, over, message] of odd) {
        const answer = withPage(over);
        const bad = await run(['fxg', 'menu', '--pages'], fakeTransport(() => answer));
        assert.equal(bad.code, 1, `${name}: ${bad.err}`);
        assert.match(bad.err, /\[SCHEMA_MISMATCH\]/, name);
        assert.match(bad.err, message, name);
        assert.equal(bad.out, '', name);
        // Without --pages the pages are only counted: their fields are not projected, so no value can be lost.
        const plain = await run(['fxg', 'menu'], fakeTransport(() => answer));
        assert.equal(plain.code, 0, `${name} without --pages: ${plain.err}`);
        assert.equal(plain.json().menu[0].pageCount, 2, name);
        const raw = await run(['fxg', 'menu', '--raw'], fakeTransport(() => answer));
        assert.equal(raw.code, 0, `${name} --raw: ${raw.err}`);
    }
    // The pages listed in logoutPages show their id and name even without --pages, so those two fields are held to the rule there too.
    const logout = menuAnswer([entry({ id: '1', name: '测试', page_list: [page({ id: {}, name: '测试报备详情', url: `${LOGOUT.path}/detail` })] })]);
    const lo = await run(['fxg', 'menu'], fakeTransport(() => logout));
    assert.equal(lo.code, 1, lo.err);
    assert.match(lo.err, /\[SCHEMA_MISMATCH\].*page 0 of menu entry 0 has "id" an object, not an id/);
    const loRaw = await run(['fxg', 'menu', '--raw'], fakeTransport(() => logout));
    assert.equal(loRaw.code, 0, loRaw.err);
    assert.equal(loRaw.json().logoutPages[0].id, null, '--raw projects nothing, and the answer itself carries the odd value');
    assert.deepEqual(loRaw.json().response, logout);
    // Not sent: null. A whole-number page id is kept as its digits; an empty id or name is the platform's own emptiness.
    const ok = await run(['fxg', 'menu', '--pages'], fakeTransport(() => withPage({ id: 9101, name: '', is_tab: undefined, status: null })));
    assert.equal(ok.code, 0, ok.err);
    assert.deepEqual(ok.json().menu[0].pages[1], { id: '9101', name: null, url: '/ffa/test/page', isTab: null, status: null });
});

test('menu: a platform business error keeps its code and words (exit 1); a login answer is exit 77', async () => {
    const refused = await run(['fxg', 'menu'], fakeTransport(() => ({ code: 50001, msg: '菜单服务暂不可用' })));
    assert.equal(refused.code, 1);
    assert.match(refused.err, /\[PLATFORM_ERROR\].*code 50001 — 菜单服务暂不可用/);
    const login = await run(['fxg', 'menu'], fakeTransport(() => ({ code: 10008, msg: '登录信息已失效，请重新登录~' })));
    assert.equal(login.code, 77);
    assert.match(login.err, /\[SESSION_EXPIRED\]/);
});

test('menu --raw: the whole answer untouched (track_info included) after the shape check, flags and notes still given; --pages with --raw is a usage error', async () => {
    const answer = menuAnswer(tree(), { extra_top_level: { keep: 'me' } });
    const r = await run(['fxg', 'menu', '--raw'], fakeTransport(() => answer));
    assert.equal(r.code, 0, r.err);
    const res = r.json();
    assert.deepEqual(res.response, answer);
    assert.equal(res.logoutPages.length, 2);
    assert.equal(res.notes.length, 1);
    assert.equal('menu' in res, false);
    const bad = await run(['fxg', 'menu', '--raw'], fakeTransport(() => menuAnswer([entry({ children: {} })])));
    assert.equal(bad.code, 1);
    assert.match(bad.err, /\[SCHEMA_MISMATCH\]/);

    for (const argv of [['--pages', '--raw'], ['--page-size', '5'], ['--limit', '5'], ['--depth', '2'], ['stray']]) {
        const fake = untouched();
        const u = await run(['fxg', 'menu', ...argv], fake);
        assert.equal(u.code, 2, `${argv.join(' ')}: ${u.err}`);
        assert.equal(fake.made, 0, 'no transport (no browser) was made');
        assert.equal(fake.sent.length, 0);
    }
    const help = await run(['fxg', 'menu', '--help']);
    assert.match(help.out, /^dy fxg menu — .*\(read only\)/);
    assert.match(help.out, /it never opens a page/);
    assert.match(help.out, /Not verified over\s+--transport http/);
    // An empty menu_list has never been seen: the help says how it is passed on, not what it would mean.
    assert.match(help.out, /An empty menu_list was never seen/);
    assert.doesNotMatch(help.out, /if the platform ever answers one/);
    // The descriptive fields are held to the captured types, except under --raw.
    assert.match(help.out, /sent in another\s+type[^]*SCHEMA_MISMATCH[^]*--raw/);
});

test('menu over HTTP: the same request through fetch; an empty 200 is SCHEMA_MISMATCH after exactly one request', async () => {
    const file = sessionAt(['fxg']);
    const fetch = fakeFetch(() => menuAnswer(tree()));
    const r = await httpRun(['fxg', 'menu', '--transport', 'http', '--session-file', file], { fetch, extra: { commands: COMMANDS } });
    assert.equal(r.code, 0, r.err);
    assert.equal(fetch.calls.length, 1);
    assert.equal(fetch.calls[0].method, 'GET');
    assert.equal(fetch.calls[0].url, 'https://fxg.jinritemai.com/byteshop/menu/list/v2?appid=1&_bid=ffa_menu');
    assert.equal(r.json().counts.entries, 7);
    assert.equal(r.json().logoutPages.length, 2);
    assert.equal(r.json().transport.platformRequests, 1);

    const empty = fakeFetch(() => new Response('', { status: 200 }));
    const e = await httpRun(['fxg', 'menu', '--transport', 'http', '--session-file', file], { fetch: empty, extra: { commands: COMMANDS } });
    assert.equal(e.code, 1);
    assert.match(e.err, /\[SCHEMA_MISMATCH\].*not JSON \(HTTP 200, 0 bytes\)/);
    assert.equal(e.out, '', 'an empty 200 is not an empty menu');
    assert.equal(empty.calls.length, 1, 'no retry');
});

// ---------------------------------------------------------------------------------------------------------------
// fxg categories

const cat = (id, name, over = {}) => ({
    id, name, parent_cid: 0, level: 1, enable: 1, is_leaf: false, industry_status: 0,
    extra: { is_lack_qualification: false, lack_qualification_text: '', is_zero_entry: null }, ...over,
});
const catAnswer = (rows, over = {}) => {
    const n = Array.isArray(rows) ? rows.length : 0;
    return { st: 0, msg: '', code: 0, data: rows, page: 0, size: n, total: n, ...over };
};
const CATS = () => [
    cat(2001, '测试类目A'),
    cat(2002, '测试类目B', { parent_cid: 2001, level: 2, is_leaf: true, enable: 0, industry_status: 3, extra: { is_lack_qualification: true, lack_qualification_text: '测试：缺少资质', is_zero_entry: null } }),
    cat(2003, '测试类目C', { extra: undefined }),
];

test('categories: sends the page\'s request (GET categoryOptionsN, cid 0, appid, _bid ffa_goods) and projects the level with the platform\'s own codes', async () => {
    const fake = fakeTransport(() => catAnswer(CATS()));
    const r = await run(['fxg', 'categories'], fake);
    assert.equal(r.code, 0, r.err);
    assert.equal(fake.sent.length, 1);
    const req = fake.sent[0];
    const url = new URL(req.url);
    assert.equal(req.method, 'GET');
    assert.equal(req.body, null);
    assert.equal(url.origin + url.pathname, 'https://fxg.jinritemai.com/product/tproduct/categoryOptionsN');
    assert.deepEqual([...url.searchParams], [['cid', '0'], ['appid', '1'], ['_bid', 'ffa_goods']]);
    for (const added of ['a_bogus', 'verifyFp', 'fp', '__token', '_lid', '_', 's', 'aid', 'page', 'pageSize']) assert.equal(url.searchParams.has(added), false, added);
    assert.deepEqual(r.json(), {
        site: 'fxg', command: 'categories', cid: '0', total: 3, returned: 3, complete: true, pages: 1,
        rows: [
            { categoryId: 2001, name: '测试类目A', parentId: 0, level: 1, isLeaf: false, enable: 1, industryStatus: 0, lacksQualification: false, qualificationText: null },
            { categoryId: 2002, name: '测试类目B', parentId: 2001, level: 2, isLeaf: true, enable: 0, industryStatus: 3, lacksQualification: true, qualificationText: '测试：缺少资质' },
            { categoryId: 2003, name: '测试类目C', parentId: 0, level: 1, isLeaf: false, enable: 1, industryStatus: 0, lacksQualification: null, qualificationText: null },
        ],
    });
    assert.strictEqual(r.json().rows[1].enable, 0, 'a real zero code stays 0');
});

// The children of category 2001, as an answer to --cid 2001 would carry them (a form no capture has shown).
const KIDS = () => [
    cat(2101, '测试子类A', { parent_cid: 2001, level: 2 }),
    cat(2102, '测试子类B', { parent_cid: 2001, level: 2, is_leaf: true }),
    cat(2103, '测试子类C', { parent_cid: 2001, level: 2, is_leaf: true }),
];

test('categories: --cid asks with that category id (an unverified form), and --limit cuts the rows locally without another request', async () => {
    const fake = fakeTransport(() => catAnswer(KIDS()));
    const r = await run(['fxg', 'categories', '--cid', '2001', '--limit', '2'], fake);
    assert.equal(r.code, 0, r.err);
    assert.equal(fake.sent.length, 1, 'one request, whatever --limit says');
    assert.equal(new URL(fake.sent[0].url).searchParams.get('cid'), '2001');
    const res = r.json();
    assert.equal(res.cid, '2001');
    assert.deepEqual([res.total, res.returned, res.complete, res.rows.length], [3, 2, false, 2], 'cut by --limit: not complete');
    assert.deepEqual(res.rows.map((x) => x.categoryId), [2101, 2102]);
    assert.deepEqual(res.rows.map((x) => x.parentId), [2001, 2001]);
});

test('categories --cid <n>: every row must be a child of the category asked (parent_cid equal to it); another level is SCHEMA_MISMATCH, an empty level is not', async () => {
    // The platform ignoring or normalising the parameter and answering the top level must not pass as "the level of 7".
    const top = await run(['fxg', 'categories', '--cid', '7'], fakeTransport(() => catAnswer([cat(2001, '测试类目A'), cat(2003, '测试类目C')])));
    assert.equal(top.code, 1, top.err);
    assert.match(top.err, /\[SCHEMA_MISMATCH\].*row 0 of "data" has parent_cid 0, not the category asked \(7\), so the answer is not the level of that category/);
    assert.equal(top.out, '', 'nothing is printed as a result');

    // One row of another parent among the right ones is enough.
    const mixed = await run(['fxg', 'categories', '--cid', '2001'], fakeTransport(() => catAnswer([...KIDS(), cat(2003, '测试类目C')])));
    assert.equal(mixed.code, 1, mixed.err);
    assert.match(mixed.err, /row 3 of "data" has parent_cid 0, not the category asked \(2001\)/);

    // A row that says nothing about its parent cannot be told to belong to the category asked.
    const noParent = await run(['fxg', 'categories', '--cid', '2001'], fakeTransport(() => catAnswer([cat(2101, 'a', { parent_cid: undefined })])));
    assert.equal(noParent.code, 1, noParent.err);
    assert.match(noParent.err, /row 0 of "data" has no parent_cid, so it cannot be told to belong to the category asked \(2001\)/);

    // The children, however they are written, pass; --raw is held to the same check (it hands on rows of the asked level only).
    const ok = await run(['fxg', 'categories', '--cid', '2001'], fakeTransport(() => catAnswer(KIDS())));
    assert.equal(ok.code, 0, ok.err);
    assert.deepEqual([ok.json().total, ok.json().returned, ok.json().complete], [3, 3, true]);
    const rawOk = await run(['fxg', 'categories', '--cid', '2001', '--raw'], fakeTransport(() => catAnswer([cat(2101, 'a', { parent_cid: '2001', level: 2 })])));
    assert.equal(rawOk.code, 0, rawOk.err);
    const rawBad = await run(['fxg', 'categories', '--cid', '2001', '--raw'], fakeTransport(() => catAnswer(CATS())));
    assert.equal(rawBad.code, 1);
    assert.match(rawBad.err, /\[SCHEMA_MISMATCH\].*row 0 of "data" has parent_cid 0, not the category asked \(2001\)/);

    // A category without children answers an empty list: nothing to check, an empty level.
    const leaf = await run(['fxg', 'categories', '--cid', '2001'], fakeTransport(() => catAnswer([])));
    assert.equal(leaf.code, 0, leaf.err);
    assert.deepEqual([leaf.json().total, leaf.json().returned, leaf.json().complete], [0, 0, true]);

    // The captured form (cid 0) is not held to this: the level it answers is the top one, whatever its rows' parent_cid say.
    const zero = await run(['fxg', 'categories'], fakeTransport(() => catAnswer(CATS())));
    assert.equal(zero.code, 0, zero.err);
});

test('categories: an empty answer whose total says there are rows is not complete (returned 0), never an empty level', async () => {
    const r = await run(['fxg', 'categories'], fakeTransport(() => catAnswer([], { total: 5 })));
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.json(), { site: 'fxg', command: 'categories', cid: '0', total: 5, returned: 0, complete: false, pages: 1, rows: [] });
});

test('categories: an empty list (never seen) is passed on as total 0 and complete; a platform total above the rows read, or a repeated id, is not complete', async () => {
    const empty = await run(['fxg', 'categories'], fakeTransport(() => catAnswer([])));
    assert.equal(empty.code, 0, empty.err);
    assert.deepEqual(empty.json(), { site: 'fxg', command: 'categories', cid: '0', total: 0, returned: 0, complete: true, pages: 1, rows: [] });

    const more = await run(['fxg', 'categories'], fakeTransport(() => catAnswer(CATS(), { total: 5 })));
    assert.equal(more.code, 0, more.err);
    assert.equal(more.json().total, 5);
    assert.equal(more.json().returned, 3);
    assert.equal(more.json().complete, false, 'the platform said more rows exist and this command has no other page to ask');

    const twice = await run(['fxg', 'categories'], fakeTransport(() => catAnswer([cat(2001, 'a'), cat(2002, 'b'), cat(2001, 'a again')], { total: 3 })));
    assert.equal(twice.code, 0, twice.err);
    assert.deepEqual(twice.json().duplicateIds, ['2001']);
    assert.equal(twice.json().complete, false);
    assert.equal(twice.json().returned, 3);
});

test('categories: an answer of another shape is SCHEMA_MISMATCH, never an empty level', async () => {
    const bad = [
        ['no data', { st: 0, msg: '', code: 0, total: 0 }, /"data" is missing, not a list/],
        ['data null', catAnswer(null), /"data" is null, not a list/],
        ['data an object', catAnswer({ list: [] }), /"data" is an object, not a list/],
        ['row without id', catAnswer([{ name: '测试' }], { total: 1 }), /row 0 of "data" has no id/],
        ['row that is not an object', catAnswer([cat(1, 'a'), 7], { total: 2 }), /row 1 of "data" has no id/],
        ['id an object', catAnswer([cat({}, 'a')], { total: 1 }), /row 0 of "data" has an id that is not a whole number/],
        ['id a fraction', catAnswer([cat(1.5, 'a')], { total: 1 }), /row 0 of "data" has an id that is not a whole number/],
        ['id beyond 2^53', catAnswer([cat(2 ** 60, 'a')], { total: 1 }), /row 0 of "data" has an id that is not a whole number/],
        ['name missing', catAnswer([cat(1, undefined)], { total: 1 }), /row 0 of "data" has no name text/],
        ['name a number', catAnswer([cat(1, 42)], { total: 1 }), /row 0 of "data" has no name text/],
        ['no total', { st: 0, msg: '', code: 0, data: [] }, /"total" is missing, not a row count/],
        ['total null', catAnswer([], { total: null }), /"total" is null, not a row count/],
        ['total a word', catAnswer([], { total: 'many' }), /"total" is a string \("many"\), not a row count/],
        ['total negative', catAnswer([], { total: -1 }), /"total" is a number \(-1\), not a row count/],
    ];
    for (const [name, answer, message] of bad) {
        const r = await run(['fxg', 'categories'], fakeTransport(() => answer));
        assert.equal(r.code, 1, `${name}: ${r.err}`);
        assert.match(r.err, /\[SCHEMA_MISMATCH\]/, name);
        assert.match(r.err, message, name);
        assert.equal(r.out, '', `${name}: nothing is printed as a result`);
    }
});

test('categories: a descriptive field the platform did not send is null, never invented; a string id is kept as text', async () => {
    const r = await run(['fxg', 'categories'], fakeTransport(() => catAnswer([
        cat('2001', '测试', { parent_cid: undefined, level: null, enable: '', is_leaf: undefined, industry_status: null, extra: { is_lack_qualification: null } }),
        cat('2002', '测试二', { extra: null }),
    ])));
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.json().rows, [
        { categoryId: '2001', name: '测试', parentId: null, level: null, isLeaf: null, enable: null, industryStatus: null, lacksQualification: null, qualificationText: null },
        { categoryId: '2002', name: '测试二', parentId: 0, level: 1, isLeaf: false, enable: 1, industryStatus: 0, lacksQualification: null, qualificationText: null },
    ]);
});

test('categories: a descriptive field the platform sent in another type than the capture shows is SCHEMA_MISMATCH (not a null); --raw hands the rows on as they are', async () => {
    const odd = [
        ['parent_cid a string', { parent_cid: '0' }, /category 2001 has "parent_cid" string "0", not a whole number/],
        ['level a fraction', { level: 1.5 }, /category 2001 has "level" number 1\.5, not a whole number/],
        ['enable a string', { enable: '1' }, /category 2001 has "enable" string "1", not a whole number/],
        ['is_leaf a number', { is_leaf: 1 }, /category 2001 has "is_leaf" number 1, not true or false/],
        ['industry_status an object', { industry_status: {} }, /category 2001 has "industry_status" an object, not a whole number/],
        ['extra a string', { extra: 'x' }, /category 2001 has "extra" string "x", not an object/],
        ['extra a list', { extra: [] }, /category 2001 has "extra" a list, not an object/],
        ['is_lack_qualification a string', { extra: { is_lack_qualification: 'no' } }, /category 2001 has "extra\.is_lack_qualification" string "no", not true or false/],
        ['lack_qualification_text a number', { extra: { lack_qualification_text: 5 } }, /category 2001 has "extra\.lack_qualification_text" number 5, not text/],
    ];
    for (const [name, over, message] of odd) {
        const rows = [cat(2001, '测试', over)];
        const bad = await run(['fxg', 'categories'], fakeTransport(() => catAnswer(rows)));
        assert.equal(bad.code, 1, `${name}: ${bad.err}`);
        assert.match(bad.err, /\[SCHEMA_MISMATCH\]/, name);
        assert.match(bad.err, message, name);
        assert.match(bad.err, /hint: .*--raw hands on the platform's rows as they are/, `${name}: the hint says where the value can be read`);
        assert.equal(bad.out, '', `${name}: nothing is printed as a result`);
        const raw = await run(['fxg', 'categories', '--raw'], fakeTransport(() => catAnswer(rows)));
        assert.equal(raw.code, 0, `${name} --raw: ${raw.err}`);
        assert.deepEqual(raw.json().rows, rows, `${name}: the platform's row as it is`);
    }
    // Rows beyond --limit are not projected, so they are not held to anything either.
    const limited = await run(['fxg', 'categories', '--limit', '1'], fakeTransport(() => catAnswer([cat(2001, 'a'), cat(2002, 'b', { enable: 'odd' })])));
    assert.equal(limited.code, 0, limited.err);
    assert.equal(limited.json().returned, 1);
});

test('categories: a platform business error keeps its code and words (exit 1); a login answer is exit 77', async () => {
    const refused = await run(['fxg', 'categories'], fakeTransport(() => ({ st: 0, code: 60001, msg: '类目服务繁忙' })));
    assert.equal(refused.code, 1);
    assert.match(refused.err, /\[PLATFORM_ERROR\].*code 60001 — 类目服务繁忙/);
    const login = await run(['fxg', 'categories'], fakeTransport(() => ({ code: 10008, msg: '登录信息已失效，请重新登录~' })));
    assert.equal(login.code, 77);
    assert.match(login.err, /\[SESSION_EXPIRED\]/);
});

test('categories --raw: the platform\'s rows untouched (every field), still after the shape check', async () => {
    const rows = [cat(2001, '测试类目A', { unknown_field: { keep: 'me' } })];
    const r = await run(['fxg', 'categories', '--raw'], fakeTransport(() => catAnswer(rows)));
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.json().rows, rows);
    assert.equal(r.json().total, 1);
    const bad = await run(['fxg', 'categories', '--raw'], fakeTransport(() => catAnswer({})));
    assert.equal(bad.code, 1);
    assert.match(bad.err, /\[SCHEMA_MISMATCH\]/);
});

test('categories: bad options are usage errors before a transport is made or a request sent; there is no paging', async () => {
    const cases = [
        [['--cid', 'abc'], /--cid must be a category id, digits only \(got "abc"\)/],
        [['--cid', '-1'], /--cid must be a category id/],
        [['--cid', '1.5'], /--cid must be a category id/],
        [['--cid', '01'], /--cid must be a category id/],
        [['--cid', ''], /--cid must be a category id/],
        [['--cid', '9'.repeat(16)], /--cid must be a category id/],
        [['--limit', '0'], /--limit must be a positive integer/],
        [['--limit', 'abc'], /--limit must be a positive integer/],
        [['--page-size', '10'], /--page-size does not apply: the request has no paging parameter and the platform answers the whole level at once/],
        [['--max-pages', '2'], /--max-pages does not apply: the request has no paging parameter/],
        [['--all'], /unknown option --all/],
    ];
    for (const [argv, message] of cases) {
        const fake = untouched();
        const r = await run(['fxg', 'categories', ...argv], fake);
        assert.equal(r.code, 2, `${argv.join(' ')} → ${r.err}`);
        assert.match(r.err, message, argv.join(' '));
        assert.equal(fake.made, 0, `${argv.join(' ')}: no transport (no browser) was made`);
        assert.equal(fake.sent.length, 0);
    }
    const help = await run(['fxg', 'categories', '--help']);
    assert.match(help.out, /^dy fxg categories — .*\(read only\)/);
    assert.match(help.out, /--cid <n>/);
    assert.match(help.out, /Not verified over --transport http/);
    // The unverified --cid form is checked at run time (rows must be children of the category asked); an empty list was never seen.
    assert.match(help.out, /parent_cid[^]*SCHEMA_MISMATCH/);
    assert.match(help.out, /An empty list was never seen/);
    assert.doesNotMatch(help.out, /if the platform ever answers one/);
    assert.match(help.out, /sent in another\s+type[^]*SCHEMA_MISMATCH[^]*--raw/);
});

test('categories over HTTP: the same request through fetch; an empty 200 is SCHEMA_MISMATCH after exactly one request', async () => {
    const file = sessionAt(['fxg']);
    const fetch = fakeFetch(() => catAnswer(CATS()));
    const r = await httpRun(['fxg', 'categories', '--transport', 'http', '--session-file', file], { fetch, extra: { commands: COMMANDS } });
    assert.equal(r.code, 0, r.err);
    assert.equal(fetch.calls.length, 1);
    assert.equal(fetch.calls[0].method, 'GET');
    assert.equal(fetch.calls[0].url, 'https://fxg.jinritemai.com/product/tproduct/categoryOptionsN?cid=0&appid=1&_bid=ffa_goods');
    assert.equal(r.json().returned, 3);
    assert.equal(r.json().transport.platformRequests, 1);

    const empty = fakeFetch(() => new Response('', { status: 200 }));
    const e = await httpRun(['fxg', 'categories', '--transport', 'http', '--session-file', file], { fetch: empty, extra: { commands: COMMANDS } });
    assert.equal(e.code, 1);
    assert.match(e.err, /\[SCHEMA_MISMATCH\].*not JSON \(HTTP 200, 0 bytes\)/);
    assert.equal(e.out, '', 'an empty 200 is not an empty level');
    assert.equal(empty.calls.length, 1, 'no retry');
});

// ---------------------------------------------------------------------------------------------------------------
// fxg freight-templates

const tpl = (id, name, over = {}) => ({
    id, template_name: name, calculate_type: 2, transfer_type: 1, rule_type: 0, first_num: 0, first_num_price: 0, add_num: 0, add_num_price: 0,
    fixed_amount: 0, area: '', product_province: 0, product_province_name: '', product_city: 0, product_city_name: '', update_time: '',
    shop_id: 555000111, toutiao_id: 666000222, ...over,
});
const freightAnswer = (rows, over = {}) => {
    const n = Array.isArray(rows) ? rows.length : 0;
    return { errno: 0, st: 0, msg: '', code: 0, data: { count: n, list: rows }, page: 0, total: 0, size: 0, ...over };
};
const TEMPLATES = () => [
    tpl(7001, '测试模板一', { calculate_type: 1, first_num: 1, first_num_price: 800, add_num: 2, add_num_price: 300, fixed_amount: 100, area: '测试区', product_province: 99, product_province_name: '测试省', product_city: 990100, product_city_name: '测试市', update_time: '2026-01-02 03:04:05' }),
    tpl(0, '测试默认', { shop_id: 0, toutiao_id: 0 }),
];

test('freight-templates: sends the page\'s request (GET getFreightTemplateList, _a=1, appid, _bid) and projects the templates; the shop\'s ids stay out, id 0 is a real id', async () => {
    const fake = fakeTransport(() => freightAnswer(TEMPLATES()));
    const r = await run(['fxg', 'freight-templates'], fake);
    assert.equal(r.code, 0, r.err);
    assert.equal(fake.sent.length, 1);
    const req = fake.sent[0];
    const url = new URL(req.url);
    assert.equal(req.method, 'GET');
    assert.equal(req.body, null);
    assert.equal(url.origin + url.pathname, 'https://fxg.jinritemai.com/freight/template/getFreightTemplateList');
    assert.deepEqual([...url.searchParams], [['_a', '1'], ['appid', '1'], ['_bid', 'ffa_goods']]);
    for (const added of ['a_bogus', 'verifyFp', 'fp', '__token', '_lid', '_', 's', 'aid']) assert.equal(url.searchParams.has(added), false, added);
    assert.deepEqual(r.json(), {
        site: 'fxg', command: 'freight-templates', total: 2, returned: 2, complete: true, pages: 1,
        rows: [
            {
                templateId: 7001, name: '测试模板一', calculateType: 1, transferType: 1, ruleType: 0, firstNum: 1, firstNumPrice: 800, addNum: 2, addNumPrice: 300, fixedAmount: 100,
                area: '测试区', province: { code: 99, name: '测试省' }, city: { code: 990100, name: '测试市' }, updateTime: '2026-01-02 03:04:05',
            },
            {
                templateId: 0, name: '测试默认', calculateType: 2, transferType: 1, ruleType: 0, firstNum: 0, firstNumPrice: 0, addNum: 0, addNumPrice: 0, fixedAmount: 0,
                area: null, province: { code: 0, name: null }, city: { code: 0, name: null }, updateTime: null,
            },
        ],
    });
    assert.strictEqual(r.json().rows[1].templateId, 0, 'id 0 is a real id and is kept');
    assert.strictEqual(r.json().rows[1].firstNumPrice, 0, 'a real zero stays 0');
    assert.doesNotMatch(r.out, /555000111|666000222|shop_id|toutiao_id/, 'the shop\'s own ids are not projected');
});

test('freight-templates: the count is data.count, not the answer\'s top-level total (which is 0 here); --limit cuts locally', async () => {
    const one = await run(['fxg', 'freight-templates'], fakeTransport(() => freightAnswer(TEMPLATES(), { total: 0, size: 0, page: 0 })));
    assert.equal(one.json().total, 2, 'total is data.count');
    assert.equal(one.json().complete, true);

    const fake = fakeTransport(() => freightAnswer(TEMPLATES()));
    const r = await run(['fxg', 'freight-templates', '--limit', '1'], fake);
    assert.equal(r.code, 0, r.err);
    assert.equal(fake.sent.length, 1);
    assert.deepEqual([r.json().total, r.json().returned, r.json().complete], [2, 1, false]);
    assert.deepEqual(r.json().rows.map((x) => x.templateId), [7001]);

    const more = await run(['fxg', 'freight-templates'], fakeTransport(() => freightAnswer(TEMPLATES(), { data: { count: 9, list: TEMPLATES() } })));
    assert.equal(more.code, 0, more.err);
    assert.deepEqual([more.json().total, more.json().returned, more.json().complete], [9, 2, false], 'the platform says more exist: not complete');
    const twice = await run(['fxg', 'freight-templates'], fakeTransport(() => freightAnswer([tpl(1, 'a'), tpl(1, 'a again')])));
    assert.deepEqual(twice.json().duplicateIds, ['1']);
    assert.equal(twice.json().complete, false);
});

test('freight-templates: an empty list (never seen from the platform) is passed on as its answer, total 0 and complete, not as a failure', async () => {
    const r = await run(['fxg', 'freight-templates'], fakeTransport(() => freightAnswer([])));
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.json(), { site: 'fxg', command: 'freight-templates', total: 0, returned: 0, complete: true, pages: 1, rows: [] });
});

test('freight-templates: an empty answer whose count says there are templates is not complete (returned 0), never "no template"', async () => {
    const r = await run(['fxg', 'freight-templates'], fakeTransport(() => freightAnswer([], { data: { count: 5, list: [] } })));
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.json(), { site: 'fxg', command: 'freight-templates', total: 5, returned: 0, complete: false, pages: 1, rows: [] });
});

test('freight-templates: an answer of another shape is SCHEMA_MISMATCH, never an empty list', async () => {
    const bad = [
        ['no data', { errno: 0, st: 0, msg: '', code: 0 }, /"data" is missing, not an object/],
        ['data null', { errno: 0, st: 0, msg: '', code: 0, data: null }, /"data" is null, not an object/],
        ['data a list', { errno: 0, st: 0, msg: '', code: 0, data: [] }, /"data" is a list, not an object/],
        ['no list', { code: 0, msg: '', data: { count: 0 } }, /"list" is missing, not a list/],
        ['list null', { code: 0, msg: '', data: { count: 0, list: null } }, /"list" is null, not a list/],
        ['list an object', { code: 0, msg: '', data: { count: 0, list: {} } }, /"list" is an object, not a list/],
        ['no count', { code: 0, msg: '', data: { list: [] }, total: 0 }, /"count" is missing, not a row count/],
        ['count null', { code: 0, msg: '', data: { count: null, list: [] } }, /"count" is null, not a row count/],
        ['count a word', { code: 0, msg: '', data: { count: 'two', list: [] } }, /"count" is a string \("two"\), not a row count/],
        ['count negative', { code: 0, msg: '', data: { count: -1, list: [] } }, /"count" is a number \(-1\), not a row count/],
        ['row without id', freightAnswer([{ template_name: '测试' }]), /row 0 of "list" has no id/],
        ['row that is not an object', freightAnswer([tpl(1, 'a'), 'x']), /row 1 of "list" has no id/],
        ['id an object', freightAnswer([tpl({}, 'a')]), /row 0 of "list" has an id that is not a whole number/],
        ['id beyond 2^53', freightAnswer([tpl(2 ** 60, 'a')]), /row 0 of "list" has an id that is not a whole number/],
        ['name missing', freightAnswer([tpl(1, undefined)]), /row 0 of "list" has no template_name text/],
        ['name a number', freightAnswer([tpl(1, 5)]), /row 0 of "list" has no template_name text/],
    ];
    for (const [name, answer, message] of bad) {
        const r = await run(['fxg', 'freight-templates'], fakeTransport(() => answer));
        assert.equal(r.code, 1, `${name}: ${r.err}`);
        assert.match(r.err, /\[SCHEMA_MISMATCH\]/, name);
        assert.match(r.err, message, name);
        assert.equal(r.out, '', `${name}: nothing is printed as a result`);
    }
});

test('freight-templates: a descriptive field the platform did not send is null (never 0); an empty text is null too', async () => {
    const r = await run(['fxg', 'freight-templates'], fakeTransport(() => freightAnswer([
        tpl(5, '测试', {
            calculate_type: null, transfer_type: undefined, rule_type: '', first_num: undefined, first_num_price: null, area: '', product_province: undefined, product_province_name: null,
            product_city_name: undefined, update_time: null,
        }),
    ])));
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.json().rows[0], {
        templateId: 5, name: '测试', calculateType: null, transferType: null, ruleType: null, firstNum: null, firstNumPrice: null, addNum: 0, addNumPrice: 0, fixedAmount: 0,
        area: null, province: { code: null, name: null }, city: { code: 0, name: null }, updateTime: null,
    });
    assert.strictEqual(r.json().rows[0].addNum, 0, 'a real zero stays 0');
});

test('freight-templates: a descriptive field the platform sent in another type than the capture shows is SCHEMA_MISMATCH (not a null); --raw hands the rows on as they are', async () => {
    // Above all the prices: a non-zero price was never seen, and neither was its unit.
    const odd = [
        ['calculate_type a string', { calculate_type: '2' }, /template 5 has "calculate_type" string "2", not a whole number/],
        ['transfer_type a boolean', { transfer_type: true }, /template 5 has "transfer_type" boolean true, not a whole number/],
        ['rule_type a list', { rule_type: [0] }, /template 5 has "rule_type" a list, not a whole number/],
        ['first_num a fraction', { first_num: 1.5 }, /template 5 has "first_num" number 1\.5, not a whole number/],
        ['first_num_price a fraction', { first_num_price: 12.5 }, /template 5 has "first_num_price" number 12\.5, not a whole number/],
        ['add_num a string', { add_num: 'x' }, /template 5 has "add_num" string "x", not a whole number/],
        ['add_num_price a digit string', { add_num_price: '800' }, /template 5 has "add_num_price" string "800", not a whole number/],
        ['fixed_amount beyond 2^53', { fixed_amount: 2 ** 60 }, /template 5 has "fixed_amount" number \d+, not a whole number/],
        ['product_province a string', { product_province: '11' }, /template 5 has "product_province" string "11", not a whole number/],
        ['product_city a fraction', { product_city: 1.5 }, /template 5 has "product_city" number 1\.5, not a whole number/],
        ['area a number', { area: 7 }, /template 5 has "area" number 7, not text/],
        ['product_province_name a list', { product_province_name: ['x'] }, /template 5 has "product_province_name" a list, not text/],
        ['product_city_name an object', { product_city_name: {} }, /template 5 has "product_city_name" an object, not text/],
        ['update_time a number', { update_time: 12345 }, /template 5 has "update_time" number 12345, not text/],
    ];
    for (const [name, over, message] of odd) {
        const rows = [tpl(1, '测试一'), tpl(5, '测试', over)];
        const bad = await run(['fxg', 'freight-templates'], fakeTransport(() => freightAnswer(rows)));
        assert.equal(bad.code, 1, `${name}: ${bad.err}`);
        assert.match(bad.err, /\[SCHEMA_MISMATCH\]/, name);
        assert.match(bad.err, message, name);
        assert.match(bad.err, /hint: .*--raw hands on the platform's rows as they are/, `${name}: the hint says where the value can be read`);
        assert.equal(bad.out, '', `${name}: nothing is printed as a result`);
        const raw = await run(['fxg', 'freight-templates', '--raw'], fakeTransport(() => freightAnswer(rows)));
        assert.equal(raw.code, 0, `${name} --raw: ${raw.err}`);
        assert.deepEqual(raw.json().rows, rows, `${name}: the platform's rows as they are`);
    }
    // Rows beyond --limit are not projected, so they are not held to anything either.
    const limited = await run(['fxg', 'freight-templates', '--limit', '1'], fakeTransport(() => freightAnswer([tpl(1, 'a'), tpl(2, 'b', { first_num_price: 'odd' })])));
    assert.equal(limited.code, 0, limited.err);
    assert.equal(limited.json().returned, 1);
});

test('freight-templates: a platform business error keeps its code and words (exit 1); a login answer is exit 77', async () => {
    const refused = await run(['fxg', 'freight-templates'], fakeTransport(() => ({ st: 0, code: 70001, msg: '运费模板服务繁忙' })));
    assert.equal(refused.code, 1);
    assert.match(refused.err, /\[PLATFORM_ERROR\].*code 70001 — 运费模板服务繁忙/);
    const login = await run(['fxg', 'freight-templates'], fakeTransport(() => ({ code: 10008, msg: '登录信息已失效，请重新登录~' })));
    assert.equal(login.code, 77);
    assert.match(login.err, /\[SESSION_EXPIRED\]/);
});

test('freight-templates --raw: the platform\'s rows untouched, shop ids included (the operator\'s own data), after the shape check', async () => {
    const rows = TEMPLATES().map((t) => ({ ...t, unknown_field: { keep: 'me' } }));
    const r = await run(['fxg', 'freight-templates', '--raw'], fakeTransport(() => freightAnswer(rows)));
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.json().rows, rows);
    assert.equal(r.json().total, 2);
    const bad = await run(['fxg', 'freight-templates', '--raw'], fakeTransport(() => freightAnswer({})));
    assert.equal(bad.code, 1);
    assert.match(bad.err, /\[SCHEMA_MISMATCH\]/);
});

test('freight-templates: bad options are usage errors before a transport is made or a request sent; there is no paging', async () => {
    const cases = [
        [['--limit', '0'], /--limit must be a positive integer/],
        [['--limit', 'two'], /--limit must be a positive integer/],
        [['--page-size', '10'], /--page-size does not apply: the request has no paging parameter and the platform answers every template at once/],
        [['--max-pages', '2'], /--max-pages does not apply: the request has no paging parameter/],
        [['--cid', '1'], /unknown option --cid/],
        [['stray'], /unexpected argument "stray"/],
    ];
    for (const [argv, message] of cases) {
        const fake = untouched();
        const r = await run(['fxg', 'freight-templates', ...argv], fake);
        assert.equal(r.code, 2, `${argv.join(' ')} → ${r.err}`);
        assert.match(r.err, message, argv.join(' '));
        assert.equal(fake.made, 0, `${argv.join(' ')}: no transport (no browser) was made`);
        assert.equal(fake.sent.length, 0);
    }
    const help = await run(['fxg', 'freight-templates', '--help']);
    assert.match(help.out, /^dy fxg freight-templates — .*\(read only\)/);
    assert.match(help.out, /Not verified over --transport http/);
    // An empty list was never seen: the help says how it is passed on, not that it would mean "the shop has no template".
    assert.match(help.out, /An empty list was never seen/);
    assert.doesNotMatch(help.out, /means the shop has no template|if the platform ever answers one/);
    assert.match(help.out, /sent in another\s+type[^]*SCHEMA_MISMATCH[^]*--raw/);
});

test('freight-templates over HTTP: the same request through fetch; an empty 200 is SCHEMA_MISMATCH after exactly one request', async () => {
    const file = sessionAt(['fxg']);
    const fetch = fakeFetch(() => freightAnswer(TEMPLATES()));
    const r = await httpRun(['fxg', 'freight-templates', '--transport', 'http', '--session-file', file], { fetch, extra: { commands: COMMANDS } });
    assert.equal(r.code, 0, r.err);
    assert.equal(fetch.calls.length, 1);
    assert.equal(fetch.calls[0].method, 'GET');
    assert.equal(fetch.calls[0].url, 'https://fxg.jinritemai.com/freight/template/getFreightTemplateList?_a=1&appid=1&_bid=ffa_goods');
    assert.equal(r.json().returned, 2);
    assert.equal(r.json().transport.platformRequests, 1);

    const empty = fakeFetch(() => new Response('', { status: 200 }));
    const e = await httpRun(['fxg', 'freight-templates', '--transport', 'http', '--session-file', file], { fetch: empty, extra: { commands: COMMANDS } });
    assert.equal(e.code, 1);
    assert.match(e.err, /\[SCHEMA_MISMATCH\].*not JSON \(HTTP 200, 0 bytes\)/);
    assert.equal(e.out, '', 'an empty 200 is not "no templates"');
    assert.equal(empty.calls.length, 1, 'no retry');
});

// ---------------------------------------------------------------------------------------------------------------
// Every command closes what it opened

test('every command closes the transport (the background tab) it made, on success and on every kind of failure', async () => {
    const commands = [
        ['menu', ['fxg', 'menu'], () => menuAnswer(tree()), () => menuAnswer({}), () => menuAnswer([entry({ id: '1', name: '测试', status: 'odd' })])],
        ['categories', ['fxg', 'categories'], () => catAnswer(CATS()), () => catAnswer({}), () => catAnswer([cat(1, '测试', { enable: 'odd' })])],
        ['freight-templates', ['fxg', 'freight-templates'], () => freightAnswer(TEMPLATES()), () => freightAnswer({}), () => freightAnswer([tpl(1, '测试', { first_num_price: 'odd' })])],
    ];
    for (const [name, argv, good, badShape, oddValue] of commands) {
        const cases = [
            ['success', good, 0],
            ['answer of another shape', badShape, 1],
            ['a descriptive value of another type', oddValue, 1],
            ['platform business error', () => ({ code: 50001, msg: '服务暂不可用' }), 1],
            ['login answer', () => ({ code: 10008, msg: '登录信息已失效，请重新登录~' }), 77],
        ];
        for (const [label, answer, code] of cases) {
            const fake = fakeTransport(answer);
            const r = await run(argv, fake);
            assert.equal(r.code, code, `${name} / ${label}: ${r.err}`);
            assert.equal(fake.made, 1, `${name} / ${label}: one transport was made`);
            assert.equal(fake.closed, fake.made, `${name} / ${label}: the transport was closed`);
        }
        // A usage error is refused before any transport exists: nothing was made, so nothing is left to close.
        const none = untouched();
        const u = await run([...argv, '--no-such-option'], none);
        assert.equal(u.code, 2, name);
        assert.deepEqual([none.made, none.closed], [0, 0], `${name}: a usage error makes no transport`);
    }
});

// ---------------------------------------------------------------------------------------------------------------
// The exported pure functions, on their own

test('logoutLabelOf: only this site\'s own path counts, whatever the form of the url', () => {
    assert.equal(logoutLabelOf(LOGOUT.path), LOGOUT.label);
    assert.equal(logoutLabelOf(`${LOGOUT.path}?x=1#y`), LOGOUT.label);
    assert.equal(logoutLabelOf(`${LOGOUT.path}/deeper/page`), LOGOUT.label);
    assert.equal(logoutLabelOf(`https://fxg.jinritemai.com${LOGOUT.path}`), LOGOUT.label);
    for (const not of [`${LOGOUT.path}-old`, `https://other.example.test${LOGOUT.path}`, `//other.example.test${LOGOUT.path}`, '/ffa/test/x', '', null, undefined, 42, 'http://[bad']) {
        assert.equal(logoutLabelOf(not), null, String(not));
    }
});

test('menuTree, categoryPage/categoryRow and templatePage/templateRow shape an answer without a transport', () => {
    const t = menuTree(menuAnswer(tree()), { pages: false });
    assert.deepEqual(t.counts, { entries: 7, topLevel: 3, maxDepth: 2, distinctIds: 6, pages: 6, withoutUrl: 1 });
    assert.equal(t.logoutPages.length, 2);
    assert.throws(() => menuTree(menuAnswer([entry({ id: '1', name: '测试', page_list: null })])), /\[SCHEMA_MISMATCH\].*"page_list" of menu entry 0 is null, not a list/);

    const c = categoryPage(catAnswer(CATS()));
    assert.equal(c.total, 3);
    assert.equal(c.list.length, 3);
    assert.equal(categoryRow(c.list[2]).lacksQualification, null, 'no extra object: unknown, not false');
    assert.equal(categoryRow(c.list[1]).qualificationText, '测试：缺少资质');
    assert.throws(() => categoryPage(catAnswer([cat(1, 'a')], { total: 'x' })), /not a row count/);
    // With a category id the rows must be its children; without one (the captured form) they are not held to it.
    assert.equal(categoryPage(catAnswer(KIDS()), '类目', '2001').list.length, 3);
    assert.throws(() => categoryPage(catAnswer(CATS()), '类目', '2001'), /\[SCHEMA_MISMATCH\].*not the category asked \(2001\)/);
    assert.equal(categoryPage(catAnswer(CATS()), '类目', '0').list.length, 3);
    assert.throws(() => categoryRow(cat(1, 'a', { enable: '1' })), /\[SCHEMA_MISMATCH\].*"enable" string "1", not a whole number/);

    const f = templatePage(freightAnswer(TEMPLATES()));
    assert.equal(f.total, 2);
    assert.equal(templateRow(f.list[1]).templateId, 0);
    assert.equal('shopId' in templateRow(f.list[0]) || 'shop_id' in templateRow(f.list[0]), false);
    assert.throws(() => templatePage(freightAnswer([tpl(1, 'a')], { data: { list: [tpl(1, 'a')] } })), /"count" is missing/);
    assert.throws(() => templateRow(tpl(1, 'a', { first_num_price: 12.5 })), /\[SCHEMA_MISMATCH\].*template 1 has "first_num_price" number 12\.5, not a whole number/);

    // menuTree holds the descriptive fields to their captured types unless told not to (--raw does not project them).
    const oddMenu = menuAnswer([entry({ id: '1', name: '测试', status: 'open' })]);
    assert.throws(() => menuTree(oddMenu), /\[SCHEMA_MISMATCH\].*menu entry 0 has "status" string "open", not a whole number/);
    assert.equal(menuTree(oddMenu, { strict: false }).menu[0].status, null);
});
