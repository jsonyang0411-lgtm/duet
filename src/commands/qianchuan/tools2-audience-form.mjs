// The 千川 Tools audience-package FORM: what the page's converter can put on the wire, the page's own validators, and how the page reads
// a stored package back. Pure functions, no I/O (the district reversal is injected). Evidence grade B throughout: read from the page's own
// front-end code (public scripts, read 2026-09-30); NOT seen on the wire except for the basic keys WITH the values already verified live
// (LIVE_VERIFIED_AUDIENCE_VALUES below; see also tools-state.mjs audienceMatches). Offsets are character offsets in the script named.
//
// FORM -> WIRE (`audienceFromForm`, a port; the spec of a command IS the wire object, this port exists so that a test can prove the
// spec validator accepts everything the page's converter can emit, and so that `audience-package-copy` goes the page's own way):
//   `Ko` = module 94215 `N` (8145.471ddc12.js @455200-460500) merges, in this order: {audienceType: liteSwitch}, the area `O`
//   (@455900), {gender (0 -> omitted), age (5 flags -> [2..6]), name, desc, ecomGuestType, platform ([n]), ac (5 flags -> [1,2,3,4,7]),
//   autoExtendEnabled (0 without targets), autoExtendTargets (omitted when empty)}, the author fans `qS` (module 96057 @451861), the
//   interest/behaviour `kG` (module 62497 @448113), the custom crowd `S` (@459600), the plan-only `Nx` (module 39746 @487684; {} on the
//   package page), and `cA` (module 86378 @692780: JSON round trip, undefined keys dropped). The caller (async_Create.e50fa825.js @216000,
//   handleRequestAudience) takes name and desc out of the result and, when the AWEME_FANS crowd was chosen, adds filterOwnAwemeFansVTwo: 1.
//
// WIRE -> FORM (`formFromAudience`): the `data2model` action of each form module (8145 @541000-556000). It is the page's own tolerant
// reading of a stored package and is the ONLY evidence for how the server represents the fields that were never read back live: it is used
// to decide which representations the page treats as the same (compareAudience), never to ignore a field.
//
// What is NOT ported: the page's local region table (used when the server's reversal fails or no regionVer exists) — a reversal that the
// server does not answer is refused, not guessed; the crowd dictionary filter of data2model (it drops tags the dictionary does not list).

import { usageError } from '../../errors.mjs';

const bad = (field, why) => { throw usageError(`--spec ${field}: ${why}`); };
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const has = (o, k) => Object.hasOwn(o, k);

// ---------------------------------------------------------------------------------------------------------------------
// Enumerations (page code)

/** Action scenes of the custom behaviour targeting: 1 电商互动行为, 2 资讯互动行为, 3 App投放互动行为 (async_Create.e50fa825.js @1500, module 15911). */
export const ACTION_SCENES = Object.freeze([1, 2, 3]);
/** The days a behaviour lookback can be (same place). */
export const ACTION_DAYS = Object.freeze([7, 15, 30, 60, 90, 180, 365]);
/** The most behaviours (categories + words) and interests (categories + words) the page lets a package hold (8145 module 62497 @448113). */
export const MAX_ACTION_ITEMS = 350;
/** Author-fan behaviours: 1 follow; 2..12 the 15-day set, 13..23 the 30-day set, 24..34 the 60-day set (8145 @109200). */
export const AWEME_FAN_BEHAVIORS = Object.freeze(Array.from({ length: 34 }, (_, i) => i + 1));
/** The time scope the author-fan form holds (1, 2, 3 = 15, 30, 60 days; module 96057 `r`). */
export const AWEME_FAN_TIME_SCOPES = Object.freeze([1, 2, 3]);
/** Categories + accounts of the author-fan targeting: 1..30 (module 96057 validateAwemeFans). */
export const MAX_AWEME_FAN_ITEMS = 30;
/** `ecomGuestType`: 0 unlimited, 1 shop-not-bought (async_Create @166539; shown only to shop-type accounts on a whitelist). */
export const ECOM_GUEST_TYPES = Object.freeze([0, 1]);
/** The three system options of the custom-crowd section (module 80504 @32700); all are of type Exclude and each sets ONE wire flag. */
export const CROWD_SYSTEM_OPTIONS = Object.freeze({
    HIGH_FOLLOW: 'filterAwemeFansCount', HIGH_ACTIVE: 'filterAwemeAbnormalActive', AWEME_FANS: 'ownAwemeNumber',
});

