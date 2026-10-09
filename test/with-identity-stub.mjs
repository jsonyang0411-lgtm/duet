// Stand-in for bin/dy.mjs in the tests of tools/with-identity.mjs (not a test file: no ".test." in the name). It touches no network, no browser, no file. The tests hand it to the tool as the
// program to run (`dyEntry`), and the first argument picks what it does. It is given made-up identity values through its environment, as the real dy would be; most modes print BOOLEANS about the
// environment, and the few that print the values on purpose (to see them scrubbed) say so in their name.
const [mode, ...rest] = process.argv.slice(2);
const env = process.env;
const flags = () => ({ shop: env.DY_EXPECT_SHOP_ID !== undefined, aavid: env.DY_EXPECT_AAVID !== undefined, user: env.DY_EXPECT_USER_ID !== undefined });
const mask = (v) => (v.length > 3 ? `***${v.slice(-3)}` : '***');
const SIGNALS = ['SIGINT', 'SIGTERM', 'SIGHUP', 'SIGQUIT'];

switch (mode) {
    case 'flags': // which variables are set (booleans), the arguments this process got, whether it got any option for node, one marker variable
        process.stdout.write(`${JSON.stringify({ ...flags(), argv: process.argv.slice(2), execArgv: process.execArgv, marker: env.WITH_IDENTITY_MARKER ?? null, ppidIsParent: process.ppid > 0 })}\n`);
        break;
    case 'exit':
        process.exit(Number(rest[0]));
        break;
    case 'identity': {
        // what `dy session identity` does with the expectation: the platform's answer is in the arguments (shop, aavid); the report shows masked ids only; 79 on a mismatch
        const [shop, aavid] = rest;
        const expected = { shopId: env.DY_EXPECT_SHOP_ID, advertiserId: env.DY_EXPECT_AAVID };
        const mismatched = [];
        if (expected.shopId !== undefined && expected.shopId !== shop) mismatched.push('shopId');
        if (expected.advertiserId !== undefined && expected.advertiserId !== aavid) mismatched.push('advertiserId');
        const verdict = mismatched.length > 0 ? 'MISMATCH' : expected.shopId === undefined ? 'OBSERVED' : 'MATCH';
        process.stdout.write(`${JSON.stringify({ verdict, returned: { shopId: mask(shop), advertiserId: mask(aavid) }, mismatched })}\n`);
        process.exit(verdict === 'MISMATCH' ? 79 : 0);
        break;
    }
    case 'print-values': // (on purpose) the values, in plain text on both streams, the way a leak would print them
        process.stdout.write(`out shop=${env.DY_EXPECT_SHOP_ID} aavid=${env.DY_EXPECT_AAVID} json={"shopId":"${env.DY_EXPECT_SHOP_ID}"} again ${env.DY_EXPECT_SHOP_ID}${env.DY_EXPECT_AAVID}\n`);
        process.stderr.write(`err aavid=${env.DY_EXPECT_AAVID} shop=${env.DY_EXPECT_SHOP_ID} masked=${mask(env.DY_EXPECT_SHOP_ID)}\n`);
        break;
    case 'split': { // (on purpose) one line with both values, written in two pieces cut at the given index, the second piece a moment later, so that the two arrive as separate reads
        const cut = Number(rest[0]);
        const text = `A${env.DY_EXPECT_SHOP_ID}B${env.DY_EXPECT_AAVID}C\n`;
        const stream = rest[1] === 'stderr' ? process.stderr : process.stdout;
        stream.write(text.slice(0, cut), () => setTimeout(() => stream.write(text.slice(cut)), 40));
        break;
    }
    case 'big': { // (on purpose) a few megabytes with the values sprinkled in, on both streams
        // (a tool that stops reading this process leaves its writes pending for ever: this ends it after a while all the same, so a hung test leaves nothing behind)
        setTimeout(() => process.exit(98), 25000).unref?.();
        const lines = Number(rest[0]);
        const line = (i) => `line ${i} ${i % 97 === 0 ? `shop ${env.DY_EXPECT_SHOP_ID} and aavid ${env.DY_EXPECT_AAVID}` : 'nothing here'} ${'x'.repeat(i % 61)}\n`;
        let out = '';
        let err = '';
        for (let i = 0; i < lines; i += 1) { out += line(i); err += line(i + 1); if (out.length > 65536) { process.stdout.write(out); process.stderr.write(err); out = ''; err = ''; } }
        process.stdout.write(out);
        process.stderr.write(err);
        break;
    }
    case 'wait': { // for the signal tests: says it is ready, counts the interrupts it gets (as dy does: the first one ends the run after a moment - rest[0] ms, 150 by default - with 130, a second one at once), never outlives the test
        let count = 0;
        const moment = Number(rest[0] ?? 150);
        process.stdout.write('ready\n');
        for (const sig of SIGNALS) {
            process.on(sig, () => {
                count += 1;
                process.stdout.write(`signal:${sig}:${count}\n`);
                process.stderr.write(`stderr:${sig}:${count}\n`);
                if (count === 1) setTimeout(() => process.exit(130), moment); else process.exit(131);
            });
        }
        setTimeout(() => process.exit(99), 25000).unref?.();
        setInterval(() => {}, 1000);
        break;
    }
    case 'die': // ends by a signal it does not handle
        process.kill(process.pid, rest[0]);
        setTimeout(() => process.exit(3), 2000);
        break;
    default:
        process.stderr.write('stub: unknown mode\n');
        process.exit(2);
}
