// 商品全域计划列表页（/overall-prom）发布后只读读回脚本
// 职责：读取目标计划行的 计划ID、计划名称、商品信息、ROI、日预算、投放状态 并按预期校验
// 用法: node pc_readback.mjs <列表tabId前缀> <款名|商品ID|序号> [--roi <数值,默认10>] [--reload] [--wait-sec 10]

import {
    connectTab,
    parseArgs,
    resolveProduct,
    resolveTargetRoi,
    sleep,
    TARGET_BUDGET,
} from './pc_lib.mjs';

const { pos, flags } = parseArgs(process.argv.slice(2));
const [tabPrefix, productQuery] = pos;
const shouldReload = Boolean(flags.reload);
const waitSec = Number(flags['wait-sec'] || 10);

if (!tabPrefix || !productQuery) {
    console.error(
        '用法: node pc_readback.mjs <列表tabId前缀> <款名|商品ID|序号> [--roi <数值>] [--reload] [--wait-sec 10]',
    );
    process.exit(1);
}

const product = resolveProduct(productQuery);
const roiTarget = resolveTargetRoi(flags);
const tab = await connectTab(tabPrefix, { bringToFront: true });

// 读取计划视图表格中与目标计划名匹配的行，同时返回前 5 行摘要便于排查
async function probeList() {
    return tab.ev(`(() => {
        ${tab.DOM_HELPERS}
        const rows = [...document.querySelectorAll('table tbody tr, tr.aurora-qc-table-row')].filter(isVis);
        const parsed = [];
        for (const tr of rows) {
            const tds = [...tr.querySelectorAll('td')].map((td) => norm(td.innerText));
            const fullText = norm(tr.innerText);
            if (!fullText) continue;
            const nameCell = tds[1] || fullText;
            const statusCell = tds[2] || '';
            const metricCell = tds[3] || fullText;

            const idMatch = nameCell.match(/ID[:：]\\s*(\\d{6,24})/) || fullText.match(/ID[:：]\\s*(\\d{6,24})/);
            const budgetMatch =
                metricCell.match(/每日预算\\s*([\\d,.]+)\\s*元?/) ||
                fullText.match(/每日预算\\s*([\\d,.]+)\\s*元?/);
            const roiMatch =
                metricCell.match(/综合营销ROI目标\\s*([\\d.]+)/) ||
                fullText.match(/综合营销ROI目标\\s*([\\d.]+)/);

            parsed.push({
                matchedPlanName: nameCell.includes(${JSON.stringify(product.planName)}) || fullText.includes(${JSON.stringify(product.planName)}),
                planId: idMatch ? idMatch[1] : null,
                nameCell: nameCell.slice(0, 160),
                status: statusCell.slice(0, 60),
                budgetRaw: budgetMatch ? budgetMatch[1] : null,
                roiRaw: roiMatch ? roiMatch[1] : null,
                metricCell: metricCell.slice(0, 180),
                cells: tds.slice(0, 8).map((c) => c.slice(0, 120)),
            });
        }

        const matched = parsed.find((r) => r.matchedPlanName) || null;
        return {
            urlPath: location.origin + location.pathname,
            totalVisibleRows: parsed.length,
            matched,
            topRows: parsed.slice(0, 5).map((r) => ({
                planId: r.planId,
                nameCell: r.nameCell,
                status: r.status,
                budgetRaw: r.budgetRaw,
                roiRaw: r.roiRaw,
            })),
        };
    })()`);
}

try {
    if (shouldReload) {
        await tab.send('Page.reload', { ignoreCache: false });
        await sleep(2500);
        // 如列表页自带「查询」按钮可不依赖重载，若重载后停在默认视图由调用方确认
        await tab.waitFor(
            () => tab.ev(`document.querySelectorAll('table tbody tr, tr.aurora-qc-table-row').length > 0`),
            { timeoutMs: 15000, intervalMs: 500, label: '计划列表表格加载' },
        );
    }

    let snapshot = null;
    const deadline = Date.now() + Math.max(2, waitSec) * 1000;
    while (Date.now() <= deadline) {
        snapshot = await probeList();
        if (snapshot.matched) break;
        await sleep(800);
    }

    const failures = [];
    const m = snapshot?.matched;
    if (!m) {
        failures.push(`未在当前列表页找到计划「${product.planName}」（请确认已切到 计划视图 → 商品自选 并刷新列表）`);
    } else {
        if (!m.planId) {
            failures.push(`未能提取计划 ID，nameCell=${JSON.stringify(m.nameCell)}`);
        }
        const budgetNum = m.budgetRaw ? Number(String(m.budgetRaw).replace(/,/g, '')) : NaN;
        if (Number.isNaN(budgetNum) || budgetNum !== Number(TARGET_BUDGET)) {
            failures.push(`日预算不一致：期望 ${TARGET_BUDGET}，实际=${JSON.stringify(m.budgetRaw)}`);
        }
        const roiNum = m.roiRaw ? Number(m.roiRaw) : NaN;
        if (Number.isNaN(roiNum) || roiNum !== roiTarget.num) {
            failures.push(`ROI 不一致：期望 ${roiTarget.num}，实际=${JSON.stringify(m.roiRaw)}`);
        }
        if (!m.status || /暂停|已删除|审核不通过|异常/.test(m.status)) {
            failures.push(`计划状态异常（要求开启/投放中/审核中，非暂停）：实际=${JSON.stringify(m.status)}`);
        }
    }

    const report = {
        ok: failures.length === 0,
        tabPrefix: tab.tabPrefix,
        urlPath: snapshot?.urlPath,
        expected: {
            product: `${product.name} (${product.pid})`,
            planName: product.planName,
            roi: roiTarget.num,
            roiOverridden: roiTarget.overridden,
            budget: Number(TARGET_BUDGET),
        },
        readback: m
            ? {
                  planId: m.planId,
                  planName: product.planName,
                  nameCell: m.nameCell,
                  status: m.status,
                  budget: m.budgetRaw,
                  roi: m.roiRaw,
                  metricCell: m.metricCell,
                  cells: m.cells,
              }
            : null,
        failures,
        topRowsPreview: snapshot?.topRows || [],
    };

    console.log(JSON.stringify(report, null, 2));
    if (failures.length > 0) {
        process.exit(1);
    }
    process.exit(0);
} catch (err) {
    console.error('[pc_readback 错误]', err.message);
    process.exit(1);
} finally {
    tab.close();
}
