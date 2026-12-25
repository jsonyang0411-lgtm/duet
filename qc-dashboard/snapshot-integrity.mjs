// 实时展示可保留分区的上次读数，归档必须是本轮完整结果。老版本没有分区表。
function complete(meta) {
  if (meta?.complete !== true || meta.error) return false;
  if (!('sections' in meta)) return true;
  const sections = meta.sections;
  return !!sections && ['heat', 'boost', 'search', 'videos', 'heating'].every(key => sections[key]) &&
    Object.values(sections).every(s => !s?.error && s?.complete !== false &&
      ['ok', 'empty', 'unsupported', 'skipped'].includes(s?.status));
}

export function canArchive(snapshot) {
  if (!complete(snapshot?.meta)) return false;
  if (!('planSnapshots' in snapshot)) return true;
  const plans = snapshot.planSnapshots;
  return !!plans && typeof plans === 'object' && !Array.isArray(plans) &&
    (!snapshot.meta.planId || Object.hasOwn(plans, snapshot.meta.planId)) &&
    Object.entries(plans).every(([id, plan]) => id && complete(plan?.meta) &&
      plan.meta.planId === id && snapshot.meta.day && plan.meta.day === snapshot.meta.day);
}
