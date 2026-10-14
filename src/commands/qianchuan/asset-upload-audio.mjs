// `qianchuan asset-upload-audio` (WRITE: a preview unless --execute): upload one audio file into the account's 我的音频 the way the 「本地上传」 tab of the audio drawer of the 图文 form does — QC-10.
// The flow is in media-upload-common.mjs (the token, the VOD upload, set-public and the play info, the bind, the read-back); this file is what is specific to an AUDIO: the page's rule over it
// (its type, nothing else), the library it is bound into and read back from (audio-library.mjs), and that there is NO way back.
//
// THE BIND IS IRREVERSIBLE. The saved page code has no request to rename, tag, delete or unbind an audio (media-spec-A 5.1, media-spec-B 5A): the only way into 我的音频 is `bind-audio-to-owner`,
// and the page offers no way out. So the help, the preview, the stderr and the result all say so in capitals, no `undo` is ever offered, and `--until commit` (the last stage that leaves the object
// unpublished) is how a run is tested — `--until public` publishes the object, which cannot be undone from the tool either. Not even an uploaded file that is never bound is listed anywhere: it is a
// VOD video in the platform's space and in no library.
//
// AVAILABILITY, in the four levels: (1) registered and previewable — yes; (2) the execution path is implemented and verified OFFLINE against a FAKE 千川 API and a FAKE VOD and store, written from
// two independent offline readings of saved page code (media-spec-A / B, 2026-10-13) — the fakes answer only in the shapes those readings give, and for an audio three of them are half guesses:
// the answer of the audio list (its row keys beyond audioId, fileName and source: the list was read once for real, EMPTY, so no row has been seen), the answer of the audio bind, and the play info of an
// audio; (3) real execution authorized — ONE run, written first: `--until commit` on 2026-10-14 (set-public and the bind were not agreed: the bind cannot be undone, and the owner has not said it may be
// done); any further real run needs its own written agreement (the file, the name — and that the row will stay); (4) really executed — `--until commit` ONCE (2026-10-14, docs/VALIDATION.md section 61):
// the token, the apply, the data and the commit were accepted, and the commit answered a VideoMeta that carries a Size equal to the bytes sent (so the stored-object check can pass for an audio); the
// set-public, the play info, the bind and the read of 我的音频 after a bind have NEVER run. The copy of the VOD SDK the pages really load was not saved; what was read is an OLD copy (version 2.1.5).
//
// Not covered: text-to-speech (sync-tts / render-audio / check-render-status are a different source, 147, with no file and no uploader), a 图文 that uses the audio (asset-create-atlas leaves
// musicUri out), cropping, several files, resuming an upload, HTTP (a write never goes over it).

import { TRANSPORT_OPTIONS } from '../../transports.mjs';
import { WRITE_OPTIONS } from '../../write-command.mjs';
import { ACCOUNT_HELP, ACCOUNT_OPTIONS } from './common.mjs';
import { audioRowSummary, freshAudioRows, observeAudioBind, parseAudioBindAnswer, readAudioWindow, rowsWithAudioId } from './audio-library.mjs';
import { audioFileProblem } from './media-file.mjs';
import { AUDIO_EXTENSIONS, MAX_NAME_CHARS } from './media-rules.mjs';
import { MEDIA_EXECUTE_HELP, MEDIA_HELP_COMMON, MEDIA_TAIL_HELP, MEDIA_TRANSPORT_HELP, UNTIL_HELP, chooseLibraryName, runMediaUpload } from './media-upload-common.mjs';
import { AUDIO, QC_PATHS } from './vod-protocol.mjs';

export const options = {
    file: { type: 'string' }, name: { type: 'string' }, until: { type: 'string' }, 'max-pages': { type: 'string' },
    ...ACCOUNT_OPTIONS, ...WRITE_OPTIONS, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' },
};

/** What the preview, the stderr and the result say, in capitals, before anything else about the bind. */
export const IRREVERSIBLE_WORDS = 'THE BIND IS IRREVERSIBLE: an audio that has been bound stays in 我的音频 for good - the saved page code has no request to rename, tag or delete an audio, '
    + 'so this tool cannot take it back either. To test a run without binding and without publishing, stop after the commit: --until commit is the last stage that leaves the object unpublished; '
    + '--until public publishes it (set-video-status-to-public cannot be undone from this tool either). Every staged run is a run of its own and leaves its own VOD video: make ONE staged run, then the full run.';

