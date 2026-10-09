// What a result or a log line of the page driver may say about the page beyond counts and fixed codes — as closed lists, in one place, so that they can be read and argued with.
//
// A back office shows business data in the same places as its buttons: the header's shop switcher is a short link, a product title is a short link, a brand is a short
// label. A rule of "at most twelve characters with a letter in it" (page-driver.mjs safeLabel) lets every one of them out. So what leaves the driver is:
//   * a LABEL only when it is what the script itself called the element (the step's own text or label), or when it is made entirely of words of the page's own chrome
//     (LABEL_WORDS below: verbs, states, pagination, the captions of common fields — no noun that could be a product, a brand or a shop), or when the script asked for it
//     in so many words (a survey with reveal: true — the result then holds page text and must not be logged or committed);
//   * a CLASS name only when it is a design system's (ant-…, arco-…, ovui-…) or a plain state word (is-disabled, disabled, active …);
//   * a ROLE only when it is a role of the ARIA list.
// Everything else is counted (`labelChars`), never said.
//
// Pure data and three small functions: no import, nothing printed, nothing read.

/** Words of a back office's own chrome. A label is generic when it is nothing but these (and numbers of one or two digits), whatever separators are between them. */
export const LABEL_WORDS = Object.freeze([
    // verbs of the buttons
    '确定', '确认', '取消', '关闭', '保存', '提交', '重置', '查询', '搜索', '筛选', '清空', '返回', '下一步', '上一步', '完成', '删除', '编辑', '修改', '新增', '新建', '添加', '创建', '复制',
    '导出', '导入', '下载', '上传', '刷新', '展开', '收起', '更多', '全选', '反选', '批量', '上架', '下架', '启用', '停用', '开启', '暂停', '继续', '启动', '终止', '结束', '恢复', '撤销',
    '移除', '移入', '移出', '回收站', '详情', '查看', '预览', '设置', '配置', '操作', '审核', '通过', '驳回', '拒绝', '发布', '开始', '知道了', '我知道了', '立即', '重新', '再次', '发送',
    '申请', '选择', '应用', '展示', '隐藏', '切换', '绑定', '解绑', '续费', '充值', '提现', '登录', '退出', '注册', '同意', '不同意', '跳过', '下一页', '上一页',
    // states and tabs
    '全部', '出售中', '草稿', '状态', '列表', '管理', '首页', '帮助', '高级', '基础', '自定义', '进行中', '审核中', '待审核', '待发布', '已通过', '已驳回', '已上架', '已下架', '已删除',
    '已关闭', '已结束', '已暂停', '已完成', '未开始', '未完成', '已', '待', '未', '是', '否', '项',
    // pagination
    '共', '条', '每页', '页', '第', '跳至', '前往', '上页', '下页', '末页',
    // captions of common fields (no noun that could be a thing on sale, a brand or a shop)
    'ID', '名称', '编号', '编码', '序号', '备注', '关键词', '关键字', '价格', '库存', '数量', '金额', '时间', '日期', '类型', '商品', '订单', '店铺', '账号', '密码', '用户名', '验证码',
    '手机', '号码', '更新', '创建人', '操作人', '负责人', '开始时间', '结束时间', '起止时间', '标签', '分组', '人群',
    // the same in English
    'ok', 'cancel', 'confirm', 'save', 'submit', 'reset', 'search', 'query', 'delete', 'edit', 'add', 'new', 'create', 'copy', 'export', 'import', 'download', 'upload', 'refresh', 'more',
    'close', 'back', 'next', 'previous', 'prev', 'yes', 'no', 'enable', 'disable', 'pause', 'resume', 'start', 'stop', 'apply', 'clear', 'select', 'all', 'view', 'detail', 'details',
    'settings', 'remove', 'done', 'finish', 'filter', 'sort', 'help', 'home', 'page', 'of', 'to', 'go', 'first', 'last', 'rows', 'per', 'total', 'items', 'item', 'selected',
    'name', 'status', 'type', 'date', 'time', 'price', 'stock', 'order', 'orders', 'product', 'products', 'login', 'logout', 'sign', 'in', 'out', 'up',
]);

