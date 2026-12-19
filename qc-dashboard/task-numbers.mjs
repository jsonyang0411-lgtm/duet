// 只读机器人当日索引。短号由机器人分配，不能用看板行号或素材尾号代替。
export function taskNumbers(read, now) {
  const runtime = read('limits.json')?.runtime;
  if (!runtime) return new Map();
  const hour = runtime.business_day_start_hour ?? 6;
  if (!Number.isInteger(hour) || hour < 0 || hour > 12) return new Map();
  const day = new Date(now.getTime() + (8 - hour) * 3600000).toISOString().slice(0, 10);
  const index = read(`sessions/${day}-index.json`);
  if (!Array.isArray(index?.retired) || !index.map) return new Map();
  const used = new Set(index.retired);
  const numbers = new Map();
  for (const [id, n] of Object.entries(index.map)) {
    if (!Number.isSafeInteger(n) || n <= 0 || used.has(n)) return new Map();
    used.add(n);
    numbers.set(id, n);
  }
  return numbers;
}