export const ACTION_FIELDS = Object.freeze(['actionScene', 'actionDays', 'actionCategories', 'actionWords', 'interestCategories', 'interestWords']);
export const AWEME_FAN_FIELDS = Object.freeze(['awemeFanCategories', 'awemeFanAccounts', 'awemeFanBehaviors', 'awemeFanTimeScope']);
export const CROWD_SYSTEM_FIELDS = Object.freeze(['filterAwemeFansCount', 'filterAwemeAbnormalActive', 'ownAwemeNumber', 'filterOwnAwemeFansVTwo']);
/** The audience keys this module adds to the basic set of tools-spec.mjs. */
export const EXTRA_AUDIENCE_FIELDS = Object.freeze(['ecomGuestType', ...ACTION_FIELDS, ...AWEME_FAN_FIELDS, ...CROWD_SYSTEM_FIELDS]);

/**
 * The page's `E_` (8145 module @28079): every CJK ideograph and the full-width punctuation ！，。；：（）？ counts 2, everything else 1
 * (UTF-16 units), and the total is halved and rounded up. The package name (20), its description (50) and the rule name (50) are checked
 * with it. It never exceeds the UTF-16 length of the text, so it is the page's own limit and a looser one than a plain length check.
 */
export function weightedLength(text = '') {
    return Math.ceil(String(text).replace(/[一-鿿！，。；：（）？]/g, '01').length / 2);
}

// ---------------------------------------------------------------------------------------------------------------------
// Validation of the fields this module adds. The basic fields stay in tools-spec.mjs (unchanged); this is called after them.

/** A list of ids as the platform sends them: canonical digit strings or safe positive integers, unique by their text. Returns the list. */
function idList(v, field, { min = 0, max = 500 } = {}) {
    if (!Array.isArray(v) || v.length < min || v.length > max) bad(field, `needs ${min}..${max} entries`);
    const seen = new Set();
    for (const x of v) {
        const ok = (typeof x === 'string' && /^[1-9]\d{0,31}$/.test(x)) || (typeof x === 'number' && Number.isSafeInteger(x) && x > 0);
        if (!ok) bad(field, 'entries must be canonical positive ids (digit strings, or safe integers exactly as the platform sends them)');
        if (seen.has(String(x))) bad(field, 'duplicate entries');
        seen.add(String(x));
    }
    return v;
}

function oneOf(v, allowed, field) {
    if (!allowed.includes(v)) bad(field, `must be one of ${allowed.join(', ')}`);
}

/** How many of the three system options of the custom-crowd section the audience carries (they count as chosen crowds for the page's "select at least one" rule). */
export function crowdSystemCount(a) {
    return (has(a, 'filterAwemeFansCount') ? 1 : 0) + (has(a, 'filterAwemeAbnormalActive') ? 1 : 0) + (has(a, 'ownAwemeNumber') ? 1 : 0);
}

/**
 * Validate the extra audience groups (throws a usage error naming the field). `a` has already passed the basic checks.
 *  - ecomGuestType: 0 | 1.
 *  - manual behaviour/interest (smartInterestAction 0): the page's converter emits the six fields together; its submit validation
 *    (validateActionInterest, ALL mode) needs at least one scene, one behaviour category or word, one interest category or word, and at most
 *    350 of each kind. actionScene goes out as [0, ...chosen] (the page prefixes 0).
 *  - author fans: the four fields together; categories + accounts 1..30, behaviours 1..34 (at least one), time scope 1..3 (1 when the
 *    only behaviour is 1).
 *  - system crowd flags: only inside an enabled custom crowd; each flag has the one value the page sends.
 */
