// 独立单次发布脚本（仅在 @verifier 回复 APPROVE <款名> 后由 operator 手动触发）
// 铁律：
// 1. 必须显式传入 --confirm-approved
// 2. 点击前重新跑完 13 项只读审计，再次硬断言「为店铺开启货款直投升级版」存在且 checked===false
// 3. 「发布计划」严格只点击一次，绝不重试
// 4. 仅当显式传入 --confirm-mutex（须先获 @coordinator 授权）且弹窗严格命中「为保证乘方投放的唯一性」白名单（且无任何风控词/复选框）时，才严格点击一次「确认发布」

import { connectTab, parseArgs, resolveProduct, resolveTargetRoi, sanitizeUrl, sleep } from './pc_lib.mjs';

const { pos, flags } = parseArgs(process.argv.slice(2));
const [tabPrefix, productQuery] = pos;

if (!tabPrefix || !productQuery) {
    console.error(
        '用法: node pc_publish_once.mjs <tabId前缀> <款名|商品ID|序号> --confirm-approved [--confirm-mutex] [--roi <数值>]',
    );
    process.exit(1);
}

if (flags['confirm-approved'] !== true) {
    console.error(
        '[pc_publish_once 拒绝执行] 缺少 --confirm-approved 标志。必须先经 @verifier 回复 APPROVE 后才能调用！',
    );
    process.exit(1);
}

const allowMutexConfirm = flags['confirm-mutex'] === true;
const product = resolveProduct(productQuery);
const roiTarget = resolveTargetRoi(flags);
const tab = await connectTab(tabPrefix, { bringToFront: true });

async function collectPostState() {
    try {
        return await tab.ev(`(() => {
            ${tab.DOM_HELPERS}
            const toasts = [...document.querySelectorAll('[class*=message],[class*=toast],[class*=notice],[role=alert]')]
                .filter(isVis)
                .map((e) => norm(e.innerText))
                .filter(Boolean)
                .slice(0, 8);
            const modals = [...document.querySelectorAll('.aurora-qc-modal,[role=dialog]')]
                .filter((m) => isVis(m) && !m.closest('.ovui-drawer,.aurora-qc-drawer,[class*=drawer]') && m.getBoundingClientRect().width > 180)
                .map((m) => norm(m.innerText).slice(0, 320));
            const bodyHead = (document.body?.innerText || '').replace(/\\n{2,}/g, '\\n').slice(0, 400);
            return {
                urlPath: location.origin + location.pathname,
                title: document.title,
                toasts,
                modals,
                bodyHead,
            };
        })()`);
    } catch (e) {
        return { note: `点击后页面上下文变化（可能正在跳转）: ${e.message}` };
    }
}

