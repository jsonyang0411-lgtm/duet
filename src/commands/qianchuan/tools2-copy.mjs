// `qianchuan audience-package-copy`: create a package as a copy of another one — the page's 复制 (定向包管理 › 复制). WRITE, default preview.
//
// The page has no copy request: 复制 opens the create form with the source package's definition read into it (async_Create.e50fa825.js @214000,
// initData: pageType copy, name = the source's name + "-1", desc and audience as stored) and the operator saves it, which is an ordinary create
// (POST createAudiencePackage { name, desc, audience } + marGoal 0, campaignType 1). This command does exactly that: it reads the source (complete list,
// detail, links), takes the stored audience through the page's own reader and converter (tools2-audience-form.mjs: the data2model chain, then `Ko`), and
// hands the result to the same create flow as `audience-package-create`, with the same read-back, the same duplicate-name guard and the same cleanup line.
//
// Fail closed: the converted audience is compared with the stored one (compareAudience). If they differ beyond the representations the comparison
// knows (the page's own conversion would drop or change something), the copy is REFUSED before anything is sent, with the differences listed; nothing is
// left out silently. A crowd the page's dictionary filter would drop is NOT dropped here (the filter needs the crowd dictionary). A package whose region list is
// reversed keeps its wire list and regionVer as stored (no reversal call).
// The linked plans of the source are NOT copied (the copy is created standalone, as the page's create form does).
//
// AVAILABILITY (the four levels, kept apart): (1) registered and previewable — yes; (2) the execution path is verified OFFLINE against a fake platform (the reader and the converter are the page's code: grade B);
// (3) real execution authorized — per batch only, never standing: the operator approved the second acceptance batch (acceptance run 2, tools/acceptance-qc-run2.mjs, 2026-10-01: objects the run made itself, all removed by
// it), and any other real run needs a new written agreement; (4) really executed — YES, once, in that batch (invocation 1 of the batch's eleven, in start order; identity NOT_CHECKED): `--source <a basic package the run had made> --name <a new name>`. The command's own
// checks passed, ONE write was sent, and the platform REFUSED it (outcome FAILED; nothing was created, so the copy's cleanup was never needed). The batch's plan had declared that refusal a possible, known outcome (it expected
// "duplicate of an existing package", the page's code 4037), but the platform's code and words were NOT saved (the runner kept no whole answers yet), so why it refused is not recorded. No copy has ever been created or read
// back on the real platform: the result's evidence stays grade B with liveWriteVerified false (the ordinary create request this command hands its spec to was verified live for basic packages on 2026-09-30).

import { usageError } from '../../errors.mjs';
import { WRITE_HELP } from '../../write-command.mjs';
import { WRITE_ACCOUNT_HELP, WRITE_TRANSPORT_HELP } from './plan-common.mjs';
import { writeTool } from './tools-crud.mjs';
import { audienceSpec, id as inputId, packageDesc, packageName } from './tools-spec.mjs';
import { toolState } from './tools-state.mjs';
import { apiHelp } from './tools-options.mjs';
import { audienceFromForm, compareAudience, formFromAudience } from './tools2-audience-form.mjs';

const help = `dy qianchuan audience-package-copy — create a package as a copy of another one (WRITE: a preview unless --execute)

  --source <id>        the package to copy (exact digit string)
  --name <text>        the copy's name (default: the source's name + "-1", as the page does; trimmed, at most 20 characters by the page's count, no emoji)
  --desc <text>        the copy's description (default: the source's; trimmed, at most 50 characters by the page's count, no emoji)
  --source-from <sha256>  optional: the source package's fingerprint as audience-package-detail or this command's preview printed it (copy.sourceFingerprint); the copy is
                       refused, nothing sent, when the source has changed since (its definition or its links), so that what is created is what was previewed
${apiHelp('audience')}${WRITE_ACCOUNT_HELP}${WRITE_HELP}${WRITE_TRANSPORT_HELP}  --no-open            do not open a background tab
  --out <file>         save the full result

Platform function: 定向包管理 › 复制. The page has no copy request: it opens the create form filled with the source and saves it as an ordinary create; so does this command
(POST createAudiencePackage { name, desc, audience } with marGoal 0, campaignType 1). The stored audience goes through the page's own reader and converter and is compared
with the source: a copy that would lose or change something is refused before anything is sent (the differences are listed), nothing is dropped silently. The copy is created
standalone (the source's linked plans are not copied). A same-name package on the account blocks it (the platform's own rule, code 4040, and this command's own check of the
complete list). The page has a code 4037 for targeting that equals an existing package's ("和已有定向包【…】重复"); the one real copy (2026-10-01: a basic package, under a name no package on the account had) was
refused by the platform, but its code and words were not saved, so whether it was this rule is not known and whether a plain copy is accepted at all has not been seen: the platform answers for itself and its words stay in the result.
Copying is refused, in the preview and again before the send, when the account already holds as many packages as its upperLimit (the page disables 复制 then; an upperLimit the answer does not give as a whole number blocks nothing, and the result says so).
Reads first (complete package list, detail, links); one POST only; the created package is found by its returned id in the complete list and compared with what was requested.
The copy is built from the source as it is read in THIS run: to create exactly what a preview showed, pass that preview's copy.sourceFingerprint as --source-from (a source that changed since is refused).
Undo: delete the copy (audience-package-delete --id <createdId>, printed as "cleanup"); the source is not touched. Not restorable (restorable false). HTTP writes are unsupported.
Availability: registered and previewable; execution path verified OFFLINE against a fake platform (page code, grade B for the converter; the create request itself was verified live for basic
packages on 2026-09-30). Run once for real, in the second acceptance batch (2026-10-01): a copy of a basic package that batch had made, under a new name, was sent (one write) and REFUSED by the platform
(FAILED; nothing was created) — an outcome that batch's plan had declared possible; the platform's code and words were not saved, so why is not recorded. No copy has been created or read back on the real
platform: the result's evidence is grade B and liveWriteVerified false whatever the copied audience holds. That approval covered that batch only: there is no standing authorization.
`;

