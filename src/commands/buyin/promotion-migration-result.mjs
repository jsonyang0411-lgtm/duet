// `buyin promotion-migration-result`: the state of the shop's strategy-migration task on the 推广管理 page (策略迁移) — its progress and the products that failed. Function BY-04.
// Read only: the migration itself (POST /pc/api/strategy/migration) is a one-off with no known way back and is NOT offered.
//
// Same request the page sends (captured 2026-09-28, 1 answer): GET /pc/api/strategy/migrationResult — no query at all.
//
// Answer contract (1 captured answer): { st, code, msg, data: { percent: <int>, error_product: [], result_info: <text>, has_migrate_task: <bool> }, total, extra }. Every key is required
// and typed as seen. `error_product` was an empty list, so its rows have never been seen: shown as SHAPES (names and value types, no value; --raw returns them). `result_info` is the
// platform's own sentence about the task, passed on as sent; `percent` a whole number 0 or more (the unit is the page's progress percent; unverified here).
// CITE smallShop_14614dd942.js @3377263 MigrationResult(t,n){let r=(0,X.Xl)(t),o=`${this.uriPrefix}/pc/api/strategy/migrationResult${r}`;return(0,i.Ro)(o,{method:X.UD,headers:X.A},n)}StrategyPromotionCreate(t,n){let r=`${this.uriPrefix}/pc/
// Not verified: a shop with a migration task, the rows of error_product, other shops, the HTTP form.

import { checkPlanRows, count, infoCommand, need, objectField, rowShape, rowsField } from './promotion-info-common.mjs';

const cmd = infoCommand({
    command: 'promotion-migration-result', path: '/pc/api/strategy/migrationResult', query: null, what: '策略迁移结果', title: "the state of the shop's strategy-migration task",
    doc: `Fields: percent (a whole number, the task's progress; unit unverified), hasMigrateTask, resultInfo (the platform's own sentence, as sent) and errorProducts — the products the task
failed for, never seen non-empty, so shown as shapes (--raw returns them). Reading it changes nothing: the migration itself is not offered by this tool.`,
    read(json, what) {
        const data = objectField(json, 'data', what);
        return {
            percent: count(data, 'percent', 'data.percent', what),
            hasMigrateTask: need(data, 'has_migrate_task', 'bool', 'data.has_migrate_task', what),
            resultInfo: need(data, 'result_info', 'text', 'data.result_info', what),
            errorProducts: checkPlanRows(rowsField(data, 'error_product', what), 'error_product', what).map(rowShape),
        };
    },
});
export const { options, help, run } = cmd;
