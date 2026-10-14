import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as audio from '../src/commands/qianchuan/asset-upload-audio.mjs';
import * as video from '../src/commands/qianchuan/asset-upload-video.mjs';
import { UNTIL_HELP } from '../src/commands/qianchuan/media-upload-common.mjs';

// REVIEW FINDINGS F4 and S-11 (low): the help, the preview and the registration text told the operator to test with `--until public` ("everything but the bind"). The owner's brief named `--until commit`
// for that, and `--until public` is not harmless: it sends set-video-status-to-public, a real write whose effect nothing in the tool or the page code can undo, for an object that is then in no
// library. And `--until` is not a pause button: every staged run is a new, independent run that repeats the earlier stages (a new apply, a new data upload, a new commit) and leaves its own VOD
// video that nothing can list or remove. So: --until commit is the last stage that leaves the object unpublished; one staged run, then the full run.

const SAYS = [
    [/--until commit is the last stage that leaves the object unpublished/, 'commit is the last unpublished stage'],
    [/--until public publishes it/, 'public publishes'],
    [/set-video-status-to-public is a write whose effect cannot be undone from this tool/, 'what public does'],
    [/every staged run is a new, independent run/, 'a staged run is a run of its own'],
    [/repeats the earlier stages/, 'it repeats the earlier stages'],
    [/leaves its own VOD video/, 'and leaves its own VOD video'],
    [/ONE staged run, then the full run/, 'one staged run, then the full run'],
];

test('UNTIL_HELP says which stage is the last that leaves the object unpublished, what --until public does, that a staged run repeats the earlier stages and leaves its own VOD video, and what to do: one staged run, then the full run', () => {
    const text = UNTIL_HELP.replace(/\s+/g, ' ');
    for (const [match, label] of SAYS) assert.match(text, match, label);
    assert.doesNotMatch(text, /so a real run can be checked stage by stage/, 'the old invitation to stage a run stage by stage');
});

test('both commands carry those words in their help; the audio says in its first paragraph, with the capitals, that the test is --until commit, not --until public', () => {
    for (const [name, help] of [['video', video.help], ['audio', audio.help]]) {
        const text = help.replace(/\s+/g, ' ');
        for (const [match, label] of SAYS) assert.match(text, match, `${name}: ${label}`);
    }
    const first = audio.help.split('\n\n').slice(0, 2).join('\n\n').replace(/\s+/g, ' ');
    assert.match(first, /THE BIND IS IRREVERSIBLE/);
    assert.match(first, /--until commit/);
    assert.doesNotMatch(first, /--until public is everything but the bind/);
});

test('the words of the preview, of stderr and of the result (IRREVERSIBLE_WORDS) name --until commit as the test and --until public as a publication, and ask for one staged run', () => {
    const words = audio.IRREVERSIBLE_WORDS;
    assert.match(words, /^THE BIND IS IRREVERSIBLE/);
    assert.match(words, /--until commit/);
    assert.match(words, /last stage that leaves the object unpublished/);
    assert.match(words, /--until public publishes it/);
    assert.match(words, /ONE staged run/);
    assert.doesNotMatch(words, /everything but the bind/);
});
