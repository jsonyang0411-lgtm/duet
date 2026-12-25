import {
  budgetProgress, costControlGoal, hourLabels, isRunning, liveOptions, modeName, planGoal, reportOptions,
  reportQuery, sectionNote, selectLive, spendHistory,
} from './plan-view.mjs';

(() => {
  // 旧书签中的口令不再转发给任何接口。
  const locationUrl = new URL(location.href);
  if (locationUrl.searchParams.has('key')) {
    locationUrl.searchParams.delete('key');
    history.replaceState(null, '', locationUrl);
  }
  const apiUrl = path => '.' + path;

  let rootData = null;
  let liveData = null;
  let liveWarning = '';
  let liveDay = '';
  let reportRequest = 0;
  let reportReadAt = '';
  let materialSelection = '';
  let materialScope = '';
  const byId = id => document.getElementById(id);
  let stale = true;
  let expiryTimer;
  let liveRequest = 0;
  let currentScope = 'all';
  let currentFilter = '';

  // null = 平台不提供这一项，显示「-」而不是 0。
  const fmt = (n, d = 2) => n == null ? '-' : Number(n).toLocaleString('zh-CN', { minimumFractionDigits: d, maximumFractionDigits: d });
  const fmtInt = (n) => n == null ? '-' : Math.round(Number(n)).toLocaleString('zh-CN');
  const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
  const nullable = (v, suffix = '') => v === null || v === undefined || v === '' ? '-' : `${v}${suffix}`;

  // 1. 液态光学极光背景（低功耗平滑流动）
  function initAmbientCanvas() {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const canvas = document.getElementById('ambient-canvas');
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    let w = 0, h = 0;
    const resize = () => {
      w = canvas.width = window.innerWidth;
      h = canvas.height = window.innerHeight;
    };
    resize();
    window.addEventListener('resize', resize);

    const orbs = [
      { x: 0.18, y: 0.16, r: 0.42, color: 'rgba(56, 132, 255, 0.14)', vx: 0.00018, vy: 0.00012 },
      { x: 0.82, y: 0.22, r: 0.38, color: 'rgba(25, 230, 140, 0.09)', vx: -0.00014, vy: 0.00016 },
      { x: 0.52, y: 0.78, r: 0.46, color: 'rgba(77, 166, 255, 0.08)', vx: 0.00011, vy: -0.00013 },
    ];

    let t = 0;
    const draw = () => {
      t += 1;
      ctx.clearRect(0, 0, w, h);
      for (const o of orbs) {
        const cx = (o.x + Math.sin(t * o.vx * 8) * 0.08) * w;
        const cy = (o.y + Math.cos(t * o.vy * 8) * 0.06) * h;
        const rad = o.r * Math.max(w, h);
        const grad = ctx.createRadialGradient(cx, cy, 0, cx, cy, rad);
        grad.addColorStop(0, o.color);
        grad.addColorStop(1, 'rgba(5, 6, 8, 0)');
        ctx.fillStyle = grad;
        ctx.fillRect(0, 0, w, h);
      }
      requestAnimationFrame(draw);
    };
    requestAnimationFrame(draw);
  }

  // 2. 鼠标镜面高光追踪
  function initSpotlight() {
    document.addEventListener('pointermove', (e) => {
      for (const el of document.querySelectorAll('.spotlight')) {
        const rect = el.getBoundingClientRect();
        el.style.setProperty('--mx', `${e.clientX - rect.left}px`);
        el.style.setProperty('--my', `${e.clientY - rect.top}px`);
      }
    });
  }

  // 3. 渲染整点大计划占比 SVG 曲线
  function renderHourlyChart(points) {
    const wrap = document.getElementById('hourly-chart');
    points = (points || []).filter(p => Number.isFinite(p.ratio));
    if (!points.length) {
      wrap.innerHTML = '';
      return;
    }
    const W = 680, H = 220, padL = 44, padR = 24, padT = 22, padB = 34;
    const maxV = Math.max(36, ...points.map((p) => p.ratio + 4));
    const minV = Math.min(14, ...points.map((p) => p.ratio - 4));
    const xAt = (i) => padL + (i / Math.max(1, points.length - 1)) * (W - padL - padR);
    const yAt = (v) => padT + ((maxV - v) / (maxV - minV)) * (H - padT - padB);

    const pathD = points.map((p, i) => `${i === 0 ? 'M' : 'L'} ${xAt(i).toFixed(1)} ${yAt(p.ratio).toFixed(1)}`).join(' ');
    const areaD = `${pathD} L ${xAt(points.length - 1).toFixed(1)} ${(H - padB).toFixed(1)} L ${xAt(0).toFixed(1)} ${(H - padB).toFixed(1)} Z`;

    const ref25 = yAt(25.5).toFixed(1);
    const ref18 = yAt(18.4).toFixed(1);

    const labels = hourLabels(points.length, wrap.clientWidth);
    const dots = points
      .map((p, i) => {
        const cx = xAt(i).toFixed(1);
        const cy = yAt(p.ratio).toFixed(1);
        const point = `<circle cx="${cx}" cy="${cy}" r="4.5" fill="#4da6ff" stroke="#050608" stroke-width="2">
          <title>${esc(p.hour)} · ${p.ratio.toFixed(1)}%</title></circle>`;
        if (!labels.has(i)) return point;
        return point + `
          <text x="${cx}" y="${(Number(cy) - 10).toFixed(1)}" text-anchor="middle" fill="#f5f7fa" font-size="11.5" font-weight="600">${p.ratio.toFixed(1)}%</text>
          <text x="${cx}" y="${H - 10}" text-anchor="middle" fill="#8b95a7" font-size="11.5">${esc(p.hour)}</text>
        `;
      })
      .join('');

    wrap.innerHTML = `
      <svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="大计划整点占比走势">
        <defs>
          <linearGradient id="areaGrad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stop-color="#4da6ff" stop-opacity="0.34" />
            <stop offset="100%" stop-color="#4da6ff" stop-opacity="0.0" />
          </linearGradient>
          <linearGradient id="lineGrad" x1="0" y1="0" x2="1" y2="0">
            <stop offset="0%" stop-color="#4da6ff" />
            <stop offset="100%" stop-color="#19e68c" />
          </linearGradient>
        </defs>
        <line x1="${padL}" y1="${ref25}" x2="${W - padR}" y2="${ref25}" stroke="rgba(255,255,255,0.16)" stroke-dasharray="4 4" />
        <text x="${padL - 6}" y="${Number(ref25) + 4}" text-anchor="end" fill="#8b95a7" font-size="10.5">25.5%</text>
        <line x1="${padL}" y1="${ref18}" x2="${W - padR}" y2="${ref18}" stroke="rgba(255,59,92,0.32)" stroke-dasharray="4 4" />
        <text x="${padL - 6}" y="${Number(ref18) + 4}" text-anchor="end" fill="#ff3b5c" font-size="10.5">18.4%</text>
        <path d="${areaD}" fill="url(#areaGrad)" />
        <path d="${pathD}" fill="none" stroke="url(#lineGrad)" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" />
        ${dots}
      </svg>
    `;
  }

  function materialStatus(v) {
    return v.statusName === '3' && v.status?.code === '3' ? '已暂停/不可投' : v.statusName || '';
  }

  function titleCell(v) {
    const id = String(v.materialId || '');
    const badge = id ? `<b class="accent-blue">${esc(id.slice(-4))}</b> ` : '';
    return td(v.title, `<details class="video-title">
      <summary title="${esc(v.title)}">${badge}${esc(v.title || '未命名素材')}</summary>
    </details><span class="id-line">${esc(id)}${v.statusName ? ' · ' + esc(materialStatus(v)) : ''}</span>`);
  }
  const naturalCompare = (a, b) => String(a ?? '').localeCompare(String(b ?? ''), 'zh-CN', { numeric: true, sensitivity: 'base' });
  const tableSortState = new Map();
  const SORTABLE_COLUMNS = {
    'table-video-main': { ...Array(17).fill('number'), 0: 'text' },
    'table-chase': { 0: 'text', 1: 'text', 2: 'text', 3: 'number', 4: 'number', 5: 'number', 6: 'number', 7: 'number', 8: 'number', 9: 'number', 10: 'number', 11: 'text' },
    'table-live-heating': { 0: 'text', 1: 'text', 2: 'number', 3: 'number', 4: 'number', 5: 'number', 6: 'number', 7: 'number', 8: 'number', 9: 'number' },
    'table-main-plans': { ...Array(17).fill('number'), 0: 'text', 1: 'text', 2: 'text', 16: 'text' },
    'table-heating-plans': { 0: 'text', 1: 'text', 2: 'number', 3: 'number', 4: 'number', 5: 'number', 6: 'number', 7: 'number', 8: 'number', 9: 'time' },
    'table-report-main': { ...Array(15).fill('number'), 0: 'text' },
    'table-report-assist': { 0: 'text', 1: 'number', 2: 'number', 3: 'number', 4: 'number', 5: 'number', 6: 'number', 7: 'number' },
  };

  const CHASE_GROUP_ORDER = ['叠投', '放量·画面', '放量·素材未知', '铺底', '控本', '搜索', '一键起量'];

  function updateSortHeaders(table) {
    const state = tableSortState.get(table.id);
    for (const th of table.querySelectorAll('th.sortable')) {
      const active = state && Number(th.dataset.index) === state.index ? state.dir : '';
      th.dataset.direction = active;
      th.setAttribute('aria-sort', active === 'asc' ? 'ascending' : active === 'desc' ? 'descending' : 'none');
    }
  }

  function compareCells(a, b, index, type, dir) {
    if (dir === 'default') return Number(a.dataset.defaultIndex) - Number(b.dataset.defaultIndex);
    const av = a.cells[index]?.dataset.value ?? '';
    const bv = b.cells[index]?.dataset.value ?? '';
    if (type === 'text') return naturalCompare(av, bv) * (dir === 'asc' ? 1 : -1);
    const parse = (raw) => {
      if (raw === '' || raw === '-' || raw === null || raw === undefined) return null;
      if (type === 'time') {
        const value = Date.parse(String(raw).replace(' ', 'T'));
        return Number.isFinite(value) ? value : null;
      }
      const value = Number(raw);
      return Number.isFinite(value) ? value : null;
    };
    const an = parse(av), bn = parse(bv);
    if (an === null || bn === null) return an === null && bn === null ? 0 : an === null ? 1 : -1;
    return (an - bn) * (dir === 'asc' ? 1 : -1);
  }

  function applyTableSort(table) {
    if (!table) return;
    const state = tableSortState.get(table.id) || { index: -1, dir: 'default' };
    const type = SORTABLE_COLUMNS[table.id]?.[state.index] || 'text';
    const tbodies = [...table.tBodies];
    if (table.id === 'table-chase' && (state.index === 0 || state.index === 1 || table.dataset.groupSorted === 'true')) {
      table.dataset.groupSorted = state.dir === 'default' ? 'false' : 'true';
      const direction = state.dir === 'desc' ? -1 : 1;
      tbodies.sort((a, b) => {
        if (state.dir === 'default') return Number(a.dataset.groupIndex) - Number(b.dataset.groupIndex);
        const ar = CHASE_GROUP_ORDER.indexOf(a.dataset.category);
        const br = CHASE_GROUP_ORDER.indexOf(b.dataset.category);
        return ((ar < 0 ? 999 : ar) - (br < 0 ? 999 : br)) * direction
          || Number(a.dataset.groupIndex) - Number(b.dataset.groupIndex);
      });
      for (const tbody of tbodies) table.appendChild(tbody);
    }
    for (const tbody of tbodies) {
      const rows = [...tbody.rows].filter((row) => row.dataset.defaultIndex !== undefined);
      rows.sort((a, b) => compareCells(a, b, state.index, type, state.dir) || (Number(a.dataset.defaultIndex) - Number(b.dataset.defaultIndex)));
      const subtotal = [...tbody.rows].find((row) => row.classList.contains('row-subtotal'));
      for (const row of rows) tbody.insertBefore(row, subtotal || null);
    }
    updateSortHeaders(table);
  }

  function applySortById(id) {
    applyTableSort(document.getElementById(id));
  }

  function initSortableTables() {
    for (const [id, columns] of Object.entries(SORTABLE_COLUMNS)) {
      const table = document.getElementById(id);
      if (!table) continue;
      for (const [rawIndex, type] of Object.entries(columns)) {
        const index = Number(rawIndex);
        const th = table.tHead?.rows[0]?.cells[index];
        if (!th) continue;
        th.classList.add('sortable');
        th.dataset.index = String(index);
        th.tabIndex = 0;
        const activate = () => {
          const current = tableSortState.get(id);
          if (!current || current.index !== index) tableSortState.set(id, { index, dir: type === 'text' ? 'asc' : 'desc' });
          else if ((type === 'text' && current.dir === 'asc') || (type !== 'text' && current.dir === 'desc')) tableSortState.set(id, { index, dir: current.dir === 'asc' ? 'desc' : 'asc' });
          else tableSortState.delete(id);
          applyTableSort(table);
        };
        th.addEventListener('click', activate);
        th.addEventListener('keydown', (event) => {
          if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); activate(); }
        });
      }
    }
  }

  const td = (value, html, cls = '') => `<td class="${cls}" data-value="${esc(value)}">${html}</td>`;
  const sum = (list, key) => list.every(row => Number.isFinite(row[key]))
    ? list.reduce((total, row) => total + row[key], 0) : null;
  const ratio = (n, d, scale = 1) => n == null || d == null ? null : d > 0 ? n / d * scale : 0;
  const percent = n => n == null ? '-' : `${fmt(n)}%`;

  // 4. 渲染实时监控视图
  const money = n => n == null ? '-' : `¥${fmt(n)}`;
  const numberCell = (n, format = fmt) => td(n, format(n), 'num');
  const duration = p => p.bid === 'custom' || p.dailyDeliveryHours == null ? '-' : `${p.dailyDeliveryHours} 小时`;
  const labelValue = (key, value) => `<span>${key}<strong>${esc(value)}</strong></span>`;

  function setOptions(el, options, value) {
    const html = options.map(o => `<option value="${esc(o.value)}">${esc(o.label)}</option>`).join('');
    if (el.innerHTML !== html) el.innerHTML = html;
    el.value = value;
  }

  function planCell(p) {
    const name = esc([p.aweme?.name, p.name || p.id].filter(Boolean).join(' · '));
    const title = rootData.planSnapshots?.[p.id]
      ? `<button class="plan-link" data-plan="${esc(p.id)}">${name}</button>` : name;
    return td(p.name, `${title}<span class="id-line">${esc(p.id)}</span>`, 'plan-name');
  }

  function modeCell(p) {
    const mode = modeName(p);
    return td(mode, `<strong>${esc(mode)}</strong><span class="id-line ${isRunning(p) ? 'status-good' : ''}">${esc(planStatusText(p.status))}</span>`);
  }

  function renderHistory(container, timeline) {
    const points = (timeline || []).filter(p => Number.isFinite(p.totalCost) && Number.isFinite(Date.parse(p.ts)));
    if (!points.length) {
      container.textContent = '暂无累计消耗快照';
      return;
    }
    const first = Date.parse(points[0].ts);
    const span = Date.parse(points.at(-1).ts) - first;
    const ceiling = Math.max(1, ...points.map(p => p.totalCost));
    const x = p => 58 + (Date.parse(p.ts) - first) * 544 / (span || 1);
    const y = p => 135 - p.totalCost * 112 / ceiling;
    const line = points.map(p => `${x(p)},${y(p)}`).join(' ');
    const mid = Math.floor(points.length / 2);
    const labels = new Set([0, points.length - 1]);
    if (x(points[mid]) > 195 && x(points[mid]) < 465) labels.add(mid);
    container.innerHTML = `<svg viewBox="0 0 660 173" role="img" aria-label="累计消耗">
      <path d="M36 22H624 M36 78H624 M36 135H624" stroke="#ffffff1f" stroke-dasharray="4 4"/>
      <polyline points="${line}" fill="none" stroke="#4da6ff" stroke-width="2.5" />
      ${points.map((p, i) => `<circle cx="${x(p)}" cy="${y(p)}" r="${labels.has(i) ? 4 : 2}" fill="#4da6ff"><title>${esc(p.time)} · ${money(p.totalCost)}</title></circle>`).join('')}
      ${[...labels].map(i => {
        const p = points[i];
        return `<g text-anchor="middle" font-size="13"><text x="${x(p)}" y="${y(p) - 10}" fill="#f5f7fa">${money(p.totalCost)}</text>
          <text x="${x(p)}" y="159" fill="#8b95a7">${esc(p.time)}</text></g>`;
      }).join('')}
    </svg>`;
  }

  function renderDay({ summary, rows }) {
    const cells = p => numberCell(p.cost, money) + numberCell(p.ord, fmtInt) + numberCell(p.gmv, money)
      + numberCell(p.netGmv, money) + numberCell(p.payRoi) + numberCell(p.netRoi);
    byId('table-day').tBodies[0].innerHTML = rows.map(p => `<tr>${planCell(p)}${modeCell(p)}${cells(p)}</tr>`).join('')
      + `<tr class="row-subtotal"><td>当日合计</td><td>${rows.length} 条计划</td>${cells(summary)}</tr>`;
    renderHistory(byId('day-history'), summary.mainCostTimeline);
  }

  function renderScope(data, view, warning) {
    const { meta } = view.snapshot;
    const { summary, plan, rows } = view;
    const p = summary || plan || meta;
    const name = summary ? rows[0]?.aweme?.name : meta.anchorName;
    const active = (rows || data.plans?.main || []).filter(row => isRunning(row) && (summary || String(row.aweme?.id) === String(meta.awemeId)));
    const activeText = active.length ? '在投 ' + active.map(modeName).join('、') : '无在投计划';
    const title = [name, summary ? '当日汇总' : modeName(p), summary ? '' : planStatusText(plan?.status || { delivery: meta.deliveryStatus })].filter(Boolean).join(' · ');
    byId('scope-title').textContent = title;
    byId('meta-line').textContent = [meta.day, name, activeText].filter(Boolean).join(' · ');
    byId('scope-meta').textContent = [liveDay ? '历史快照' : '', meta.day, meta.updatedTime, activeText, summary ? '' : meta.planName, summary ? '' : meta.planId].filter(Boolean).join(' · ');
    const day = byId('day-btn');
    day.hidden = !summary && !data.daySummaries?.[meta.awemeId];
    day.textContent = summary ? '返回跟随' : '当日汇总';
    day.dataset.value = summary ? 'follow' : 'day:' + meta.awemeId;
    const progress = budgetProgress(p);
    const om = p.overallMarketing ?? (!summary && meta.overallMarketing);
    const noAssist = !summary && meta.sections?.heat?.status === 'unsupported';
    const metrics = [
      !noAssist && labelValue('消耗', money(p.cost ?? (summary ? null : view.snapshot.overviewRows?.[0]?.cost))),
      !summary && labelValue('日预算', money(p.budgetYuan)),
      !summary && labelValue('预算进度', percent(progress)),
      !summary && p.bid !== 'custom' && p.dailyDeliveryHours != null && labelValue('每日投放', duration(p)),
      summary && labelValue('支付订单', fmtInt(p.ord)),
      summary && labelValue('成交金额', money(p.gmv)),
      !noAssist && labelValue('支付 ROI', fmt(p.payRoi)),
      !noAssist && labelValue('净成交金额', money(p.netGmv ?? om?.settleAmountYuan)),
      !noAssist && labelValue('净 ROI', fmt(p.netRoi)),
      om && labelValue('综合营销 ROI', fmt(om.roi)),
      om && labelValue('综合营销消耗', money(om.costYuan)),
      om && labelValue('综合营销结算金额', money(om.settleAmountYuan)),
      labelValue('控成本目标 ROI', fmt(costControlGoal(view, data.plans?.main))),
    ];
    byId('scope-metrics').innerHTML = metrics.filter(Boolean).join('');
    const messages = [warning, view.unavailable && '所选快照不可用，已恢复跟随采集计划'];
    const sections = meta.sections || {};
    for (const [key, name] of Object.entries({ videos: '素材', hourly: '素材分时', heat: '追投', search: '搜索', boost: '一键起量', heating: '直播加热' })) {
      if (sections[key]?.status === 'error' && (!summary || key === 'heating')) messages.push(name + ' · ' + sectionNote(sections[key]));
    }
    byId('scope-warning').textContent = messages.filter(Boolean).join(' ｜ ');
    byId('scope-warning').hidden = !byId('scope-warning').textContent;
    byId('day-view').hidden = !summary;
    document.querySelectorAll('.single-plan').forEach(el => { el.hidden = Boolean(summary); });
  }

  function renderLive(data, warning = '') {
    const clock = byId('sync-time');
    clearTimeout(expiryTimer);
    if (!data) {
      byId('meta-line').textContent = '';
      clock.textContent = warning || '暂无完整数据';
      clock.classList.add('status-warn');
      return;
    }
    rootData = data;
    liveWarning = warning;
    const selector = byId('live-scope');
    const selected = selector.value || 'follow';
    const view = selectLive(data, selected);
    setOptions(selector, liveOptions(data), view.unavailable ? 'follow' : selected);
    liveData = view.snapshot;
    const { meta, overviewRows, mainPaceComparison, hourlyRatio, liveRoomCpm, opsLog } = liveData;
    const remaining = Date.parse(meta.expiresAt) - Date.now();
    const failure = Date.parse(data.meta.failedAt);
    const failedAt = Number.isFinite(failure) ? new Date(failure).toLocaleTimeString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false }) : '';
    const error = warning || [failedAt, data.meta.error || meta.error].filter(Boolean).join(' · ');
    const reason = error || (liveDay ? '历史快照' : data.meta.complete === false ? '数据不完整' : !(remaining > 0) ? '数据已过期' : '');
    const sectionError = Object.entries(meta.sections || {}).some(([key, s]) =>
      (!view.summary || key === 'heating') && s.status === 'error');
    stale = Boolean(reason);
    const stamp = [meta.day, meta.updatedTime].filter(Boolean).join(' ');
    byId('plans-note').textContent = [liveDay ? '历史快照' : '当前快照', stamp, error].filter(Boolean).join(' · ');
    clock.classList.toggle('status-warn', Boolean(error || !liveDay && (stale || sectionError)));
    clock.textContent = reason ? `${error ? '刷新失败' : reason} · ${stamp}` : `更新于 ${meta.updatedTime}`;
    if (!reason) expiryTimer = setTimeout(() => renderLive(data), remaining + 1);
    renderScope(data, view, error ? `${error} · 上次数据 ${stamp}` : '');
    renderPlanStatus(data.plans || { main: [], heating: [] });
    renderLiveHeating(data.plans?.heating || []);
    if (view.summary) {
      renderDay(view);
      return;
    }
    const noAssist = meta.sections?.heat?.status === 'unsupported';
    const total = overviewRows[0];
    const main = overviewRows[1];
    document.getElementById('kpi-gmv').textContent = money(total.gmv);
    document.getElementById('kpi-gmv-sub').textContent = `总消耗 ${money(total.cost)} · ${fmtInt(total.ord)} 单 · 净 ROI ${fmt(total.netRoi)}`;

    document.getElementById('kpi-main-roi').textContent = fmt(main.netRoi);
    document.getElementById('kpi-main-roi-sub').textContent = `大计划消耗 ${money(main.cost)} · ${fmtInt(main.ord)} 单 · GMV ${money(main.gmv)}`;

    document.getElementById('kpi-main-share').textContent = main.share == null ? '-' : `${fmt(main.share, 1)}%`;
    document.getElementById('kpi-main-share-sub').textContent = '参考 12-07 (25.5%) 与 12-08 (18.4%)';

    byId('kpi-total-card').hidden = !noAssist;
    byId('kpi-total-val').textContent = money(total.cost);
    byId('kpi-total-sub').textContent = '预算进度 ' + percent(budgetProgress(meta));

    // 放量和控本都按当前计划比较，缺少两段读数时不把累计值当作本段消耗。
    const p = mainPaceComparison;
    const ready = !stale && Number.isFinite(p?.currentSpend) && Number.isFinite(p.prevSpend)
      && p.currentWindow?.includes('–') && p.prevWindow?.includes('–');
    const drop = Boolean(ready && p.isDrop);
    const paceVal = byId('kpi-pace-val');
    const paceSub = byId('kpi-pace-sub');
    byId('kpi-pace-card').classList.toggle('pace-danger', drop);
    paceVal.classList.toggle('pace-danger-text', drop);
    paceSub.classList.toggle('pace-danger-text', drop);
    paceVal.classList.toggle('accent-green', Boolean(ready && !drop));
    if (ready) {
      const change = p.prevSpend > 0 && Number.isFinite(p.pct)
        ? ` (${p.pct > 0 ? '+' : ''}${p.pct}%)` : '';
      paceVal.textContent = money(p.currentSpend) + change;
      paceSub.textContent = `${drop ? '下降预警 · ' : ''}上段 ${p.prevWindow} ${money(p.prevSpend)} → 本段 ${p.currentWindow} ${money(p.currentSpend)}`;
    } else {
      paceVal.textContent = '-';
      paceSub.textContent = stale ? '' : '等待凑满 30 分钟样本';
    }

    byId('hourly-title').textContent = noAssist ? '计划累计消耗' : '大计划整点占比走势';
    byId('hourly-ref').hidden = noAssist;
    if (noAssist) {
      renderHistory(byId('hourly-chart'), liveData.mainCostTimeline);
      byId('kpi-main-roi').textContent = fmt(total.netRoi);
      byId('kpi-gmv-sub').textContent = '净成交金额 ' + money(meta.netGmv);
      byId('kpi-main-roi-sub').textContent = '支付 ROI ' + fmt(meta.payRoi);
      byId('kpi-share-label').textContent = '支付订单';
      byId('kpi-main-share').textContent = fmtInt(total.ord);
      byId('kpi-main-share-sub').textContent = total.ord > 0 ? '支付单成本 ' + money(ratio(total.cost, total.ord)) : '';
    } else {
      byId('kpi-share-label').textContent = '大计划自身消耗占比';
      renderHourlyChart(hourlyRatio);
    }

    // 画面千次 & 操作流水
    document.getElementById('cpm-summary').textContent = `画面整体千展 ${money(liveRoomCpm.overallCpm)} · 看播率 ${percent(liveRoomCpm.overallCtr)}`;
    document.getElementById('cpm-grid').innerHTML = `
      <div class="cpm-item">
        <div class="cpm-item-label">画面整体千展</div>
        <div class="cpm-item-val">${money(liveRoomCpm.overallCpm)}</div>
      </div>
      <div class="cpm-item">
        <div class="cpm-item-label">画面整体展现</div>
        <div class="cpm-item-val">${fmtInt(liveRoomCpm.overallShow)}</div>
      </div>
      <div class="cpm-item">
        <div class="cpm-item-label">画面看播率</div>
        <div class="cpm-item-val">${percent(liveRoomCpm.overallCtr)}</div>
      </div>
    `;
    document.getElementById('ops-list').innerHTML = (opsLog || [])
      .map((o) => `<li><span class="ops-time">${esc(o.time)}</span><span class="ops-text">${esc(o.text)}</span></li>`)
      .join('');

    // 表 1: ROI 总览
    document.querySelector('#table-overview tbody').innerHTML = (noAssist ? [total] : overviewRows)
      .map((r) => {
        const cls = r.highlight === 'total' ? 'row-total' : r.highlight === 'main' ? 'row-main' : r.highlight === 'sub' ? 'row-sub' : '';
        const pending = r.detailOrd != null || r.detailGmv != null || r.detailNetRoi != null;
        const note = pending ? '<span class="roi-detail">明细差额 · 待核对</span>' : '';
        const highRefund = !stale && meta.sections?.boost?.status !== 'error' && Number(r.refundRate) >= 35;
        const roiDetail = r.payRoi === undefined ? '' : `<span class="roi-detail ${highRefund ? 'danger' : ''}">支付 ROI ${fmt(r.payRoi)} · 1h 退款率 ${r.refundRate == null ? '-' : `${fmt(r.refundRate, 1)}%`}${highRefund ? ' · 退款率高 · 建议关' : ''}</span>`;
        return `
          <tr class="${cls}">
            <td>${esc(r.label)}${note}</td>
            <td class="num">${fmt(r.cost)}</td>
            <td class="num">
              <div class="share-bar-wrap">
                <div class="share-bar"><div class="share-fill" style="width:${Math.min(100, r.share)}%"></div></div>
                <span>${r.share == null ? '-' : fmt(r.share, 1) + '%'}</span>
              </div>
            </td>
            <td class="num">${fmtInt(r.ord ?? r.detailOrd)}</td>
            <td class="num">${fmt(r.gmv ?? r.detailGmv)}</td>
            <td class="num">${fmt(r.netRoi ?? r.detailNetRoi)}${roiDetail}</td>
          </tr>
        `;
      })
      .join('');

    renderMaterials();
    renderChaseTable();
  }

  function materialRow(v, { first, index, assist, room = false }) {
    const open = room ? ' class="row-main"' : index != null ? ` data-default-index="${index}"` : ' class="row-subtotal"';

    return `<tr${open}>${first}
      ${numberCell(v.cost)}${numberCell(v.share, percent)}${numberCell(v.show, fmtInt)}
      ${numberCell(v.click, fmtInt)}${numberCell(v.watch, fmtInt)}
      ${numberCell(v.ord, fmtInt)}${numberCell(v.netOrd, fmtInt)}
      ${numberCell(v.gmv)}${numberCell(v.netGmv)}${numberCell(v.payRoi)}${numberCell(v.roi)}
      ${numberCell(v.refundRate, percent)}${numberCell(v.cpm)}${numberCell(v.ctr, percent)}
      ${assist ? numberCell(v.assistCost) + numberCell(v.assistOrd, fmtInt) : '<td hidden></td><td hidden></td>'}
    </tr>`;
  }

  function renderMaterials() {
    const { meta, liveRoomCpm: room, videoMain = [], overviewRows } = liveData;
    const overall = meta.scene === 'overall';
    const assist = overall && meta.sections?.heat?.status !== 'unsupported';
    const videos = meta.sections?.videos;
    const scope = [meta.day, meta.awemeId, meta.planId, meta.roomId].join('/');
    if (materialScope !== scope) {
      materialSelection = '';
      materialScope = scope;
    }
    const table = byId('table-video-main');
    const headers = table.tHead.rows[0].cells;
    headers[1].textContent = overall ? '整体消耗' : '基础消耗';
    headers[14].textContent = overall ? '看播转化率' : '点击率';
    for (const i of [15, 16]) headers[i].hidden = !assist;
    if (!assist && [15, 16].includes(tableSortState.get(table.id)?.index)) tableSortState.delete(table.id);
    const total = overviewRows[0].cost;
    const list = videoMain.map(v => ({ share: ratio(v.cost, total, 100), watch: v.clk, ...v }));
    const amount = key => list.length ? sum(list, key) : null;
    const subtotal = Object.fromEntries(['cost', 'show', 'click', 'watch', 'ord', 'netOrd', 'gmv', 'netGmv', 'assistCost', 'assistOrd'].map(k => [k, amount(k)]));
    const { cost, show, gmv, netGmv } = subtotal;
    subtotal.share = ratio(cost, total, 100);
    subtotal.cpm = show > 0 ? ratio(cost, show, 1000) : null;
    subtotal.ctr = !overall && show > 0 ? ratio(amount('clk'), show, 100) : null;
    subtotal.payRoi = cost > 0 ? ratio(gmv, cost) : null;
    subtotal.roi = cost > 0 ? ratio(netGmv, cost) : null;
    const activeCount = list.filter(v => v.cost > 0).length;
    const missing = list.filter(v => v.cost == null).length;
    const note = sectionNote(videos);
    const noList = !list.length && ['error', 'unsupported', 'skipped'].includes(videos?.status);
    byId('material-note').textContent = [note, overall ? (assist ? '整体消耗含调控' : '整体消耗') : '仅主计划基础消耗',
      '占比按计划整体消耗计算'].filter(Boolean).join(' · ');
    byId('material-note').classList.toggle('status-warn', videos?.status === 'error');
    const roomValue = overall ? { share: ratio(room.overallCost, total, 100), ...room, cost: room.cost ?? room.overallCost, cpm: room.overallCpm }
      : { cost: overviewRows[2]?.cost, share: overviewRows[2]?.share };
    const split = (tag, v) => `<span>${tag} <strong>${money(v.cost)}</strong> <b>${percent(v.share)}</b></span>`;
    const choices = [{ ...roomValue, name: '直播间画面', key: 'room' },
      ...list.filter(v => v.materialId).map(v => ({ ...v, name: String(v.materialId).slice(-4), key: String(v.materialId) }))];
    byId('material-flow').innerHTML = `<div class="flow-legend">
      ${split('直播间画面', roomValue)}${split('短视频', subtotal)}
      <span>${noList ? '短视频数据不可用' : list.length + ' 条短视频 · ' + activeCount + ' 条有消耗'}${missing ? ' · ' + missing + ' 条消耗未知' : ''}</span>
    </div><div class="flow-grid">${choices.map(v => {
      const title = [v.title, v.materialId, materialStatus(v)].filter(Boolean).join(' · ') || v.name;
      const content = `<b>${esc(v.name)}</b><span>${money(v.cost)}</span><small>${percent(v.share)}</small>`;
      const share = Number.isFinite(v.share) ? Math.max(0, Math.min(v.share, 100)) : 0;
      const attrs = `class="flow-item${v.cost > 0 ? ' spent' : ''}" title="${esc(title)}" style="--share:${share}%"`;
      return v.timeline?.length || v.hourly?.length
        ? `<button ${attrs} data-material="${esc(v.key)}" aria-label="${esc(title)} 消耗快照" aria-pressed="${v.key === materialSelection}">${content}</button>`
        : `<span ${attrs}>${content}</span>`;
    }).join('')}</div>`;
    const selected = choices.find(v => v.key === materialSelection);
    const history = byId('material-history');
    history.hidden = !selected;
    if (selected) {
      const rows = spendHistory(selected.timeline);
      const hourly = selected.hourly || [];
      const heading = [selected.title || selected.name, selected.materialId].filter(Boolean).join(' · ');
      const hoursStatus = selected.key === 'room' ? null : meta.sections?.hourly;
      const missing = sectionNote(hoursStatus) || (!hourly.length && hoursStatus?.status === 'ok' ? '该素材暂无平台分时' : '');
      const hourNote = missing ? `<div class="panel-note ${hoursStatus?.status === 'error' ? 'status-warn' : ''}">平台分时 · ${esc(missing)}</div>` : '';
      const strip = (title, list, delta) => list.length ? `<div class="panel-note">${title}</div>
        <div class="history-strip">${list.map(r => `<span>${esc(r.time)}<b>${money(r.cost)}</b>${delta ? `<small>${r.delta == null ? '-' : '+' + fmt(r.delta)}</small>` : ''}</span>`).join('')}</div>` : '';
      history.innerHTML = `<strong>${esc(heading)}</strong>` + hourNote
        + strip(`平台分时 · ${esc(meta.day)} 北京时间 · 每小时消耗`, hourly, false)
        + strip('采集时点 · 累计消耗 / 较上次增加', rows, true);
      for (const el of history.querySelectorAll('.history-strip')) el.scrollLeft = el.scrollWidth;
    }
    const title = '<td>直播间画面</td>';
    const body = overall && [roomValue.cost, roomValue.show, roomValue.ord].some(Number.isFinite) ? materialRow(roomValue, { first: title, room: true, assist }) : '';
    const rows = list.map((v, index) => materialRow(v, { first: titleCell(v), index, assist })).join('');
    const empty = `<tr><td colspan="17">${esc(note || '暂无短视频素材')}</td></tr>`;
    table.tBodies[0].innerHTML = body + (rows || empty)
      + (list.length ? materialRow(subtotal, { first: '<td>短视频合计</td>', assist }) : '');
    applySortById(table.id);
    const tips = [];
    if (choices.some(v => v.hourly?.length || v.timeline?.length)) tips.push('点选素材查看分时消耗');
    const hourlyNote = sectionNote(meta.sections?.hourly);
    if (hourlyNote) tips.push('素材分时 · ' + hourlyNote);
    if (overall && !list.some(v => v.click != null)) tips.push('未提供独立点击量');
    tips.push('未获取到分素材实际进房年龄分布');
    byId('material-foot').textContent = tips.join(' · ');
  }

  // 5. 渲染表 3 追投明细
  function renderChaseTable() {
    if (!liveData) return;
    const mode = document.getElementById('chase-filter').value;
    const quick = document.getElementById('chase-order-filter').value;
    const { meta } = liveData;
    const chase = liveData.chase || {};
    const boosts = Array.isArray(chase.boost) ? chase.boost : [];
    const sections = [['heat', '追投'], ['search', '搜索'], ['boost', '一键起量']];
    const unsupported = sections.every(([key]) => meta.sections?.[key]?.status === 'unsupported');
    byId('chase-status').textContent = sections.map(([key, label]) => {
      const msg = sectionNote(meta.sections?.[key]);
      return msg ? label + ' · ' + msg : '';
    }).filter(Boolean).join(' ｜ ');
    byId('table-chase').closest('.table-scroll').hidden = unsupported;
    byId('chase-foot').hidden = unsupported;
    byId('chase-filter').closest('.inline-controls').hidden = unsupported;
    if (unsupported) return;
    const groupsHtml = [];
    const staleRow = row => stale || meta.sections?.[row.category === '一键起量' ? 'boost' : row.category === '搜索' ? 'search' : 'heat']?.status === 'error';
    const matchesQuick = (row) => quick === 'all'
      || (quick === 'positive' && Number(row.ord) > 0)
      || (quick === 'zero' && row.ord === 0)
      || (quick === 'warning' && !staleRow(row) && ['danger', 'warn'].includes(row.flagLevel));

    const taskDuration = t => t.name?.match(/(?:^|-)(\d+(?:\.\d+)?h)(?:-|$)/i)?.[1];
    const taskLabel = t => {
      const number = t.shortNo ? `#${t.shortNo} ` : '';
      const title = t.materialsComplete === false ? `素材未知 · 任务 ${t.id}`
        : t.videoTitles?.length ? t.videoTitles.join('、') : t.name;
      const price = t.bidYuan != null ? `出价${t.bidYuan}`
        : t.videoTitles?.length && t.category !== '控本' && t.budget != null
          ? [`预算${t.budget}`, taskDuration(t)].filter(Boolean).join(' / ') : '';
      return number + (price ? price + ' · ' : '') + title;
    };
    const priceCells = t => {
      const bid = t.bidYuan != null ? `¥${fmt(t.bidYuan)}`
        : t.roiGoal != null ? `目标 ROI ${esc(t.roiGoal)}`
        : ['控本', '搜索'].includes(t.category) ? '-' : '放量';
      const budget = t.budget == null ? '-' : `¥${fmt(t.budget)}${t.category === '控本' ? '/日' : ''}`;
      return td(t.bidYuan ?? '', bid, 'num') + td(t.budget, budget, 'num');
    };
    const pushGroup = (label, grp, isKongBen = false) => {
      if (!Array.isArray(grp?.running) || !Array.isArray(grp?.ended)) return;
      const list = (mode === 'all' ? [...grp.running, ...grp.ended] : grp.running)
        .filter(matchesQuick)
        .sort((a, b) => naturalCompare(a.videoTitles?.join('、') || a.name, b.videoTitles?.join('、') || b.name) || naturalCompare(a.name, b.name));
      if (!list.length) return;
      const rows = list.map((t, index) => {
        const title = taskLabel(t);
        const duration = taskDuration(t);
        const cfg = isKongBen ? t.status
          : [t.status, duration, `到期 ${t.endTime || '-'}`].filter(Boolean).join(' · ');
        const flagCls = t.flagLevel === 'danger' ? 'status-danger' : t.flagLevel === 'warn' ? 'status-warn' : t.flagLevel === 'good' ? 'status-good' : '';
        const roi = isKongBen ? t.nroi : t.roi;
        return `
          <tr data-default-index="${index}">
            ${td(t.category, esc(t.category))}
            ${td(title, `<span title="${esc(t.name)}">${esc(title)}</span>`, 'chase-title')}
            ${td(cfg, esc(cfg))}
            ${priceCells(t)}
            ${td(t.cost, fmt(t.cost), 'num')}
            ${td(t.show, fmtInt(t.show), 'num')}
            ${td(t.clk, fmtInt(t.clk), 'num')}
            ${td(t.ctr, percent(t.ctr), 'num')}
            ${td(t.ord, fmtInt(t.ord), 'num')}
            ${td(roi, fmt(roi), 'num')}
            ${staleRow(t) ? td('', '') : td(t.flag || '', esc(t.flag || ''), flagCls)}
          </tr>`;
      }).join('');
      const cost = sum(list, 'cost');
      const ord = sum(list, 'ord');
      const gmv = sum(list, isKongBen ? 'netGmv' : 'gmv');
      groupsHtml.push(`<tbody data-category="${label}" data-group-index="${groupsHtml.length}">${rows}
        <tr class="row-subtotal">
          <td>${label}小计</td>
          <td>显示 ${list.length} 条 / 在跑 ${grp.running.length} / 已结束 ${grp.ended.length}</td>
          <td></td><td></td><td></td>
          <td class="num">${fmt(cost)}</td><td></td><td></td><td></td>
          <td class="num">${fmtInt(ord)}</td>
          <td class="num">${fmt(ratio(gmv, cost))}</td>
          <td></td>
        </tr></tbody>`);
    };

    pushGroup('叠投', chase.dieTou);
    pushGroup('放量·画面', chase.liveHeat);
    if (chase.unknown) pushGroup('放量·素材未知', chase.unknown);
    pushGroup('铺底', chase.puDi);
    pushGroup('控本', chase.kongBen, true);
    if (boosts.length) pushGroup('一键起量', { running: boosts.filter(t => t.isRunning), ended: boosts.filter(t => !t.isRunning) });

    const searchRows = (chase.search || []).filter(matchesQuick).sort((a, b) => naturalCompare(a.name, b.name));
    if (searchRows.length) {
      groupsHtml.push(`<tbody data-category="搜索" data-group-index="${groupsHtml.length}">${searchRows.map((s, index) => `
        <tr data-default-index="${index}">
          ${td('搜索', '搜索')}
          ${td(s.name, esc(s.name))}
          ${td(s.status, esc(s.status))}
          ${priceCells(s)}
          ${td(s.cost, fmt(s.cost), 'num')}
          ${td(s.show, fmtInt(s.show), 'num')}
          ${td(s.clk, fmtInt(s.clk), 'num')}
          ${td(s.ctr, percent(s.ctr), 'num')}
          ${td(s.ord, fmtInt(s.ord), 'num')}
          ${td(s.roi, fmt(s.roi), 'num')}
          ${td('', '')}
        </tr>`).join('')}</tbody>`);
    }

    const table = document.getElementById('table-chase');
    table.querySelectorAll('tbody').forEach((tbody) => tbody.remove());
    table.insertAdjacentHTML('beforeend', groupsHtml.length ? groupsHtml.join('') : '<tbody><tr><td colspan="12">没有符合当前筛选条件的任务</td></tr></tbody>');
    applyTableSort(table);

    const volume = [chase.dieTou, chase.liveHeat, chase.puDi];
    if (chase.unknown) volume.push(chase.unknown);
    const hasBoost = Array.isArray(chase.boost) && !['unsupported', 'skipped', 'error'].includes(meta.sections?.boost?.status);
    const summary = list => {
      if (list.some(row => !row) || ['unsupported', 'skipped', 'error'].includes(meta.sections?.heat?.status)) return '追投数据不完整';
      const cost = sum(list, 'cost');
      return `消耗 ${money(cost)}，成交 ${fmtInt(sum(list, 'ord'))} 单，支付 ROI ${cost > 0 ? fmt(ratio(sum(list, 'gmv'), cost)) : '-'}`;
    };
    document.getElementById('chase-foot').textContent =
      `放量合计（含铺底）：${summary(volume)} ｜ ` +
      `追投合计（放量 + 控本${hasBoost ? ' + 一键起量' : '，不含一键起量'}）：${summary([...volume, chase.kongBen, ...(hasBoost ? boosts : [])])}`;
  }

  // 6. 渲染下播短视频单独报表（主计划 vs 追投）
  function fillVideoReportTable(selector, sumSelector, list) {
    const cost = sum(list, 'cost');
    const show = sum(list, 'show');
    const ord = sum(list, 'ord');
    const net = sum(list, 'netGmv');
    const main = selector === '#table-report-main';
    const extra = v => numberCell(v.click, fmtInt) + numberCell(v.watch, fmtInt) + numberCell(v.netOrd, fmtInt)
      + numberCell(v.gmv, money) + numberCell(v.netGmv, money) + numberCell(v.payRoi) + numberCell(v.refundRate, percent);
    const totals = Object.fromEntries(['click', 'watch', 'netOrd', 'gmv', 'netGmv'].map(k => [k, sum(list, k)]));
    totals.payRoi = cost > 0 ? ratio(totals.gmv, cost) : null;
    const cpm = show > 0 ? ratio(cost, show, 1000) : null;
    const ctr = show > 0 ? ratio(main ? totals.watch : totals.click, show, 100) : null;
    const cpa = ord > 0 ? ratio(cost, ord) : null;
    const roi = cost > 0 ? ratio(net, cost) : null;
    if (!list.length) {
      byId(sumSelector).textContent = '暂无数据';
      document.querySelector(`${selector} tbody`).innerHTML = '';
      return;
    }

    document.getElementById(sumSelector).textContent = `消耗 ${money(cost)} · ${fmtInt(ord)} 单 · 单均 ${money(cpa)} · 净 ROI ${fmt(roi)}`;
    document.querySelector(`${selector} tbody`).innerHTML =
      list
        .map((v, index) => `
          <tr data-default-index="${index}">
            ${titleCell(v)}
            ${td(v.cost, fmt(v.cost), 'num')}
            ${td(v.show, fmtInt(v.show), 'num')}
            ${td(v.cpm, fmt(v.cpm), 'num')}
            ${td(v.ord, fmtInt(v.ord), 'num')}
            ${td(v.ord > 0 ? v.cpa : null, v.ord > 0 ? fmt(v.cpa) : '-', 'num')}
            ${numberCell(main ? v.watchRate : v.ctr, percent)}
            ${td(v.roi, fmt(v.roi), `num ${v.roi >= 10 ? 'status-good' : ''}`)}
            ${main ? extra(v) : ''}
          </tr>`
        )
        .join('') +
      `<tr class="row-subtotal">
        <td>合计</td>
        <td class="num">${fmt(cost)}</td>
        <td class="num">${fmtInt(show)}</td>
        <td class="num">${fmt(cpm)}</td>
        <td class="num">${fmtInt(ord)}</td>
        <td class="num">${ord > 0 ? fmt(cpa) : '-'}</td>
        <td class="num">${percent(ctr)}</td>
        <td class="num">${fmt(roi)}</td>
        ${main ? extra(totals) : ''}
      </tr>`;
    applySortById(selector.slice(1));
  }

  function planStatusText(status = {}) {
    const state = status.delivery || status.deliveryTypeName;
    const toggle = status.switchName || (status.switch === 'on' ? '开启' : status.switch === 'off' ? '暂停' : '');
    return [state, !state?.includes(toggle) && toggle].filter(Boolean).join(' · ') || '-';
  }

  function metricNumber(cell) {
    if (cell?.known === false || cell?.estimated || cell?.valueStr?.trim?.() === '-') return null;
    const raw = cell && typeof cell === 'object' ? cell.value : cell;
    if (raw === null || raw === undefined || raw === '' || raw === '-') return null;
    const value = Number(String(raw).replace(/[¥,%\s]/g, ''));
    return Number.isFinite(value) ? value : null;
  }

  function heatingNumber(plan, key) {
    const direct = metricNumber(plan[key]);
    return direct === null ? metricNumber(plan.metrics?.[key]) : direct;
  }

  function normalizedHeating(heating) {
    return heating.map((plan) => ({
      ...plan,
      cost: heatingNumber(plan, 'cost'),
      show: heatingNumber(plan, 'show'),
      click: heatingNumber(plan, 'click'),
      ctr: heatingNumber(plan, 'ctr'),
      effectiveViewCount: heatingNumber(plan, 'effectiveViewCount'),
      effectiveViewCost: heatingNumber(plan, 'effectiveViewCost'),
    }));
  }

  function visibleHeating(plan) {
    const s = plan.status || {};
    return s.deliveryTypeName !== 'Delete' && !/删除/.test(s.delivery || '');
  }

  function heatingFilter(rows, selector) {
    const mode = document.getElementById(selector).value;
    return rows.filter((plan) => mode === 'all'
      || (mode === 'active' && isRunning(plan))
      || (mode === 'spent' && Number(plan.cost) > 0));
  }

  function weakHeating(p) {
    return !stale && rootData?.meta.sections?.heating?.status !== 'error' && p.weak && p.deliveryMinutes >= 30;
  }

  function renderPlanStatus(plans = { main: [], heating: [] }) {
    const selectedAnchor = rootData?.meta.awemeId;
    const priority = p => Number(Boolean(p.isSelected)) * 4 + Number(p.aweme?.id === selectedAnchor) * 2 + Number(isRunning(p));
    const main = [...(plans.main || [])].sort((a, b) => priority(b) - priority(a));
    const heating = normalizedHeating(plans.heating || []).filter(visibleHeating);
    document.getElementById('main-plan-count').textContent = main.length;
    document.getElementById('main-plan-active').textContent = main.filter((p) => isRunning(p)).length;
    document.getElementById('heating-plan-count').textContent = heating.length;
    document.getElementById('heating-plan-active').textContent = heating.filter((p) => isRunning(p)).length;

    byId('table-main-plans').tBodies[0].innerHTML = main.length ? main.map((p, index) => {
      const progress = budgetProgress(p);
      const om = p.overallMarketing;
      const goal = planGoal(p);
      const room = p.room?.statusName === 'Unknown' ? '未知' : p.room?.statusName || '-';
      return `<tr class="${p.isSelected ? 'row-main' : ''}" data-default-index="${index}">
        ${planCell(p)}${modeCell(p)}
        ${td(room, esc(room))}
        ${numberCell(p.budgetYuan, money)}
        ${td(p.dailyDeliveryHours, esc(duration(p)), 'num')}
        ${numberCell(p.cost, money)}
        ${numberCell(progress, percent)}
        ${numberCell(p.ord, fmtInt)}
        ${numberCell(p.gmv, money)}
        ${numberCell(p.netGmv, money)}
        ${numberCell(p.payRoi)}
        ${numberCell(p.netRoi)}
        ${td(goal, esc(nullable(goal)), 'num')}
        ${numberCell(om?.roi)}
        ${numberCell(om?.costYuan, money)}
        ${numberCell(om?.settleAmountYuan, money)}
        ${td(p.aweme?.uniqueId, esc(p.aweme?.uniqueId || '-'))}
      </tr>`;
    }).join('') : '<tr><td colspan="17">暂无大计划数据</td></tr>';

    const note = sectionNote(rootData?.meta.sections?.heating);
    byId('plans-heating-status').textContent = note;
    byId('heating-status').textContent = note;
    const rows = heatingFilter([...heating].sort((a, b) => naturalCompare(b.createTime, a.createTime)), 'heating-plan-filter');
    document.querySelector('#table-heating-plans tbody').innerHTML = rows.length ? rows.map((p, index) => `
      <tr class="${weakHeating(p) ? 'row-weak' : ''}" data-default-index="${index}">
        ${td(p.name, `${esc(p.name)}<span class="id-line">${esc(p.id)}</span>`, "plan-name")}
        ${td(`${p.mode?.label || '-'} · ${planStatusText(p.status)}`, `${esc(p.mode?.label || '-')} · ${esc(planStatusText(p.status))}`)}
        ${td(p.budgetYuan, p.budgetYuan === null || p.budgetYuan === undefined ? '-' : `¥${fmt(p.budgetYuan)}`, 'num')}
        ${td(p.bidYuan, p.bidYuan === null || p.bidYuan === undefined ? '-' : `¥${fmt(p.bidYuan)}`, 'num')}
        ${td(p.cost, p.cost === null ? '-' : fmt(p.cost), 'num')}
        ${td(p.show, p.show === null ? '-' : fmtInt(p.show), 'num')}
        ${td(p.click, p.click === null ? '-' : fmtInt(p.click), 'num')}
        ${td(p.effectiveViewCount, p.effectiveViewCount === null ? '-' : fmtInt(p.effectiveViewCount), 'num')}
        ${td(p.effectiveViewCost, p.effectiveViewCost === null ? '-' : fmt(p.effectiveViewCost), 'num')}
        ${td(p.createTime, esc(p.createTime || '-'))}
      </tr>`).join('') : '<tr><td colspan="10">没有符合当前筛选条件的直播加热计划</td></tr>';
    applySortById('table-main-plans');
    applySortById('table-heating-plans');
  }

  function renderLiveHeating(heating = []) {
    const all = normalizedHeating(heating);
    const rows = heatingFilter(all.filter(visibleHeating).sort((a, b) => naturalCompare(b.createTime, a.createTime)), 'live-heating-filter');
    document.querySelector('#table-live-heating tbody').innerHTML = rows.length ? rows.map((p, index) => {
      const status = `${p.mode?.label || '-'} · ${planStatusText(p.status)}`;
      return `<tr class="${weakHeating(p) ? 'row-weak' : ''}" data-default-index="${index}">
        ${td(p.name, `${esc(p.name)}<span class="id-line">${esc(p.id)}</span>`, "plan-name")}
        ${td(status, `${esc(status)}${weakHeating(p) ? `<span class="weak-badge">弱量 · 连续在投 ${p.deliveryMinutes} 分钟</span>` : ''}`)}
        ${td(p.budgetYuan, p.budgetYuan === null || p.budgetYuan === undefined ? '-' : `¥${fmt(p.budgetYuan)}`, 'num')}
        ${td(p.bidYuan, p.bidYuan === null || p.bidYuan === undefined ? '-' : `¥${fmt(p.bidYuan)}`, 'num')}
        ${td(p.cost, p.cost === null ? '-' : fmt(p.cost), 'num')}
        ${td(p.show, p.show === null ? '-' : fmtInt(p.show), 'num')}
        ${td(p.click, p.click === null ? '-' : fmtInt(p.click), 'num')}
        ${td(p.ctr, p.ctr === null ? '-' : `${fmt(p.ctr)}%`, 'num')}
        ${td(p.effectiveViewCount, p.effectiveViewCount === null ? '-' : fmtInt(p.effectiveViewCount), 'num')}
        ${td(p.effectiveViewCost, p.effectiveViewCost === null ? '-' : fmt(p.effectiveViewCost), 'num')}
      </tr>`;
    }).join('') : '<tr><td colspan="10">没有符合当前筛选条件的直播加热计划</td></tr>';

    if (!all.length) {
      byId('live-heating-foot').textContent = '';
      return;
    }
    const cost = sum(all, 'cost'), show = sum(all, 'show'), click = sum(all, 'click');
    const views = sum(all, 'effectiveViewCount');
    const ctr = ratio(click, show, 100);
    const viewCost = ratio(cost, views);
    document.querySelector('#table-live-heating tbody').insertAdjacentHTML('beforeend', `<tr class="row-subtotal">
      <td>今日小计</td><td>含已暂停、已删除</td><td></td><td></td>
      <td class="num">${fmt(cost)}</td><td class="num">${fmtInt(show)}</td><td class="num">${fmtInt(click)}</td>
      <td class="num">${percent(ctr)}</td><td class="num">${fmtInt(views)}</td><td class="num">${fmt(viewCost)}</td>
    </tr>`);
    document.getElementById('live-heating-foot').textContent =
      `今日小计：总消耗 ${money(cost)} · 总展示 ${fmtInt(show)} · 总点击 ${fmtInt(click)} · 综合 CTR ${percent(ctr)} · 总有效看播 ${fmtInt(views)} · 平均看播成本 ${money(viewCost)}`;
    applySortById('table-live-heating');
  }

  const authGate = document.getElementById('auth-gate');
  const authForm = document.getElementById('auth-form');
  const authInput = document.getElementById('auth-input');
  const authErr = document.getElementById('auth-err');

  function showAuthGate(msg = '') {
    if (!authGate) return;
    authGate.hidden = false;
    authErr.textContent = msg;
    authInput?.focus();
  }

  async function apiFetch(path) {
    const res = await fetch(apiUrl(path), { credentials: 'same-origin' });
    if (res.status === 401) {
      showAuthGate();
      return null;
    }
    return res.json();
  }

  async function loadVideoReport(scope, filter = '') {
    const request = ++reportRequest;
    const query = reportQuery(scope, filter);
    let data;
    try {
      data = await apiFetch('/api/videos?' + query);
    } catch {
      data = null;
    }
    if (request !== reportRequest) return;
    if (!data || data.error) {
      byId('video-scope').value = currentScope;
      byId('video-plan').value = currentFilter;
      byId('report-meta').textContent = reportReadAt ? '报表刷新失败 · 上次读取 ' + reportReadAt : '报表读取失败';
      byId('report-meta').classList.add('status-warn');
      return;
    }
    reportReadAt = new Date().toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false });
    byId('report-meta').classList.remove('status-warn');
    currentScope = scope;
    currentFilter = filter;
    setOptions(byId('video-plan'), reportOptions(data.plans || []), filter);
    byId('export-csv-btn').href = apiUrl('/api/videos.csv?' + query);
    byId('report-meta').textContent = `已统计 ${data.daysCount} 天 · 乘方按整体口径，含调控`;
    fillVideoReportTable('#table-report-main', 'report-main-sum', data.videoMain || []);
    fillVideoReportTable('#table-report-assist', 'report-assist-sum', data.videoAssist || []);
  }

  async function initDays() {
    const data = await apiFetch('/api/days');
    if (!data) return;
    const { days = [] } = data;
    const dates = days.map(d => ({ value: d, label: d }));
    setOptions(byId('live-day'), [{ value: '', label: '实时' }, ...dates], liveDay);
    const scope = days[0] || 'all';
    setOptions(byId('video-scope'), [
      { value: 'all', label: `全部场次 (${days.length} 天)` },
      { value: '7d', label: '近 7 天' }, ...dates,
    ], scope);
    await loadVideoReport(scope);
  }

  async function fetchLive() {
    const request = ++liveRequest;
    const day = byId('live-day').value;
    let data;
    try {
      data = await apiFetch('/api/live' + (day ? '?day=' + encodeURIComponent(day) : ''));
    } catch {
      data = null;
    }
    if (request !== liveRequest) return;
    if (!data || data.error || (day && data.meta?.day !== day)) {
      byId('live-day').value = liveDay;
      renderLive(rootData, rootData ? '刷新失败' : '暂无完整数据');
      return;
    }
    if (day !== liveDay && !data.planSnapshots) byId('live-scope').value = 'follow';
    liveDay = day;
    renderLive(data);
  }

  function selectScope(value) {
    if (!rootData) return;
    byId('live-scope').value = value;
    renderLive(rootData, liveWarning);
  }

  authForm?.addEventListener('submit', async (e) => {
    e.preventDefault();
    authErr.textContent = '';
    const password = authInput.value.trim();
    if (!password) return;
    const res = await fetch('./api/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify({ password }),
    });
    if (res.ok) {
      authGate.hidden = true;
      authInput.value = '';
      await Promise.all([fetchLive(), initDays()]);
    } else {
      authErr.textContent = res.status === 429 ? '尝试过多，请稍后重试' : '口令不正确，请重试';
    }
  });

  // 事件绑定
  document.querySelectorAll('.seg-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.seg-btn').forEach((b) => {
        b.classList.remove('active');
        b.setAttribute('aria-selected', 'false');
      });
      btn.classList.add('active');
      btn.setAttribute('aria-selected', 'true');
      const tab = btn.dataset.tab;
      document.querySelectorAll('.view').forEach((v) => v.classList.remove('active'));
      document.getElementById(`view-${tab}`).classList.add('active');
    });
  });

  byId('live-scope').addEventListener('change', e => selectScope(e.target.value));
  byId('day-btn').addEventListener('click', e => selectScope(e.target.dataset.value));
  byId('live-day').addEventListener('change', fetchLive);
  byId('material-flow').addEventListener('click', e => {
    const button = e.target.closest('[data-material]');
    if (!button) return;
    const id = button.dataset.material;
    materialSelection = materialSelection === id ? '' : id;
    renderMaterials();
  });
  document.addEventListener('click', e => {
    const plan = e.target.closest('.plan-link');
    if (!plan) return;
    selectScope('plan:' + plan.dataset.plan);
    document.querySelector('.seg-btn[data-tab="live"]').click();
    window.scrollTo(0, 0);
  });
  byId('video-plan').addEventListener('change', e => loadVideoReport(currentScope, e.target.value));
  document.getElementById('chase-filter').addEventListener('change', renderChaseTable);
  document.getElementById('chase-order-filter').addEventListener('change', renderChaseTable);
  document.getElementById('live-heating-filter').addEventListener('change', () => renderLiveHeating(rootData?.plans?.heating || []));
  document.getElementById('heating-plan-filter').addEventListener('change', () => renderPlanStatus(rootData?.plans || { main: [], heating: [] }));
  document.getElementById('video-scope').addEventListener('change', (e) => loadVideoReport(e.target.value));
  document.getElementById('refresh-btn').addEventListener('click', async () => {
    await Promise.all([fetchLive(), loadVideoReport(currentScope, currentFilter)]);
  });

  const requestedTab = locationUrl.searchParams.get('tab');
  if (['live', 'plans', 'videos'].includes(requestedTab)) {
    document.querySelector(`.seg-btn[data-tab="${requestedTab}"]`).click();
  }

  initAmbientCanvas();
  initSpotlight();
  initSortableTables();
  fetchLive();
  initDays();
  setInterval(() => { if (!liveDay) fetchLive(); }, 30000);
})();
