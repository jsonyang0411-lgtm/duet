// 千川商品卡（第 2-12 条复用）全流程参数化填写脚本
// 严格职责：仅填单与预检，绝不点击「发布计划」按钮！
// 用法: node pc_fill.mjs <tabId前缀> <款名|商品ID|序号> [--skip-product] [--roi <数值,默认10>]

import {
    connectTab,
    parseArgs,
    resolveProduct,
    resolveTargetRoi,
    sleep,
    TARGET_BUDGET,
    TARGET_DOUYIN_ID,
    TARGET_DOUYIN_NAME,
} from './pc_lib.mjs';

const { pos, flags } = parseArgs(process.argv.slice(2));
const [tabPrefix, productQuery] = pos;
const skipProduct = Boolean(flags['skip-product']);

if (!tabPrefix || !productQuery) {
    console.error('用法: node pc_fill.mjs <tabId前缀> <款名|商品ID|序号> [--skip-product] [--roi <数值>]');
    process.exit(1);
}

const product = resolveProduct(productQuery);
const roiTarget = resolveTargetRoi(flags);

async function assertNoBlockers(tab, stage) {
    const blockers = await tab.detectBlockers();
    if (blockers && blockers.length > 0) {
        throw new Error(`BLOCKER(${stage}): 检测到异常弹窗/阻断提示: ${JSON.stringify(blockers)}`);
    }
}

// 通用受控输入框填写并读回校验（聚焦 → 全选退格 → 输入 → 失焦 → 精确读回）
async function fillInputAndVerify(tab, { locateExpr, readExpr, targetValue, label, isNumeric = false }) {
    for (let attempt = 1; attempt <= 2; attempt++) {
        const pos = await tab.ev(locateExpr);
        if (!pos) throw new Error(`未找到输入框「${label}」`);
        if (pos.disabled) throw new Error(`输入框「${label}」处于禁用状态`);
        await sleep(200);
        const pos2 = await tab.ev(locateExpr);
        await tab.clickxy(pos2.x, pos2.y, 300);

        if (attempt === 2) {
            // 第二次重试：先额外全选清空，再逐字退格兜底，确保无残留
            await tab.clearAndType('', 150);
            const curLen = await tab.ev(`(() => { const v = (${readExpr}); return String(v || '').length; })()`);
            for (let k = 0; k < Math.min(curLen + 5, 60); k++) {
                await tab.key('Backspace', 20);
            }
        }
        await tab.clearAndType(targetValue, 450);
        await tab.blurActive(450);

        const actual = await tab.ev(readExpr);
        const matched = isNumeric
            ? String(actual ?? '').trim() !== '' && Number(actual) === Number(targetValue)
            : String(actual ?? '') === String(targetValue);
        if (matched) {
            console.log(`  [OK] ${label}: ${JSON.stringify(actual)}`);
            return actual;
        }
        console.log(`  [重试 ${attempt}] ${label} 期望=${targetValue} 实际=${JSON.stringify(actual)}`);
    }
    const finalVal = await tab.ev(readExpr);
    throw new Error(`填写「${label}」后读回校验失败: 期望=${targetValue}, 实际=${JSON.stringify(finalVal)}`);
}

const tab = await connectTab(tabPrefix, { bringToFront: true });

