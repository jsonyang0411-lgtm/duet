(() => {
  const qs = new URLSearchParams(location.search);
  const authKey = qs.get('key') || '';
  const apiUrl = (path) => {
    path = '.' + path;
    if (!authKey) return path;
    return path + (path.includes('?') ? '&' : '?') + 'key=' + encodeURIComponent(authKey);
  };

  let liveData = null;
  let currentScope = 'all';

  // null = 平台不提供这一项，显示「-」而不是 0。
  const fmt = (n, d = 2) => n === null ? '-' : Number(n || 0).toLocaleString('zh-CN', { minimumFractionDigits: d, maximumFractionDigits: d });
  const fmtInt = (n) => n === null ? '-' : Math.round(Number(n || 0)).toLocaleString('zh-CN');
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
    if (!points || !points.length) {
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

    const dots = points
      .map((p, i) => {
        const cx = xAt(i).toFixed(1);
        const cy = yAt(p.ratio).toFixed(1);
        return `
          <circle cx="${cx}" cy="${cy}" r="4.5" fill="#4da6ff" stroke="#050608" stroke-width="2" />
          <text x="${cx}" y="${(Number(cy) - 10).toFixed(1)}" text-anchor="middle" fill="#f5f7fa" font-size="11.5" font-weight="600">${p.ratio.toFixed(1)}%</text>
          <text x="${cx}" y="${H - 10}" text-anchor="middle" fill="#8b95a7" font-size="11.5">${p.hour}</text>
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

  const titleCell = title => td(title, `<details class="video-title"><summary title="${esc(title)}">${esc(title)}</summary></details>`);
  const naturalCompare = (a, b) => String(a ?? '').localeCompare(String(b ?? ''), 'zh-CN', { numeric: true, sensitivity: 'base' });
  const tableSortState = new Map();
  const SORTABLE_COLUMNS = {
    'table-video-main': { 0: 'text', 1: 'number', 2: 'number', 3: 'number', 4: 'number', 5: 'number', 6: 'number', 7: 'number', 8: 'number' },
    'table-chase': { 0: 'text', 1: 'text', 2: 'text', 3: 'number', 4: 'number', 5: 'number', 6: 'number', 7: 'number', 8: 'number', 9: 'number', 10: 'number', 11: 'text' },
    'table-live-heating': { 0: 'text', 1: 'text', 2: 'number', 3: 'number', 4: 'number', 5: 'number', 6: 'number', 7: 'number', 8: 'number', 9: 'number' },
    'table-main-plans': { 0: 'text', 1: 'text', 2: 'text', 3: 'number', 4: 'number', 5: 'number', 6: 'number', 7: 'number', 8: 'text' },
    'table-heating-plans': { 0: 'text', 1: 'text', 2: 'number', 3: 'number', 4: 'number', 5: 'number', 6: 'number', 7: 'number', 8: 'number', 9: 'time' },
    'table-report-main': { 0: 'text', 1: 'number', 2: 'number', 3: 'number', 4: 'number', 5: 'number', 6: 'number', 7: 'number' },
    'table-report-assist': { 0: 'text', 1: 'number', 2: 'number', 3: 'number', 4: 'number', 5: 'number', 6: 'number', 7: 'number' },
  };

  const CHASE_GROUP_ORDER = ['叠投', '放量·画面', '铺底', '控本', '搜索', '一键起量'];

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
  const sum = (list, key) => list.reduce((total, row) => total + (Number(row[key]) || 0), 0);

  // 4. 渲染实时监控视图
  function renderLive(data) {
    if (!data || data.error) return;
    liveData = data;
    const { meta, overviewRows, mainPaceComparison, hourlyRatio, liveRoomCpm, videoMain, chase, opsLog } = data;

    document.getElementById('meta-line').textContent = `${meta.day} · ${meta.scene === 'overall' ? '乘方 · ' : ''}${meta.anchorName} · 目标 ROI ${meta.roi2Goal} · ${meta.deliveryStatus}`;
    document.getElementById('sync-time').textContent = `更新于 ${meta.updatedTime}`;

    const total = overviewRows[0];
    const main = overviewRows[1];

    document.getElementById('kpi-gmv').textContent = `¥${fmt(total.gmv)}`;
    document.getElementById('kpi-gmv-sub').textContent = `总消耗 ¥${fmt(total.cost)} · ${total.ord} 单 · 净 ROI ${fmt(total.netRoi)}`;

    document.getElementById('kpi-main-roi').textContent = fmt(main.netRoi);
    document.getElementById('kpi-main-roi-sub').textContent = `大计划消耗 ¥${fmt(main.cost)} · ${main.ord} 单 · GMV ¥${fmt(main.gmv)}`;

    document.getElementById('kpi-main-share').textContent = `${fmt(main.share, 1)}%`;
    document.getElementById('kpi-main-share-sub').textContent = `高于 12-07 (25.5%) 与 12-08 (18.4%)`;

    // 前后两个 15 分钟大计划消耗对比（下降红字标注）
    const paceCard = document.getElementById('kpi-pace-card');
    const paceVal = document.getElementById('kpi-pace-val');
    const paceSub = document.getElementById('kpi-pace-sub');
    const p = mainPaceComparison;
    if (p.isDrop) {
      paceCard.classList.add('pace-danger');
      paceVal.innerHTML = `<span class="pace-danger-text">¥${fmt(p.currentSpend)} (${p.pct}%)</span>`;
      paceSub.innerHTML = `<span class="pace-danger-text">下降预警：上段 ${p.prevWindow} ¥${fmt(p.prevSpend)} → 本段 ${p.currentWindow} ¥${fmt(p.currentSpend)}</span>`;
    } else {
      paceCard.classList.remove('pace-danger');
      paceVal.innerHTML = `<span class="accent-green">¥${fmt(p.currentSpend)} (+${p.pct}%)</span>`;
      paceSub.textContent = `上段 ${p.prevWindow} ¥${fmt(p.prevSpend)} → 本段 ${p.currentWindow} ¥${fmt(p.currentSpend)}`;
    }

    renderHourlyChart(hourlyRatio);

    // 画面千次 & 操作流水
    document.getElementById('cpm-summary').textContent = `画面整体千展 ¥${fmt(liveRoomCpm.overallCpm)} · 点击率 ${fmt(liveRoomCpm.overallCtr)}%`;
    document.getElementById('cpm-grid').innerHTML = `
      <div class="cpm-item">
        <div class="cpm-item-label">画面整体千展</div>
        <div class="cpm-item-val">¥${fmt(liveRoomCpm.overallCpm)}</div>
      </div>
      <div class="cpm-item">
        <div class="cpm-item-label">画面整体展现</div>
        <div class="cpm-item-val">${fmtInt(liveRoomCpm.overallShow)}</div>
      </div>
      <div class="cpm-item">
        <div class="cpm-item-label">画面点击率</div>
        <div class="cpm-item-val">${fmt(liveRoomCpm.overallCtr)}%</div>
      </div>
    `;
    document.getElementById('ops-list').innerHTML = (opsLog || [])
      .map((o) => `<li><span class="ops-time">${o.time}</span><span class="ops-text">${o.text}</span></li>`)
      .join('');

    // 表 1: ROI 总览
    document.querySelector('#table-overview tbody').innerHTML = overviewRows
      .map((r) => {
        const cls = r.highlight === 'total' ? 'row-total' : r.highlight === 'main' ? 'row-main' : r.highlight === 'sub' ? 'row-sub' : '';
        const roiDetail = r.payRoi === undefined ? '' : `<span class="roi-detail ${Number(r.refundRate) >= 35 ? 'danger' : ''}">支付 ROI ${fmt(r.payRoi)} · 1h 退款率 ${r.refundRate === null ? '-' : `${fmt(r.refundRate, 1)}%`}${Number(r.refundRate) >= 35 ? ' · 退款率高 · 建议关' : ''}</span>`;
        return `
          <tr class="${cls}">
            <td>${r.label}</td>
            <td class="num">${fmt(r.cost)}</td>
            <td class="num">
              <div class="share-bar-wrap">
                <div class="share-bar"><div class="share-fill" style="width:${Math.min(100, r.share)}%"></div></div>
                <span>${r.share == null ? '-' : fmt(r.share, 1) + '%'}</span>
              </div>
            </td>
            <td class="num">${fmtInt(r.ord)}</td>
            <td class="num">${fmt(r.gmv)}</td>
            <td class="num">${r.netRoi === null ? '-' : fmt(r.netRoi)}${roiDetail}</td>
          </tr>
        `;
      })
      .join('');

    // 表 2: 大计划素材明细（乘方的整体消耗已含调控）
    const overallScene = meta.scene === 'overall';
    const vmTable = document.getElementById('table-video-main');
    vmTable.closest('.panel')?.querySelector('.panel-note')?.replaceChildren(overallScene ? '乘方计划：整体消耗和成交单均含调控，按整体消耗倒序' : '仅大计划自己，不含追投；按消耗倒序');
    vmTable.querySelector('thead th:nth-child(2)')?.replaceChildren(overallScene ? '整体消耗' : '基础消耗');
    for (const i of [2, 7]) vmTable.tHead.rows[0].cells[i].hidden = !overallScene;
    if (!overallScene && [2, 7].includes(tableSortState.get(vmTable.id)?.index)) tableSortState.delete(vmTable.id);
    vmTable.querySelector('thead th:nth-child(6)')?.replaceChildren(overallScene ? '看播转化率' : '点击率');
    const vmCost = videoMain.reduce((s, x) => s + x.cost, 0);
    const assistTotal = key => videoMain.length && videoMain.every(x => Number.isFinite(x[key]))
      ? videoMain.reduce((sum, x) => sum + x[key], 0) : null;
    const vmShow = videoMain.reduce((s, x) => s + x.show, 0);
    const vmClk = videoMain.reduce((s, x) => s + x.clk, 0);
    const vmOrd = videoMain.reduce((s, x) => s + x.ord, 0);
    const vmNet = videoMain.reduce((s, x) => s + x.netGmv, 0);
    const vmNoShow = videoMain.length > 0 && videoMain.every((x) => x.show === null);
    document.querySelector('#table-video-main tbody').innerHTML =
      videoMain
        .map((v, index) => `
          <tr data-default-index="${index}">
            ${titleCell(v.title)}
            ${td(v.cost, fmt(v.cost), 'num')}
            ${overallScene ? td(v.assistCost, fmt(v.assistCost ?? null), 'num') : '<td hidden></td>'}
            ${td(v.show, fmtInt(v.show), 'num')}
            ${td(v.cpm, fmt(v.cpm), 'num')}
            ${td(v.ctr, v.ctr === null ? '-' : `${fmt(v.ctr)}%`, 'num')}
            ${td(v.ord, fmtInt(v.ord), 'num')}
            ${overallScene ? td(v.assistOrd, fmtInt(v.assistOrd ?? null), 'num') : '<td hidden></td>'}
            ${td(v.roi, fmt(v.roi), `num ${v.roi >= 10 ? 'status-good' : ''}`)}
          </tr>`
        )
        .join('') +
      `<tr class="row-subtotal">
        <td>合计</td>
        <td class="num">${fmt(vmCost)}</td>
        <td class="num" ${overallScene ? '' : 'hidden'}>${fmt(assistTotal('assistCost'))}</td>
        <td class="num">${vmNoShow ? '-' : fmtInt(vmShow)}</td>
        <td class="num">${vmNoShow ? '-' : vmShow > 0 ? fmt((vmCost / vmShow) * 1000) : '0.00'}</td>
        <td class="num">${vmNoShow ? '-' : `${vmShow > 0 ? fmt((vmClk / vmShow) * 100) : '0.00'}%`}</td>
        <td class="num">${vmNoShow ? '-' : fmtInt(vmOrd)}</td>
        <td class="num" ${overallScene ? '' : 'hidden'}>${fmtInt(assistTotal('assistOrd'))}</td>
        <td class="num">${vmCost > 0 ? fmt(vmNet / vmCost) : '0.00'}</td>
      </tr>`;
    applySortById('table-video-main');

    renderChaseTable();
    renderPlanStatus(data.plans || { main: [], heating: [] });
    renderLiveHeating(data.plans?.heating || []);
  }

  // 5. 渲染表 3 追投明细
  function renderChaseTable() {
    if (!liveData) return;
    const mode = document.getElementById('chase-filter').value;
    const quick = document.getElementById('chase-order-filter').value;
    const { chase } = liveData;
    const groupsHtml = [];
    const matchesQuick = (row) => quick === 'all'
      || (quick === 'positive' && Number(row.ord) > 0)
      || (quick === 'zero' && Number(row.ord) === 0)
      || (quick === 'warning' && ['danger', 'warn'].includes(row.flagLevel));

    const taskDuration = t => t.name?.match(/(?:^|-)(\d+(?:\.\d+)?h)(?:-|$)/i)?.[1];
    const taskLabel = t => {
      const number = t.shortNo ? `#${t.shortNo} ` : '';
      const title = t.videoTitles?.length ? t.videoTitles.join('、') : t.name;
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
            ${td(t.ctr, `${fmt(t.ctr)}%`, 'num')}
            ${td(t.ord, fmtInt(t.ord), 'num')}
            ${td(roi, fmt(roi), 'num')}
            ${td(t.flag || '', esc(t.flag || ''), flagCls)}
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
          <td class="num">${cost > 0 ? fmt(gmv / cost) : '0.00'}</td>
          <td></td>
        </tr></tbody>`);
    };

    pushGroup('叠投', chase.dieTou);
    pushGroup('放量·画面', chase.liveHeat);
    pushGroup('铺底', chase.puDi);
    pushGroup('控本', chase.kongBen, true);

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
          ${td(s.ctr, `${fmt(s.ctr)}%`, 'num')}
          ${td(s.ord, fmtInt(s.ord), 'num')}
          ${td(s.roi, fmt(s.roi), 'num')}
          ${td('', '')}
        </tr>`).join('')}</tbody>`);
    }

    const table = document.getElementById('table-chase');
    table.querySelectorAll('tbody').forEach((tbody) => tbody.remove());
    table.insertAdjacentHTML('beforeend', groupsHtml.length ? groupsHtml.join('') : '<tbody><tr><td colspan="12">没有符合当前筛选条件的任务</td></tr></tbody>');
    applyTableSort(table);

    const flCost = chase.dieTou.cost + chase.liveHeat.cost + chase.puDi.cost;
    const flOrd = chase.dieTou.ord + chase.liveHeat.ord + chase.puDi.ord;
    const flGmv = chase.dieTou.gmv + chase.liveHeat.gmv + chase.puDi.gmv;
    const boostCost = sum(chase.boost || [], 'cost');
    const boostOrd = sum(chase.boost || [], 'ord');
    const boostGmv = sum(chase.boost || [], 'gmv');
    const ztCost = flCost + chase.kongBen.cost + boostCost;
    const ztOrd = flOrd + chase.kongBen.ord + boostOrd;
    const ztGmv = flGmv + chase.kongBen.gmv + boostGmv;
    document.getElementById('chase-foot').textContent =
      `放量合计（叠投 + 放量画面 + 铺底）：消耗 ¥${fmt(flCost)}，成交 ${flOrd} 单，平均 ROI ${flCost > 0 ? fmt(flGmv / flCost) : '0.00'} ｜ ` +
      `追投合计（放量 + 控本 + 一键起量）：消耗 ¥${fmt(ztCost)}，成交 ${ztOrd} 单，平均 ROI ${ztCost > 0 ? fmt(ztGmv / ztCost) : '0.00'}`;
  }

  // 6. 渲染下播短视频单独报表（主计划 vs 追投）
  function fillVideoReportTable(selector, sumSelector, list) {
    const cost = list.reduce((s, x) => s + x.cost, 0);
    const show = list.reduce((s, x) => s + x.show, 0);
    const clk = list.reduce((s, x) => s + x.clk, 0);
    const ord = list.reduce((s, x) => s + x.ord, 0);
    const net = list.reduce((s, x) => s + x.netGmv, 0);
    const cpm = show > 0 ? (cost / show) * 1000 : 0;
    const ctr = show > 0 ? (clk / show) * 100 : 0;
    const cpa = ord > 0 ? cost / ord : 0;
    const roi = cost > 0 ? net / cost : 0;

    document.getElementById(sumSelector).textContent = `消耗 ¥${fmt(cost)} · ${ord} 单 · 单均 ¥${fmt(cpa)} · 净 ROI ${fmt(roi)}`;
    document.querySelector(`${selector} tbody`).innerHTML =
      list
        .map((v, index) => `
          <tr data-default-index="${index}">
            ${titleCell(v.title)}
            ${td(v.cost, fmt(v.cost), 'num')}
            ${td(v.show, fmtInt(v.show), 'num')}
            ${td(v.cpm, fmt(v.cpm), 'num')}
            ${td(v.ord, fmtInt(v.ord), 'num')}
            ${td(v.ord > 0 ? v.cpa : null, v.ord > 0 ? fmt(v.cpa) : '-', 'num')}
            ${td(v.ctr, v.ctr === null ? '-' : `${fmt(v.ctr)}%`, 'num')}
            ${td(v.roi, fmt(v.roi), `num ${v.roi >= 10 ? 'status-good' : ''}`)}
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
        <td class="num">${fmt(ctr)}%</td>
        <td class="num">${fmt(roi)}</td>
      </tr>`;
    applySortById(selector.slice(1));
  }

  function planStatusText(status = {}) {
    return [status.delivery || status.deliveryTypeName, status.switchName || (status.switch === 'on' ? '开启' : status.switch === 'off' ? '暂停' : '')]
      .filter(Boolean).join(' · ') || '-';
  }

  function isDelivering(status = {}) {
    const text = `${status.deliveryTypeName || ''} ${status.delivery || ''}`;
    return text.includes('DeliveryOk') || text.includes('投放中') || text.includes('调控中');
  }

  function metricNumber(cell) {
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
    return s.switch !== 'off' && s.switchName !== '暂停'
      && !['Delete', 'Disable', 'SystemDisable'].includes(s.deliveryTypeName)
      && !/暂停|删除/.test(s.delivery || '');
  }

  function heatingFilter(rows, selector) {
    const mode = document.getElementById(selector).value;
    return rows.filter((plan) => mode === 'all'
      || (mode === 'active' && isDelivering(plan.status))
      || (mode === 'spent' && Number(plan.cost) > 0));
  }

  function renderPlanStatus(plans = { main: [], heating: [] }) {
    const main = plans.main || [];
    const heating = normalizedHeating(plans.heating || []).filter(visibleHeating);
    document.getElementById('main-plan-count').textContent = main.length;
    document.getElementById('main-plan-active').textContent = main.filter((p) => isDelivering(p.status)).length;
    document.getElementById('heating-plan-count').textContent = heating.length;
    document.getElementById('heating-plan-active').textContent = heating.filter((p) => isDelivering(p.status)).length;

    document.querySelector('#table-main-plans tbody').innerHTML = main.length ? main.map((p, index) => `
      <tr class="${p.isSelected ? 'row-main' : ''}" data-default-index="${index}">
        ${td(p.name, esc(p.name), '')}
        ${td(`${p.mode || '-'} · ${planStatusText(p.status)}`, `${esc(p.mode || '-')} · ${esc(planStatusText(p.status))}`)}
        ${td(p.room?.statusName || '-', esc(p.room?.statusName || '-'))}
        ${td(p.budgetYuan, p.budgetYuan === null || p.budgetYuan === undefined ? '-' : `¥${fmt(p.budgetYuan)}`, 'num')}
        ${td(p.roi2Goal, nullable(p.roi2Goal), 'num')}
        ${td(p.cost, `¥${fmt(p.cost)}`, 'num')}
        ${td(p.ord, fmtInt(p.ord), 'num')}
        ${td(p.netRoi, fmt(p.netRoi), 'num')}
        ${td(p.aweme?.name || '-', esc(p.aweme?.name || '-'))}
      </tr>`).join('') : '<tr><td colspan="9">暂无大计划数据</td></tr>';

    const rows = heatingFilter([...heating].sort((a, b) => naturalCompare(a.name, b.name)), 'heating-plan-filter');
    document.querySelector('#table-heating-plans tbody').innerHTML = rows.length ? rows.map((p, index) => `
      <tr class="${p.weak && p.deliveryMinutes >= 30 ? 'row-weak' : ''}" data-default-index="${index}">
        ${td(p.name, esc(p.name))}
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
    const rows = heatingFilter(all.filter(visibleHeating).sort((a, b) => naturalCompare(a.name, b.name)), 'live-heating-filter');
    document.querySelector('#table-live-heating tbody').innerHTML = rows.length ? rows.map((p, index) => {
      const status = `${p.mode?.label || '-'} · ${planStatusText(p.status)}`;
      return `<tr class="${p.weak && p.deliveryMinutes >= 30 ? 'row-weak' : ''}" data-default-index="${index}">
        ${td(p.name, esc(p.name))}
        ${td(status, `${esc(status)}${p.weak && p.deliveryMinutes >= 30 ? `<span class="weak-badge">弱量 · 连续在投 ${p.deliveryMinutes} 分钟</span>` : ''}`)}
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

    const cost = sum(all, 'cost'), show = sum(all, 'show'), click = sum(all, 'click');
    const views = sum(all, 'effectiveViewCount');
    const ctr = show > 0 ? (click / show) * 100 : 0;
    const viewCost = views > 0 ? cost / views : 0;
    document.querySelector('#table-live-heating tbody').insertAdjacentHTML('beforeend', `<tr class="row-subtotal">
      <td>今日小计</td><td>含已暂停、已删除</td><td></td><td></td>
      <td class="num">${fmt(cost)}</td><td class="num">${fmtInt(show)}</td><td class="num">${fmtInt(click)}</td>
      <td class="num">${fmt(ctr)}%</td><td class="num">${fmtInt(views)}</td><td class="num">${fmt(viewCost)}</td>
    </tr>`);
    document.getElementById('live-heating-foot').textContent =
      `今日小计：总消耗 ¥${fmt(cost)} · 总展示 ${fmtInt(show)} · 总点击 ${fmtInt(click)} · 综合 CTR ${fmt(ctr)}% · 总有效看播 ${fmtInt(views)} · 平均看播成本 ¥${fmt(viewCost)}`;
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

  async function loadVideoReport(scope) {
    currentScope = scope;
    document.getElementById('export-csv-btn').href = apiUrl(`/api/videos.csv?scope=${encodeURIComponent(scope)}`);
    const data = await apiFetch(`/api/videos?scope=${encodeURIComponent(scope)}`);
    if (!data) return;
    document.getElementById('report-meta').textContent = `已统计 ${data.daysCount} 个场次（${(data.days || []).join('、')}）· 主计划与追投分开`;
    fillVideoReportTable('#table-report-main', 'report-main-sum', data.videoMain || []);
    fillVideoReportTable('#table-report-assist', 'report-assist-sum', data.videoAssist || []);
  }

  async function initDays() {
    const data = await apiFetch('/api/days');
    if (!data) return;
    const { days = [] } = data;
    const sel = document.getElementById('video-scope');
    sel.innerHTML = [
      `<option value="all">跨天累计：全部场次 (${days.length} 场)</option>`,
      `<option value="7d">跨天累计：近 7 天</option>`,
      ...days.map((d) => `<option value="${d}">单日场次：${d}</option>`),
    ].join('');
    sel.value = days[0] || 'all';
    await loadVideoReport(sel.value);
  }

  async function fetchLive() {
    const data = await apiFetch('/api/live');
    if (!data) return;
    renderLive(data);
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
      authErr.textContent = '口令不正确，请重试';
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

  document.getElementById('chase-filter').addEventListener('change', renderChaseTable);
  document.getElementById('chase-order-filter').addEventListener('change', renderChaseTable);
  document.getElementById('live-heating-filter').addEventListener('change', () => renderLiveHeating(liveData?.plans?.heating || []));
  document.getElementById('heating-plan-filter').addEventListener('change', () => renderPlanStatus(liveData?.plans || { main: [], heating: [] }));
  document.getElementById('video-scope').addEventListener('change', (e) => loadVideoReport(e.target.value));
  document.getElementById('refresh-btn').addEventListener('click', async () => {
    await fetchLive();
    await loadVideoReport(currentScope);
  });

  const requestedTab = qs.get('tab');
  if (['live', 'plans', 'videos'].includes(requestedTab)) {
    document.querySelector(`.seg-btn[data-tab="${requestedTab}"]`).click();
  }

  initAmbientCanvas();
  initSpotlight();
  initSortableTables();
  fetchLive();
  initDays();
  setInterval(fetchLive, 30000);
})();
