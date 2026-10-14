import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    AUDIO_EXTENSIONS, AUDIO_NOTE_MAX_BYTES, FORMAT_WORDS, MAX_NAME_CHARS, VIDEO_EXTENSIONS, VIDEO_MAX_BYTES, VIDEO_MODES, bitrateOf, extensionProblem, nameProblem, videoRuleProblem,
} from '../src/commands/qianchuan/media-rules.mjs';

// The rules the 千川 pages apply to an uploaded VIDEO or AUDIO, read from the saved page code (media-spec-A 1.2, spec B 1B.2; the numbers are the page's own list `uploadImageModeList`,
// T95 @54028, and its checker, T96 @51847-52251 / T100 @11342). The words are the page's own words. None of this was run against the platform.

const MIB = 1048576;
const LANDSCAPE = { width: 1920, height: 1080, duration: 10, size: 5 * MIB, bitrate: 4194304 };
const PORTRAIT = { width: 1080, height: 1920, duration: 10, size: 5 * MIB, bitrate: 4194304 };

test('the two video modes are the page\'s: 横版 1280x720..2560x1440 at 16:9 and 竖版 720x1280..1440x2560 at 9:16, 4..300 s, at least 528384 bit/s (516 kibit/s), at most 1000 MiB', () => {
    assert.deepEqual(VIDEO_MODES.map((m) => m.text), ['横版视频', '竖版视频']);
    assert.deepEqual(VIDEO_MODES[0], {
        text: '横版视频', value: 5, minDuration: 4, maxDuration: 300, ratio: 1.78, ratioTip: '16:9', minWidth: 1280, minHeight: 720, maxWidth: 2560, maxHeight: 1440, minBitrate: 528384, maxSize: 1048576000,
    });
    assert.deepEqual(VIDEO_MODES[1], {
        text: '竖版视频', value: 15, minDuration: 4, maxDuration: 300, ratio: 0.56, ratioTip: '9:16', minWidth: 720, minHeight: 1280, maxWidth: 1440, maxHeight: 2560, minBitrate: 528384, maxSize: 1048576000,
    });
    assert.equal(VIDEO_MAX_BYTES, 1000 * MIB);
    assert.equal(528384, 516 * 1024, 'the page says 516 kbps and means kibibits: the stricter reading of the two specs');
    assert.ok(Object.isFrozen(VIDEO_MODES) && Object.isFrozen(VIDEO_MODES[0]));
});

test('a file that fits passes, in both orientations and at both corners of each mode', () => {
    assert.equal(videoRuleProblem(LANDSCAPE), null);
    assert.equal(videoRuleProblem(PORTRAIT), null);
    for (const [width, height] of [[1280, 720], [2560, 1440], [720, 1280], [1440, 2560]]) {
        assert.equal(videoRuleProblem({ ...LANDSCAPE, width, height }), null, `${width}x${height}`);
    }
});