export function validateExtras(a) {
    if (has(a, 'ecomGuestType')) oneOf(a.ecomGuestType, ECOM_GUEST_TYPES, 'ecomGuestType');

    const anyAction = ACTION_FIELDS.some((k) => has(a, k));
    if (has(a, 'smartInterestAction')) oneOf(a.smartInterestAction, [0, 1], 'smartInterestAction');
    const custom = a.smartInterestAction === 0;
    if (anyAction && !custom) bad('actionScene', 'the manual behaviour/interest fields need smartInterestAction: 0');
    if (custom) {
        for (const k of ACTION_FIELDS) if (!has(a, k)) bad(k, 'the manual behaviour/interest form sends all six fields together');
        if (!Array.isArray(a.actionScene) || a.actionScene.length < 2 || a.actionScene.length > 4 || a.actionScene[0] !== 0
            || a.actionScene.slice(1).some((x) => !ACTION_SCENES.includes(x)) || new Set(a.actionScene).size !== a.actionScene.length) {
            bad('actionScene', 'must be [0, ...] followed by at least one of 1, 2, 3 (the page prefixes 0 to the chosen scenes), without repeats');
        }
        oneOf(a.actionDays, ACTION_DAYS, 'actionDays');
        for (const k of ['actionCategories', 'actionWords', 'interestCategories', 'interestWords']) idList(a[k], k, { max: MAX_ACTION_ITEMS });
        if (a.actionCategories.length + a.actionWords.length < 1) bad('actionCategories', 'choose at least one behaviour category or word (the page requires it)');
        if (a.interestCategories.length + a.interestWords.length < 1) bad('interestCategories', 'choose at least one interest category or word (the page requires it)');
        if (a.actionCategories.length + a.actionWords.length > MAX_ACTION_ITEMS) bad('actionCategories', `at most ${MAX_ACTION_ITEMS} behaviours (categories + words)`);
        if (a.interestCategories.length + a.interestWords.length > MAX_ACTION_ITEMS) bad('interestCategories', `at most ${MAX_ACTION_ITEMS} interests (categories + words)`);
    }

    const anyFans = AWEME_FAN_FIELDS.some((k) => has(a, k));
    if (anyFans) {
        for (const k of AWEME_FAN_FIELDS) if (!has(a, k)) bad(k, 'the author-fan form sends its four fields together');
        idList(a.awemeFanCategories, 'awemeFanCategories', { max: MAX_AWEME_FAN_ITEMS });
        idList(a.awemeFanAccounts, 'awemeFanAccounts', { max: MAX_AWEME_FAN_ITEMS });
        const n = a.awemeFanCategories.length + a.awemeFanAccounts.length;
        if (n < 1 || n > MAX_AWEME_FAN_ITEMS) bad('awemeFanCategories', `categories + accounts must be 1..${MAX_AWEME_FAN_ITEMS}`);
        if (!Array.isArray(a.awemeFanBehaviors) || a.awemeFanBehaviors.length < 1 || new Set(a.awemeFanBehaviors).size !== a.awemeFanBehaviors.length
            || a.awemeFanBehaviors.some((x) => !AWEME_FAN_BEHAVIORS.includes(x))) bad('awemeFanBehaviors', 'needs at least one distinct behaviour code 1..34');
        oneOf(a.awemeFanTimeScope, AWEME_FAN_TIME_SCOPES, 'awemeFanTimeScope');
        if (a.awemeFanBehaviors.length === 1 && a.awemeFanBehaviors[0] === 1 && a.awemeFanTimeScope !== 1) bad('awemeFanTimeScope', 'must be 1 when the only behaviour is 1 (follow)');
    }

    const anySystem = CROWD_SYSTEM_FIELDS.some((k) => has(a, k));
    if (anySystem) {
        if (a.customCrowdEnabled !== 1) bad('customCrowdEnabled', 'the system crowd options are part of the custom crowd section: customCrowdEnabled must be 1');
        if (has(a, 'filterAwemeFansCount')) oneOf(a.filterAwemeFansCount, [1000], 'filterAwemeFansCount');
        if (has(a, 'filterAwemeAbnormalActive')) oneOf(a.filterAwemeAbnormalActive, [1], 'filterAwemeAbnormalActive');
        if (has(a, 'ownAwemeNumber') !== has(a, 'filterOwnAwemeFansVTwo')) bad('ownAwemeNumber', 'ownAwemeNumber and filterOwnAwemeFansVTwo: 1 are sent together (choosing the account\'s own fans)');
        if (has(a, 'ownAwemeNumber')) {
            idList([a.ownAwemeNumber], 'ownAwemeNumber', { min: 1, max: 1 });
            oneOf(a.filterOwnAwemeFansVTwo, [1], 'filterOwnAwemeFansVTwo');
        }
    }
}

/**
 * The audience keys, WITH the values, that a REAL write has carried and had read back on the live platform (2026-09-30, standalone basic packages: create, update, delete, all
 * VERIFIED_SUCCESS; docs/QIANCHUAN-TOOLS.md). Evidence is of a value, not of a key name: the same key with another value is another branch of the page's converter and
 * was never answered (district 'all' is verified, 'select' / 'county' with their region lists are not; qcLimitedRegion 1 only with district 'all', where the server leaves it out;
 * autoExtendEnabled 0 without targets, not 1 with them; gender 1 and 2 (the record says the update changed the gender, and a spec can only carry 1 or 2); age only the codes of
 * the committed example, 3 and 4 — the record says that the update changed the age but not to which codes, so no other code is taken as run). Every other key, and these keys with
 * any other value, is known from the page's code only (grade B): the request is built as the page builds it and the read-back is judged with the representations the page's own
 * reader accepts, but nothing of it has been answered by the platform yet.
 */
export const LIVE_VERIFIED_AUDIENCE_VALUES = Object.freeze({
    audienceType: Object.freeze([0]), district: Object.freeze(['all']), qcLimitedRegion: Object.freeze([1]), gender: Object.freeze([1, 2]), age: Object.freeze([3, 4]), autoExtendEnabled: Object.freeze([0]),
});
/** The keys that have a live-verified value (kept for the readers of the earlier key-level constant). */
export const LIVE_VERIFIED_AUDIENCE_FIELDS = Object.freeze(Object.keys(LIVE_VERIFIED_AUDIENCE_VALUES));

