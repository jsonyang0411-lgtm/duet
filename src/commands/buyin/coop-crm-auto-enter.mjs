// `buyin coop-crm-auto-enter`: turn the 达人库's four auto-add switches on or off — 自动添加设置 (WRITE: a preview unless --execute). Function BY-12.06.
//
// The page function: 我的达人库 (/dashboard/daren-manager/list) › 自动添加设置, a modal of four switches; the platform function is SaveAutoEnterConf (POST /alliance_crm_api/pc/conf/auto/save, JSON
// { auto_enter_switch_list: [{ switch_type, switch_status }…] }). What changes on the platform: which creators the platform adds to the shop's 达人库 by itself from then on — 1 those met in 达人广场
// (contact details viewed, an invitation sent, an online chat), 2 those with an order for the shop's products, 3 those of level L2+ who put its products in a video or live without an order yet
// (added the next day), 4 those with a sample-apply or sample-buy order. Turning a switch OFF only stops that; creators already added are NOT removed (the page's own words). Turning one ON
// makes the platform add creators to the library from then on, and this tool cannot take them out again: the setting can be set back with this command (the result's restore is an agreement for
// that), the creators added meanwhile stay. The request, the answer, the read-back and the page's rules: see coop-crm-common.mjs (evidence grade B, from the page's own code).
//
// THE REQUEST CARRIES ALL FOUR SWITCHES (the page saves the whole list on every click), the ones this command was not asked to change with the status they were read with. So the settings are
// read again right before the send, and if any switch the request would carry with its old value has changed since the first read, nothing is sent (STATE_CONFLICT for the whole run): sending
// would overwrite someone else's change. The read-back watches the switches that were not part of the run and reports a change in them as CHANGED_WITH_SIDE_EFFECT. Before all that the page's own
// gate is read (conf/gray_scale?biz_id=1: the page shows and reads the settings only when scale_status is 1); any other value blocks the run.
//
// Availability, by level: preview — verified OFFLINE through main() with this module injected (registering it in src/cli.mjs, a shared file, is the main agent's job: see the handoff); execution path — implemented and verified OFFLINE against a fake platform that answers only shapes the page's code or the capture shows; real execution NOT authorized;
// never executed on a real account; the write was never captured (the read shapes were).

import { usageError } from '../../errors.mjs';
import {
    AGREEMENT_HELP, AGREEMENT_OPTIONS, OUTCOME_HELP, TRANSPORT_NOTE, TRANSPORT_OPTIONS, WRITE_HELP, WRITE_OPTIONS, WRITE_TRANSPORT_HELP, readTargets, runCoopWrite, withBlocks,
} from './coop-common.mjs';
import {
    OFF_NOTE, STATE_LIST, STATE_WORDS, SWITCHES, SWITCH_NAMES, autoSaveRequest, parseCodeOnly, readAutoConfig, readScaleStatus,
} from './coop-crm-common.mjs';