test('each rule at its boundary, in the page\'s order — width, height, size, bitrate, duration, ratio — with the page\'s own words and activity code', () => {
    const words = (activity, what) => `素材${what}不符合规范，请检查后重新上传`;
    const cases = [
        // [label, meta, expected rule, activity, words]
        ['width 1279', { ...LANDSCAPE, width: 1279, height: 720 }, 'width', '0', words('0', '尺寸（ 宽度 ）')],
        ['width 2561', { ...LANDSCAPE, width: 2561, height: 1440 }, 'width', '0', words('0', '尺寸（ 宽度 ）')],
        ['portrait width 719', { ...PORTRAIT, width: 719, height: 1280 }, 'width', '0', words('0', '尺寸（ 宽度 ）')],
        ['portrait width 1441', { ...PORTRAIT, width: 1441, height: 2560 }, 'width', '0', words('0', '尺寸（ 宽度 ）')],
        ['height 719', { ...LANDSCAPE, width: 1280, height: 719 }, 'height', '1', words('1', '尺寸（ 高度 ）')],
        ['height 1441', { ...LANDSCAPE, width: 2560, height: 1441 }, 'height', '1', words('1', '尺寸（ 高度 ）')],
        ['portrait height 1279', { ...PORTRAIT, width: 720, height: 1279 }, 'height', '1', words('1', '尺寸（ 高度 ）')],
        ['portrait height 2561', { ...PORTRAIT, width: 1440, height: 2561 }, 'height', '1', words('1', '尺寸（ 高度 ）')],
        ['size 1000 MiB + 1', { ...LANDSCAPE, size: 1000 * MIB + 1 }, 'size', '2', words('2', '文件大小')],
        ['bitrate 528383', { ...LANDSCAPE, bitrate: 528383 }, 'bitrate', '3', words('3', '码率')],
        ['duration 3.99', { ...LANDSCAPE, duration: 3.99 }, 'duration', '4', words('4', '时长')],
        ['duration 300.01', { ...LANDSCAPE, duration: 300.01 }, 'duration', '4', words('4', '时长')],
        ['ratio 1.77 (1280x723)', { ...LANDSCAPE, width: 1280, height: 723 }, 'ratio', '5', words('5', '尺寸比例')],
        ['ratio 4:3 (1440x1080)', { ...LANDSCAPE, width: 1440, height: 1080 }, 'ratio', '5', words('5', '尺寸比例')],
        ['square (1280x1280) is portrait mode by the page\'s rule: width >= height is landscape', { ...LANDSCAPE, width: 1280, height: 1280 }, 'ratio', '5', words('5', '尺寸比例')],
        ['square 1000x1000 is LANDSCAPE by the page\'s rule (width >= height), so its first broken rule is the width, not the height', { ...LANDSCAPE, width: 1000, height: 1000 }, 'width', '0', words('0', '尺寸（ 宽度 ）')],
    ];
    for (const [label, meta, rule, activity, text] of cases) {
        assert.deepEqual(videoRuleProblem(meta), { rule, activity, words: text }, label);
    }
    // the boundaries that pass
    for (const meta of [{ ...LANDSCAPE, size: 1000 * MIB }, { ...LANDSCAPE, bitrate: 528384 }, { ...LANDSCAPE, duration: 4 }, { ...LANDSCAPE, duration: 300 }]) assert.equal(videoRuleProblem(meta), null, JSON.stringify(meta));
    // the first failing rule is the one reported: width and height both wrong -> width
    assert.equal(videoRuleProblem({ ...LANDSCAPE, width: 100, height: 100, duration: 1, bitrate: 1 }).rule, 'width');
    assert.equal(videoRuleProblem({ ...LANDSCAPE, size: 2000 * MIB, bitrate: 1, duration: 1 }).rule, 'size');
    assert.equal(videoRuleProblem({ ...LANDSCAPE, bitrate: 1, duration: 1 }).rule, 'bitrate');
});

test('the ratio is judged the way the page judges it: (width / height).toFixed(2) must be the text of the mode\'s ratio — 1.78 or 0.56 — so 1280x720, 1920x1080, 2560x1440 and 720x1280, 1080x1920 pass, and a size that only ROUNDS to the ratio passes too', () => {
    for (const [w, h] of [[1280, 720], [1920, 1080], [2560, 1440], [1600, 900], [1706, 960]]) assert.equal(videoRuleProblem({ ...LANDSCAPE, width: w, height: h }), null, `${w}x${h} = ${(w / h).toFixed(2)}`);
    for (const [w, h] of [[720, 1280], [1080, 1920], [1440, 2560], [900, 1600]]) assert.equal(videoRuleProblem({ ...PORTRAIT, width: w, height: h }), null, `${w}x${h} = ${(w / h).toFixed(2)}`);
    assert.equal((1280 / 721).toFixed(2), '1.78', 'the premise of the line below: 1.7753 is written 1.78');
    assert.equal(videoRuleProblem({ ...LANDSCAPE, width: 1280, height: 721 }), null, '1280x721 reads as 1.78 to the page');
    assert.equal((1280 / 723).toFixed(2), '1.77', '1280x723 reads as 1.77: refused above');
});