/** Whether `audience[key]` is a value a real write carried and had read back (see LIVE_VERIFIED_AUDIENCE_VALUES). */
export function isLiveVerifiedValue(key, audience) {
    const allowed = LIVE_VERIFIED_AUDIENCE_VALUES[key];
    if (allowed === undefined || !has(audience, key)) return false;
    const v = audience[key];
    if (key === 'age') return Array.isArray(v) && v.length > 0 && v.every((x) => allowed.includes(x));
    if (key === 'qcLimitedRegion' && audience.district !== 'all') return false;
    return allowed.includes(v);
}

/** The author-fan behaviour codes by window: 1 is follow (any window), 2..12 the 15-day set, 13..23 the 30-day set, 24..34 the 60-day set (8145 @109200). */
const fanWindowOf = (code) => (code <= 12 ? 1 : code <= 23 ? 2 : 3);
const FAN_WINDOW_DAYS = Object.freeze({ 1: 15, 2: 30, 3: 60 });

/**
 * What the page-code evidence cannot settle about the author-fan pair: behaviours and time scope are two fields of the page's state that its validator does not cross-check
 * (module 96057 `validateAwemeFans`), and the component that offers the behaviours per window is not among the saved scripts. A pair whose behaviour codes belong to another window
 * than the chosen one is therefore ACCEPTED and sent, and flagged here, so that nobody reads it as a combination the page is known to produce.
 */
export function awemeFanWarnings(audience) {
    if (!Array.isArray(audience.awemeFanBehaviors) || !AWEME_FAN_TIME_SCOPES.includes(audience.awemeFanTimeScope)) return [];
    const scope = audience.awemeFanTimeScope;
    const other = audience.awemeFanBehaviors.filter((c) => Number.isSafeInteger(c) && c > 1 && c <= 34 && fanWindowOf(c) !== scope);
    if (other.length === 0) return [];
    const windows = [...new Set(other.map(fanWindowOf))].sort();
    return [`awemeFanBehaviors ${other.join(', ')} belong to the ${windows.map((w) => FAN_WINDOW_DAYS[w]).join(' / ')}-day set but awemeFanTimeScope ${scope} is ${FAN_WINDOW_DAYS[scope]} days: `
        + 'the page\'s behaviour picker is not among the saved scripts, so whether the page can produce this pair is not known (evidence request E-02); the platform answers for itself'];
}

/**
 * Which of an audience's keys are live-verified (by key AND value) and which are page-code only: what a result says about how sure the tool is of the very spec it ran.
 * `warnings` (only when there are any) say what the evidence cannot settle about it.
 */
export function audienceFieldEvidence(audience) {
    const used = Object.keys(audience);
    const live = used.filter((k) => isLiveVerifiedValue(k, audience));
    const warnings = awemeFanWarnings(audience);
    return {
        liveVerified: live,
        pageCodeOnly: used.filter((k) => !live.includes(k)),
        note: 'liveVerified keys were written and read back on the real platform in standalone basic packages (2026-09-30), with these values: audienceType 0, district all (with qcLimitedRegion 1), '
            + 'gender 1 or 2, age codes 3 and 4, autoExtendEnabled 0; the other keys, and these keys with any other value, are built from the page\'s code (grade B) and were never answered',
        ...(warnings.length > 0 ? { warnings } : {}),
    };
}

const SPEC_SCOPE = 'this spec carries keys or values that no real write has carried (fieldEvidence.pageCodeOnly): they are built from the page\'s code (grade B) and were never answered; '
    + 'only a spec made of the live-verified values (fieldEvidence.liveVerified: standalone basic packages, 2026-09-30) has been written and read back on the real platform; '
    + 'no linked-plan propagation or legacy API acceptance';
const COPY_SCOPE = 'audience-package-copy was run once against the real platform (2026-10-01, a basic package under a new name) and the platform refused it, so no copy has ever been created or read back; '
    + 'the create request it sends is the ordinary create (really sent and read back only for standalone basic packages through audience-package-create on 2026-09-30 and 2026-10-01, '
    + 'see fieldEvidence for the copied audience), and how the stored package is read and converted is the page\'s code (grade B)';

/**
 * The evidence of a definition write (create, update or copy of an audience package), from the evidence of its command family (`base`: `toolEvidence`). It is never upgraded and it
 * follows the spec: the spec of the live runs keeps `base` exactly; a spec with any key or value that no real write carried is grade B and not live-verified (the native write
 * of those keys was never captured either); a copy — run for real once (2026-10-01) and refused by the platform, so no copy was ever created or read back — is always grade B and not live-verified.
 */