export const help = `dy qianchuan asset-upload-audio — upload an audio file to the account's 我的音频 (WRITE: a preview unless --execute; THE BIND IS IRREVERSIBLE)

THE BIND IS IRREVERSIBLE. An audio that has been bound into 我的音频 stays there for good: the saved page code has no request to rename, tag or delete an audio, so neither the page nor this
tool can take it back. To test a run, stop after the commit: --until commit leaves the object unpublished (--until public publishes it, and that cannot be undone from this tool either). A real run
needs a written agreement that says so.

Drives the 「本地上传」 tab of the audio drawer of the 图文 form (图文库 › 上传图文 › 选择音频 › 背景音): the uploader's temporary credentials, the ByteDance VOD upload (ApplyUploadInner, the data,
CommitUploadInner — the file type is "video" for an audio too, so the VOD's words call an audio a video), the page's own steps after it (set the file public, read its play info; an audio has no
cover) and bind-audio-to-owner; then 我的音频 is read to find the new row.

  --file <path>        the audio (required): an mp3 or m4a (the page's file types, taken from the extension: the page's own list has audio/mp3, audio/m4a, audio/x-m4a and audio/mpeg but not audio/mp4,
                       which some systems report for an .m4a, and this tool takes an .m4a by its extension whatever a system would report). Its content is data: streamed, never printed or stored;
                       results carry its name, size and SHA-256. The page checks nothing else about an audio — no length, no bit rate, no size — and neither does this tool. The page's hint says 「大小≤20M」 (20 MiB),
                       but no code of the page compares that with the file: a bigger file gets a NOTE (fileNote in the result, and on stderr), not a refusal, and the platform may still refuse it.
                       After the commit the platform's own count of the stored bytes (VideoMeta.Size), when it gives one, must be the bytes sent; and a commit answer with no VideoMeta at all is a
                       stop: this tool cannot check the stored object without it, so nothing is made public or bound. Whether an audio commit carries VideoMeta is not known: --until commit shows it
                       (upload.metaPresent)
  --name <text>        the name the audio gets in 我的音频 (1 to ${MAX_NAME_CHARS} characters, extension included; default: the file's own name if it fits in ${MAX_NAME_CHARS} characters, else give --name.
                       The page has no field to rename an audio and no length limit; this tool applies the ${MAX_NAME_CHARS} of the video name field to be safe)
  --max-pages <n>      pages (20 rows, the platform's order, which is not known) of the page's own search of 我的音频 (file_name = the name, source = 45) read BEFORE the bind to see whether the Vid
                       is already there, and read again after it to find the new row (default 3): ONE window both times. When it does not come to a clean end (the platform says there is more)
                       and the commit does not say the upload is new (IsDuplicate false), the bind is REFUSED before it is sent: raise --max-pages
${UNTIL_HELP}${ACCOUNT_HELP}${MEDIA_EXECUTE_HELP}  --no-open            do not open a background tab when no 千川 tab is open
${MEDIA_TRANSPORT_HELP}  --out <file>         write the JSON result to a file (checked before anything is made)

${MEDIA_HELP_COMMON}
The result: items are [new-upload, new-audio] (the library row: an audio row has no id of its own besides the Vid), \`requests\` lists every request in order (names and sizes; the token step and the VOD
steps, then the 千川 steps), \`upload\` names the Vid, the store URI and what exists on the platform. The library lags behind the bind: while no new row shows it is read again after 2.5 s, 4 s and
6 s — reads only. ACCEPTED_UNVERIFIED means look at 我的音频 (qianchuan materials --type audio) — and do not run the command again first: a repeat is a second upload and a second bind.
There is NO way back: qianchuan material-detail, material-rename, material-tags-set and material-delete refuse --type audio, \`restore\` is empty and no \`undo\` is ever offered. An upload that stops
before the bind leaves a VOD video that is in no library, and nothing in the page code lists or removes it.
An audio already in 我的音频 with the Vid of the upload is not bound again (NO_CHANGE_NEEDED for the bind, the run ends UNCERTAIN: the upload requests were sent).
${MEDIA_TAIL_HELP}`;

export const AUDIO_SPEC = Object.freeze({
    kind: 'audio',
    command: 'asset-upload-audio',
    libraryLabel: '我的音频',
    listPath: QC_PATHS.audioList,
    bindPath: QC_PATHS.bindAudio,
    bindEndpoint: 'bind-audio-to-owner',
    cover: false,
    metaRules: false,
    irreversible: true,
    irreversibleWords: IRREVERSIBLE_WORDS,
    irreversibleShort: 'THE BIND IS IRREVERSIBLE (an audio cannot be removed from 我的音频 afterwards)',
    readCommand: 'qianchuan materials --type audio',
    windowWords: 'the search of 我的音频 for this name',
    irreversibleCaps: 'THE BIND IS IRREVERSIBLE (nothing in the page code removes an audio from 我的音频)',
    restoreWords: 'restore is empty: THE BIND IS IRREVERSIBLE, nothing in the page code removes an audio from 我的音频, so there is no way back to write.',
    chooseName: chooseLibraryName,
    localCheck(facts) {
        const { problem, note } = audioFileProblem(facts);
        return { problem, measure: null, probe: null, note };
    },
    describe: () => '',
    fileSummary: (facts, _local, hash) => ({ name: facts.name, bytes: facts.size, extension: facts.extension, typeByExtension: AUDIO_EXTENSIONS[facts.extension] ?? null, sha256: hash }),
    // an audio has no cover: the play info is asked without supportFresh (media-spec-A 4.5)
    playInfoQuery: (vid) => ({ vid }),
    bindBody: (name, vid) => ({ audio_info: { source: AUDIO.sourceLocal, material_platform: AUDIO.materialPlatform, bind_infos: [{ audio_id: vid, file_name: name }] } }),
    parseBindAnswer: parseAudioBindAnswer,
    // ONE window before the bind (is the Vid already there?) and after it (the new row): the page's own search, file_name = the name and source 45, so that a big library is not paged through
    // and the two reads can be compared (review findings S-04 and F3)
    readWindow: (t, account, o) => readAudioWindow(t, account, { ...o, search: true }),
    rowsWithId: rowsWithAudioId,
    freshRows: freshAudioRows,
    observe: observeAudioBind,
    rowSummary: audioRowSummary,
    undo: () => undefined,
});

export async function run(opts, ctx) {
    return runMediaUpload(AUDIO_SPEC, opts, ctx);
}