test('a measure that is missing or not a positive number is a violation, never a pass (the page\'s check AFTER the upload does not skip it either)', () => {
    for (const key of ['width', 'height', 'duration', 'size', 'bitrate']) {
        for (const bad of [undefined, null, NaN, 'wide', 0, -1]) {
            const r = videoRuleProblem({ ...LANDSCAPE, [key]: bad });
            assert.notEqual(r, null, `${key} = ${String(bad)}`);
        }
    }
});

test('bitrateOf is the page\'s: floor(8 * size / duration), 0 when there is no duration', () => {
    assert.equal(bitrateOf(5 * MIB, 10), Math.floor((8 * 5 * MIB) / 10));
    assert.equal(bitrateOf(1000, 3), 2666);
    assert.equal(bitrateOf(1, 0), 0);
    assert.equal(bitrateOf(1, NaN), 0);
    assert.equal(bitrateOf(1, -2), 0);
});

test('extensions: the page\'s file types are video/mp4 and video/quicktime, audio mp3 and m4a — judged by the extension, any case; anything else gets the page\'s words for a filtered file', () => {
    assert.deepEqual(Object.keys(VIDEO_EXTENSIONS), ['.mp4', '.mov']);
    assert.deepEqual(Object.keys(AUDIO_EXTENSIONS), ['.mp3', '.m4a']);
    assert.equal(VIDEO_EXTENSIONS['.mov'], 'video/quicktime');
    assert.equal(AUDIO_EXTENSIONS['.m4a'], 'audio/x-m4a');
    assert.equal(AUDIO_EXTENSIONS['.mp3'], 'audio/mpeg');
    assert.equal(FORMAT_WORDS, '当前上传文件存在不支持的格式，已为您自动过滤');
    for (const name of ['a.mp4', 'a.MP4', 'a.Mov', 'x y.mov', '.mp4.mp4']) assert.equal(extensionProblem(name, 'video'), null, name);
    for (const name of ['a.mp3', 'a.M4A', 'b.Mp3']) assert.equal(extensionProblem(name, 'audio'), null, name);
    for (const name of ['a.avi', 'a.mkv', 'a.mp3', 'a.m4a', 'a', 'a.', 'mp4', 'a.mp4x', 'a.mp4.txt']) {
        assert.deepEqual(extensionProblem(name, 'video'), { rule: 'format', words: FORMAT_WORDS }, name);
    }
    for (const name of ['a.mp4', 'a.wav', 'a.aac', 'a.flac', 'a.mp4a', 'a']) assert.deepEqual(extensionProblem(name, 'audio'), { rule: 'format', words: FORMAT_WORDS }, name);
    assert.throws(() => extensionProblem('a.mp4', 'image'), TypeError);
});

test('the audio size is a NOTE, not a rule: the page states 20 MiB (0x1400000) in text and never compares it with the file', () => {
    assert.equal(AUDIO_NOTE_MAX_BYTES, 20 * MIB);
    assert.equal(AUDIO_NOTE_MAX_BYTES, 0x1400000);
});

test('the library name: 1 to 50 characters (the page\'s edit-name-config), counted by string length, over the whole name with its extension; text that is blank is no name', () => {
    assert.equal(MAX_NAME_CHARS, 50);
    assert.equal(nameProblem('测试视频.mp4'), null);
    assert.equal(nameProblem('a'), null);
    assert.equal(nameProblem('x'.repeat(50)), null);
    assert.match(nameProblem('x'.repeat(51)), /51 characters.*at most 50/);
    for (const bad of ['', '   ', '\t\n', undefined, null, 12]) assert.match(nameProblem(bad), /name/, String(bad));
    assert.match(nameProblem('line\nbreak'), /single line/, 'a name with a line break is not a name');
});