export const copyPackage = writeTool('audience', 'create', 'audience-package-copy', {
    options: { source: { type: 'string' }, name: { type: 'string' }, desc: { type: 'string' }, 'source-from': { type: 'string' } },
    help,
    check(opts) {
        inputId(opts.source, '--source');
        if (opts.name !== undefined) packageName(opts.name, '--name');
        if (opts.desc !== undefined) packageDesc(opts.desc, '--desc');
        if (opts['source-from'] !== undefined && !/^[a-f0-9]{64}$/.test(opts['source-from'])) throw usageError('--source-from must be the SHA-256 fingerprint printed by audience-package-detail or a preview (copy.sourceFingerprint)');
    },
    async resolveSpec({ opts, t, account, api, list }) {
        const sourceId = inputId(opts.source, '--source');
        const source = await toolState(t, account, 'audience', sourceId, api, list);
        if (!source) throw usageError(`the source package ${sourceId} is not in the complete package list; nothing was sent`);
        // The approved source: a copy is built from the source as read now, so a source that changed since the preview would be copied as it is now. The pin refuses that.
        if (opts['source-from'] !== undefined && opts['source-from'] !== source.fingerprint) {
            throw usageError(`the approved source fingerprint no longer matches the source package ${sourceId} (its definition or its links changed since it was approved); nothing was sent — preview again and approve the new one`);
        }
        const stored = source.detail.audience;
        const form = formFromAudience(stored, { name: source.detail.name, desc: source.detail.desc });
        // A reversed region list stays as stored: the identity "reversal" sends the same list and regionVer again.
        const converted = await audienceFromForm(form, { reverseDistricts: async (codes) => codes, ownAwemeNumber: stored.ownAwemeNumber });
        const { name: _name, desc: _desc, ...audience } = converted;
        const comparison = compareAudience(stored, audience);
        if (!comparison.equal) {
            throw usageError('the page\'s own conversion would not reproduce the source package: '
                + `${comparison.differences.map((d) => d.field).join(', ')} differ; nothing was sent`, JSON.stringify(comparison.differences).slice(0, 600));
        }
        const name = opts.name ?? `${source.detail.name}-1`;
        try { packageName(name, '--name'); } catch (err) {
            throw usageError(`the copy's name "${name.slice(0, 40)}" is not one the page accepts (${String(err.message).replace(/^\[USAGE\] /, '')}); give --name`);
        }
        // The description the page would save: the source's own unless --desc is given; one the page refuses (an emoji, too long, not trimmed) is named, not sent.
        const desc = opts.desc ?? source.detail.desc;
        try { packageDesc(desc, '--desc'); } catch (err) {
            throw usageError(`the copy's description (${opts.desc === undefined ? 'the source\'s' : 'given'}) is not one the page accepts (${String(err.message).replace(/^\[USAGE\] /, '')}); give --desc`);
        }
        const spec = audienceSpec({ name, desc, audience });
        return { spec, info: { sourceId, sourceName: source.detail.name, sourceFingerprint: source.fingerprint, sourceFingerprintChecked: opts['source-from'] !== undefined, name, normalizations: comparison.normalizations,
            note: 'the audience was read and converted the way the page\'s copy does; the converted audience equals the stored one apart from the normalisations listed' } };
    },
});
