import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as atlasCmd from '../src/commands/qianchuan/asset-create-atlas.mjs';
import {
    AAVID, CSRF, GFVERSION, OTHER_SHOP, PATHS, SHOP, assertSignedJson, atlas, freshAssets, goAsset, image,
} from './qianchuan-asset-helpers.mjs';

// The write `qianchuan asset-create-atlas` (registration-ready; a preview unless --execute) against a fake 图片库 and 图文库 behind the page transport, and its request FIDELITY check:
// { description, fileName, images: [{ uri }] } + aavid to POST /ad/api/creation/v1/material/bind-carousel-to-owners (图文库 「新建图文」, tools app index~11 @12953-13400, index~100 @32187).
// The platform's answers use only what that code reads (status_code, data.carousel.materialId) or a capture shows (the image list); the atlas listing was never captured. Names and numbers are made up.

const NAME = 'asset-create-atlas';
const go = (argv, state = freshAssets(), options) => goAsset(atlasCmd, NAME, argv, state, options);
const item = (r) => r.json().items[0];
const posts = (r) => r.factory.sent.filter((s) => s.method === 'POST');
const imageReads = (r) => r.factory.sent.filter((s) => s.path === PATHS.imageList);
const atlasReads = (r) => r.factory.sent.filter((s) => s.path === PATHS.atlasList);
const noSecrets = (r) => assert.doesNotMatch(r.out + r.err, new RegExp([AAVID, SHOP, OTHER_SHOP, CSRF].join('|')), 'no account, shop or token in the output');
// the fake library holds image(3), image(2), image(1): materialid 1000000000000000203 / 202 / 201, web uris tos-cn-i-test/img3 / img2 / img1
const I1 = '1000000000000000201';
const I2 = '1000000000000000202';
const I3 = '1000000000000000203';
const URI = { [I1]: 'tos-cn-i-test/img1', [I2]: 'tos-cn-i-test/img2', [I3]: 'tos-cn-i-test/img3' };

test('usage errors come first and before anything is made or sent: the account option, the name, the images (2 to 35, digits, none twice), the description, paging, --out, --transport http', async () => {
    const many = Array.from({ length: 36 }, (_, i) => String(1000000000000000000n + BigInt(i + 1))).join(',');
    for (const [argv, pattern] of [
        [['--aavid', 'abc'], /--aavid must be digits/],
        [['--aavid', 'abc', '--name', 'a', '--images', `${I1},${I2}`], /--aavid must be digits/],
        [['--images', `${I1},${I2}`], /--name is required/],
        [['--name', '   ', '--images', `${I1},${I2}`], /--name must not be empty/],
        [['--name', 'x'.repeat(51), '--images', `${I1},${I2}`], /the atlas name is 51 characters long.*at most 50/],
        [['--name', 'a'], /--images is required/],
        [['--name', 'a', '--images', ''], /--images is required/],
        [['--name', 'a', '--images', I1], /an atlas needs at least 2 images.*names 1/],
        [['--name', 'a', '--images', many], /names 36 ids; this write takes at most 35/],
        [['--name', 'a', '--images', `${I1},${I1}`], /names the same id twice/],
        [['--name', 'a', '--images', `${I1},abc`], /"abc" is not an id/],
        [['--name', 'a', '--images', `${I1},007`], /no leading zeros/],
        [['--name', 'a', '--images', `${I1},${I2}`, '--desc', 'd'.repeat(1001)], /the description is 1001 characters long.*at most 1000/],
        [['--name', 'a', '--images', `${I1},${I2}`, '--max-pages', '0'], /--max-pages must be a positive integer/],
        [['--name', 'a', '--images', `${I1},${I2}`, '--execute', '--out', '/nonexistent-dir-for-the-result/x/result.json'], /--out .* does not exist/],
        [['--name', 'a', '--images', `${I1},${I2}`, '--transport', 'http', '--execute'], /--transport http is not available for this write command/],
    ]) {
        const r = await go(argv, freshAssets(), { expectMade: 0 });
        assert.equal(r.code, 2, `${argv.join(' ')} → ${r.err}`);
        assert.match(r.err, pattern, argv.join(' '));
        assert.deepEqual(r.factory.sent, [], `${argv.join(' ')}: nothing was sent`);
    }
    // exactly 2 and exactly 35 are the ends of the page's range; the name and description are trimmed as the page trims them; the limits count the trimmed text
    const ok2 = await go(['--name', ` ${'x'.repeat(50)} `, '--images', `${I1},${I2}`, '--desc', ` ${'d'.repeat(1000)} `]);
    assert.equal(ok2.code, 0, ok2.err);
    assert.equal(ok2.json().atlas.name.length, 50);
    assert.equal(ok2.json().atlas.descriptionChars, 1000);
});

