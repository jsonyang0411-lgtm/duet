// The rules the 千川 pages apply to a VIDEO or AUDIO file that is uploaded into the 素材库, and the words they use. Read from saved page code (EVIDENCE GRADE B: media-spec-A 1.2 and 4.2, media-spec-B
// 1A.2 and 1B.2 — two independent offline readings of the tools app's bundles `qc_main_mono/tools/static/js/`, 2026-10-13); nothing here has been run against the platform.
//
// THE VIDEO MODES (T95 @54028, `uploadImageModeList`: 横版视频 value 5 and 竖版视频 value 15): MIME video/mp4 or video/quicktime (.mp4 / .mov), duration 4..300 s, landscape 1280x720..2560x1440
// at ratio 16:9 (1.78), portrait 720x1280..1440x2560 at 9:16 (0.56), bitrate at least 528384 bit/s, size at most 1048576000 bytes (1000 MiB).
//   The two specs read the bitrate differently: A says 516 kbit/s, B 528384 bit/s. They are the same number if 516 kbit/s means kibibits (516 * 1024 = 528384) and different if it means kilobits
//   (516000); the page's constant is 528384, and a bitrate between 516000 and 528383 would pass the first reading and fail the page. This build takes the STRICTER one: 528384.
// THE CHECKER (T96 @51847-52251, the tools app's copy T100 @11342; media-spec-A 1.2c): the mode is decided by width >= height (landscape) — anything else is portrait; then, in this order and the
// first failure wins: width within [minWidth, maxWidth] (activity "0"), height within [minHeight, maxHeight] ("1"), size within maxSize ("2"), bitrate at least minBitrate ("3"), duration within
// [minDuration, maxDuration] ("4"), and the TEXT of (width / height).toFixed(2) equal to the TEXT of the mode's ratio, "1.78" or "0.56" ("5"). The words of each are below. The page runs this on the
// browser's own measure before an upload (only for accounts with the whitelist flag `beforeUploadVideoValid`) and ALWAYS on the platform's measure (VideoMeta) after the commit; this tool runs it
// both times (local boxes before anything is sent, the platform's meta after the commit). The page SKIPS its local check when a measure is missing or 0; this tool does not skip: a measure that is
// missing or not a positive number is a violation (the page's check after the upload treats it as one too, since its comparisons are false for undefined).
// AUDIO (T95 @59253): MIME audio/mp3, audio/m4a, audio/x-m4a, audio/mpeg (.mp3 / .m4a); `maxSize: 0x1400000` (20 MiB) is in the page's data and in its hint text (「大小≤20M，仅支持mp3、m4a音频格式」)
// but NEVER compared with the file by any saved code (spec A 1.2d, spec B 1A.2.3): it is a NOTE here, not a rule (decision D3b of the build; spec B would enforce it, the owner's side decided not to).
// THE NAME (T17 @37420: `edit-name-config:{maxLen:50,minLen:1}`): 1..50 characters. Spec B reads the limit as applying to the part before the extension (the editor keeps the extension); this
// build applies it to the WHOLE name, extension included (the stricter reading).

const MIB = 1048576;

/** The two video modes, in the order the page lists them (landscape first). */
export const VIDEO_MODES = Object.freeze([
    Object.freeze({
        text: '横版视频', value: 5, minDuration: 4, maxDuration: 300, ratio: 1.78, ratioTip: '16:9', minWidth: 1280, minHeight: 720, maxWidth: 2560, maxHeight: 1440, minBitrate: 528384, maxSize: 1048576000,
    }),
    Object.freeze({
        text: '竖版视频', value: 15, minDuration: 4, maxDuration: 300, ratio: 0.56, ratioTip: '9:16', minWidth: 720, minHeight: 1280, maxWidth: 1440, maxHeight: 2560, minBitrate: 528384, maxSize: 1048576000,
    }),
]);

export const VIDEO_MAX_BYTES = 1048576000;
/** The audio size the page states in text and never checks (see the header). */
export const AUDIO_NOTE_MAX_BYTES = 20 * MIB;
export const MAX_NAME_CHARS = 50;

