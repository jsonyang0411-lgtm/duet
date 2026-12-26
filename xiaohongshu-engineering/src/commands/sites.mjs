// `sites`: the site table. Local only.

import { SITES, SITE_IDS } from '../sites.mjs';

export const options = { out: { type: 'string' } };

export const help = `xhs sites — list the sites this tool covers (local, no browser)
`;

export async function run() {
    return {
        result: SITE_IDS.map((id) => {
            const s = SITES[id];
            return {
                id: s.id, label: s.label, module: s.module, origin: s.origin, home: s.home,
                homeVerified: s.homeVerified, needsLogin: s.needsLogin, apiBases: s.apiBases, extraOrigins: s.extraOrigins,
            };
        }),
    };
}
