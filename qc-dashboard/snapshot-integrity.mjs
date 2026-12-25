// 实时展示可保留分区的上次读数，归档必须是本轮完整结果。老版本没有分区表。
function complete(meta) {
  if (meta?.complete !== true || meta.error) return false;
  if (!('sections' in meta)) return true;
  const sections = meta.sections;
  return !!sections && ['heat', 'boost', 'search', 'videos', 'heating'].every(key => sections[key]) &&
    Object.values(sections).every(s => !s?.error && s?.complete !== false &&
      ['ok', 'empty', 'unsupported', 'skipped'].includes(s?.status));
}

function validSnapshot(snapshot, accepts) {
  if (!accepts(snapshot)) return false;
  if (!('planSnapshots' in snapshot)) return true;
  const plans = snapshot.planSnapshots;
  return !!plans && typeof plans === 'object' && !Array.isArray(plans) &&
    (!snapshot.meta.planId || Object.hasOwn(plans, snapshot.meta.planId)) &&
    Object.entries(plans).every(([id, plan]) => id && accepts(plan) &&
      plan.meta.planId === id && snapshot.meta.day && plan.meta.day === snapshot.meta.day);
}

export function canArchive(snapshot) {
  return validSnapshot(snapshot, part => complete(part?.meta));
}

// 最早的日档没有完整性标记。仅整份均为旧格式时允许读取，不能放宽新归档的写入要求。
function legacy(meta) {
  return !!meta?.day && !meta.error && !('complete' in meta) && !('sections' in meta);
}

function validRows(rows) {
  return rows === undefined ||
    (Array.isArray(rows) && rows.every(row => row && typeof row === 'object' && !Array.isArray(row)));
}

export function canReadDaily(snapshot) {
  if (!snapshot?.meta?.day) return false;
  const checkMeta = legacy(snapshot.meta) ? legacy : complete;
  const plans = snapshot.planSnapshots;
  if (plans && !Object.keys(plans).length) return false;
  return validSnapshot(snapshot, part => checkMeta(part?.meta) &&
    validRows(part.videoMain) && validRows(part.videoAssist) &&
    ((part === snapshot && plans) || part.videoMain !== undefined || part.videoAssist !== undefined));
}