try {
    // 1. 发布前二次完整审计（含硬校验红错与货款直投未勾选硬断言）
    const blockersBefore = await tab.detectBlockers();
    const auditBefore = await tab.readFormAudit(product);
    const evalBefore = tab.evaluateAudit(auditBefore, blockersBefore, product, { targetRoi: roiTarget.num });

    if (!evalBefore.ok) {
        console.error('[pc_publish_once 熔断拒绝发布] 发布前二次断言未通过:');
        for (const f of evalBefore.failures) console.error('  -', f);
        process.exit(1);
    }

    // 显式再做一次最高红线独立检查
    if (
        !auditBefore.directPayUpgrade?.found ||
        auditBefore.directPayUpgrade.checked !== false ||
        !auditBefore.directPayUpgrade.definitelyUnchecked
    ) {
        console.error(
            '[pc_publish_once 最高红线熔断] 底部「货款直投升级版」未确认为未勾选，已中止！',
            JSON.stringify(auditBefore.directPayUpgrade),
        );
        process.exit(1);
    }

    // 2. 定位「发布计划」主按钮并严格只点击一次
    const btnInfo = await tab.ev(`(() => {
        ${tab.DOM_HELPERS}
        const btn = document.querySelector('footer[class*="submit-panel-"] button[class*="submit-button-"]');
        if (!btn || !isVis(btn)) return null;
        btn.scrollIntoView({ block: 'center' });
        const txt = norm(btn.innerText);
        const disabled = Boolean(btn.disabled) || btn.getAttribute('aria-disabled') === 'true' || /disabled/i.test(String(btn.className || ''));
        return { text: txt, disabled, ...centerOf(btn) };
    })()`);

    if (!btnInfo) {
        throw new Error('未找到底部「发布计划」按钮');
    }
    if (!btnInfo.text.includes('发布计划')) {
        throw new Error(`目标按钮文案不是「发布计划」，拒绝点击: ${btnInfo.text}`);
    }
    if (btnInfo.disabled) {
        throw new Error('「发布计划」按钮处于禁用状态，无法发布');
    }

    await sleep(250);
    const btnPos = await tab.ev(`(() => {
        ${tab.DOM_HELPERS}
        const btn = document.querySelector('footer[class*="submit-panel-"] button[class*="submit-button-"]');
        return btn ? centerOf(btn) : null;
    })()`);
    if (!btnPos) throw new Error('滚动后丢失「发布计划」按钮');

    await tab.clickxy(btnPos.x, btnPos.y, 0);

    // 3. 等待最多 3 秒观察是否弹出乘方唯一性确认窗或直接跳转
    let mutexModal = null;
    for (let i = 0; i < 8; i++) {
        await sleep(400);
        try {
            const probe = await tab.ev(`(() => {
                ${tab.DOM_HELPERS}
                const modals = [...document.querySelectorAll('.aurora-qc-modal,[role=dialog]')]
                    .filter((m) => isVis(m) && !m.closest('.ovui-drawer,.aurora-qc-drawer,[class*=drawer]') && m.getBoundingClientRect().width > 200);
                if (modals.length === 0) return { found: false, path: location.pathname };
                // 优先选择包含「确认发布」按钮的乘方唯一性弹窗，否则取最外层可见弹窗
                const m =
                    modals.find((el) => norm(el.innerText).includes('为保证乘方投放的唯一性') && leafByText('确认发布', el).length > 0) ||
                    modals[modals.length - 1];
                const txt = norm(m.innerText);
                const riskRe = /(验证码|滑块|安全验证|扣款授权|货款直投|协议签署|请先充值|余额不足|去充值|扫码|人脸)/;
                const hasRisk = riskRe.test(txt);
                const checkboxCount = m.querySelectorAll('input[type="checkbox"]').length;
                const isMutex = txt.includes('为保证乘方投放的唯一性') && txt.includes('确认发布');
                const confirmLeaf = leafByText('确认发布', m).pop();
                const confirmBtn = confirmLeaf ? (confirmLeaf.closest('button,[role=button]') || confirmLeaf) : null;
                return {
                    found: true,
                    isMutex,
                    hasRisk,
                    checkboxCount,
                    text: txt.slice(0, 320),
                    confirmPos: confirmBtn && isVis(confirmBtn) ? centerOf(confirmBtn) : null,
                };
            })()`);
            if (probe?.found) {
                mutexModal = probe;
                break;
            }
            if (probe?.path && !probe.path.includes('/create-ad/overall-product')) {
                break;
            }
        } catch {
            // 页面可能已经开始跳转
            break;
        }
    }

    let mutexConfirmClicked = false;
    let pendingMutexConfirm = false;

    if (mutexModal?.found) {
        // 遇到任何非白名单弹窗或带风控词/复选框的弹窗，立即中止不点击！
        if (!mutexModal.isMutex || mutexModal.hasRisk || mutexModal.checkboxCount > 0) {
            console.error(
                '[pc_publish_once 弹窗阻断] 点击发布后出现非白名单/高风险弹窗，严禁点击！',
                JSON.stringify(mutexModal),
            );
            process.exit(1);
        }
        if (allowMutexConfirm) {
            if (!mutexModal.confirmPos) {
                throw new Error('命中乘方唯一性确认窗，但未找到「确认发布」按钮坐标');
            }
            // 严格仅点击一次「确认发布」
            await tab.clickxy(mutexModal.confirmPos.x, mutexModal.confirmPos.y, 0);
            mutexConfirmClicked = true;
            await sleep(3500);
        } else {
            pendingMutexConfirm = true;
        }
    } else {
        await sleep(1500);
    }

    const after = await collectPostState();
    const result = {
        clickedPublishOnce: true,
        mutexModalDetected: Boolean(mutexModal?.found),
        mutexConfirmClicked,
        pendingMutexConfirm,
        product: `${product.name} (${product.pid})`,
        planName: product.planName,
        expectedRoi: roiTarget.num,
        beforePath: sanitizeUrl(tab.tabPath),
        directPayUpgradeVerifiedUnchecked: true,
        after,
        reminder: pendingMutexConfirm
            ? '已停在「为保证乘方投放的唯一性」二次确认窗（未传 --confirm-mutex），请确认授权后再操作。'
            : '已严格单次触发发布。切勿重复点击，请立即用 pc_readback.mjs 到商品全域计划列表核实！',
    };
    console.log(JSON.stringify(result, null, 2));
    process.exit(0);
} catch (err) {
    console.error('[pc_publish_once 错误]', err.message);
    process.exit(1);
} finally {
    tab.close();
}