/** The page's file types by extension (T95 `limitType`; the picker filters by the browser's `file.type`, which is decided by the extension). */
export const VIDEO_EXTENSIONS = Object.freeze({ '.mp4': 'video/mp4', '.mov': 'video/quicktime' });
export const AUDIO_EXTENSIONS = Object.freeze({ '.mp3': 'audio/mpeg', '.m4a': 'audio/x-m4a' });

/** The picker's words for a file whose type is not in the list (T60 @6108). */
export const FORMAT_WORDS = '当前上传文件存在不支持的格式，已为您自动过滤';

/** The page's words for each rule it can break (T96 @51911-52251). */
export const RULE_WORDS = Object.freeze({
    width: '素材尺寸（ 宽度 ）不符合规范，请检查后重新上传',
    height: '素材尺寸（ 高度 ）不符合规范，请检查后重新上传',
    size: '素材文件大小不符合规范，请检查后重新上传',
    bitrate: '素材码率不符合规范，请检查后重新上传',
    duration: '素材时长不符合规范，请检查后重新上传',
    ratio: '素材尺寸比例不符合规范，请检查后重新上传',
});
const ACTIVITY = Object.freeze({ width: '0', height: '1', size: '2', bitrate: '3', duration: '4', ratio: '5' });

const positive = (v) => typeof v === 'number' && Number.isFinite(v) && v > 0;

/**
 * The page's checker over one measure: { width, height, duration (seconds), size (bytes), bitrate (bit/s) }. null when the file fits, else { rule, activity, words } of the FIRST rule it breaks.
 */
export function videoRuleProblem({ width, height, duration, size, bitrate }) {
    const mode = width >= height ? VIDEO_MODES[0] : VIDEO_MODES[1];
    const broken = (rule) => ({ rule, activity: ACTIVITY[rule], words: RULE_WORDS[rule] });
    if (!(positive(width) && mode.minWidth <= width && width <= mode.maxWidth)) return broken('width');
    if (!(positive(height) && mode.minHeight <= height && height <= mode.maxHeight)) return broken('height');
    if (!(positive(size) && size <= mode.maxSize)) return broken('size');
    if (!(positive(bitrate) && bitrate >= mode.minBitrate)) return broken('bitrate');
    if (!(positive(duration) && mode.minDuration <= duration && duration <= mode.maxDuration)) return broken('duration');
    if (`${mode.ratio}` !== (width / height).toFixed(2)) return broken('ratio');
    return null;
}

/** The bitrate as the page computes it from the file's size and the duration: floor(8 * size / duration), 0 without a duration. */
export function bitrateOf(size, duration) {
    return positive(duration) && positive(size) ? Math.floor((8 * size) / duration) : 0;
}

/** null when the file name's extension is one the page takes for `kind` ('video' or 'audio'), else the page's words for a filtered file. */
export function extensionProblem(fileName, kind) {
    if (kind !== 'video' && kind !== 'audio') throw new TypeError('extensionProblem: kind is video or audio');
    const table = kind === 'video' ? VIDEO_EXTENSIONS : AUDIO_EXTENSIONS;
    const dot = String(fileName).lastIndexOf('.');
    const extension = dot > 0 ? String(fileName).slice(dot).toLowerCase() : '';
    return Object.hasOwn(table, extension) ? null : { rule: 'format', words: FORMAT_WORDS };
}

/** null when `name` is a library name the page's field takes (1 to 50 characters, one line, not blank), else the reason in words. */
export function nameProblem(name) {
    if (typeof name !== 'string' || name.trim() === '') return 'the library name must not be empty';
    if (/[\r\n]/.test(name)) return 'the library name must be a single line';
    if (name.length > MAX_NAME_CHARS) return `the library name is ${name.length} characters long; the page's name field takes at most ${MAX_NAME_CHARS} (counted by string length, extension included)`;
    return null;
}