export function audienceWriteEvidence(base, audience, { copy = false } = {}) {
    if (!base.liveWriteVerified) return base;
    if (copy) return { ...base, grade: 'B', nativeWriteCaptured: false, liveWriteVerified: false, scope: COPY_SCOPE };
    if (audienceFieldEvidence(audience).pageCodeOnly.length === 0) return base;
    return { ...base, grade: 'B', nativeWriteCaptured: false, liveWriteVerified: false, scope: SPEC_SCOPE };
}

// ---------------------------------------------------------------------------------------------------------------------
// Read-back comparison

const canon = (v) => {
    if (Array.isArray(v)) return `[${v.map(canon).join(',')}]`;
    if (isObj(v)) return `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canon(v[k])}`).join(',')}}`;
    return JSON.stringify(v);
};
const sorted = (v) => [...v].sort((x, y) => canon(x).localeCompare(canon(y)));
const digits = (v) => typeof v === 'string' && /^\d+$/.test(v) && Number.isSafeInteger(Number(v));
const LIST_KEYS = ['age', 'ac', 'platform', 'autoExtendTargets', 'city', 'retargetingTags', 'retargetingTagsExclude', 'actionCategories', 'actionWords',
    'interestCategories', 'interestWords', 'awemeFanCategories', 'awemeFanAccounts', 'awemeFanBehaviors'];

/**
 * One audience in the form the two sides are compared in. `side` is 'read' (the server's representation: the transformations that
 * apply are recorded in `notes`, with their evidence) or 'requested' (our own input, mirrored without notes).
 *
 * Grade A (live, 2026-09-30, standalone basic packages; also in tools-state.mjs): audienceType 0 is stored as 2; gender comes back as
 * text; with district all the server states locationType 0 and leaves qcLimitedRegion 1 out.
 * Grade B (the page's own data2model of the same stored package; nothing here was seen live): cityDivide absent reads 0 and areaReverse
 * absent reads false; a numeric text of actionDays / smartInterestAction / actionScene entries / cityDivide is read with Number();
 * awemeFanTimeScope 15/30/60 is read as 1/2/3; filterAwemeFansCount "1000" is the number 1000; filterAwemeAbnormalActive true / "1" is 1;
 * autoExtendTargets are ignored while autoExtendEnabled is not 1; lists are compared as sets (the page stores flags by index, so it has no order); a stored package that
 * carries the platform's read-only `regionDiffInfo` tip (an object whose only known field, hasDiffToLatestVer, the page reads as a Boolean for its "region list is older than the
 * latest table" tip and sends nowhere: async_Create.e50fa825.js @263003, async_PkgDetail.4c7b2566.js @14232) is read without it, on the read side only.
 * Everything else — an unknown key, another value, another JSON type of an id — stays a difference.
 */
export function normalizeAudience(audience, { side = 'read', notes = new Set() } = {}) {
    const out = {};
    for (const [k, v] of Object.entries(audience)) out[k] = Array.isArray(v) ? [...v] : v;
    const note = (text) => { if (side === 'read') notes.add(text); };
    // --- grade A ---
    if (out.audienceType === 0) { out.audienceType = 2; note('A: audienceType 0 stored as 2'); }
    if (out.gender === '1' || out.gender === '2') { out.gender = Number(out.gender); note('A: gender returned as text'); }
    if (out.district === 'all') {
        if (out.locationType === 0) { delete out.locationType; note('A: district all states locationType 0'); }
        if (out.qcLimitedRegion === 1) { delete out.qcLimitedRegion; note('A: district all leaves qcLimitedRegion 1 out'); }
    } else if (has(out, 'district')) {
        if (out.cityDivide === undefined) { out.cityDivide = 0; note('B: cityDivide absent reads 0 (data2model)'); }
        if (out.areaReverse === undefined) { out.areaReverse = false; note('B: areaReverse absent reads false (data2model)'); }
    }
    // --- grade B ---
    if (side === 'read' && has(out, 'regionDiffInfo')) {
        const tip = out.regionDiffInfo;
        if (tip === null || (isObj(tip) && (tip.hasDiffToLatestVer === undefined || typeof tip.hasDiffToLatestVer === 'boolean'))) {
            delete out.regionDiffInfo;
            note('B: regionDiffInfo is a read-only tip the platform adds to a stored package (the page reads hasDiffToLatestVer for its region tip and sends it nowhere)');
        }
    }
    for (const k of ['cityDivide', 'actionDays', 'smartInterestAction']) {
        if (digits(out[k])) { out[k] = Number(out[k]); note(`B: ${k} read with Number() (data2model)`); }
    }
    if (Array.isArray(out.actionScene) && out.actionScene.some(digits)) { out.actionScene = out.actionScene.map((x) => (digits(x) ? Number(x) : x)); note('B: actionScene read with Number() (data2model)'); }
    if (digits(out.awemeFanTimeScope)) out.awemeFanTimeScope = Number(out.awemeFanTimeScope);
    if (side === 'read' && [15, 30, 60].includes(out.awemeFanTimeScope)) { out.awemeFanTimeScope = { 15: 1, 30: 2, 60: 3 }[out.awemeFanTimeScope]; note('B: awemeFanTimeScope 15/30/60 read as 1/2/3 (module 96057)'); }
    if (out.filterAwemeFansCount === '1000') { out.filterAwemeFansCount = 1000; note('B: filterAwemeFansCount "1000" (data2model compares the text)'); }
    if (out.filterAwemeAbnormalActive === true || out.filterAwemeAbnormalActive === '1') { out.filterAwemeAbnormalActive = 1; note('B: filterAwemeAbnormalActive is a truthiness test in data2model'); }
    if (out.autoExtendEnabled !== undefined && out.autoExtendEnabled !== 1 && has(out, 'autoExtendTargets')) { delete out.autoExtendTargets; note('B: autoExtendTargets are dropped unless autoExtendEnabled is 1 (data2model)'); }
    for (const k of LIST_KEYS) if (Array.isArray(out[k])) out[k] = sorted(out[k]);
    if (Array.isArray(out.actionScene)) out.actionScene = [...out.actionScene].sort((x, y) => x - y);
    return out;
}

/**
 * Compare a stored audience with the requested one. `equal` is true only when nothing differs after the normalisations above; `differences`
 * lists, per field, what was requested and what was read (a key present on one side only is a difference, whatever the server calls it);
 * `normalizations` are the read-side transformations that were applied, each with its evidence grade.
 */
export function compareAudience(read, requested) {
    const notes = new Set();
    const r = normalizeAudience(read, { side: 'read', notes });
    const q = normalizeAudience(requested, { side: 'requested' });
    const differences = [];
    for (const k of new Set([...Object.keys(q), ...Object.keys(r)])) {
        if (canon(q[k]) !== canon(r[k])) differences.push({ field: k, requested: q[k] ?? null, read: r[k] ?? null });
    }
    return { equal: differences.length === 0, differences, normalizations: [...notes].sort() };
}

// ---------------------------------------------------------------------------------------------------------------------
// The page's form model, its converter and its reader

/** The initial state of the page's form modules the converter reads (8145 @541000-556000; the defaults are the page's own). */
export function emptyForm() {
    return {
        audience: {
            liteSwitch: 0,
            gender: { gender: 0 },
            name: { name: '' },
            desc: { desc: '' },
            newGuest: { value: undefined },
            autoExtend: { autoExtendEnabled: 0, autoExtendTargets: [] },
            area: { locationType: 4, areaReverse: false, cityDivide: 0, district: 'all', qcLimitedRegion: 0, cityAll: [], regionVer: undefined },
            age: { age: Array(5).fill(false) },
            platform: { platform: null },
            accessType: { accessType: Array(5).fill(false) },
            customCrowd: { customCrowdEnabled: 0, chosenArr: [] },
        },
        actionsInterest: { tabIndex: 0, actionScene: [], actionDays: 30, actionCategories: [], actionWords: [], interestCategories: [], interestWords: [] },
        awemeFans: { selectStatus: 0, accounts: [], behaviors: [], categories: [], timeScope: 1 },
    };
}

const clean = (o) => JSON.parse(JSON.stringify(o)); // `cA`

/**
 * The port of `Ko` for a form model: the wire `audience` (with name and desc included, as Ko returns them; the caller of the page splits them off) .
 * `io.reverseDistricts(codes, regionVer)` answers the server's reversal (get-districts-reverse) when the area is reversed; `io.ownAwemeNumber`
 * is the authorised aweme account's user id (only for the AWEME_FANS system crowd). A reversal that is needed and not answered throws: the page
 * falls back to a local region table, which this tool does not have.
 */
export async function audienceFromForm(form, io = {}) {
    const a = form.audience;
    const out = { audienceType: a.liteSwitch };
    // area, `O`
    const area = a.area;
    const limited = area.qcLimitedRegion === 2 ? 2 : 1;
    if (area.district === 'all') Object.assign(out, { district: area.district, qcLimitedRegion: limited });
    else {
        let city = area.cityAll;
        if (area.areaReverse) {
            if (!area.regionVer || typeof io.reverseDistricts !== 'function') throw usageError('a reversed region needs regionVer and the platform\'s reversal answer; the page\'s local region table is not available here');
            city = await io.reverseDistricts(area.cityAll, area.regionVer);
        }
        Object.assign(out, {
            locationType: area.locationType, city, cityDivide: area.cityDivide, district: area.district, areaReverse: area.areaReverse,
            qcLimitedRegion: area.locationType === 4 ? limited : undefined, regionVer: area.regionVer,
        });
    }
    // gender / age / name / desc / new guest / platform / network / auto extend
    const ages = a.age.age && a.age.age.map((on, i) => (on ? [2, 3, 4, 5, 6][i] : undefined)).filter(Boolean);
    const net = a.accessType.accessType.map((on, i) => (on ? (i === 4 ? 7 : i + 1) : undefined)).filter(Boolean);
    const targets = a.autoExtend.autoExtendTargets;
    Object.assign(out, {
        gender: a.gender.gender === 0 ? undefined : a.gender.gender,
        age: ages && ages.length === 0 ? undefined : ages,
        name: a.name.name, desc: a.desc.desc, ecomGuestType: a.newGuest.value,
        platform: a.platform.platform === null || a.platform.platform === undefined ? undefined : [a.platform.platform],
        ac: net.length === 0 ? undefined : net,
        autoExtendEnabled: targets.length !== 0 ? a.autoExtend.autoExtendEnabled : 0,
        autoExtendTargets: targets && targets.length === 0 ? undefined : targets,
    });
    // author fans, `qS`
    const fans = form.awemeFans;
    if (fans.selectStatus === -1) {
        Object.assign(out, { awemeFanCategories: fans.categories, awemeFanAccounts: fans.accounts, awemeFanBehaviors: fans.behaviors },
            fans.behaviors.length === 1 && fans.behaviors.includes(1) ? { awemeFanTimeScope: 1 } : { awemeFanTimeScope: fans.timeScope });
    }
    // interest and behaviour, `kG`
    const ai = form.actionsInterest;
    if (ai.tabIndex === 1) out.smartInterestAction = 1;
    else if (ai.tabIndex === -1) {
        Object.assign(out, {
            actionScene: ai.actionScene.length ? [0, ...ai.actionScene] : [0, 1, 2, 3], actionDays: ai.actionDays, actionCategories: ai.actionCategories,
            actionWords: ai.actionWords, interestCategories: ai.interestCategories, interestWords: ai.interestWords, smartInterestAction: 0,
        });
    }
    // custom crowd, `S`, and the caller's filterOwnAwemeFansVTwo
    const crowd = a.customCrowd;
    if (crowd.customCrowdEnabled !== 0) {
        const chosen = crowd.chosenArr;
        out.customCrowdEnabled = 1;
        if (chosen.some((c) => c.id === 'HIGH_FOLLOW')) out.filterAwemeFansCount = 1000;
        if (chosen.some((c) => c.id === 'HIGH_ACTIVE')) out.filterAwemeAbnormalActive = 1;
        const own = chosen.some((c) => c.id === 'AWEME_FANS');
        if (own) {
            if (io.ownAwemeNumber === undefined) throw usageError('the AWEME_FANS crowd needs the authorised aweme account\'s user id (io.ownAwemeNumber)');
            out.ownAwemeNumber = io.ownAwemeNumber;
        }
        const system = new Set(Object.keys(CROWD_SYSTEM_OPTIONS));
        out.retargetingTags = chosen.filter((c) => c.type === 'target').map((c) => c.id);
        out.retargetingTagsExclude = chosen.filter((c) => c.type === 'exclude' && !system.has(c.id)).map((c) => c.id);
        if (own) out.filterOwnAwemeFansVTwo = 1;
    }
    return clean(out);
}

/**
 * The port of the `data2model` chain for a stored audience (wire -> the form model): what the page does when it opens a package for editing
 * or copying. Deliberate differences from the page: the crowd dictionary filter is not applied (no tag is dropped) and a reversed area is
 * NOT reversed back: `cityAll` keeps the wire list (the page would show the user's selection instead), so a following audienceFromForm needs
 * an identity `reverseDistricts` to send the very same list again. The comparison in the copy command proves nothing was lost.
 */
export function formFromAudience(wire, { name, desc } = {}) {
    const form = emptyForm();
    const a = form.audience;
    a.liteSwitch = wire.audienceType ?? 0;
    // the page merges the package's own name and description into the audience it opens (async_Create @214000: Object.assign({name, desc}, audience))
    a.name.name = wire.name ?? name ?? '';
    a.desc.desc = wire.desc ?? desc ?? '';
    if (wire.gender) a.gender.gender = Number(wire.gender);
    if (Array.isArray(wire.age) && wire.age.length > 0) { a.age.age = Array(5).fill(false); for (const x of wire.age) a.age.age[x - 2] = true; }
    if (Array.isArray(wire.platform) && wire.platform.length > 0) a.platform.platform = wire.platform[0];
    if (Array.isArray(wire.ac) && wire.ac.length > 0) { a.accessType.accessType = Array(5).fill(false); for (const x of wire.ac) a.accessType.accessType[x === 7 ? x - 3 : x - 1] = true; }
    if (wire.autoExtendEnabled === 1) {
        if (!Array.isArray(wire.autoExtendTargets)) throw usageError('the stored package enables smart extension without a list of targets; it cannot be copied');
        a.autoExtend.autoExtendEnabled = 1; a.autoExtend.autoExtendTargets = wire.autoExtendTargets;
    }
    a.newGuest.value = wire.ecomGuestType;
    const cityDivide = wire.cityDivide ?? 0;
    if (wire.district !== undefined && wire.district !== 'all' && wire.locationType && Array.isArray(wire.city)) {
        Object.assign(a.area, {
            cityAll: wire.city, district: wire.district, qcLimitedRegion: wire.qcLimitedRegion, locationType: wire.locationType,
            cityDivide: Number(cityDivide), areaReverse: wire.areaReverse === true, regionVer: wire.regionVer,
        });
    } else {
        a.area.qcLimitedRegion = wire.qcLimitedRegion;
        a.area.regionVer = wire.regionVer;
    }
    // custom crowd: a stored package may leave an empty crowd list out; the page reads that as none and so does this (the comparison of the copy with the source would show a difference if it mattered)
    const hasFlags = wire.filterAwemeFansCount === 1000 || wire.filterAwemeFansCount === '1000' || wire.filterAwemeAbnormalActive || wire.ownAwemeNumber
        || (wire.retargetingTags?.length ?? 0) > 0 || (wire.retargetingTagsExclude?.length ?? 0) > 0;
    const enabled = wire.customCrowdEnabled ?? (hasFlags ? 1 : undefined);
    if (enabled === 1) {
        const chosen = [];
        if (wire.filterAwemeFansCount === 1000 || wire.filterAwemeFansCount === '1000') chosen.push({ id: 'HIGH_FOLLOW', type: 'exclude' });
        if (wire.filterAwemeAbnormalActive) chosen.push({ id: 'HIGH_ACTIVE', type: 'exclude' });
        if (wire.filterOwnAwemeFansVTwo === 1 || wire.ownAwemeNumber) chosen.push({ id: 'AWEME_FANS', type: 'exclude' });
        for (const id of wire.retargetingTags ?? []) chosen.push({ id, type: 'target' });
        for (const id of wire.retargetingTagsExclude ?? []) chosen.push({ id, type: 'exclude' });
        a.customCrowd = { customCrowdEnabled: 1, chosenArr: chosen };
    }
    // interest and behaviour (`dO`). The page reads a missing list as none (`|| []`); a copy must not: a package that says "manual" without all the fields is not in the
    // shape the page reads, and the copy is refused instead of being completed with empty lists (compareAudience would catch it too).
    const smart = wire.smartInterestAction === undefined ? undefined : Number(wire.smartInterestAction);
    if (smart === 1) form.actionsInterest.tabIndex = 1;
    else if (smart === 0 && wire.actionScene) {
        const lists = ['actionCategories', 'actionWords', 'interestCategories', 'interestWords'];
        if (!Array.isArray(wire.actionScene) || lists.some((k) => !Array.isArray(wire[k]))) {
            throw usageError('the stored package has smartInterestAction 0 but not every manual behaviour/interest field the page reads (actionScene and four id lists); it cannot be copied');
        }
        Object.assign(form.actionsInterest, {
            tabIndex: -1, actionScene: wire.actionScene.map(Number).filter((x) => x !== 0), actionDays: Number(wire.actionDays) || 30,
            actionCategories: wire.actionCategories, actionWords: wire.actionWords, interestCategories: wire.interestCategories, interestWords: wire.interestWords,
        });
    }
    // author fans (`$N`); the same rule for the lists
    if (wire.awemeFanBehaviors) {
        if (!Array.isArray(wire.awemeFanBehaviors) || !Array.isArray(wire.awemeFanAccounts) || !Array.isArray(wire.awemeFanCategories)) {
            throw usageError('the stored package has author-fan targeting but not all of awemeFanBehaviors, awemeFanAccounts and awemeFanCategories as lists; it cannot be copied');
        }
        const t = Number(wire.awemeFanTimeScope || 1);
        Object.assign(form.awemeFans, {
            selectStatus: -1, accounts: wire.awemeFanAccounts, behaviors: wire.awemeFanBehaviors, categories: wire.awemeFanCategories,
            timeScope: { 15: 1, 30: 2, 60: 3 }[t] ?? t,
        });
    }
    return form;
}

