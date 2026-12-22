// 只过滤旧版写入的六条原样示例，时间、内容、类型或字段数有任何差异都保留。
const examples = [
  { time: '15:37', type: 'create', text: '开播启动：大计划 ROI 21.07、6 条叠投、9 条铺底、3 条控本、搜索 3.6' },
  { time: '16:15', type: 'pause', text: '本波控本花至 157.51 元，暂停等待 16:30 波' },
  { time: '17:04', type: 'roi', text: '大计划 ROI 目标调整：21.07 → 18.96' },
  { time: '17:48', type: 'roi', text: '大计划 ROI 目标调整：18.96 → 18.01；新建 2 条 6h 放量画面' },
  { time: '18:20', type: 'roi', text: '大计划 ROI 目标调整：18.01 → 17.11' },
  { time: '21:31', type: 'end', text: '下播收尾：全部追投结束、搜索抢首屏已暂停' },
];

export function realOperations(logs) {
  if (!Array.isArray(logs)) return [];
  return logs.filter(item => item && !(Object.keys(item).length === 3 &&
    examples.some(e => e.type === item.type && e.time === item.time && e.text === item.text)));
}
