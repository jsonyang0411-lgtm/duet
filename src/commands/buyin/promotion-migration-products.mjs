// `buyin promotion-migration-products`: the products the platform offers to migrate to the new strategy model on the 推广管理 page (策略迁移). Function BY-04. Read only: the migration
// itself (POST /pc/api/strategy/migration) is a one-off with no known way back and is NOT offered.
//
// Same request the page sends (captured 2026-09-28, 1 answer): GET /pc/api/strategy/migrationProducts?page=1&page_size=20 — page counted from 1, the page asked 20 rows.
//
// Answer contract (1 captured answer, EMPTY): { st, code, msg, data: { strategy_migration_products: [], total: <int> }, total: <int>, current: <int>, extra }. Every key is required and
// typed as seen; `total` inside data is a row count (more rows than it is SCHEMA_MISMATCH). No row was ever seen, so rows are shown as SHAPES (names and value types, two levels
// deep, no value; --raw returns them) and no whole number above 2^53 is accepted in one.
// CITE smallShop_14614dd942.js @3376970 StrategyMigrationProducts(t,n){let r=(0,X.Xl)(t),o=`${this.uriPrefix}/pc/api/strategy/migrationProducts${r}`;return(0,i.Ro)(o,{method:X.UD,headers:X.A},n)}StrategyMigration(t,n){let r=`${this.uriPrefix}/pc/api/strategy/migration`;return(0,i.Ro)(r,{method:"POST
// Not verified: what a migration product row holds, other shops, page sizes other than 20, the HTTP form.

import { checkCounted, checkPlanRows, count, infoListCommand, objectField, rowHash, rowShape, rowsField, totalField } from './promotion-info-common.mjs';

const cmd = infoListCommand({
    command: 'promotion-migration-products', path: '/pc/api/strategy/migrationProducts', pageSize: 20, what: '策略迁移商品', title: 'the products offered for strategy migration, rows as shapes unless --raw',
    doc: `Rows: the products the platform lists for migration, never seen non-empty, so shown as SHAPES (field names and value types, two levels deep, no value); --raw returns them as sent.
Reading it changes nothing: the migration itself is not offered by this tool.`,
    rowsAreShapes: true, rowKey: rowHash, project: rowShape,
    listOf(json, what, seen) {
        const data = objectField(json, 'data', what);
        const list = checkPlanRows(rowsField(data, 'strategy_migration_products', what), 'strategy_migration_products', what);
        const total = count(data, 'total', 'data.total', what);
        totalField(json, 'total', what);
        count(json, 'current', 'current', what);
        checkCounted(seen + list.length, total, what);
        return { list, total };
    },
});
export const { options, help, run } = cmd;
