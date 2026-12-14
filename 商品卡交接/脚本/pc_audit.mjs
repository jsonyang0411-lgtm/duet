// 发布前 13 项纯只读表单审计 + 全页截图脚本
// 严格约束：纯只读，绝不点击任何页面控件、绝不修改任何表单值！
// 用法: node pc_audit.mjs <tabId前缀> <款名|商品ID|序号> [--roi <数值,默认10>] [--shot <输出路径>] [--copy <可选副本路径>] [--no-shot]

import { connectTab, parseArgs, resolveProduct, resolveTargetRoi } from './pc_lib.mjs';

const { pos, flags } = parseArgs(process.argv.slice(2));
const [tabPrefix, productQuery] = pos;

if (!tabPrefix || !productQuery) {
    console.error(
        '用法: node pc_audit.mjs <tabId前缀> <款名|商品ID|序号> [--roi <数值>] [--shot <输出路径>] [--copy <副本路径>] [--no-shot]',
    );
    process.exit(1);
}

const product = resolveProduct(productQuery);
const roiTarget = resolveTargetRoi(flags);
const shotPath = typeof flags.shot === 'string' ? flags.shot : product.defaultShotPath;
const copyPath = typeof flags.copy === 'string' ? flags.copy : null;
const noShot = Boolean(flags['no-shot']);

const tab = await connectTab(tabPrefix, { bringToFront: true });

try {
    const blockers = await tab.detectBlockers();
    const audit = await tab.readFormAudit(product);
    const evaluated = tab.evaluateAudit(audit, blockers, product, { targetRoi: roiTarget.num });

    let shotInfo = null;
    if (!noShot) {
        shotInfo = await tab.captureFullPage(shotPath, copyPath);
    }

    const report = {
        ok: evaluated.ok,
        tabPrefix: tab.tabPrefix,
        tabPath: tab.tabPath,
        product: {
            index: product.index,
            name: product.name,
            pid: product.pid,
            expectedPlanName: product.planName,
            expectedRoi: roiTarget.num,
            roiOverridden: roiTarget.overridden,
        },
        summary: evaluated.summary,
        failures: evaluated.failures,
        formErrors: audit.formErrors,
        directPayUpgradeDetail: audit.directPayUpgrade,
        blockers,
        screenshot: shotInfo,
    };

    console.log(JSON.stringify(report, null, 2));
    if (!evaluated.ok) {
        console.error('[pc_audit 未通过] 禁止发布！失败项数量:', evaluated.failures.length);
        process.exit(1);
    }
    process.exit(0);
} catch (err) {
    console.error('[pc_audit 错误]', err.message);
    process.exit(1);
} finally {
    tab.close();
}
