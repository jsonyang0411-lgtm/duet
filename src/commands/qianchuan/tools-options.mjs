import { usageError } from '../../errors.mjs';
import { TRANSPORT_OPTIONS } from '../../transports.mjs';
import { ACCOUNT_OPTIONS } from './common.mjs';

export const common = { ...ACCOUNT_OPTIONS, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' } };
export const apiOptions = (kind) => kind === 'audience' ? { api: { type: 'string' } } : {};
export const apiHelp = (kind) => kind === 'audience' ? '  --api <variant>      upgraded (default) or legacy; select the native page API variant explicitly; no fallback\n' : '';
export function apiOf(opts, kind) {
    const api = opts.api ?? 'upgraded';
    if (kind === 'audience' && !['upgraded', 'legacy'].includes(api)) throw usageError('--api must be upgraded or legacy');
    return api;
}
export const evidence = { grade: 'B', nativeWriteCaptured: false, liveWriteVerified: false, source: 'docs/QIANCHUAN-TOOLS.md' };
export const toolEvidence = (kind, api = 'upgraded') => kind === 'audience' && api === 'upgraded'
    ? { ...evidence, grade: 'A+B', nativeWriteCaptured: true, liveWriteVerified: true,
        scope: '2026-09-30: standalone basic packages; create/update/delete and independent read-back; no linked-plan propagation or legacy API acceptance' }
    : evidence;