const WORDS = new Set(LABEL_WORDS.map((w) => w.toLowerCase()));
const LONGEST = Math.max(...[...WORDS].map((w) => Array.from(w).length));

/**
 * Is this (normalised) label made only of words of LABEL_WORDS, with numbers of one or two digits between them and any spaces / punctuation / symbols around? Returns the
 * label as it is when it is, undefined otherwise. "批量下架", "批量下架(3)", "第 2 页", "Save draft"? (draft is no word: undefined), "小明的旗舰店": undefined.
 */
export function genericLabel(label) {
    if (typeof label !== 'string') return undefined;
    const squashed = Array.from(label.toLowerCase().replace(/[\p{P}\p{S}\p{Z}\s]+/gu, ''));
    if (squashed.length === 0 || squashed.length > 40) return undefined;
    const memo = new Map();
    const splits = (at) => {
        if (at === squashed.length) return true;
        if (memo.has(at)) return memo.get(at);
        let ok = false;
        if (/\d/.test(squashed[at])) {
            // a number of one or two digits, and the whole run of digits (punctuation between two numbers is gone by now): 下架12 yes, 下架123 and 下架12,34 no
            let end = at;
            while (end < squashed.length && /\d/.test(squashed[end])) end += 1;
            ok = end - at <= 2 && splits(end);
        } else {
            for (let len = 1; len <= LONGEST && at + len <= squashed.length && !ok; len += 1) {
                if (WORDS.has(squashed.slice(at, at + len).join('')) && splits(at + len)) ok = true;
            }
        }
        memo.set(at, ok);
        return ok;
    };
    return splits(0) && squashed.some((c) => !/\d/.test(c)) ? label : undefined; // (a number alone is no label)
}

/** A design system's class names (ant-btn, arco-modal-wrap, ovui-switch, el-button …) and plain state words (is-disabled, has-error, disabled, active …). */
const DESIGN_CLASS = /^(?:ant|antd|arco|ovui|byted|auxo|semi|el|ivu|van|rc|anticon)-[a-z0-9][a-z0-9_-]{0,40}$/;
const STATE_CLASS = /^(?:(?:is|has)-[a-z]{2,20}|disabled|enabled|checked|active|selected|loading|open|opened|visible|hidden|current|expanded|collapsed|focus|focused|hover|primary|danger|dashed|default|small|large|middle|block|round|circle)$/;
export function classToken(s) {
    return typeof s === 'string' && (DESIGN_CLASS.test(s) || STATE_CLASS.test(s)) ? s : undefined;
}

/** The roles of the ARIA list — the only words a role may say. */
export const ARIA_ROLES = Object.freeze(['alert', 'alertdialog', 'application', 'article', 'banner', 'button', 'cell', 'checkbox', 'columnheader', 'combobox', 'complementary', 'contentinfo',
    'definition', 'dialog', 'directory', 'document', 'feed', 'figure', 'form', 'grid', 'gridcell', 'group', 'heading', 'img', 'link', 'list', 'listbox', 'listitem', 'log', 'main', 'marquee',
    'math', 'menu', 'menubar', 'menuitem', 'menuitemcheckbox', 'menuitemradio', 'navigation', 'none', 'note', 'option', 'presentation', 'progressbar', 'radio', 'radiogroup', 'region',
    'row', 'rowgroup', 'rowheader', 'scrollbar', 'search', 'searchbox', 'separator', 'slider', 'spinbutton', 'status', 'switch', 'tab', 'table', 'tablist', 'tabpanel', 'term', 'textbox',
    'timer', 'toolbar', 'tooltip', 'tree', 'treegrid', 'treeitem']);
const ROLES = new Set(ARIA_ROLES);
export function ariaRole(s) {
    return typeof s === 'string' && ROLES.has(s) ? s : undefined;
}
