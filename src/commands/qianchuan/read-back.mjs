// The read-back of a write whose proof may lag. The 素材库 lists of 千川 lag behind a write (the page itself waits 2 s before it refreshes its own; nothing of the kind has been observed for the report task list, whose commands wait the same way at no cost when the change is visible at once): the first real runs of the
// asset commands (2026-10-01) read back at once and were told the old state — the image upload ("not there yet"), the rename ("still the previous name") — though a later read showed the
// change. A read-back that shows NOTHING new yet is therefore repeated after these waits (ms). READS ONLY: the write it proves is never repeated; a read-back that shows the change, or
// shows something else than the state before the write, ends it at once; a write the platform REFUSED (nothing applied) is not waited for.
// One command waits longer, on its own schedule (patientVerify's `waits`): material-tags-set — the one real tag write was not shown by the listing within these waits (2026-10-01,
// 4 reads, 12.5 s), though a raw read minutes later showed it. Every other command waits exactly these.
import { sleep } from '../../cdp.mjs';

export const READ_BACK_WAITS_MS = Object.freeze([2500, 4000, 6000]);

/**
 * `read()` until `settled(result)` is true or the waits are used up (the last result is then the answer, settled or not).
 * @param {function} read async () => result
 * @param {function} settled (result) => boolean
 * @param {{waits?: readonly number[], pause?: function}} [p] `pause` is ctx.sleep where a test gives one
 * @returns {Promise<{result: *, reads: number}>}
 */
export async function readPatiently(read, settled, { waits = READ_BACK_WAITS_MS, pause = sleep } = {}) {
    let reads = 0;
    for (;;) {
        const result = await read();
        reads += 1;
        if (settled(result) || reads > waits.length) return { result, reads };
        await pause(waits[reads - 1]);
    }
}

/**
 * Wraps a command's send(): whether the platform REFUSED the write (kind 'refused' — a definite "nothing applied") is remembered in `flag.refused`, for patientVerify. The error passes on.
 * @returns {{flag: {refused: boolean}, send: function}}
 */
export function watchRefusal(send) {
    const flag = { refused: false };
    return {
        flag,
        send: async (...args) => {
            try { return await send(...args); } catch (err) { flag.refused = err?.kind === 'refused'; throw err; }
        },
    };
}

/**
 * The verify() of a command whose read-back may lag: the command's own verify(asked) → Map(id → observed) is run again after the waits while ANY asked target still shows the state it had
 * before the write — `pending(plan, observed)` says so (observed is undefined for a target the read could not judge: it has no entry in the read-back, so it is not treated as "still before" and is not
 * waited for). Nothing is repeated after a refusal (`refused()`), and `onReads(n)` is told how many reads it took when the waiting ended normally (it is not called when a read throws).
 * `waits` is the command's own schedule (ms between reads); without one it is READ_BACK_WAITS_MS — only material-tags-set gives its own.
 * @param {function} verify async (asked) => Map
 * @param {function} pending (plan, observed|undefined) => boolean
 * @param {{pause?: function, refused?: function, onReads?: function, waits?: readonly number[]}} [p]
 */
export function patientVerify(verify, pending, { pause, refused = () => false, onReads, waits = READ_BACK_WAITS_MS } = {}) {
    return async (asked) => {
        const { result, reads } = await readPatiently(() => verify(asked), (map) => refused() || !asked.some((p) => pending(p, map.get(p.id))), { pause, waits });
        onReads?.(reads);
        return result;
    };
}
