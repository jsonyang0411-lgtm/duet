import { writeTool } from './tools-crud.mjs';
import { readTool } from './tools-read.mjs';
import * as availability from './rule-availability.mjs';
import { ruleQuery } from './rule-queries.mjs';

export const toolsCommands = {
    'auto-rule-availability': availability,
    'auto-rule-targets': ruleQuery('targets', 'auto-rule-targets'),
    'auto-rule-records': ruleQuery('records', 'auto-rule-records'),
    'auto-rule-detail': readTool('rule', 'auto-rule-detail'),
    'auto-rule-create': writeTool('rule', 'create', 'auto-rule-create'),
    'auto-rule-update': writeTool('rule', 'update', 'auto-rule-update'),
    'auto-rule-switch': writeTool('rule', 'switch', 'auto-rule-switch'),
    'auto-rule-delete': writeTool('rule', 'delete', 'auto-rule-delete'),
    'audience-package-detail': readTool('audience', 'audience-package-detail'),
    'audience-package-ads': readTool('audience', 'audience-package-ads', { adsOnly: true }),
    'audience-package-create': writeTool('audience', 'create', 'audience-package-create'),
    'audience-package-update': writeTool('audience', 'update', 'audience-package-update'),
    'audience-package-delete': writeTool('audience', 'delete', 'audience-package-delete'),
};
