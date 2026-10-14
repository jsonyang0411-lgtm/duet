// NOT a test: the child process of qianchuan-media-interrupt.test.mjs. It runs one upload command against the fakes of test/media-platform.mjs with the signal handler that bin/dy.mjs installs
// (interruptHandler: say that it was interrupted, run the hooks, exit 130), waits at the moment argv names — a pause of the flow, or a request to 千川 — and prints PAUSED there, so that the
// test can send it a REAL signal at that moment and read what it says. Usage: node media-interrupt-child.mjs <video|audio> <file> <sleep:MS | qc:PATH-SUFFIX:N>
import process from 'node:process';
import { EXIT } from '../src/errors.mjs';
import { interruptHandler } from '../src/interrupt.mjs';
import * as audio from '../src/commands/qianchuan/asset-upload-audio.mjs';
import * as video from '../src/commands/qianchuan/asset-upload-video.mjs';
import { freshMedia, goMedia } from './media-platform.mjs';

const [, , kind, file, moment] = process.argv;
const subject = kind === 'audio'
    ? { module: audio, command: 'asset-upload-audio', vod: { meta: { Duration: 31.2, Bitrate: 128000 } }, bind: 'bindAudio' }
    : { module: video, command: 'asset-upload-video', vod: { meta: { Width: 1920, Height: 1080, Duration: 5, Bitrate: 4000000 } }, bind: 'bindVideo' };

const onSignal = interruptHandler({
    exit: (code) => process.exit(code),
    write: (text) => process.stderr.write(text),
    message: '[INTERRUPTED] stopped; a request already handed to the page may still have reached the platform\n',
    code: EXIT.INTERRUPTED,
});
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, onSignal);

const [what, ...rest] = moment.split(':');
const seen = {};
const hang = async () => {
    process.stdout.write('PAUSED\n');
    await new Promise((resolve) => setTimeout(resolve, 60000));
};
await goMedia(subject.module, subject.command, [`--file=${file}`, '--execute'], freshMedia({ [subject.bind]: 'slowlag' }), subject.vod, {
    onSleep: what === 'sleep' ? async (ms) => { if (ms === Number(rest[0])) await hang(); } : null,
    onQc: what === 'qc' ? async ({ path }) => {
        if (!path.endsWith(rest[0])) return;
        seen[path] = (seen[path] ?? 0) + 1;
        if (seen[path] === Number(rest[1])) await hang();
    } : null,
});
process.stdout.write('FINISHED\n');
