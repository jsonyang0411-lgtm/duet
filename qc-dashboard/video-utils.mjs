import { canReadDaily } from './snapshot-integrity.mjs';

export function mergePreviousVideoRows(current, previous, complete) {
  const now = Array.isArray(current) ? current : [];
  if (complete) return now;
  const rowsById = new Map();
  for (const row of [...(Array.isArray(previous) ? previous : []), ...now]) {
    const key = row.materialId ? String(row.materialId) : Symbol();
    if (key) rowsById.set(key, row);
  }
  return [...rowsById.values()];
}

// 每天只读每个计划的最后一份累计值。顶层是选中计划的镜像，旧存档才使用它。
export function aggregateVideos(snapshots, { planId, awemeId } = {}) {
  const days = [];
  const plans = new Map();
  const main = new Map(), assist = new Map();
  const fields = ['cost', 'show', 'click', 'watch', 'ord', 'netOrd', 'gmv', 'netGmv'];
  const addRows = (target, items, meta) => {
    for (const item of items || []) {
      const key = item.materialId && meta.awemeId && meta.scene
        ? JSON.stringify([meta.awemeId, meta.scene, item.productId, item.refundWindow, item.materialId])
        : Symbol();
      const row = target.get(key) || {
        materialId: item.materialId || '', title: item.title, planIds: new Set(),
        awemeId: meta.awemeId, scene: meta.scene, productId: item.productId, refundWindow: item.refundWindow,
        count: 0, roi: item.roi, payRoi: item.payRoi, refundRate: item.refundRate,
      };
      if (meta.planId) row.planIds.add(meta.planId);
      // 旧乘方快照把看播记作 clk，不能拿它推导点击率。
      const values = target === assist ? { click: item.clk, ...item } : { watch: item.clk, ...item };
      for (const field of fields) {
        const previous = row.count ? row[field] : 0;
        row[field] = Number.isFinite(previous) && Number.isFinite(values[field])
          ? Math.round((previous + values[field]) * 100) / 100 : null;
      }
      row.count++;
      target.set(key, row);
    }
  };
  for (const snap of snapshots) {
    if (!canReadDaily(snap)) continue;
    days.push(snap.meta.day);
    const entries = snap.planSnapshots ? Object.entries(snap.planSnapshots) : [[snap.meta.videoPlanId || snap.meta.planId, snap]];
    for (const [id, part] of entries) {
      const meta = part.meta;
      if (id && !plans.has(id)) plans.set(id, { id, name: meta.planName, scene: meta.scene, bid: meta.bid,
        awemeId: meta.awemeId, anchorName: meta.anchorName });
      if ((planId && id !== planId) || (awemeId && awemeId !== meta.awemeId)) continue;
      addRows(main, part.videoMain, { ...meta, planId: id });
      addRows(assist, part.videoAssist, { ...meta, planId: id });
    }
  }
  const ratio = (n, d, scale = 1) => Number.isFinite(n) && d > 0 ? Math.round(n / d * scale * 100) / 100 : null;
  const finalize = rows => [...rows.values()].map(({ count, planIds, ...x }) => ({
    ...x, planIds: [...planIds], cpm: ratio(x.cost, x.show, 1000), cpa: ratio(x.cost, x.ord),
    ctr: ratio(x.click, x.show, 100), watchRate: ratio(x.watch, x.show, 100),
    payRoi: count === 1 && Number.isFinite(x.payRoi) ? x.payRoi : ratio(x.gmv, x.cost),
    roi: count === 1 && Number.isFinite(x.roi) ? x.roi : ratio(x.netGmv, x.cost),
    // 退款率没有可用的原始分母，不对多个比例取平均。
    refundRate: count === 1 ? x.refundRate ?? null : null,
  })).sort((a, b) => (b.cost ?? -1) - (a.cost ?? -1));
  return { days, plans: [...plans.values()], videoMain: finalize(main), videoAssist: finalize(assist) };
}