export const options = { set: { type: 'string' }, from: { type: 'string' }, ...AGREEMENT_OPTIONS, ...WRITE_OPTIONS, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' } };

const NAME_LIST = Object.keys(SWITCH_NAMES);

export const help = `dy buyin coop-crm-auto-enter — turn the 达人库's four auto-add switches on or off (WRITE: a preview unless --execute)

  --set <list>         the switches to change, as name=state pairs separated by commas: ${NAME_LIST.join(' | ')} = ${STATE_LIST.join(' | ')}
                       (e.g. connected=on,sampled=off). Names: ${Object.entries(SWITCHES).map(([type, s]) => `${s.name} (${type}, ${s.label})`).join('; ')}
  --from <list>        the states you approved, in the same syntax (names must be among --set); a switch that no longer reads it is not written
${AGREEMENT_HELP}  (id is the switch type 1-4)
${WRITE_HELP}${WRITE_TRANSPORT_HELP}  --no-open            do not open a background tab when no 百应 tab is open
  --out <file>         write the JSON result to a file

Page function: 我的达人库 › 自动添加设置; platform function SaveAutoEnterConf. What it changes: which creators the platform adds to the shop's 达人库 by itself from then on. ON: ${SWITCHES[1].effect};
${SWITCHES[2].effect}; ${SWITCHES[3].effect}; ${SWITCHES[4].effect}. OFF: ${OFF_NOTE}. So a switch can be set back with this command (the result's restore is an agreement for that), but creators
added while it was on stay in the library.
The request carries ALL four switches (as the page does): the ones not named keep the status they were read with. The settings are read again right before the send and nothing is sent if a switch
the request would carry with its old value has changed meanwhile; after the send the switches that were not part of the run are watched. The page's gate (conf/gray_scale, scale_status 1) is read
first; another value blocks the run. A switch that already reads the requested state needs no change; a switch the answer does not list is "not found".
Not verified: the write's real answer (the page reads only its code), that the read-back shows the new status straight away, and the meaning of the config's set_status.
${TRANSPORT_NOTE}
${OUTCOME_HELP}`;

const STATUS_OF = Object.freeze({ on: 1, off: 0 });

function wordOf(raw, where) {
    if (typeof raw !== 'string' || !STATE_LIST.includes(raw)) throw usageError(`${where}: must be ${STATE_LIST.join(' or ')} (got "${String(raw).slice(0, 40)}")`);
    return raw;
}

/** `name=state,name=state` → [[name, state]…], every name a switch the command knows, none twice. */
function pairs(text, flag) {
    const list = String(text).split(',').map((s) => s.trim());
    if (list.length === 0 || list.some((s) => s === '')) throw usageError(`${flag}: give name=state pairs separated by commas (names: ${NAME_LIST.join(', ')})`);
    const seen = new Set();
    return list.map((pair) => {
        const eq = pair.indexOf('=');
        const name = eq < 0 ? pair : pair.slice(0, eq).trim();
        const state = eq < 0 ? '' : pair.slice(eq + 1).trim();
        if (eq < 0) throw usageError(`${flag}: "${pair.slice(0, 40)}" is not name=state`);
        if (!Object.hasOwn(SWITCH_NAMES, name)) throw usageError(`${flag}: "${name.slice(0, 40)}" is not a switch (${NAME_LIST.join(', ')})`);
        if (seen.has(name)) throw usageError(`${flag}: ${name} is given twice`);
        seen.add(name);
        return [name, wordOf(state, `${flag} ${name}`)];
    });
}

/** The targets: the switches to change, each with its requested state and the approved current one; ids are the switch types as texts. */
function readSwitchTargets(opts) {
    if (opts.agreement !== undefined) {
        if (opts.set !== undefined || opts.from !== undefined) throw usageError('give --agreement, or --set (with --from), not both');
        return readTargets(opts, { max: NAME_LIST.length, words: STATE_LIST, fromOf: (raw, id) => wordOf(raw, `target ${id}: "from"`) }).map((t) => {
            if (!Object.hasOwn(SWITCHES, t.id)) throw usageError(`target ${t.id}: not a switch type (${Object.keys(SWITCHES).join(', ')})`);
            return t;
        });
    }
    if (opts.set === undefined) throw usageError('--set name=state[,name=state…] is required (or --agreement)');
    const set = pairs(opts.set, '--set');
    const from = opts.from === undefined ? new Map() : new Map(pairs(opts.from, '--from'));
    for (const name of from.keys()) if (!set.some(([n]) => n === name)) throw usageError(`--from names ${name}, which --set does not change`);
    return set.map(([name, to]) => ({ id: String(SWITCH_NAMES[name]), to, from: from.get(name) ?? null, note: null }))
        .sort((a, b) => Number(a.id) - Number(b.id));
}

/** The statuses of the switches that are not part of the run, as one text: what the read-back watches. */
const untouchedText = (all, requested) => {
    const rest = [...all.keys()].filter((type) => !requested.has(type)).sort((a, b) => a - b).map((type) => `${type}:${all.get(type)}`);
    return rest.length ? rest.join(',') : '(none)';
};

export async function run(opts, ctx) {
    // --- usage checks: everything is decided before any transport exists ---
    const targets = readSwitchTargets(opts);
    const requested = new Set(targets.map((t) => Number(t.id)));
    return runCoopWrite({
        command: 'coop-crm-auto-enter', endpointName: 'alliance_crm_api/conf/auto/save', idKind: 'switch_type', targets, maxTargets: NAME_LIST.length, restorable: true,
        parse: parseCodeOnly, watchFields: ['untouched'],
        async read(t, ids, { phase }) {
            const gate = phase === 'plan' ? await readScaleStatus(t) : null;
            const config = await readAutoConfig(t, `达人库自动添加设置 (${phase})`);
            const untouched = untouchedText(config.all, requested);
            const states = new Map();
            const why = new Map();
            for (const id of ids) {
                const type = Number(id);
                if (!config.all.has(type)) {
                    states.set(id, null);
                    why.set(id, `the auto-add settings do not list switch ${type} (${SWITCHES[type].name}); nothing would be sent for it`);
                    continue;
                }
                const status = config.all.get(type);
                states.set(id, {
                    type, status, word: Object.hasOwn(STATE_WORDS, status) ? STATE_WORDS[status] : `status-${status}`, all: config.all, untouched,
                    gated: gate !== null && gate !== 1 ? `the platform's grayscale control answers scale_status ${gate}, not 1: the page shows and reads these settings only for 1, so this command does not write them` : null,
                });
            }
            return { states, why, notes: [], config, gate };
        },
        evaluate(state, target) {
            const info = SWITCHES[state.type];
            const blocked = [];
            if (state.gated) blocked.push(state.gated);
            if (state.word !== 'on' && state.word !== 'off') blocked.push(`switch ${state.type} reads status ${state.status}, a code this command does not know (0 is off, 1 is on)`);
            const effect = target.to === 'on' ? `once on, ${info.effect}, from then on` : `once off, no more creators are added by this rule; ${OFF_NOTE}`;
            return {
                current: state.word, desired: target.to, noChange: blocked.length === 0 && state.word === target.to, blocked, watched: { untouched: state.untouched },
                previewDetail: withBlocks(`switch ${state.type} (${info.name}, ${info.label}) is ${state.word}; ${effect}`, blocked),
            };
        },
        request: (accepted) => autoSaveRequest(accepted[0].state.all, new Map(accepted.map((a) => [a.state.type, STATUS_OF[a.target.to]]))),
        preSend({ first, again, accepted }) {
            const sending = new Set(accepted.map((a) => a.state.type));
            const was = first.config.all;
            const now = again.config.all;
            const drift = [];
            for (const type of [...new Set([...was.keys(), ...now.keys()])].sort((a, b) => a - b)) {
                if (sending.has(type) || was.get(type) === now.get(type)) continue;
                drift.push(`switch ${type}${Object.hasOwn(SWITCHES, type) ? ` (${SWITCHES[type].name})` : ''} read ${was.has(type) ? was.get(type) : 'absent'} at the start and reads ${now.has(type) ? now.get(type) : 'absent'} now`);
            }
            return drift.length
                ? { reason: `the settings changed after they were read (${drift.join('; ')}); the save carries every switch, so sending it would overwrite that. Nothing was sent; run the preview again.` }
                : null;
        },
        readValue: (state) => state.word,
        extra: () => ({ autoAddNote: OFF_NOTE }),
    }, opts, ctx);
}
