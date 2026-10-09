// The commands of the 千川 tools domain that are NOT registered yet (round 4, qc-tools2). The main agent registers them from the handoff: import this map and spread
// it into SITE_COMMANDS.qianchuan next to `toolsCommands`, add each command to the per-command table of docs/REFERENCE.md (the README until 2026-10-10), MODULE-MAP section 9, the usage text and test/identity-guard.test.mjs MIN_ARGS.
import { bindableAds, districtsReverse, inactiveCrowds, nameCheck } from './tools2-audience-reads.mjs';
import { copyPackage } from './tools2-copy.mjs';
import { linkTool } from './tools2-links.mjs';

export const tools2Commands = {
    'audience-package-bind': linkTool('bind'),
    'audience-package-unbind': linkTool('unbind'),
    'audience-package-copy': copyPackage,
    'audience-package-bindable-ads': bindableAds,
    'audience-package-inactive-crowds': inactiveCrowds,
    'audience-districts-reverse': districtsReverse,
    'audience-package-name-check': nameCheck,
};
