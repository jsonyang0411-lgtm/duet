// 千川商品卡（乘方-商品全域）复用脚本核心库
// 职责：12 款商品映射、CDP 会话管理、精准语义 DOM 定位、13 项只读审计与全页截图
// 约束：不持久化或打印任何敏感 URL 查询参数，只操作本机 9333 端口指定标签页

import { copyFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

export const CDP_BASE = 'http://127.0.0.1:9333';
export const TARGET_DOUYIN_NAME = '辰星一叶';
export const TARGET_DOUYIN_ID = '44524501877';
export const TARGET_ROI = '10';
export const TARGET_BUDGET = '300';
export const SHOT_DIR = '/Users/doupi1/Downloads/webot-main/商品卡交接/截图';
export const PROTECTED_TAB_PREFIXES = ['A3E9BAB6', '4FFAE8CA'];

// 12 个专属商品严格对照表
export const PRODUCTS = [
    { index: 1, name: '报童帽', pid: '3847525697161658427' },
    { index: 2, name: '飞碟帽', pid: '3843033552354672978' },
    { index: 3, name: '药盒帽', pid: '3824675124590805229' },
    { index: 4, name: '香纺针织帽', pid: '3843050968388337885' },
    { index: 5, name: '麂皮绒马术帽', pid: '3844281455102525801' },
    { index: 6, name: '短檐爵士帽', pid: '3847528035771351272' },
    { index: 7, name: '宽檐巴拿马帽', pid: '3847503659634131238' },
    { index: 8, name: '真丝羊毛马术帽', pid: '3847505207969841567' },
    { index: 9, name: '豹纹马术帽', pid: '3847527703012048985' },
    { index: 10, name: '手缝线贝雷帽', pid: '3843019207046463981' },
    { index: 11, name: '灯芯绒棒球帽', pid: '3847522679896801637' },
    { index: 12, name: '花纱翻边冷帽', pid: '3847526607644393918' },
];

export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// 剥离 URL 查询参数与锚点，避免日志暴露账户标识
export function sanitizeUrl(rawUrl) {
    if (!rawUrl || typeof rawUrl !== 'string') return '';
    try {
        const u = new URL(rawUrl);
        return `${u.origin}${u.pathname}`;
    } catch {
        return rawUrl.split('?')[0].split('#')[0];
    }
}

// 按款名、商品 ID 或 1-12 序号解析目标商品
export function resolveProduct(query) {
    if (!query) throw new Error('缺少商品参数（请传款名、商品 ID 或 1-12 序号）');
    const q = String(query).trim();
    const item = PRODUCTS.find(
        (p) => p.name === q || p.pid === q || String(p.index) === q,
    );
    if (!item) {
        throw new Error(`未在 12 款对照表中找到商品: ${q}`);
    }
    return {
        ...item,
        planName: `商品卡-辰星-${item.name}-1203`,
        defaultShotPath: `${SHOT_DIR}/发布前-${item.name}.jpg`,
    };
}

// 解析目标 ROI（默认 10；仅在用户明确批准按平台上限投放时显式传 --roi <值>）
export function resolveTargetRoi(flags = {}) {
    if (flags.roi === undefined || flags.roi === null || flags.roi === false) {
        return { raw: TARGET_ROI, num: Number(TARGET_ROI), overridden: false };
    }
    const raw = String(flags.roi).trim();
    const num = Number(raw);
    if (!raw || Number.isNaN(num) || !Number.isFinite(num) || num <= 0) {
        throw new Error(`无效的 --roi 参数: ${JSON.stringify(flags.roi)}`);
    }
    return { raw, num, overridden: num !== Number(TARGET_ROI) };
}

// 命令行参数解析（支持位置参数与 --flag / --key value）
export function parseArgs(argv) {
    const pos = [];
    const flags = {};
    for (let i = 0; i < argv.length; i++) {
        const arg = argv[i];
        if (arg.startsWith('--')) {
            const key = arg.slice(2);
            const next = argv[i + 1];
            if (next !== undefined && !next.startsWith('--')) {
                flags[key] = next;
                i++;
            } else {
                flags[key] = true;
            }
        } else {
            pos.push(arg);
        }
    }
    return { pos, flags };
}

export async function getVersion() {
    const res = await fetch(`${CDP_BASE}/json/version`);
    if (!res.ok) throw new Error(`无法连接 9333 调试端口: HTTP ${res.status}`);
    return res.json();
}

export async function listPageTabs() {
    const res = await fetch(`${CDP_BASE}/json/list`);
    if (!res.ok) throw new Error(`读取标签页列表失败: HTTP ${res.status}`);
    const all = await res.json();
    return all.filter((t) => t.type === 'page');
}

function openSocket(wsUrl) {
    const ws = new WebSocket(wsUrl);
    let seq = 0;
    const pending = new Map();
    ws.onmessage = (e) => {
        const m = JSON.parse(e.data);
        if (m.id && pending.has(m.id)) {
            pending.get(m.id)(m);
            pending.delete(m.id);
        }
    };
    const ready = new Promise((resolve, reject) => {
        ws.onopen = resolve;
        ws.onerror = () => reject(new Error('CDP WebSocket 连接失败'));
    });
    const send = (method, params = {}, timeoutMs = 25000) =>
        new Promise((resolve, reject) => {
            const id = ++seq;
            const timer = setTimeout(() => {
                pending.delete(id);
                reject(new Error(`${method} 超时(${timeoutMs}ms)`));
            }, timeoutMs);
            pending.set(id, (m) => {
                clearTimeout(timer);
                if (m.error) reject(new Error(`${method}: ${m.error.message}`));
                else resolve(m.result);
            });
            ws.send(JSON.stringify({ id, method, params }));
        });
    const close = () => {
        try {
            ws.close();
        } catch {
            // 忽略关闭异常
        }
    };
    return { ready, send, close };
}

// 动态复制来源标签查询参数构造商品卡新建页 URL 并打开新标签（纯内存传递，不落盘、不打印 query）
// 支持来源标签为 /create-ad/overall-product 或 /overall-prom（如第 1 条发布后已跳转的 A3E9BAB6 或列表页 4FFAE8CA）
export async function openNewCreateTab(templatePrefix = '') {
    const pages = await listPageTabs();
    const isQianchuanCreateOrList = (t) => {
        const p = sanitizeUrl(t.url);
        return (
            p.startsWith('https://qianchuan.jinritemai.com/') &&
            (p.includes('/create-ad/overall-product') || p.includes('/overall-prom'))
        );
    };
    let tpl = null;
    if (templatePrefix) {
        const matches = pages.filter((t) => t.id.startsWith(templatePrefix));
        if (matches.length === 0) {
            throw new Error(`未找到前缀为 ${templatePrefix} 的模板标签页`);
        }
        if (matches.length > 1) {
            throw new Error(`前缀 ${templatePrefix} 匹配到多个标签页，请提供更长前缀`);
        }
        tpl = matches[0];
        if (!isQianchuanCreateOrList(tpl)) {
            throw new Error(`模板标签页不是商品全域新建页或列表页: ${sanitizeUrl(tpl.url)}`);
        }
    } else {
        tpl =
            pages.find((t) => sanitizeUrl(t.url).includes('/create-ad/overall-product')) ||
            pages.find(
                (t) =>
                    PROTECTED_TAB_PREFIXES.some((pfx) => t.id.startsWith(pfx)) &&
                    isQianchuanCreateOrList(t),
            ) ||
            pages.find(isQianchuanCreateOrList);
        if (!tpl) {
            throw new Error('未找到可用的商品全域新建页或列表页模板，请显式传入模板标签页 ID 前缀');
        }
    }

    // 内存中构造 /create-ad/overall-product 完整 URL，剔除发布跳转残留的 sourceFrom 参数
    const srcUrl = new URL(tpl.url);
    let targetUrl;
    if (srcUrl.pathname.includes('/create-ad/overall-product')) {
        targetUrl = tpl.url;
    } else {
        const params = new URLSearchParams(srcUrl.search);
        params.delete('sourceFrom');
        const qs = params.toString();
        targetUrl = `${srcUrl.origin}/create-ad/overall-product${qs ? '?' + qs : ''}`;
    }

    const ver = await getVersion();
    const browser = openSocket(ver.webSocketDebuggerUrl);
    await browser.ready;
    try {
        const { targetId } = await browser.send('Target.createTarget', {
            url: targetUrl,
        });
        return {
            targetId,
            prefix: targetId.slice(0, 8),
            templatePrefix: tpl.id.slice(0, 8),
            path: sanitizeUrl(targetUrl),
        };
    } finally {
        browser.close();
    }
}

// 安全关闭自己新建的商品卡创建页标签
// 硬保护 A3E9BAB6、4FFAE8CA 及用户其他标签页；仅允许关闭：
//   1) /create-ad/overall-product
//   2) 发布成功后自动跳转的 /overall-prom?sourceFrom=createSuccess
export async function closeCreatedTab(prefix) {
    if (!prefix) throw new Error('缺少要关闭的标签页前缀');
    for (const prot of PROTECTED_TAB_PREFIXES) {
        if (prefix.startsWith(prot) || prot.startsWith(prefix)) {
            throw new Error(`禁止关闭受保护的标签页 ${prot}`);
        }
    }
    const pages = await listPageTabs();
    const matches = pages.filter((t) => t.id.startsWith(prefix));
    if (matches.length === 0) throw new Error(`未找到前缀为 ${prefix} 的标签页`);
    if (matches.length > 1) throw new Error(`前缀 ${prefix} 匹配到多个标签页，拒绝关闭`);
    const tab = matches[0];
    const parsedUrl = new URL(tab.url);
    const cleanPath = sanitizeUrl(tab.url);
    const isCreatePage = parsedUrl.pathname.includes('/create-ad/overall-product');
    const isCreateSuccessLanding =
        parsedUrl.pathname.includes('/overall-prom') &&
        parsedUrl.searchParams.get('sourceFrom') === 'createSuccess';
    if (!isCreatePage && !isCreateSuccessLanding) {
        throw new Error(`拒绝关闭非自建商品卡创建页/完工跳转页标签: ${cleanPath}`);
    }
    const ver = await getVersion();
    const browser = openSocket(ver.webSocketDebuggerUrl);
    await browser.ready;
    try {
        await browser.send('Target.closeTarget', { targetId: tab.id });
        return {
            closedPrefix: tab.id.slice(0, 8),
            path: cleanPath,
            reason: isCreateSuccessLanding ? 'createSuccess_landing' : 'create_page',
        };
    } finally {
        browser.close();
    }
}

// 连接到指定前缀的页面标签并封装常用交互与审计能力
export async function connectTab(prefix, { bringToFront = true } = {}) {
    if (!prefix) throw new Error('缺少标签页 ID 前缀');
    const pages = await listPageTabs();
    const matches = pages.filter((t) => t.id.startsWith(prefix));
    if (matches.length === 0) {
        throw new Error(`没找到前缀为 ${prefix} 的标签页`);
    }
    if (matches.length > 1) {
        throw new Error(`前缀 ${prefix} 匹配到 ${matches.length} 个标签页，请传更长前缀`);
    }
    const tab = matches[0];
    const sock = openSocket(tab.webSocketDebuggerUrl);
    await sock.ready;
    if (bringToFront) {
        await sock.send('Page.bringToFront');
    }

    const ev = async (expression) => {
        const res = await sock.send('Runtime.evaluate', {
            expression,
            returnByValue: true,
        });
        if (res.exceptionDetails) {
            const desc =
                res.exceptionDetails.exception?.description ||
                res.exceptionDetails.text ||
                '页面表达式执行异常';
            throw new Error(`页面脚本异常: ${desc}`);
        }
        return res.result?.value;
    };

    const clickxy = async (x, y, waitMs = 700) => {
        const rx = Math.round(x);
        const ry = Math.round(y);
        await sock.send('Input.dispatchMouseEvent', {
            type: 'mouseMoved',
            x: rx,
            y: ry,
            button: 'none',
            clickCount: 1,
        });
        await sock.send('Input.dispatchMouseEvent', {
            type: 'mousePressed',
            x: rx,
            y: ry,
            button: 'left',
            clickCount: 1,
        });
        await sock.send('Input.dispatchMouseEvent', {
            type: 'mouseReleased',
            x: rx,
            y: ry,
            button: 'left',
            clickCount: 1,
        });
        if (waitMs > 0) await sleep(waitMs);
    };

    const key = async (k, waitMs = 350) => {
        const map = {
            Enter: { code: 'Enter', vk: 13 },
            Escape: { code: 'Escape', vk: 27 },
            Tab: { code: 'Tab', vk: 9 },
            Backspace: { code: 'Backspace', vk: 8 },
            Delete: { code: 'Delete', vk: 46 },
        };
        const info = map[k] || { code: k, vk: 0 };
        await sock.send('Input.dispatchKeyEvent', {
            type: 'keyDown',
            key: k,
            code: info.code,
            windowsVirtualKeyCode: info.vk,
        });
        await sock.send('Input.dispatchKeyEvent', {
            type: 'keyUp',
            key: k,
            code: info.code,
            windowsVirtualKeyCode: info.vk,
        });
        if (waitMs > 0) await sleep(waitMs);
    };

    // macOS 全选 + Backspace 清空 + insertText，防止旧值残留
    const clearAndType = async (text, waitMs = 500) => {
        await sock.send('Input.dispatchKeyEvent', {
            type: 'keyDown',
            key: 'a',
            code: 'KeyA',
            modifiers: 4,
            windowsVirtualKeyCode: 65,
            commands: ['selectAll'],
        });
        await sock.send('Input.dispatchKeyEvent', {
            type: 'keyUp',
            key: 'a',
            code: 'KeyA',
            modifiers: 4,
            windowsVirtualKeyCode: 65,
        });
        await sleep(80);
        await key('Backspace', 120);
        if (String(text).length > 0) {
            await sock.send('Input.insertText', { text: String(text) });
        }
        if (waitMs > 0) await sleep(waitMs);
    };

    // 失焦（不依赖死坐标点空白）
    const blurActive = async (waitMs = 450) => {
        await ev(`(() => {
            if (document.activeElement && typeof document.activeElement.blur === 'function') {
                document.activeElement.blur();
            }
        })()`);
        if (waitMs > 0) await sleep(waitMs);
    };

    const waitFor = async (
        fn,
        { timeoutMs = 12000, intervalMs = 350, label = '条件' } = {},
    ) => {
        const start = Date.now();
        while (Date.now() - start < timeoutMs) {
            const val = await fn();
            if (val) return val;
            await sleep(intervalMs);
        }
        throw new Error(`等待超时(${timeoutMs}ms): ${label}`);
    };

    // 注入浏览器侧的共用 DOM 工具
    const DOM_HELPERS = `
        const isVis = (el) => {
            if (!el || !el.getBoundingClientRect) return false;
            const r = el.getBoundingClientRect();
            if (r.width <= 0 || r.height <= 0) return false;
            const cs = getComputedStyle(el);
            return cs.display !== 'none' && cs.visibility !== 'hidden' && cs.opacity !== '0';
        };
        const norm = (s) => (s || '').replace(/\\s+/g, ' ').trim();
        const leafByText = (txt, root = document) =>
            [...root.querySelectorAll('button,a,span,div,label,p,li,td,th')].filter((e) => {
                if (!isVis(e)) return false;
                if (norm(e.innerText) !== txt) return false;
                return ![...e.children].some((c) => isVis(c) && norm(c.innerText) === txt);
            });
        const centerOf = (el) => {
            const r = el.getBoundingClientRect();
            return {
                x: Math.round(r.x + r.width / 2),
                y: Math.round(r.y + r.height / 2),
                w: Math.round(r.width),
                h: Math.round(r.height),
            };
        };
    `;

    // 点击精确文案（可选限定在最新可见模态框/抽屉内，支持 minHeight 避免命中页脚子元素）
    const clickExactText = async (
        text,
        { nth = -1, inModalSelector = null, minWidth = 180, minHeight = 120, waitMs = 800 } = {},
    ) => {
        const findPos = () =>
            ev(`(() => {
                ${DOM_HELPERS}
                let root = document;
                if (${JSON.stringify(inModalSelector)}) {
                    const ds = [...document.querySelectorAll(${JSON.stringify(inModalSelector)})]
                        .filter((d) => {
                            if (!isVis(d)) return false;
                            const r = d.getBoundingClientRect();
                            return r.width > ${minWidth} && r.height > ${minHeight};
                        });
                    root = ds[ds.length - 1];
                    if (!root) return null;
                }
                const list = leafByText(${JSON.stringify(text)}, root);
                const idx = ${nth} < 0 ? list.length + (${nth}) : ${nth};
                const el = list[idx];
                if (!el) return null;
                const btn = el.closest('button,a,[role=button]') || el;
                btn.scrollIntoView({ block: 'center', inline: 'nearest' });
                const disabled = Boolean(btn.disabled) ||
                    btn.getAttribute('aria-disabled') === 'true' ||
                    /disabled/i.test(String(btn.className || ''));
                return { ...centerOf(btn), n: list.length, disabled };
            })()`);
        let pos = await findPos();
        if (!pos) return null;
        await sleep(250);
        pos = await findPos();
        if (!pos) return null;
        if (pos.disabled) {
            throw new Error(`目标按钮「${text}」处于禁用状态，无法点击`);
        }
        await clickxy(pos.x, pos.y, waitMs);
        return pos;
    };

    // 检测「停下来问我」风险弹窗、验证码、扣款授权、充值、协议或已有同类计划提示
    const detectBlockers = async () =>
        ev(`(() => {
            ${DOM_HELPERS}
            const blockers = [];
            const modals = [...document.querySelectorAll('.aurora-qc-modal,[role=dialog],[class*=captcha],[class*=verify]')]
                .filter((d) => isVis(d) && !d.closest('.ovui-drawer,.aurora-qc-drawer,[class*=drawer]') && d.getBoundingClientRect().width > 180);
            const riskRe = /(验证码|滑块|安全验证|扣款授权|货款直投升级版服务协议|协议签署|请先充值|余额不足|去充值|扫码验证|人脸验证|账户异常)/;
            for (const m of modals) {
                const txt = norm(m.innerText).slice(0, 320);
                if (!txt) continue;
                // 排除正常业务操作弹窗
                if (/确定放弃启用AIGC动态创意|确定要关闭联盟合作达人自动投|为商品添加抖音号|请输入商品名称\\/ID搜索/.test(txt)) {
                    continue;
                }
                if (riskRe.test(txt)) {
                    blockers.push({ type: 'risk_modal', text: txt });
                } else {
                    blockers.push({ type: 'unknown_modal', text: txt });
                }
            }
            const bodyTxt = norm(document.body.innerText);
            const dupMatch = bodyTxt.match(/.{0,25}(已有同类计划|已存在同类计划|该商品已在投放|商品不可投|暂无可投商品).{0,35}/);
            if (dupMatch) {
                blockers.push({ type: 'product_blocked', text: dupMatch[0] });
            }
            return blockers;
        })()`);

    // 13 项发布前表单只读审计（基于 A3E9BAB6 实测 DOM，绝不修改任何页面控件）
    const readFormAudit = async (expectedProduct = null) =>
        ev(`(() => {
            ${DOM_HELPERS}
            const bodyText = (document.body.innerText || '').replace(/\\n{2,}/g, '\\n');

            // 1 & 2. 已选商品和已选抖音号（实测结构：table tbody tr.aurora-qc-table-row，td[0]=商品，td[1]=抖音号）
            const addedCountMatch = bodyText.match(/已添加[:：]?\\s*(\\d+)\\s*\\/\\s*30/);
            const productRows = [...document.querySelectorAll('table tbody tr.aurora-qc-table-row')].filter(
                (tr) => isVis(tr) && !tr.closest('.ovui-drawer,[role=dialog],[class*=drawer],.aurora-qc-modal'),
            );
            const selectedProducts = [];
            const selectedDouyins = [];
            for (const tr of productRows) {
                const tds = [...tr.querySelectorAll('td')];
                const col0 = norm(tds[0]?.innerText || tr.innerText);
                const col1 = norm(tds[1]?.innerText || '');
                const idMatch = col0.match(/ID[:：]\\s*(\\d{15,22})/);
                if (idMatch) {
                    selectedProducts.push({
                        pid: idMatch[1],
                        title: col0.slice(0, 180),
                    });
                }
                if (col1) {
                    selectedDouyins.push(col1.slice(0, 180));
                }
            }

            // 3. 素材：智能优选素材
            const smartMaterialSelected = /智能优选素材/.test(bodyText);

            // 4. AIGC 开关（实测：div[class*="aigcCreative-"] / button[role="switch"][class*="aigcSwitch"]）
            const aigc = (() => {
                const container =
                    document.querySelector('div[class*="aigcCreative-"]') ||
                    document.querySelector('div[class*="aigcContent-"]') ||
                    leafByText('AIGC动态创意').pop()?.closest('div');
                const btn =
                    container?.querySelector('button[role="switch"]') ||
                    document.querySelector('button[role="switch"][class*="aigcSwitch"]');
                if (!btn) return { found: false };
                const ariaChecked = btn.getAttribute('aria-checked');
                const txt = norm(container?.innerText || '');
                return {
                    found: true,
                    ariaChecked,
                    isOn: ariaChecked === 'true',
                    hasDisabledText: /未启用AIGC动态创意/.test(txt),
                    hasEnabledText: /已启用AIGC动态创意/.test(txt),
                    text: txt.slice(0, 140),
                };
            })();

            // 5. 达人营销两张卡（实测：div[class*="cardWrapper-"] + label[class*="cardCheckbox-"] input.aurora-qc-checkbox-input）
            const readMarketingCard = (title) => {
                const cards = [...document.querySelectorAll('div[class*="cardWrapper-"]')].filter(
                    (c) => isVis(c) && !c.closest('.ovui-drawer,[role=dialog],[class*=drawer],.aurora-qc-modal'),
                );
                const card = cards.find((c) => norm(c.innerText).includes(title));
                if (!card) return { found: false };
                const cb =
                    card.querySelector('label[class*="cardCheckbox-"] input.aurora-qc-checkbox-input[type="checkbox"]') ||
                    card.querySelector('input[type="checkbox"]');
                if (!cb) return { found: false, cardFound: true };
                return {
                    found: true,
                    checked: Boolean(cb.checked),
                    disabled: Boolean(cb.disabled),
                    text: norm(card.innerText).slice(0, 180),
                };
            };
            const allianceAuto = readMarketingCard('联盟合作达人自动投');
            const commissionBid = readMarketingCard('含达人佣金出价');

            // 6. ROI（实测：input#overallRoiInputNumber，同时检查 aria-invalid 硬校验状态）
            const roi = (() => {
                const inp = document.querySelector('input#overallRoiInputNumber');
                if (!inp) return { found: false };
                return {
                    found: true,
                    value: inp.value,
                    disabled: Boolean(inp.disabled),
                    ariaInvalid: inp.getAttribute('aria-invalid') === 'true',
                };
            })();

            // 6b. 表单硬校验红错采集（如 [class*="messageError-"] 与 [aria-invalid="true"]）
            const formErrors = (() => {
                const errs = [];
                const seen = new Set();
                const msgNodes = [...document.querySelectorAll('[class*="messageError-"]')].filter(isVis);
                for (const el of msgNodes) {
                    const txt = norm(el.innerText);
                    if (!txt || seen.has(txt)) continue;
                    seen.add(txt);
                    const capMatch = txt.match(/(?:最大不超过|不能超过)\\s*([\\d.]+)/);
                    errs.push({
                        source: 'messageError',
                        text: txt.slice(0, 200),
                        roiMaxCap: capMatch ? Number(capMatch[1]) : null,
                    });
                }
                const invalidInputs = [...document.querySelectorAll('[aria-invalid="true"]')].filter(isVis);
                for (const inp of invalidInputs) {
                    const idOrName = inp.id || inp.getAttribute('name') || inp.placeholder || inp.tagName;
                    const key = 'aria-invalid:' + idOrName;
                    if (seen.has(key)) continue;
                    seen.add(key);
                    errs.push({
                        source: 'aria-invalid',
                        field: String(idOrName).slice(0, 80),
                        value: inp.value ?? null,
                    });
                }
                // 若未在 messageError 中提取到上限，再检查出价分析红字里的上限说明
                const bodyCapMatch = bodyText.match(/(?:最大不超过|最大设置不能超过)\\s*([\\d.]+)/);
                return {
                    items: errs,
                    roiMaxCap: errs.find((e) => e.roiMaxCap !== null && e.roiMaxCap !== undefined)?.roiMaxCap ??
                        (bodyCapMatch ? Number(bodyCapMatch[1]) : null),
                };
            })();

            // 7. 日预算（实测：叶子文本「投放日预算」向上 closest('div[class*="inputControl-"]') 内 input）
            const budget = (() => {
                const lab = leafByText('投放日预算')[0];
                const wrap = lab?.closest('div[class*="inputControl-"]') || lab?.parentElement?.parentElement;
                const inp = wrap?.querySelector('input[placeholder="请输入"], input:not([type="checkbox"]):not([type="radio"])');
                if (!inp) return { found: false, labelFound: Boolean(lab) };
                return {
                    found: true,
                    value: inp.value,
                    placeholder: inp.placeholder || '',
                    disabled: Boolean(inp.disabled),
                };
            })();

            // 8. 投放日期（实测：input[type=radio].aurora-qc-radio-button-input，label 含「从今日起长期投放」）
            const deliveryTime = (() => {
                const radios = [...document.querySelectorAll('input[type="radio"].aurora-qc-radio-button-input')];
                for (const r of radios) {
                    const lab = r.closest('label');
                    if (lab && norm(lab.innerText).includes('从今日起长期投放')) {
                        return {
                            found: true,
                            checked: Boolean(r.checked),
                            label: norm(lab.innerText),
                        };
                    }
                }
                return { found: false };
            })();

            // 9. 智能优惠券（实测：div[class*="item-"] 含「智能优惠券」内 button[role="switch"]）
            const smartCoupon = (() => {
                const items = [...document.querySelectorAll('div[class*="item-"]')].filter(
                    (d) => isVis(d) && norm(d.innerText).includes('智能优惠券') && d.querySelector('button[role="switch"]'),
                );
                // 取最内层包含开关的容器
                const host = items.sort((a, b) => norm(a.innerText).length - norm(b.innerText).length)[0];
                const btn = host?.querySelector('button[role="switch"]');
                if (!btn) return { found: false };
                const ariaChecked = btn.getAttribute('aria-checked');
                return {
                    found: true,
                    ariaChecked,
                    isOn: ariaChecked === 'true',
                    text: norm(host.innerText).slice(0, 140),
                };
            })();

            // 10. 计划名称（实测：input#overall-product-order-name）
            const planName = (() => {
                const inp = document.querySelector('input#overall-product-order-name');
                if (!inp) return { found: false };
                return {
                    found: true,
                    value: inp.value,
                    placeholder: inp.placeholder || '',
                };
            })();

            // 11. 最高红线：底部 footer[class*="submit-panel-"] div[class*="guide-"] 内「货款直投升级版」复选框
            const directPayUpgrade = (() => {
                const footer = document.querySelector('footer[class*="submit-panel-"]');
                const guides = [...(footer || document).querySelectorAll('div[class*="guide-"]')].filter(
                    (g) => isVis(g) && norm(g.innerText).includes('货款直投升级版'),
                );
                const guide = guides[0];
                const cb = guide?.querySelector('input.aurora-qc-checkbox-input[type="checkbox"]') ||
                    guide?.querySelector('input[type="checkbox"]');
                const label = cb?.closest('label');
                const labelCls = String(label?.className || '');
                const labelHasChecked = /checked/i.test(labelCls) && !/unchecked/i.test(labelCls);
                const definitelyUnchecked = Boolean(
                    footer &&
                    guide &&
                    cb &&
                    cb.checked === false &&
                    !labelHasChecked,
                );
                return {
                    found: Boolean(cb),
                    footerFound: Boolean(footer),
                    guideFound: Boolean(guide),
                    checked: cb ? Boolean(cb.checked) : null,
                    labelHasChecked,
                    definitelyUnchecked,
                    text: norm(guide?.innerText || '').slice(0, 160),
                };
            })();

            // 12. 发布计划按钮（实测：footer[class*="submit-panel-"] button[class*="submit-button-"]）
            const publishBtn = (() => {
                const btn = document.querySelector('footer[class*="submit-panel-"] button[class*="submit-button-"]');
                if (!btn) return { found: false };
                return {
                    found: true,
                    text: norm(btn.innerText),
                    disabled: Boolean(btn.disabled) || btn.getAttribute('aria-disabled') === 'true' || /disabled/i.test(String(btn.className || '')),
                };
            })();

            return {
                urlPath: location.origin + location.pathname,
                addedCount: addedCountMatch ? Number(addedCountMatch[1]) : null,
                selectedProducts,
                selectedDouyins,
                smartMaterialSelected,
                aigc,
                allianceAuto,
                commissionBid,
                roi,
                formErrors,
                budget,
                deliveryTime,
                smartCoupon,
                planName,
                directPayUpgrade,
                publishBtn,
                expected: ${JSON.stringify(expectedProduct)},
            };
        })()`);

    // 校验全部 13 条硬标准（含表单硬校验红错拦截），返回 { ok, failures, summary }
    const evaluateAudit = (audit, blockers, product, { targetRoi = Number(TARGET_ROI) } = {}) => {
        const failures = [];

        // 1. 商品：仅 1 个且商品 ID 严格匹配
        const pids = [...new Set((audit.selectedProducts || []).map((x) => x.pid))];
        if (audit.addedCount !== 1 || pids.length !== 1 || pids[0] !== product.pid) {
            failures.push(
                `[1-商品] 期望仅 1 个商品(${product.name}/${product.pid})，实际 addedCount=${audit.addedCount}, pids=${JSON.stringify(pids)}`,
            );
        }

        // 2. 抖音号：仅「辰星一叶」（不含其他达人/官方号，不含自动拉取残留）
        const dyText = (audit.selectedDouyins || []).join(' | ');
        const dyIds = [...dyText.matchAll(/ID[:：]\s*(\d{6,20})/g)].map((m) => m[1]);
        if (!dyText.includes(TARGET_DOUYIN_NAME)) {
            failures.push(`[2-抖音号] 未检测到「${TARGET_DOUYIN_NAME}」，实际: ${dyText || '(空)'}`);
        }
        if (/ACE7CN/.test(dyText)) {
            failures.push(`[2-抖音号] 检测到多余抖音号(ACE7CN): ${dyText}`);
        }
        if (dyIds.length > 0 && (dyIds.length !== 1 || dyIds[0] !== TARGET_DOUYIN_ID)) {
            failures.push(`[2-抖音号] 抖音号 ID 异常，期望仅 ${TARGET_DOUYIN_ID}，实际=${JSON.stringify(dyIds)} (${dyText})`);
        }
        if (/自动拉取/.test(dyText)) {
            failures.push(`[2/3-抖音号] 表格仍存在「自动拉取」字样，请确认联盟自动投已关: ${dyText}`);
        }

        // 3. 联盟合作达人自动投：关
        if (!audit.allianceAuto?.found || audit.allianceAuto.checked !== false) {
            failures.push(
                `[3-联盟合作达人自动投] 必须为关(false)，实际 found=${audit.allianceAuto?.found}, checked=${audit.allianceAuto?.checked}`,
            );
        }

        // 4. 素材：智能优选
        if (!audit.smartMaterialSelected) {
            failures.push('[4-素材] 未检测到「智能优选素材」');
        }

        // 5. AIGC 动态创意：关
        if (
            !audit.aigc?.found ||
            audit.aigc.isOn !== false ||
            audit.aigc.hasEnabledText
        ) {
            failures.push(
                `[5-AIGC] 必须为关(aria-checked=false)，实际 found=${audit.aigc?.found}, ariaChecked=${audit.aigc?.ariaChecked}, hasEnabledText=${audit.aigc?.hasEnabledText}`,
            );
        }

        // 6. 含达人佣金出价：开
        if (!audit.commissionBid?.found || audit.commissionBid.checked !== true) {
            failures.push(
                `[6-含达人佣金出价] 必须为开(true)，实际 found=${audit.commissionBid?.found}, checked=${audit.commissionBid?.checked}`,
            );
        }

        // 7. 综合营销 ROI 目标：默认 10（或经用户明确批准的 --roi 值），且不能触发 aria-invalid / messageError 硬校验红错
        const roiStr = String(audit.roi?.value ?? '').trim();
        const roiNum = Number(roiStr);
        if (!audit.roi?.found || roiStr === '' || Number.isNaN(roiNum) || roiNum !== targetRoi) {
            failures.push(`[7-ROI] 必须为 ${targetRoi}，实际 value=${JSON.stringify(audit.roi?.value)}`);
        }
        if (audit.roi?.ariaInvalid) {
            const capHint = audit.formErrors?.roiMaxCap != null ? `（检测到页面上限=${audit.formErrors.roiMaxCap}）` : '';
            failures.push(`[7-ROI硬校验报错] #overallRoiInputNumber aria-invalid=true${capHint}`);
        }

        // 8. 投放日预算：300
        const budgetStr = String(audit.budget?.value ?? '').trim();
        const budgetNum = Number(budgetStr);
        if (!audit.budget?.found || budgetStr === '' || Number.isNaN(budgetNum) || budgetNum !== 300) {
            failures.push(`[8-日预算] 必须为 300，实际 value=${JSON.stringify(audit.budget?.value)}`);
        }

        // 9. 投放时间：从今日起长期投放
        if (!audit.deliveryTime?.found || audit.deliveryTime.checked !== true) {
            failures.push(
                `[9-投放时间] 必须选中「从今日起长期投放」，实际 found=${audit.deliveryTime?.found}, checked=${audit.deliveryTime?.checked}`,
            );
        }

        // 10. 智能优惠券：开
        if (!audit.smartCoupon?.found || audit.smartCoupon.isOn !== true) {
            failures.push(
                `[10-智能优惠券] 必须为开(aria-checked=true)，实际 found=${audit.smartCoupon?.found}, ariaChecked=${audit.smartCoupon?.ariaChecked}`,
            );
        }

        // 11. 计划名称严格一致
        if (!audit.planName?.found || audit.planName.value !== product.planName) {
            failures.push(
                `[11-计划名称] 期望「${product.planName}」，实际=${JSON.stringify(audit.planName?.value)}`,
            );
        }

        // 12. 最高红线：底部「为店铺开启货款直投升级版」必须存在且严格未勾选
        if (!audit.directPayUpgrade?.found || !audit.directPayUpgrade.definitelyUnchecked) {
            failures.push(
                `[12-最高红线-货款直投升级版] 无法确认为未勾选！detail=${JSON.stringify(audit.directPayUpgrade)}`,
            );
        }

        // 13. 无验证码/扣款授权/充值/协议弹窗/同类计划提示/未知弹窗/表单硬校验红错
        if (blockers && blockers.length > 0) {
            failures.push(`[13-风险弹窗/阻断提示] 检测到异常: ${JSON.stringify(blockers)}`);
        }
        if (audit.formErrors?.items && audit.formErrors.items.length > 0) {
            const capHint = audit.formErrors.roiMaxCap != null ? ` (roiMaxCap=${audit.formErrors.roiMaxCap})` : '';
            failures.push(
                `[13-表单硬校验报错] 检测到页面红错${capHint}: ${JSON.stringify(audit.formErrors.items)}`,
            );
        }

        const summary = {
            product: `${product.name} (${product.pid})`,
            productTitle: audit.selectedProducts?.[0]?.title || '',
            addedCount: audit.addedCount,
            douyin: dyText,
            allianceAuto: audit.allianceAuto?.checked === false ? '关(checked=false)' : `异常(${audit.allianceAuto?.checked})`,
            material: audit.smartMaterialSelected ? '智能优选素材' : '未确认',
            aigc: audit.aigc?.isOn === false ? '关(aria-checked=false)' : `异常(${audit.aigc?.ariaChecked})`,
            commissionBid: audit.commissionBid?.checked === true ? '开(checked=true)' : `异常(${audit.commissionBid?.checked})`,
            roi: audit.roi?.value ?? null,
            expectedRoi: targetRoi,
            roiAriaInvalid: Boolean(audit.roi?.ariaInvalid),
            roiMaxCap: audit.formErrors?.roiMaxCap ?? null,
            formErrors: audit.formErrors?.items || [],
            budget: audit.budget?.value ?? null,
            deliveryTime: audit.deliveryTime?.checked === true ? '从今日起长期投放(checked=true)' : `异常(${audit.deliveryTime?.checked})`,
            smartCoupon: audit.smartCoupon?.isOn === true ? '开(aria-checked=true)' : `异常(${audit.smartCoupon?.ariaChecked})`,
            planName: audit.planName?.value ?? null,
            directPayUpgradeChecked: audit.directPayUpgrade?.definitelyUnchecked ? false : 'UNSAFE_OR_UNKNOWN',
            blockersCount: blockers ? blockers.length : 0,
            ok: failures.length === 0,
        };
        return { ok: failures.length === 0, failures, summary };
    };

    // 全页截图（对齐实测文档主滚动特性：scrollTo(0,0) + captureBeyondViewport + full clip）
    const captureFullPage = async (outPath, copyPath = null) => {
        mkdirSync(dirname(outPath), { recursive: true });
        const dim = await ev(`(() => {
            window.scrollTo(0, 0);
            const fullWidth = Math.max(window.innerWidth, document.documentElement.scrollWidth);
            const fullHeight = Math.max(
                window.innerHeight,
                document.documentElement.scrollHeight,
                document.body ? document.body.scrollHeight : 0,
            );
            return { fullWidth, fullHeight };
        })()`);
        await sleep(350);
        const shotRes = await sock.send('Page.captureScreenshot', {
            format: 'jpeg',
            quality: 80,
            captureBeyondViewport: true,
            fromSurface: true,
            clip: {
                x: 0,
                y: 0,
                width: dim.fullWidth,
                height: dim.fullHeight,
                scale: 1,
            },
        });
        writeFileSync(outPath, Buffer.from(shotRes.data, 'base64'));
        if (copyPath) {
            mkdirSync(dirname(copyPath), { recursive: true });
            copyFileSync(outPath, copyPath);
        }
        return { outPath, copyPath, ...dim };
    };

    return {
        tabId: tab.id,
        tabPrefix: tab.id.slice(0, 8),
        tabPath: sanitizeUrl(tab.url),
        send: sock.send,
        ev,
        clickxy,
        key,
        clearAndType,
        blurActive,
        waitFor,
        clickExactText,
        detectBlockers,
        readFormAudit,
        evaluateAudit,
        captureFullPage,
        DOM_HELPERS,
        close: sock.close,
    };
}
