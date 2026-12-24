// 按完整计划 ID 选择快照，达人汇总使用采集端核对后的整体口径。
function bidOf(plan) {
  if (plan.bid) return plan.bid;
  // 早期日归档只保存了平台模式名称，不能根据目标值或相邻计划推断。
  const mode = String(plan.mode || '').split(' · ').at(-1);
  return mode === 'NO_BID' ? 'nobid' : mode === 'CUSTOM' ? 'custom' : null;
}

export function modeName(plan) {
  const scene = plan.scene === 'overall' ? '乘方' : plan.scene ? '全域' : '';
  const raw = bidOf(plan);
  const bid = raw === 'nobid' ? '放量' : raw === 'custom' ? '控本' : '';
  return bid ? [scene, bid].filter(Boolean).join(' · ') : plan.mode || scene || '未知方式';
}

export function isRunning(plan) {
  if (typeof plan.isDelivering === 'boolean') return plan.isDelivering;
  const s = plan.status || {};
  if (s.switch === 'off' || s.switchName === '暂停') return false;
  return s.deliveryTypeName === 'DeliveryOk' || ['投放中', '调控中'].includes(s.delivery);
}

export function planGoal(plan) {
  return bidOf(plan) === 'nobid' ? null : plan.roi2Goal ?? null;
}

export function costControlGoal(view, plans = []) {
  const current = view.plan || view.snapshot.meta;
  if (!view.summary && bidOf(current) === 'custom') return planGoal(current);
  const aid = current.aweme?.id ?? view.snapshot.meta.awemeId;
  const candidates = (view.rows || plans).filter(p => bidOf(p) === 'custom' &&
    (view.summary || (aid && current.scene && p.scene === current.scene &&
      String(p.aweme?.id) === String(aid))));
  const active = candidates.filter(isRunning);
  const matches = active.length ? active : candidates;
  return matches.length === 1 ? planGoal(matches[0]) : null;
}

export function budgetProgress(plan) {
  return plan.budgetYuan > 0 && Number.isFinite(plan.cost) ? plan.cost / plan.budgetYuan * 100 : null;
}

export function liveOptions(data) {
  const plans = data.plans?.main || [];
  const options = [{ value: 'follow', label: '跟随采集计划' }];
  const anchors = new Set();
  for (const p of plans) {
    const aid = p.aweme?.id;
    const name = p.aweme?.name || aid || '';
    if (aid && data.daySummaries?.[aid] && !anchors.has(aid)) {
      options.push({ value: 'day:' + aid, label: name + ' · 当日汇总' });
      anchors.add(aid);
    }
    if (data.planSnapshots?.[p.id]) {
      options.push({ value: 'plan:' + p.id, label: [modeName(p), name, p.name, p.id].filter(Boolean).join(' · ') });
    }
  }
  return options;
}

export function selectLive(data, selection) {
  const plans = data.plans?.main || [];
  const [type, id] = selection.split(':');
  if (type === 'day') {
    const summary = data.daySummaries?.[id];
    if (summary) {
      const planIds = new Set(summary.planIds.map(String));
      const rows = plans.filter(p => String(p.aweme?.id) === id && planIds.has(String(p.id)));
      return { summary, rows, snapshot: data };
    }
  } else if (type === 'plan') {
    const plan = plans.find(p => String(p.id) === id);
    const snapshot = data.planSnapshots?.[id];
    if (plan && snapshot && String(snapshot.meta.planId) === id && snapshot.meta.day === data.meta.day
        && String(snapshot.meta.awemeId) === String(plan.aweme?.id)) {
      return { plan, snapshot };
    }
  }
  return { plan: plans.find(p => String(p.id) === String(data.meta.planId)), snapshot: data,
    unavailable: selection !== 'follow' };
}

export function reportOptions(plans) {
  const options = [{ value: '', label: '全部达人及计划' }];
  const anchors = new Set();
  for (const plan of plans) {
    const aid = plan.awemeId;
    const name = plan.anchorName || aid;
    if (aid && !anchors.has(aid)) {
      options.push({ value: 'awemeId:' + aid, label: name + ' · 全部计划' });
      anchors.add(aid);
    }
    if (plan.id) options.push({ value: 'planId:' + plan.id, label: [modeName(plan), name, plan.name, plan.id].filter(Boolean).join(' · ') });
  }
  return options;
}

export function reportQuery(scope, selected) {
  const query = new URLSearchParams({ scope });
  const [key, id] = selected.split(':');
  if (id && (key === 'planId' || key === 'awemeId')) query.set(key, id);
  return query.toString();
}

export function sectionNote(section) {
  if (!section) return '';
  const labels = { unsupported: '平台不支持', empty: '暂无数据', skipped: '本轮未采集', error: '接口异常' };
  const status = labels[section.status];
  if (!status) return '';
  const time = Date.parse(section.readAt);
  const stamp = section.status === 'error' && Number.isFinite(time)
    ? '上次数据 ' + new Date(time).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false }) : '';
  const detail = section.status === 'error' && section.message;
  const message = /查询异常，(显示上次完整数据|暂无可用数据)$/.test(detail)
    ? (stamp ? '' : '暂无可用数据') : detail;
  return [status, stamp, message].filter(Boolean).join(' · ');
}

// 只比较同一素材相邻的实测快照，首帧、缺数和平台回调不补消耗。
export function spendHistory(points) {
  return (points || []).map((point, i) => {
    const before = points[i - 1]?.cost;
    const delta = Number.isFinite(before) && Number.isFinite(point.cost) && point.cost >= before
      ? Math.round((point.cost - before) * 100) / 100 : null;
    return { time: point.time, cost: point.cost, delta };
  });
}

// 在窄屏和全天曲线上保留起点、当前点与均匀分布的中间刻度，所有小时仍有数据点。
export function hourLabels(count, width) {
  const labels = new Set();
  if (!count) return labels;
  const intervals = Math.min(count - 1, Math.max(1, Math.floor(width / 62)));
  labels.add(0);
  for (let i = 1; i <= intervals; i++) labels.add(Math.round(i * (count - 1) / intervals));
  return labels;
}