test('a preview reads the images and the 图文库 and writes nothing: the request that would be sent, each image by name, the atlas library as it is now, exit 0', async () => {
    const r = await go(['--name', '春季图文', '--images', `${I3},${I1}`, '--desc', '说明']);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.seen, [`GET ${PATHS.imageList}`, `GET ${PATHS.atlasList}`]);
    assert.deepEqual(posts(r), []);
    assert.equal(r.state.carousels.length, 0);
    const res = r.json();
    assert.equal(res.executed, false);
    assert.equal(res.overall, 'PREVIEW_ONLY');
    assert.equal(res.platformWrites, 0);
    assert.deepEqual([item(r).targetId, item(r).outcome, item(r).currentValue, item(r).desiredValue], ['new-atlas', 'PREVIEW', '(not created)', 'atlas:春季图文']);
    assert.match(item(r).detail, /will create the 图文 "春季图文" from 2 images of the 图片库 \(in the order given\)/);
    assert.deepEqual(res.request, {
        method: 'POST', path: PATHS.carousel, query: { aavid: '<digits>', gfversion: GFVERSION },
        body: { description: '说明', fileName: '春季图文', images: [{ uri: URI[I3] }, { uri: URI[I1] }], aavid: '<digits>' },
    });
    assert.match(res.note, /request: what a run with --execute would send/);
    assert.deepEqual(res.images.map((x) => [x.id, x.found, x.name, x.webUri, x.atlasPickerOffers]), [[I3, true, '测试图3.png', URI[I3], true], [I1, true, '测试图1.png', URI[I1], true]]);
    assert.deepEqual(res.library.imagesRead, { found: 2, missing: 0, complete: true, pagesRead: 1, rowsRead: 3 }, 'the whole library is one page here, so the read reached its end');
    assert.deepEqual(res.library.atlasBefore, { pages: 1, complete: true });
    assert.equal(res.atlas.imageCount, 2);
    assert.doesNotMatch(r.err, /no identity check was requested/);
    noSecrets(r);
});

