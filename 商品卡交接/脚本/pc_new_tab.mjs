// 动态新建商品卡创建页标签（纯内存复用来源标签完整 URL，不落盘、不打印 query）
// 也支持安全关闭自己新建的已完成创建页（硬保护 A3E9BAB6 及用户其他标签页）
// 用法:
//   node pc_new_tab.mjs [模板标签ID前缀] [--wait]
//   node pc_new_tab.mjs --close <新建标签ID前缀>

import {
    closeCreatedTab,
    connectTab,
    openNewCreateTab,
    parseArgs,
    sleep,
} from './pc_lib.mjs';

const { pos, flags } = parseArgs(process.argv.slice(2));

try {
    if (flags.close) {
        const prefix = typeof flags.close === 'string' ? flags.close : pos[0];
        const res = await closeCreatedTab(prefix);
        console.log(JSON.stringify({ ok: true, action: 'close', ...res }, null, 2));
        process.exit(0);
    }

    const templatePrefix = pos[0] || '';
    const created = await openNewCreateTab(templatePrefix);

    if (flags.wait) {
        // 等待新标签页加载完成（最多 20 秒，直到出现「选择要投放的商品」或「添加商品」）
        await sleep(1500);
        const tab = await connectTab(created.prefix, { bringToFront: true });
        try {
            await tab.waitFor(
                () =>
                    tab.ev(
                        `/选择要投放的商品|添加商品/.test(document.body?.innerText || '')`,
                    ),
                { timeoutMs: 20000, intervalMs: 500, label: '新建商品卡页面加载完成' },
            );
            await sleep(800);
        } finally {
            tab.close();
        }
    }

    console.log(
        JSON.stringify(
            {
                ok: true,
                action: 'new',
                prefix: created.prefix,
                targetId: created.targetId,
                templatePrefix: created.templatePrefix,
                path: created.path,
            },
            null,
            2,
        ),
    );
    process.exit(0);
} catch (err) {
    console.error('[pc_new_tab 错误]', err.message);
    process.exit(1);
}