try {
    console.log(`=== 开始填写第 ${product.index} 条：${product.name} (${product.pid}) [tab=${tab.tabPrefix}] ===`);

    // 0. 等待页面主内容加载就绪
    await tab.waitFor(
        () => tab.ev(`/选择要投放的商品/.test(document.body?.innerText || '')`),
        { timeoutMs: 20000, intervalMs: 400, label: '新建页主体加载' },
    );
    await assertNoBlockers(tab, '初始页面');

    // 1. 若有「功能上线啦」气泡则关闭
    const tipClose = await tab.ev(`(() => {
        ${tab.DOM_HELPERS}
        const pop = [...document.querySelectorAll('body *')].find(
            (e) => isVis(e) && /功能上线啦/.test(norm(e.innerText)) && norm(e.innerText).length < 260,
        );
        if (!pop) return null;
        const closeEl = [...pop.querySelectorAll('svg,[class*=close],button')].find((c) => isVis(c));
        return closeEl ? centerOf(closeEl) : null;
    })()`);
    if (tipClose) {
        await tab.clickxy(tipClose.x, tipClose.y, 500);
        console.log('  [OK] 已关闭功能提示气泡');
    }

    if (!skipProduct) {
        // 2. 点击「添加商品」并等待商品选择抽屉出现（兼容「添加商品」与「+ 添加商品」）
        let addClicked = await tab.clickExactText('添加商品', { nth: 0, waitMs: 900 });
        if (!addClicked) {
            addClicked = await tab.clickExactText('+ 添加商品', { nth: 0, waitMs: 900 });
        }
        if (!addClicked) {
            throw new Error('未找到「添加商品」按钮（若已选商品可加 --skip-product）');
        }
        await tab.waitFor(
            () =>
                tab.ev(`(() => {
                    ${tab.DOM_HELPERS}
                    return Boolean([...document.querySelectorAll('input')].find(
                        (i) => isVis(i) && /请输入商品名称\\/ID搜索/.test(i.placeholder || ''),
                    ));
                })()`),
            { timeoutMs: 12000, intervalMs: 350, label: '添加商品抽屉搜索框' },
        );
        console.log('  [OK] 已打开添加商品抽屉');

        // 3. 搜索商品 ID 并校验结果行
        const searchInp = await tab.ev(`(() => {
            ${tab.DOM_HELPERS}
            const inp = [...document.querySelectorAll('input')].find(
                (i) => isVis(i) && /请输入商品名称\\/ID搜索/.test(i.placeholder || ''),
            );
            return inp ? centerOf(inp) : null;
        })()`);
        await tab.clickxy(searchInp.x, searchInp.y, 300);
        await tab.clearAndType(product.pid, 350);
        await tab.key('Enter', 1200);

        let emptyHits = 0;
        const DRAWER_SELECTOR = '.ovui-drawer, .aurora-qc-drawer, [role=dialog]';
        const searchOutcome = await tab.waitFor(
            async () => {
                const res = await tab.ev(`(() => {
                    ${tab.DOM_HELPERS}
                    const drawers = [...document.querySelectorAll(${JSON.stringify(DRAWER_SELECTOR)})]
                        .filter((d) => {
                            if (!isVis(d)) return false;
                            const r = d.getBoundingClientRect();
                            return r.width > 300 && r.height > 400;
                        });
                    const root = drawers[drawers.length - 1] || document;
                    const rows = [...root.querySelectorAll('.card-product-item, table tbody tr, tr.aurora-qc-table-row')].filter(isVis);
                    const matched = rows.find((el) => norm(el.innerText).includes(${JSON.stringify(product.pid)}));
                    if (matched) {
                        matched.scrollIntoView({ block: 'center' });
                        const txt = norm(matched.innerText);
                        const cb = matched.querySelector('input[type="checkbox"]');
                        const clickTarget = cb?.closest('label') || matched.querySelector('[class*=checkbox]') || cb;
                        const blocked = /(已有同类计划|已存在同类计划|不可投放|已在投放)/.test(txt);
                        return {
                            status: 'found',
                            rowText: txt.slice(0, 240),
                            checked: cb ? Boolean(cb.checked) : false,
                            disabled: cb ? Boolean(cb.disabled) : true,
                            blocked,
                            pos: clickTarget ? centerOf(clickTarget) : null,
                        };
                    }
                    const rootTxt = norm(root.innerText);
                    if (/共\\s*0\\s*条记录|暂无数据|没有找到/.test(rootTxt)) {
                        return { status: 'empty', hint: rootTxt.slice(0, 220) };
                    }
                    return null;
                })()`);
                if (!res) return null;
                if (res.status === 'empty') {
                    emptyHits++;
                    return emptyHits >= 3 ? res : null;
                }
                return res;
            },
            { timeoutMs: 14000, intervalMs: 450, label: `搜索商品 ${product.pid}` },
        );

        if (searchOutcome.status !== 'found') {
            throw new Error(`BLOCKER(商品搜不到): 未搜到商品 ${product.name}(${product.pid}): ${searchOutcome.hint}`);
        }
        if (searchOutcome.blocked || searchOutcome.disabled) {
            throw new Error(
                `BLOCKER(商品不可勾选/已有同类计划): ${product.name}(${product.pid}) disabled=${searchOutcome.disabled} blocked=${searchOutcome.blocked} row=${searchOutcome.rowText}`,
            );
        }
        if (!searchOutcome.pos) {
            throw new Error(`未找到商品行复选框: ${product.pid}`);
        }
        if (!searchOutcome.checked) {
            await tab.clickxy(searchOutcome.pos.x, searchOutcome.pos.y, 700);
        }

        // 断言「已选 1/30」
        const pickedCount = await tab.waitFor(
            () =>
                tab.ev(`(() => {
                    const m = (document.body.innerText || '').match(/已选\\s*(\\d+)\\s*\\/\\s*30/);
                    return m && Number(m[1]) > 0 ? Number(m[1]) : null;
                })()`),
            { timeoutMs: 6000, intervalMs: 250, label: '已选商品计数' },
        );
        if (pickedCount !== 1) {
            throw new Error(`勾选商品后计数异常，期望 1/30，实际 ${pickedCount}/30`);
        }
        console.log(`  [OK] 已勾选商品 ${product.name}(${product.pid})，已选 1/30`);

        // 4. 点「下一步」进入「为商品添加抖音号」抽屉
        const nextBtn = await tab.clickExactText('下一步', {
            inModalSelector: DRAWER_SELECTOR,
            minWidth: 300,
            minHeight: 400,
            waitMs: 1000,
        });
        if (!nextBtn) throw new Error('未找到「下一步」按钮');

        await tab.waitFor(
            () =>
                tab.ev(`(() => {
                    ${tab.DOM_HELPERS}
                    const ds = [...document.querySelectorAll(${JSON.stringify(DRAWER_SELECTOR)})]
                        .filter((d) => {
                            if (!isVis(d)) return false;
                            const r = d.getBoundingClientRect();
                            return r.width > 300 && r.height > 400;
                        });
                    const root = ds[ds.length - 1];
                    if (!root) return false;
                    const txt = norm(root.innerText);
                    return /为商品添加抖音号/.test(txt) &&
                        (Boolean(root.querySelector('tr.aweme-table-row')) || /暂无数据|共\\s*0\\s*条记录/.test(txt));
                })()`),
            { timeoutMs: 15000, intervalMs: 400, label: '为商品添加抖音号抽屉与列表' },
        );
        console.log('  [OK] 已进入「为商品添加抖音号」抽屉');

        // 5. 定位并勾选「辰星一叶」（仅查数据行 tr.aweme-table-row，跳过表头 tr.ovui-tr）
        const findDouyinRow = () =>
            tab.ev(`(() => {
                ${tab.DOM_HELPERS}
                const ds = [...document.querySelectorAll(${JSON.stringify(DRAWER_SELECTOR)})]
                    .filter((d) => {
                        if (!isVis(d)) return false;
                        const r = d.getBoundingClientRect();
                        return r.width > 300 && r.height > 400;
                    });
                const root = ds[ds.length - 1];
                if (!root) return null;
                const rows = [...root.querySelectorAll('tr.aweme-table-row')].filter(isVis);
                const target =
                    rows.find((tr) => norm(tr.innerText).includes(${JSON.stringify(TARGET_DOUYIN_ID)})) ||
                    rows.find((tr) => norm(tr.innerText).includes(${JSON.stringify(TARGET_DOUYIN_NAME)}));
                if (!target) return { found: false, rowCount: rows.length };
                target.scrollIntoView({ block: 'center' });
                const cb = target.querySelector('input[type="checkbox"]');
                const clickTarget = cb?.closest('label') || target.querySelector('[class*=checkbox]') || cb;
                const otherChecked = rows
                    .filter((tr) => tr !== target)
                    .some((tr) => Boolean(tr.querySelector('input[type="checkbox"]')?.checked));
                return {
                    found: true,
                    rowText: norm(target.innerText).slice(0, 200),
                    checked: cb ? Boolean(cb.checked) : false,
                    disabled: cb ? Boolean(cb.disabled) : true,
                    otherChecked,
                    pos: clickTarget ? centerOf(clickTarget) : null,
                };
            })()`);

        let dyRow = await findDouyinRow();
        if (!dyRow?.found) {
            // 在抽屉内搜索「辰星一叶」
            const dySearch = await tab.ev(`(() => {
                ${tab.DOM_HELPERS}
                const ds = [...document.querySelectorAll(${JSON.stringify(DRAWER_SELECTOR)})]
                    .filter((d) => {
                        if (!isVis(d)) return false;
                        const r = d.getBoundingClientRect();
                        return r.width > 300 && r.height > 400;
                    });
                const root = ds[ds.length - 1];
                const inp = root && [...root.querySelectorAll('input')].find(
                    (i) => isVis(i) && /抖音号名称或ID搜索/.test(i.placeholder || ''),
                );
                return inp ? centerOf(inp) : null;
            })()`);
            if (dySearch) {
                await tab.clickxy(dySearch.x, dySearch.y, 250);
                await tab.clearAndType(TARGET_DOUYIN_NAME, 350);
                await tab.key('Enter', 1200);
                dyRow = await findDouyinRow();
            }
        }

        if (!dyRow?.found) {
            throw new Error(`BLOCKER(抖音号未找到): 未在可选列表中找到「${TARGET_DOUYIN_NAME}」`);
        }
        if (dyRow.disabled) {
            throw new Error(`BLOCKER(辰星一叶勾不上): 复选框禁用，行信息=${dyRow.rowText}`);
        }
        if (dyRow.otherChecked) {
            throw new Error('BLOCKER(多余抖音号被勾选): 检测到非「辰星一叶」行已被勾选');
        }
        if (!dyRow.pos) {
            throw new Error('未定位到「辰星一叶」复选框坐标');
        }
        if (!dyRow.checked) {
            await sleep(200);
            dyRow = await findDouyinRow();
            await tab.clickxy(dyRow.pos.x, dyRow.pos.y, 700);
        }

        // 校验仅勾选了「辰星一叶」且底部显示「当前商品已选：1/30」（仅统计 tr.aweme-table-row 跳过表头）
        const dyVerify = await tab.ev(`(() => {
            ${tab.DOM_HELPERS}
            const ds = [...document.querySelectorAll(${JSON.stringify(DRAWER_SELECTOR)})]
                .filter((d) => {
                    if (!isVis(d)) return false;
                    const r = d.getBoundingClientRect();
                    return r.width > 300 && r.height > 400;
                });
            const root = ds[ds.length - 1];
            const txt = norm(root?.innerText || '');
            const m = txt.match(/当前商品已选[:：]\\s*(\\d+)\\s*\\/\\s*30/);
            const rows = [...(root || document).querySelectorAll('tr.aweme-table-row')].filter(isVis);
            const checkedRows = rows
                .filter((tr) => Boolean(tr.querySelector('input[type="checkbox"]')?.checked))
                .map((tr) => norm(tr.innerText).slice(0, 80));
            return { count: m ? Number(m[1]) : null, checkedRows };
        })()`);
        if (
            dyVerify.count !== 1 ||
            dyVerify.checkedRows.length !== 1 ||
            !dyVerify.checkedRows[0].includes(TARGET_DOUYIN_NAME)
        ) {
            throw new Error(`BLOCKER(抖音号校验失败): ${JSON.stringify(dyVerify)}`);
        }
        console.log(`  [OK] 已仅勾选抖音号「${TARGET_DOUYIN_NAME}」(1/30)`);

        // 6. 点击抽屉底部「确定」，等待主页面商品表格更新完成
        const okBtn = await tab.clickExactText('确定', {
            inModalSelector: DRAWER_SELECTOR,
            minWidth: 300,
            minHeight: 400,
            waitMs: 1200,
        });
        if (!okBtn) throw new Error('未找到抖音号抽屉「确定」按钮');

        await tab.waitFor(
            () =>
                tab.ev(`(() => {
                    ${tab.DOM_HELPERS}
                    const rows = [...document.querySelectorAll('table tbody tr.aurora-qc-table-row')].filter(
                        (tr) => isVis(tr) && !tr.closest('.ovui-drawer,[role=dialog],[class*=drawer],.aurora-qc-modal'),
                    );
                    return rows.some((tr) => norm(tr.innerText).includes(${JSON.stringify(product.pid)}));
                })()`),
            { timeoutMs: 12000, intervalMs: 400, label: '主页面商品表回填' },
        );
        // 等待页面自动切换默认开关和回填建议出价的异步 toast 稳定
        await sleep(1200);
        console.log('  [OK] 主页面商品与抖音号已回填');
    }

    await assertNoBlockers(tab, '选完商品与抖音号');

    // 7. 关闭「AIGC动态创意」（实测：button[role="switch"][class*="aigcSwitch"]，点开关后点弹窗内「仍要关闭」）
    const getAigcBtn = () =>
        tab.ev(`(() => {
            ${tab.DOM_HELPERS}
            const container =
                document.querySelector('div[class*="aigcCreative-"]') ||
                document.querySelector('div[class*="aigcContent-"]');
            const btn =
                container?.querySelector('button[role="switch"]') ||
                document.querySelector('button[role="switch"][class*="aigcSwitch"]');
            if (!btn || !isVis(btn)) return null;
            btn.scrollIntoView({ block: 'center' });
            return {
                ariaChecked: btn.getAttribute('aria-checked'),
                ...centerOf(btn),
            };
        })()`);

    let aigcBtn = await getAigcBtn();
    if (!aigcBtn) throw new Error('未找到 AIGC 动态创意开关');
    if (aigcBtn.ariaChecked === 'true') {
        await sleep(250);
        aigcBtn = await getAigcBtn();
        await tab.clickxy(aigcBtn.x, aigcBtn.y, 700);

        // 等待确认弹窗中的「仍要关闭」按钮出现（若页面勾选了不再提醒也可能直接关掉）
        const aigcState = await tab.waitFor(
            () =>
                tab.ev(`(() => {
                    ${tab.DOM_HELPERS}
                    const modals = [...document.querySelectorAll('.aurora-qc-modal,[role=dialog]')]
                        .filter((d) => isVis(d) && !d.closest('.ovui-drawer,.aurora-qc-drawer') && d.getBoundingClientRect().width > 180);
                    for (const m of modals) {
                        const btn = leafByText('仍要关闭', m).pop();
                        if (btn) {
                            const host = btn.closest('button,[role=button]') || btn;
                            return { type: 'confirm', ...centerOf(host) };
                        }
                    }
                    const sw = document.querySelector('button[role="switch"][class*="aigcSwitch"]') ||
                        document.querySelector('div[class*="aigcCreative-"] button[role="switch"]');
                    if (sw && sw.getAttribute('aria-checked') === 'false') {
                        return { type: 'closed' };
                    }
                    return null;
                })()`),
            { timeoutMs: 8000, intervalMs: 300, label: 'AIGC 关闭确认弹窗' },
        );

        if (aigcState.type === 'confirm') {
            await tab.clickxy(aigcState.x, aigcState.y, 800);
        }
        await tab.waitFor(
            () =>
                tab.ev(`(() => {
                    const sw = document.querySelector('button[role="switch"][class*="aigcSwitch"]') ||
                        document.querySelector('div[class*="aigcCreative-"] button[role="switch"]');
                    return sw && sw.getAttribute('aria-checked') === 'false';
                })()`),
            { timeoutMs: 8000, intervalMs: 300, label: 'AIGC 状态变为关闭' },
        );
    }
    console.log('  [OK] AIGC动态创意: 关(aria-checked=false)');

    // 8. 关闭「联盟合作达人自动投」（先于填写 ROI，避免潜在联动重置）
    // 实测：div[class*="cardWrapper-"] 内 label[class*="cardCheckbox-"] input.aurora-qc-checkbox-input，点击后弹 .aurora-qc-modal 点「确认」
    const getMarketingCard = (title) =>
        tab.ev(`(() => {
            ${tab.DOM_HELPERS}
            const cards = [...document.querySelectorAll('div[class*="cardWrapper-"]')].filter(
                (c) => isVis(c) && !c.closest('.ovui-drawer,[role=dialog],[class*=drawer],.aurora-qc-modal'),
            );
            const card = cards.find((c) => norm(c.innerText).includes(${JSON.stringify(title)}));
            if (!card) return null;
            card.scrollIntoView({ block: 'center' });
            const label = card.querySelector('label[class*="cardCheckbox-"]');
            const cb =
                label?.querySelector('input.aurora-qc-checkbox-input[type="checkbox"]') ||
                card.querySelector('input[type="checkbox"]');
            if (!cb) return null;
            const clickEl = label && isVis(label) ? label : cb;
            return {
                checked: Boolean(cb.checked),
                disabled: Boolean(cb.disabled),
                ...centerOf(clickEl),
            };
        })()`);

    let allianceCard = await getMarketingCard('联盟合作达人自动投');
    if (!allianceCard) throw new Error('未找到「联盟合作达人自动投」卡片');
    if (allianceCard.checked) {
        await sleep(250);
        allianceCard = await getMarketingCard('联盟合作达人自动投');
        await tab.clickxy(allianceCard.x, allianceCard.y, 700);

        // 等待 .aurora-qc-modal 确认关闭弹窗出现并点击主按钮「确认」
        const modalConfirm = await tab.waitFor(
            () =>
                tab.ev(`(() => {
                    ${tab.DOM_HELPERS}
                    const modals = [...document.querySelectorAll('.aurora-qc-modal,[role=dialog]')]
                        .filter((m) => isVis(m) && !m.closest('.ovui-drawer,.aurora-qc-drawer') && /确定要关闭联盟合作达人自动投|联盟合作达人自动投/.test(norm(m.innerText)));
                    for (const m of modals) {
                        const btnEl = leafByText('确认', m).pop();
                        if (btnEl) {
                            const btn = btnEl.closest('button,[role=button]') || btnEl;
                            return { type: 'confirm', ...centerOf(btn) };
                        }
                    }
                    // 万一未弹窗已直接关闭
                    const cards = [...document.querySelectorAll('div[class*="cardWrapper-"]')].filter(isVis);
                    const c = cards.find((x) => norm(x.innerText).includes('联盟合作达人自动投'));
                    const cb = c?.querySelector('input[type="checkbox"]');
                    if (cb && cb.checked === false) return { type: 'closed' };
                    return null;
                })()`),
            { timeoutMs: 8000, intervalMs: 300, label: '关闭联盟合作达人自动投确认弹窗' },
        );

        if (modalConfirm.type === 'confirm') {
            await tab.clickxy(modalConfirm.x, modalConfirm.y, 900);
        }

        await tab.waitFor(
            async () => {
                const st = await getMarketingCard('联盟合作达人自动投');
                return st && st.checked === false;
            },
            { timeoutMs: 8000, intervalMs: 300, label: '联盟合作达人自动投变为关闭' },
        );
    }
    console.log('  [OK] 联盟合作达人自动投: 关(checked=false)');

    // 确认「含达人佣金出价」保持开启（开着不动）
    const commissionCard = await getMarketingCard('含达人佣金出价');
    if (!commissionCard || commissionCard.checked !== true) {
        throw new Error(`BLOCKER(含达人佣金出价异常): 期望开(true)，实际=${JSON.stringify(commissionCard)}`);
    }
    console.log('  [OK] 含达人佣金出价: 开(checked=true)');

    // 9. 填写「综合营销ROI目标」= 默认 10（或经批准的 --roi 值，绝不点「采纳建议」）
    await fillInputAndVerify(tab, {
        label: '综合营销ROI目标',
        targetValue: roiTarget.raw,
        isNumeric: true,
        locateExpr: `(() => {
            ${tab.DOM_HELPERS}
            const inp = document.querySelector('input#overallRoiInputNumber');
            if (!inp || !isVis(inp)) return null;
            inp.scrollIntoView({ block: 'center' });
            return { ...centerOf(inp), disabled: Boolean(inp.disabled) };
        })()`,
        readExpr: `document.querySelector('input#overallRoiInputNumber')?.value`,
    });

    // 10. 填写「投放日预算」= 300
    await fillInputAndVerify(tab, {
        label: '投放日预算',
        targetValue: TARGET_BUDGET,
        isNumeric: true,
        locateExpr: `(() => {
            ${tab.DOM_HELPERS}
            const lab = leafByText('投放日预算')[0];
            const wrap = lab?.closest('div[class*="inputControl-"]') || lab?.parentElement?.parentElement;
            const inp = wrap?.querySelector('input[placeholder="请输入"], input:not([type="checkbox"]):not([type="radio"])');
            if (!inp || !isVis(inp)) return null;
            inp.scrollIntoView({ block: 'center' });
            return { ...centerOf(inp), disabled: Boolean(inp.disabled) };
        })()`,
        readExpr: `(() => {
            ${tab.DOM_HELPERS}
            const lab = leafByText('投放日预算')[0];
            const wrap = lab?.closest('div[class*="inputControl-"]') || lab?.parentElement?.parentElement;
            const inp = wrap?.querySelector('input[placeholder="请输入"], input:not([type="checkbox"]):not([type="radio"])');
            return inp ? inp.value : null;
        })()`,
    });

    // 11. 确认「投放日期」选中「从今日起长期投放」
    const dtState = await tab.ev(`(() => {
        ${tab.DOM_HELPERS}
        const radios = [...document.querySelectorAll('input[type="radio"].aurora-qc-radio-button-input')];
        for (const r of radios) {
            const lab = r.closest('label');
            if (lab && norm(lab.innerText).includes('从今日起长期投放')) {
                lab.scrollIntoView({ block: 'center' });
                return { found: true, checked: Boolean(r.checked), ...centerOf(lab) };
            }
        }
        return { found: false };
    })()`);
    if (!dtState.found) throw new Error('未找到「从今日起长期投放」单选控件');
    if (!dtState.checked) {
        await tab.clickxy(dtState.x, dtState.y, 500);
    }
    console.log('  [OK] 投放时间: 从今日起长期投放');

    // 12. 确认「智能优惠券」保持开启
    const couponState = await tab.ev(`(() => {
        ${tab.DOM_HELPERS}
        const items = [...document.querySelectorAll('div[class*="item-"]')].filter(
            (d) => isVis(d) && norm(d.innerText).includes('智能优惠券') && d.querySelector('button[role="switch"]'),
        );
        const host = items.sort((a, b) => norm(a.innerText).length - norm(b.innerText).length)[0];
        const btn = host?.querySelector('button[role="switch"]');
        return btn ? { found: true, ariaChecked: btn.getAttribute('aria-checked') } : { found: false };
    })()`);
    if (!couponState.found || couponState.ariaChecked !== 'true') {
        throw new Error(`BLOCKER(智能优惠券状态异常): ${JSON.stringify(couponState)}`);
    }
    console.log('  [OK] 智能优惠券: 开(aria-checked=true)');

    // 13. 填写「计划名称」= 商品卡-辰星-<款名>-1203
    await fillInputAndVerify(tab, {
        label: '计划名称',
        targetValue: product.planName,
        isNumeric: false,
        locateExpr: `(() => {
            ${tab.DOM_HELPERS}
            const inp = document.querySelector('input#overall-product-order-name');
            if (!inp || !isVis(inp)) return null;
            inp.scrollIntoView({ block: 'center' });
            return { ...centerOf(inp), disabled: Boolean(inp.disabled) };
        })()`,
        readExpr: `document.querySelector('input#overall-product-order-name')?.value`,
    });

    // 14. 收尾做一次完整的 13 项只读预检（含表单硬校验红错拦截，绝不点击发布计划！）
    const blockers = await tab.detectBlockers();
    const audit = await tab.readFormAudit(product);
    const result = tab.evaluateAudit(audit, blockers, product, { targetRoi: roiTarget.num });

    console.log('=== 填单后只读预检摘要（未发布） ===');
    console.log(JSON.stringify(result.summary, null, 2));
    if (!result.ok) {
        console.error('=== 预检未通过项 ===');
        for (const f of result.failures) console.error('  -', f);
        process.exit(1);
    }
    console.log('下一步：请运行 pc_audit.mjs 拍摄全页截图并提交 @verifier 审核，严禁未审批直接发布。');
    process.exit(0);
} catch (err) {
    console.error('[pc_fill 错误]', err.message);
    process.exit(1);
} finally {
    tab.close();
}