test('THE REQUEST FIDELITY and a real create with the identity check first: identity, images, atlas library, ONE write, atlas library — VERIFIED_SUCCESS, read back by the id the answer names', async () => {
    const state = freshAssets();
    const r = await go(['--name', '主推图文', '--images', `${I3},${I1},${I2}`, '--execute', '--expect-shop-id', SHOP, '--expect-aavid', AAVID], state);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.seen, ['GET /ad/api/v1/account/user/info', `GET ${PATHS.imageList}`, `GET ${PATHS.atlasList}`, `POST ${PATHS.carousel}`, `GET ${PATHS.atlasList}`]);
    assert.deepEqual(r.factory.ledger.map((l) => l.purpose), ['identity-precheck', 'request', 'request', 'write', 'request']);
    const [w] = posts(r);
    assert.deepEqual(w.query, { aavid: AAVID, gfversion: GFVERSION });
    assertSignedJson(w);
    assert.equal(w.body, JSON.stringify({ description: '', fileName: '主推图文', images: [{ uri: URI[I3] }, { uri: URI[I1] }, { uri: URI[I2] }], aavid: AAVID }),
        'the page\'s body: description (the initial ""), fileName, images in the order chosen, then the account; no musicUri');
    assert.deepEqual(Object.keys(JSON.parse(w.body)), ['description', 'fileName', 'images', 'aavid']);
    // the images are read with the page's own list request; the atlas library with the atlas list request of the 图文库 page
    assert.deepEqual(imageReads(r).map((x) => [x.query.page, x.query.pageSize, x.query.orderBy, x.query.field]), [['1', '50', '2', 'create_time']]);
    assert.deepEqual(atlasReads(r).map((x) => [x.query.page, x.query.pageSize, x.query.orderBy, x.query.field, x.query.from]), [['1', '50', '2', 'create_time', '2'], ['1', '50', '2', 'create_time', '2']]);
    const res = r.json();
    assert.equal(res.overall, 'VERIFIED');
    assert.equal(res.platformWrites, 1);
    assert.equal(res.transport.platformRequests, 5);
    assert.deepEqual([item(r).outcome, item(r).observedValue], ['VERIFIED_SUCCESS', 'atlas:主推图文']);
    assert.equal(res.createdId, '1000000000000000702', 'the id the ANSWER names (data.carousel.materialId)');
    assert.deepEqual(res.createdRow, { materialId: '1000000000000000702', fileName: '主推图文', imageCount: 3 });
    assert.deepEqual(res.compared, ['name', 'image count', 'image uris in order']);
    assert.deepEqual(res.restore, []);
    assert.match(res.notes.join(), /restore is empty on purpose/);
    assert.equal(res.undo, 'qianchuan material-delete --type atlas --id 1000000000000000702 (a separate command; the delete cannot be undone)');
    assert.deepEqual(Object.keys(res.answerShape.data.carousel).sort(), ['audio', 'materialId']);
    assert.match(res.note, /request: what was sent/);
    assert.equal(res.transport.identity.verdict, 'MATCH');
    assert.equal(state.atlases.length, 3);
    assert.equal(state.atlases[0].fileName, '主推图文');
    assert.equal(state.carousels.length, 1);
    noSecrets(r);
});

test('the name and the description are sent as the page sends them (trimmed), the images in the order given whatever their order in the library, a description is the empty text when none is given', async () => {
    const r = await go(['--name', '  带空格的名字  ', '--desc', '  第一行\n第二行  ', '--images', `${I2},${I3}`, '--execute']);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(JSON.parse(posts(r)[0].body), { description: '第一行\n第二行', fileName: '带空格的名字', images: [{ uri: URI[I2] }, { uri: URI[I3] }], aavid: AAVID });
    const swapped = await go(['--name', 'n', '--images', `${I1},${I3}`, '--execute']);
    assert.deepEqual(JSON.parse(posts(swapped)[0].body).images, [{ uri: URI[I1] }, { uri: URI[I3] }]);
    // no X-CSRFToken cookie in the tab: the request layer's header is left out, the request is otherwise the same and goes
    const noCsrf = await go(['--name', 'n', '--images', `${I1},${I3}`, '--execute'], freshAssets(), { csrf: null });
    assert.equal(noCsrf.code, 0, noCsrf.err);
    assertSignedJson(posts(noCsrf)[0], { csrf: false });
});

