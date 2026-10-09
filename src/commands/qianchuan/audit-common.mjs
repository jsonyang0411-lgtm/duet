// What the 千川 audit reads share (audit-progress, audit-suggestions; QC-05 审核记录 / 锁定原因, QC-10 / QC-11 素材与创意的审核): the URL of each request and the
// front end's own enumerations and words for the codes they answer. Not a command: it exports no `run`.
//
// SOURCE (grade B: the plan table app's own front-end code; bundle store qianchuan, `qc/uni-pmc/static/js/`, read 2026-10-08):
//   URL table (index~162.7d74bb51.js module 724758: getAuditProgress @51931, getAuditSuggestionV3 @52104): getAuditProgress `${pmc}/audit/progress`, getAuditSuggestionV3 `${pmc}/audit/suggestion-v3`
//     (pmc = "/ad/api/pmc/v1", module 864108); the page's wrappers are in index~142.36946386.js (`A` @15010 for the progress, `E` @15325 for the suggestions).
//   Typings (index~102.a695dabc.js, the same tables in the tools app's index~73): ShowExtUrlAuditType, ShowContentAuditType, AuditPlatform, RecordEffectiveLevel.
//   The progress words (index~148.361b5303.js module 460924 @17477): `O6` for the 商品资质与信息审核 step, `zi` for the 计划信息审核 step, "暂无审核进度" for none.
//   The audit drawer's scenes (index~149.11064348.js module 709070 @9007, `XZ`): AD 1, Creative 2, Keywords 3, Material 4, Product 5, MaterialSingle 6, and the request
//     Type of each (index~148 module 112582 @34697, `B2`): AD 1, Creative 2, Keywords 3, Material 1, Product 1, MaterialSingle 7.
//   The type words of a rejected item (module 112582 `oj`, keyed by the reject-item enum of module 685071 `xm`) and the repair states (`cT`).

export const AUDIT_PATHS = Object.freeze({
    progress: '/ad/api/pmc/v1/audit/progress',
    suggestions: '/ad/api/pmc/v1/audit/suggestion-v3',
});

/** ShowExtUrlAuditType — the 商品资质与信息审核 step of the progress. */
export const EXT_URL_AUDIT = Object.freeze({ 0: 'Pass', 1: 'UnPass', 2: 'Auditing' });
/** ShowContentAuditType — the 计划信息审核 step of the progress. */
export const CONTENT_AUDIT = Object.freeze({ 0: 'Pass', 1: 'UnPass', 2: 'Auditing', 3: 'Uncommit', 4: 'PartPass' });
/** The page's words for the two steps (`O6`, `zi`); a code with no entry, or no code, is "暂无审核进度". */
export const EXT_URL_AUDIT_WORDS = Object.freeze({ 2: '审核中', 0: '审核通过', 1: '审核不通过' });
export const CONTENT_AUDIT_WORDS = Object.freeze({ 2: '审核中', 4: '部分通过，优化内容可获得更多流量', 0: '审核通过', 1: '审核不通过', 3: '待审核' });
export const NO_PROGRESS_WORDS = '暂无审核进度';

/** AuditPlatform — which review rejected an item (the page's `DJ`: 广告审核 / 内容审核). */
export const AUDIT_PLATFORMS = Object.freeze({ 0: 'Unknown', 1: 'Ad', 2: 'Content' });
export const AUDIT_PLATFORM_WORDS = Object.freeze({ 1: '广告审核', 2: '内容审核' });
/** RecordEffectiveLevel (the typings spell 0 "Normar") and the page's tags for the two levels it shows (index~148 module 753328). */
export const EFFECTIVE_LEVELS = Object.freeze({ 0: 'Normar', 1: 'Optional', 2: 'Priority' });
export const EFFECTIVE_LEVEL_WORDS = Object.freeze({ 2: '优先修改', 1: '可选修改' });

/**
 * The page's words for the type of a rejected item (`oj`). The keys the page writes as numbers are copied as they are; the ones it writes through the reject-item enum
 * (`xm`) are that enum's values: AdvancedCreativeType 12, Creative 19, CreativeImage 20, CreativeVideo 21, CreativeTitle 22, NickName 30, Avatar 31, Keyword 32, Atlas 41,
 * CreativeAudioTitle 43, CreativeCartTitle 44, Product 121, Qualification 122, QualificationDetail 123. (The page's 31 reads " 抖音号头像" with a leading space; trimmed.)
 */
export const ITEM_TYPE_WORDS = Object.freeze({
    1: '计划', 2: '商品', 3: '下载链接', 4: '文章标题', 5: '应用直达链接', 6: '应用包名', 7: '录入文章内容', 8: '文章id', 9: '来源', 10: '应用名', 11: '安卓详情页链接',
    12: '附加创意链接', 13: '电话拨打', 14: '按钮文本', 16: '副标题', 17: '小程序', 18: '文章链接', 19: '创意', 20: '图片', 21: '视频', 22: '标题', 23: '文本摘要',
    24: '标签摘要', 25: '卡片主图', 26: '投放卖点', 27: '卡片标题', 30: '抖音号昵称', 31: '抖音号头像', 32: '关键词', 35: '商品', 36: '直播间', 41: '图文', 43: '音频标题',
    44: '购物车标题', 121: '商品', 122: '资质', 123: '商品', 1001: '投放卡片',
});
/** The reject-item code of a 图文 (Atlas). */
export const ITEM_TYPE_ATLAS = 41;

/** The repair state of a rejected material's AI repair task (`cT`): FixCompleted 0 … ApproveFail 6. */
export const REPAIR_STATES = Object.freeze({ 0: 'FixCompleted', 1: 'HasConfirmed', 2: 'HasReplace', 3: 'ExceedOpTime', 4: 'Frozen', 5: 'Abandon', 6: 'ApproveFail' });

/**
 * The scenes this tool offers, with the request Type the page sends for each (`B2`) and the Filter key that names the object — plan, a material of the plan, a
 * product of the plan. `scene` is the drawer's own scene id (`XZ`, listed in the header above), kept for reference: no code reads it.
 */
export const SCENES = Object.freeze({
    plan: { scene: 1, type: 1, filter: null },
    material: { scene: 4, type: 1, filter: 'MaterialIDs' },
    product: { scene: 5, type: 1, filter: 'ProductIDs' },
});