test('an image the write cannot use blocks the target with the reason and NOTHING is sent: not in the library, not offered by the atlas picker, the same picture twice, not found in the pages read', async () => {
    const state = freshAssets({ images: [image(3), image(2, { ratio: 0.5 }), image(1, { width: 300 }), image(4, { size: String(10 * 1024 * 1024 + 1) }), image(5, { imageUris: ['tos-cn-i-test/img3'] })] });
    const cases = [
        [[I3, '1000000000000000999'], /material <digits> is not in the account's image list \(5 rows read\)/],
        [[I3, I2], /image <digits> \(测试图2.png\) is not one the atlas picker offers: its ratio is 0.5/],
        [[I3, I1], /its width is 300; the atlas picker offers 360 to 2560 only/],
        [[I3, '1000000000000000204'], /its size is <digits>; the atlas picker offers at most <digits> bytes/],
        [[I3, '1000000000000000205'], /two of the images are the same picture \(they share a web uri\)/],
    ];
    for (const [ids, pattern] of cases) {
        const preview = await go(['--name', 'n', '--images', ids.join(',')], state);
        assert.equal(preview.code, 0, preview.err);
        assert.match(item(preview).detail, pattern, ids.join());
        assert.equal(preview.json().request, undefined, 'a blocked target has no request that a run would send');
        const run = await go(['--name', 'n', '--images', ids.join(','), '--execute'], state);
        assert.equal(run.code, 1);
        assert.equal(item(run).outcome, 'FAILED');
        assert.equal(item(run).notSent, true);
        assert.match(item(run).detail, pattern);
        assert.deepEqual(posts(run), [], 'nothing was sent');
        assert.equal(run.json().platformWrites, 0);
    }
    // eligible edges pass: ratio .55 and 1.78, width 360 and 2560, size exactly 10 MiB
    const edges = freshAssets({ images: [image(3, { ratio: 0.55, width: 360, size: String(10 * 1024 * 1024) }), image(2, { ratio: 1.78, width: 2560 })] });
    const ok = await go(['--name', 'n', '--images', `${I3},${I2}`, '--execute'], edges);
    assert.equal(ok.code, 0, ok.err);
    assert.equal(ok.json().library.atlasAfter.reads, undefined, 'one read-back says nothing about reads');
    assert.deepEqual(ok.waits, []);
    // an image that is only past the pages read: blocked with the way out, not "not found"
    const long = freshAssets({ images: Array.from({ length: 120 }, (_, i) => image(1000 + i)) });
    const late = await go(['--name', 'n', '--images', `${I3},1000000000000001100`, '--max-pages', '1'], long);
    assert.match(item(late).detail, /was not among the 50 rows of the 1 listing page\(s\) read \(the listing has more: raise --max-pages\)/);
});

test('the answer names the created atlas or it does not: a read-back by that id decides, and an answer that names none leaves the run INDETERMINATE (the page calls that no success either)', async () => {
    const cases = [
        ['nocarousel', 'OBSERVED_DESIRED_STATE', /the answer names no created atlas \(data\.carousel\.materialId is missing\)/, 'no id: the one new row with the requested name is accepted, and is still not a clean success'],
        ['otherid', 'ACCEPTED_UNVERIFIED', /a later read shows \(no atlas with the returned id in the rows read\)/, 'another id than the row that exists: the tool does not adopt a row that the answer did not name'],
        ['ignored', 'ACCEPTED_UNVERIFIED', /a later read shows \(no atlas with the returned id in the rows read\)/, 'accepted, not there'],
        ['slowlag', 'ACCEPTED_UNVERIFIED', /a later read shows \(no atlas with the returned id/, 'not there within the waits the read-back has (the list lags for longer)'],
        ['lost', 'OBSERVED_DESIRED_STATE', /connection|no usable answer|failed/i, 'applied, the answer lost'],
        ['empty', 'OBSERVED_DESIRED_STATE', /the answer is not JSON \(HTTP 200, 0 bytes\)/, 'applied, an empty 200'],
        ['rename', 'ACCEPTED_UNVERIFIED', /atlas:主推图文-改 \(but its name is not the requested one\)/, 'the platform changed the name'],
        ['fewer', 'ACCEPTED_UNVERIFIED', /it holds 2 images, 3 were requested/, 'the row shows fewer images'],
        ['reorder', 'ACCEPTED_UNVERIFIED', /its images are not the requested ones in the requested order/, 'the row shows the images in another order'],
    ];
    for (const [mode, outcome, detail, why] of cases) {
        const r = await go(['--name', '主推图文', '--images', `${I3},${I1},${I2}`, '--execute'], freshAssets({ carousel: mode }));
        assert.equal(r.code, 1, mode);
        assert.equal(item(r).outcome, outcome, `${mode}: ${why} (${item(r).detail})`);
        assert.match(item(r).detail, detail, mode);
        assert.equal(posts(r).length, 1, `${mode}: one write, never retried`);
        if (item(r).outcome !== 'OBSERVED_DESIRED_STATE') assert.match(r.json().next, /Do NOT run this command again first: a second run makes a second atlas/, mode);
        // a row that is not there is waited for (reads only: three waits, four read-backs); a row that is there, right or wrong, is not
        assert.deepEqual(r.waits, ['otherid', 'ignored', 'slowlag'].includes(mode) ? [2500, 4000, 6000] : [], mode);
    }
    // the platform's list lags (the page waits before it refreshes its own): the read-back repeats after a wait and the atlas is VERIFIED — the create was sent once
    const lag = await go(['--name', '主推图文', '--images', `${I3},${I1},${I2}`, '--execute'], freshAssets({ carousel: 'lag' }));
    assert.equal(lag.code, 0, lag.err);
    assert.equal(item(lag).outcome, 'VERIFIED_SUCCESS');
    assert.deepEqual(lag.waits, [2500]);
    assert.equal(lag.json().library.atlasAfter.reads, 2, 'the result says how many reads it took');
    assert.equal(posts(lag).length, 1);
    // a create the platform refused applied nothing: no wait
    const refuse = await go(['--name', 'n', '--images', `${I1},${I2}`, '--execute'], freshAssets({ carousel: 'refuse' }));
    assert.deepEqual(refuse.waits, []);
});

test('a business refusal, a wall and a login: FAILED with the platform\'s words (an id it repeats is masked), 76 and 77 — each after ONE write', async () => {
    const refuse = await go(['--name', 'n', '--images', `${I1},${I2}`, '--execute'], freshAssets({ carousel: 'refuse' }));
    assert.equal(refuse.code, 1);
    assert.equal(item(refuse).outcome, 'FAILED');
    assert.match(item(refuse).detail, /the platform refused this write and said why: status_code 40001 — 操作失败 <digits>/);
    assert.match(item(refuse).detail, /A later read confirms the value did not change/);
    assert.equal(posts(refuse).length, 1);
    assert.equal(refuse.json().next, undefined);
    noSecrets(refuse);
    const wall = await go(['--name', 'n', '--images', `${I1},${I2}`, '--execute'], freshAssets({ carousel: 'wall' }));
    assert.equal(wall.code, 76);
    assert.equal(wall.json().stop.kind, 'wall');
    assert.equal(wall.seen.at(-1), `POST ${PATHS.carousel}`, 'nothing was read after the wall');
    const login = await go(['--name', 'n', '--images', `${I1},${I2}`, '--execute'], freshAssets({ carousel: 'login' }));
    assert.equal(login.code, 77);
    assert.equal(login.json().stop.kind, 'login');
});

test('the atlas library that cannot be read ends the run BEFORE any write (nothing to lose, nothing sent): an answer of another shape than the page reads is SCHEMA_MISMATCH', async () => {
    for (const broken of [
        () => ({ status_code: 0, message: 'success', data: {} }),
        () => ({ status_code: 0, message: 'success', data: { personalCarousels: [{ fileName: 'x' }], total: '1' } }),
        () => ({ status_code: 0, message: 'success', data: { personalCarousels: [], hasMore: 'no' } }),
        () => ({ status_code: 0, message: 'success', data: { personalCarousels: [] } }),
    ]) {
        const state = freshAssets({ listBroken: (kind) => (kind === 'atlas' ? broken() : undefined) });
        const r = await go(['--name', 'n', '--images', `${I1},${I2}`, '--execute'], state);
        assert.equal(r.code, 1);
        assert.match(r.err, /SCHEMA_MISMATCH|shape/i);
        assert.deepEqual(posts(r), [], 'nothing was written');
        assert.equal(state.carousels.length, 0);
    }
    const preview = await go(['--name', 'n', '--images', `${I1},${I2}`], freshAssets({ listBroken: (kind) => (kind === 'atlas' ? { status_code: 0, message: 'success', data: {} } : undefined) }));
    assert.equal(preview.code, 1, 'a preview that cannot read what a run would need says so');
});

test('an atlas with the same name is REPORTED, never refused (the page has no such rule); the read-back by id is unaffected', async () => {
    const state = freshAssets({ atlases: [atlas(1, { fileName: '同名图文' }), atlas(2)] });
    const r = await go(['--name', '同名图文', '--images', `${I1},${I2}`, '--execute'], state);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.json().atlasesWithThisName, [state.atlases[1].materialId]);
    assert.match(r.err, /already holds 1 atlas named like this in the first 1 page\(s\)/);
    assert.equal(item(r).outcome, 'VERIFIED_SUCCESS');
    assert.equal(state.atlases.filter((x) => x.fileName === '同名图文').length, 2);
});

test('another login than expected: 79, and NOTHING else is sent — not the image list, not the write', async () => {
    const state = freshAssets({ shop: '9100000000000002' });
    const r = await go(['--name', 'n', '--images', `${I1},${I2}`, '--execute', '--expect-shop-id', SHOP], state);
    assert.equal(r.code, 79);
    assert.deepEqual(r.seen, ['GET /ad/api/v1/account/user/info']);
    assert.equal(state.carousels.length, 0);
});

test('an atlas row that cannot show the requested images is NOT a verified atlas: no image list, or images without a web uri, end ACCEPTED_UNVERIFIED ("its images are not confirmed") and the result says what was and was not compared', async () => {
    const plain = await go(['--name', '主推图文', '--images', `${I1},${I2}`, '--execute'], freshAssets());
    assert.equal(item(plain).outcome, 'VERIFIED_SUCCESS', 'name, count and uris in order all compared and equal');
    assert.deepEqual(plain.json().compared, ['name', 'image count', 'image uris in order']);
    assert.deepEqual(plain.json().notCompared, ['audio']);
    // the listing as the read-back sees it: the first atlas read (before the write) is the fake's own, every later one is `rowsOf` applied to its rows
    const shaped = (rowsOf) => {
        let nth = 0;
        const state = freshAssets({
            listBroken: (kind, url) => {
                if (kind !== 'atlas') return undefined;
                nth += 1;
                if (nth === 1) return undefined;
                const rows = rowsOf(state.atlases);
                const page = Number(url.searchParams.get('page'));
                return { status_code: 0, message: 'success', data: { personalCarousels: rows.slice((page - 1) * 50, page * 50), total: String(rows.length), hasMore: false } };
            },
        });
        return state;
    };
    // a row without `images` (a different list shape than the page's mapping suggests): the images, their count and their order are unchecked — the review finding: this used to end VERIFIED on the name alone
    const noImages = await go(['--name', '主推图文', '--images', `${I1},${I2}`, '--execute'], shaped((rows) => rows.map((a) => { const copy = { ...a }; delete copy.images; return copy; })));
    assert.equal(item(noImages).outcome, 'ACCEPTED_UNVERIFIED');
    assert.notEqual(item(noImages).outcome, 'VERIFIED_SUCCESS');
    assert.equal(noImages.code, 1);
    assert.match(item(noImages).detail, /atlas:主推图文 \(but its images are not confirmed: the image count, the image uris and their order \(the row carries no list of images\) could not be compared\)/);
    assert.deepEqual(noImages.json().compared, ['name']);
    assert.deepEqual(noImages.json().notCompared, ['the image count, the image uris and their order (the row carries no list of images)', 'audio']);
    assert.equal(noImages.json().createdRow.imageCount, null, 'the count is unknown, not made up');
    assert.match(noImages.json().undo, /^qianchuan material-delete --type atlas --id \d+/, 'the row is this run\'s own: the way back is named');
    assert.match(noImages.json().next, /Do NOT run this command again first: a second run makes a second atlas/);
    // a row whose images carry no web uri (only their urls): the count is compared, which images and in what order is not
    const urlOnly = await go(['--name', '主推图文', '--images', `${I1},${I2}`, '--execute'], shaped((rows) => rows.map((a) => ({ ...a, images: a.images.map((im) => ({ webUrl: im.webUrl })) }))));
    assert.equal(item(urlOnly).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(item(urlOnly).detail, /its images are not confirmed: the image uris and their order \(the row's images carry no web uri\) could not be compared/);
    assert.deepEqual(urlOnly.json().compared, ['name', 'image count']);
    assert.equal(urlOnly.json().createdRow.imageCount, 2);
    // a row that shows fewer images than asked is still a problem of its own, and says which
    const fewer = await go(['--name', '主推图文', '--images', `${I1},${I2}`, '--execute'], shaped((rows) => rows.map((a) => ({ ...a, images: a.images.slice(1) }))));
    assert.match(item(fewer).detail, /it holds 1 images, 2 were requested/);
    assert.doesNotMatch(item(fewer).detail, /not confirmed/, 'a count that is wrong is not "could not be compared"');
});

test('the way back is named whenever the created atlas was found (this run\'s own, even with another name or other images read back) — and never when none was found', async () => {
    const renamed = await go(['--name', '主推图文', '--images', `${I3},${I1}`, '--execute'], freshAssets({ carousel: 'rename' }));
    assert.equal(item(renamed).outcome, 'ACCEPTED_UNVERIFIED');
    assert.equal(renamed.json().undo, `qianchuan material-delete --type atlas --id ${renamed.json().createdRow.materialId} (a separate command; the delete cannot be undone)`);
    for (const mode of ['ignored', 'refuse', 'otherid']) {
        const r = await go(['--name', '主推图文', '--images', `${I3},${I1}`, '--execute'], freshAssets({ carousel: mode }));
        assert.equal(r.json().undo, undefined, mode);
    }
});

test('atlasPending: only "not there yet" is pending — a row that is there, right or wrong, and several new atlases with the requested name are not', () => {
    const rows = (...r) => ({ rows: r, pages: 1, complete: true, repeated: 0 });
    const before = rows();
    const uris = ['u1', 'u2'];
    const obs = (after, createdId = null) => atlasCmd.observeAtlas({ before, after, createdId, name: 'n', uris });
    assert.equal(atlasCmd.atlasPending(obs(rows())), true, 'no new atlas with the requested name, the window complete');
    assert.equal(atlasCmd.atlasPending(obs(rows(), '77')), true, 'no atlas with the returned id');
    assert.equal(atlasCmd.atlasPending(obs({ ...rows(), complete: false })), true, 'the window did not reach the end');
    const atlasRow = (id, name) => ({ materialId: id, fileName: name, images: [{ webUri: 'u1' }, { webUri: 'u2' }] });
    assert.equal(atlasCmd.atlasPending(obs(rows(atlasRow('5', 'n')))), false, 'a row that is there');
    assert.equal(atlasCmd.atlasPending(obs(rows(atlasRow('5', 'other')), '5')), false, 'a row that is there, another name');
    assert.equal(atlasCmd.atlasPending(obs(rows(atlasRow('5', 'n'), atlasRow('6', 'n')))), false, 'two new atlases with the requested name: an anomaly, not a lag');
});
