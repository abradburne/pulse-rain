(() => {
  const app = document.querySelector('[data-pulse-dashboard="1"]');
  if (!app) return;

  let csrfToken = '';
  let lastMonitors = [];
  let activeFilter = 'all';
  let searchQuery = '';
  let activeDrawerId = null;

  async function getCsrf() {
    if (csrfToken) return csrfToken;
    const r = await fetch('/auth/csrf', { credentials: 'same-origin' });
    const j = await r.json();
    csrfToken = j.token || '';
    return csrfToken;
  }

  async function api(method, path, body) {
    const headers = { Accept: 'application/json' };
    if (method !== 'GET') {
      headers['X-CSRF-Token'] = await getCsrf();
      if (body !== undefined) headers['Content-Type'] = 'application/json';
    }
    const res = await fetch(path, {
      method,
      credentials: 'same-origin',
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    if (res.status === 204) return null;
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.message || data.error || `HTTP ${res.status}`);
    return data;
  }

  function esc(s) {
    return String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  }

  function fmtUptime(bp) {
    return `${(Number(bp || 0) / 100).toFixed(2)}%`;
  }

  function fmtTime(sec) {
    if (!sec) return '—';
    return new Date(sec * 1000).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  }

  function renderSparkbar(bars) {
    const padded = [];
    const missing = Math.max(0, 40 - (bars || []).length);
    for (let i = 0; i < missing; i++) padded.push('<span class="bar" title="No sample yet"></span>');
    for (const b of (bars || [])) {
      padded.push(`<span class="bar bar-${esc(b.status)}" title="${esc(b.status.toUpperCase())} · HTTP ${b.http_status} · ${b.ping_ms} ms · ${fmtTime(b.checked_at)}"></span>`);
    }
    return padded.join('');
  }

  function renderLatencyChart(bars) {
    const pts = (bars || []).filter(b => b.ping_ms > 0);
    if (pts.length < 2) {
      return '<div class="muted micro" style="display:grid;place-items:center;height:100%">Waiting for at least 2 probe samples…</div>';
    }
    const w = 440, h = 104, pad = 6;
    const maxP = Math.max(...pts.map(p => p.ping_ms), 10);
    const coords = pts.map((p, i) => {
      const x = pad + (i / (pts.length - 1)) * (w - pad * 2);
      const y = h - pad - (p.ping_ms / maxP) * (h - pad * 2);
      return [x.toFixed(1), y.toFixed(1)];
    });
    const line = coords.map((c, i) => `${i === 0 ? 'M' : 'L'}${c[0]},${c[1]}`).join(' ');
    const area = `${line} L${coords[coords.length - 1][0]},${h - pad} L${coords[0][0]},${h - pad} Z`;
    return `<svg viewBox="0 0 ${w} ${h}" preserveAspectRatio="none">
      <defs>
        <linearGradient id="pulseGrad" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="#10b981" stop-opacity="0.32"/>
          <stop offset="100%" stop-color="#10b981" stop-opacity="0"/>
        </linearGradient>
      </defs>
      <path d="${area}" fill="url(#pulseGrad)"/>
      <path d="${line}" fill="none" stroke="#10b981" stroke-width="2" stroke-linejoin="round"/>
    </svg>`;
  }

  function renderMonitors() {
    const el = document.getElementById('monitors-list');
    const q = searchQuery.trim().toLowerCase();
    const filtered = lastMonitors.filter(m => {
      if (activeFilter === 'up' && (!m.active || m.last_status !== 'up')) return false;
      if (activeFilter === 'down' && (!m.active || (m.last_status !== 'down' && m.last_status !== 'degraded'))) return false;
      if (activeFilter === 'paused' && m.active) return false;
      if (q && !(`${m.name} ${m.target} ${m.group_name}`).toLowerCase().includes(q)) return false;
      return true;
    });

    if (!filtered.length) {
      el.innerHTML = `<div class="empty-card muted">${lastMonitors.length ? 'No monitors match the current filter.' : 'No monitors configured yet. Click “+ New monitor” to start watching an endpoint.'}</div>`;
      return;
    }

    const groups = new Map();
    for (const m of filtered) {
      const g = m.group_name || 'Services';
      if (!groups.has(g)) groups.set(g, []);
      groups.get(g).push(m);
    }

    el.innerHTML = Array.from(groups.entries()).map(([gName, items]) => `
      <section class="group-block">
        <div class="group-head">
          <strong>${esc(gName)}</strong>
          <span class="mono">${items.length} ${items.length === 1 ? 'endpoint' : 'endpoints'}</span>
        </div>
        ${items.map(m => {
          const st = m.active ? m.last_status : 'paused';
          return `<div class="mon-row" data-inspect="${m.id}">
            <div class="mon-ident">
              <span class="status-dot dot-${esc(st)}"></span>
              <div style="min-width:0">
                <div class="mon-name">${esc(m.name)}</div>
                <div class="mon-target mono">${esc(m.kind.toUpperCase())} · ${esc(m.target)}</div>
              </div>
            </div>
            <div class="sparkbar">${renderSparkbar(m.bars)}</div>
            <div class="mon-right">
              <div class="mon-metrics mono">
                <span class="mon-uptime">${fmtUptime(m.uptime_24h)}</span>
                <span class="mon-ping">${m.last_ping_ms ? `${m.last_ping_ms} ms` : '—'}</span>
              </div>
              <div class="mon-row-actions">
                <button type="button" class="btn small" data-check="${m.id}" title="Run probe now">Probe</button>
                <button type="button" class="btn small" data-toggle="${m.id}" data-active="${m.active ? 1 : 0}">${m.active ? 'Pause' : 'Resume'}</button>
              </div>
            </div>
          </div>`;
        }).join('')}
      </section>`).join('');
  }

  async function loadDashboard() {
    const d = await api('GET', '/api/dashboard');
    lastMonitors = d.monitors || [];
    const s = d.summary;

    document.getElementById('kpi-up').textContent = s.up;
    document.getElementById('kpi-down').textContent = s.down;
    document.getElementById('kpi-paused').textContent = s.paused;
    document.getElementById('kpi-uptime').textContent = fmtUptime(s.avg_uptime_24h);
    document.getElementById('kpi-ping').textContent = `${s.avg_ping_ms} ms`;
    document.getElementById('kpi-inc').textContent = s.open_incidents;
    document.getElementById('kpi-inc-sub').textContent = s.open_incidents > 0 ? 'Attention required' : 'No active outages';
    document.getElementById('badge-monitors').textContent = s.total;
    const incBadge = document.getElementById('badge-incidents');
    incBadge.textContent = s.open_incidents;
    incBadge.classList.toggle('alert', s.open_incidents > 0);
    document.getElementById('last-sync').textContent = `Synced ${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}`;

    const health = s.down > 0 || s.open_incidents > 0 ? 'outage' : 'operational';
    app.dataset.health = health;
    document.getElementById('global-headline').textContent =
      health === 'outage' ? `${s.down || s.open_incidents} service alert${(s.down || s.open_incidents) === 1 ? '' : 's'} active` : 'All systems operational';
    document.getElementById('global-subline').textContent =
      health === 'outage' ? 'Incident alerts queued and live status pages updated.' : `Watching ${s.total} endpoint${s.total === 1 ? '' : 's'} in real time via WebSocket telemetry.`;

    renderMonitors();

    const iEl = document.getElementById('incidents-list');
    const incs = d.incidents || [];
    iEl.innerHTML = incs.length ? incs.map(inc => `
      <div class="card card-row">
        <div>
          <span class="pill pill-${esc(inc.status)}">${esc(inc.status)}</span>
          <strong style="margin-left:8px">${esc(inc.title)}</strong>
          <div class="muted micro mono" style="margin-top:4px">${esc(inc.cause)} · Started ${fmtTime(inc.started_at)}${inc.resolved_at ? ` · Resolved ${fmtTime(inc.resolved_at)}` : ''}</div>
        </div>
        ${inc.status === 'open' ? `<button class="btn small" data-resolve="${inc.id}">Resolve</button>` : ''}
      </div>`).join('') : '<div class="empty-card muted">No incidents recorded — all endpoints healthy.</div>';

    if (activeDrawerId) openDrawer(activeDrawerId);
  }

  async function openDrawer(id) {
    activeDrawerId = id;
    const data = await api('GET', `/api/monitors/${id}`);
    const m = data.monitor;
    const st = m.active ? m.last_status : 'paused';
    const pill = document.getElementById('d-status');
    pill.textContent = st;
    pill.className = `pill pill-${st}`;
    document.getElementById('d-name').textContent = m.name;
    document.getElementById('d-target').textContent = `${m.kind.toUpperCase()} · ${m.target}`;
    document.getElementById('d-uptime').textContent = fmtUptime(m.uptime_24h);
    document.getElementById('d-avg').textContent = `${m.avg_ping_ms} ms`;
    document.getElementById('d-interval').textContent = `${m.interval_sec}s`;
    const pings = (m.bars || []).map(b => b.ping_ms).filter(p => p > 0);
    document.getElementById('d-range').textContent = pings.length ? `min ${Math.min(...pings)}ms · max ${Math.max(...pings)}ms` : 'no samples';
    document.getElementById('d-chart').innerHTML = renderLatencyChart(m.bars);

    const toggleBtn = document.getElementById('d-toggle');
    toggleBtn.textContent = m.active ? 'Pause' : 'Resume';
    toggleBtn.dataset.active = m.active ? '1' : '0';

    const beats = [...(m.bars || [])].reverse().slice(0, 12);
    document.getElementById('d-beats').innerHTML = beats.length ? beats.map(b => `
      <div class="beat-row mono">
        <span class="pill pill-${esc(b.status)}">${esc(b.status)}</span>
        <span class="muted">${b.http_status || 'TCP'}</span>
        <span>${b.ping_ms} ms</span>
        <span class="muted" style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(b.message)} · ${fmtTime(b.checked_at)}</span>
      </div>`).join('') : '<div class="muted micro" style="padding:12px">No heartbeats yet.</div>';

    const incs = data.incidents || [];
    document.getElementById('d-incidents').innerHTML = incs.length ? incs.map(i => `
      <div class="card card-row">
        <div><span class="pill pill-${esc(i.status)}">${esc(i.status)}</span> <strong style="margin-left:6px">${esc(i.title)}</strong><div class="muted micro">${esc(i.cause)}</div></div>
      </div>`).join('') : '<div class="muted micro">No incidents for this monitor.</div>';

    document.getElementById('drawer-backdrop').classList.remove('hidden');
    document.getElementById('monitor-drawer').classList.remove('hidden');
  }

  function closeDrawer() {
    activeDrawerId = null;
    document.getElementById('drawer-backdrop').classList.add('hidden');
    document.getElementById('monitor-drawer').classList.add('hidden');
  }

  async function loadNotifiers() {
    const [notifiers, deliveries] = await Promise.all([api('GET', '/api/notifiers'), api('GET', '/api/deliveries')]);
    document.getElementById('badge-notifiers').textContent = notifiers.length;
    document.getElementById('notifiers-list').innerHTML = notifiers.length ? notifiers.map(n => `
      <div class="card card-row">
        <div>
          <strong>${esc(n.name)}</strong> <span class="pill pill-pending" style="margin-left:6px">${esc(n.kind)}</span>
          <div class="muted micro mono" style="margin-top:4px">${esc(n.url)}${n.has_secret ? ' · HMAC-SHA256 signed' : ''}</div>
        </div>
        <div class="mon-row-actions">
          <button class="btn small" data-test-not="${n.id}">Send test</button>
          <button class="btn small danger" data-del-not="${n.id}">Delete</button>
        </div>
      </div>`).join('') : '<div class="empty-card muted">No webhook notifiers configured.</div>';
    document.getElementById('deliveries-list').innerHTML = deliveries.length ? deliveries.map(d => `
      <div class="card card-row mono micro">
        <div><span class="pill pill-${esc(d.status)}">${esc(d.status)}</span> <strong style="margin-left:8px">${esc(d.event)}</strong></div>
        <span class="muted">HTTP ${d.http_status} ${esc(d.error_text)} · ${fmtTime(d.sent_at)}</span>
      </div>`).join('') : '<div class="empty-card muted">No webhook deliveries yet.</div>';
  }

  async function loadMaintenances() {
    const rows = await api('GET', '/api/maintenances');
    document.getElementById('badge-maint').textContent = rows.length;
    document.getElementById('maint-list').innerHTML = rows.length ? rows.map(m => `
      <div class="card card-row">
        <div><strong>${esc(m.title)}</strong><div class="muted micro">${esc(m.message || 'Alert suppression active')}</div></div>
        <button class="btn small danger" data-del-maint="${m.id}">Delete</button>
      </div>`).join('') : '<div class="empty-card muted">No scheduled maintenance windows.</div>';
  }

  async function loadBoards() {
    const rows = await api('GET', '/api/boards');
    document.getElementById('badge-boards').textContent = rows.length;
    document.getElementById('boards-list').innerHTML = rows.length ? rows.map(b => `
      <div class="card card-row">
        <div>
          <strong>${esc(b.title)}</strong>
          <span class="muted micro mono" style="margin-left:8px">${b.monitor_ids.length} monitors</span>
          <div class="micro mono" style="margin-top:4px"><a href="/status/${encodeURIComponent(b.slug)}" target="_blank">/status/${esc(b.slug)} ↗</a></div>
        </div>
        <button class="btn small danger" data-del-board="${b.id}">Delete</button>
      </div>`).join('') : '<div class="empty-card muted">No public status pages published yet.</div>';
  }

  // Modals
  const modalBackdrop = document.getElementById('modal-backdrop');
  function openModal(id) {
    modalBackdrop.classList.remove('hidden');
    modalBackdrop.querySelectorAll('.modal').forEach(m => m.classList.add('hidden'));
    const target = document.getElementById(id);
    target.classList.remove('hidden');
    target.querySelector('input')?.focus();
  }
  function closeModals() {
    modalBackdrop.classList.add('hidden');
    modalBackdrop.querySelectorAll('.modal').forEach(m => m.classList.add('hidden'));
  }
  modalBackdrop.addEventListener('click', e => { if (e.target === modalBackdrop) closeModals(); });
  document.querySelectorAll('[data-close-modal]').forEach(b => b.addEventListener('click', closeModals));
  document.getElementById('btn-new-monitor').addEventListener('click', () => openModal('modal-monitor'));
  document.getElementById('btn-new-notifier').addEventListener('click', () => openModal('modal-notifier'));
  document.getElementById('btn-new-maint').addEventListener('click', () => openModal('modal-maint'));
  document.getElementById('btn-new-board').addEventListener('click', () => openModal('modal-board'));

  // Drawer actions
  document.getElementById('drawer-close').addEventListener('click', closeDrawer);
  document.getElementById('drawer-backdrop').addEventListener('click', closeDrawer);
  document.getElementById('d-check').addEventListener('click', async () => { if (activeDrawerId) await api('POST', `/api/monitors/${activeDrawerId}/check`); });
  document.getElementById('d-toggle').addEventListener('click', async e => {
    if (!activeDrawerId) return;
    await api('PUT', `/api/monitors/${activeDrawerId}`, { active: e.target.dataset.active === '0' });
    loadDashboard();
  });
  document.getElementById('d-delete').addEventListener('click', async () => {
    if (!activeDrawerId) return;
    const id = activeDrawerId;
    closeDrawer();
    await api('DELETE', `/api/monitors/${id}`);
    loadDashboard();
  });

  // Navigation & Filters
  app.querySelectorAll('.nav-item').forEach(btn => {
    btn.addEventListener('click', () => {
      app.querySelectorAll('.nav-item').forEach(t => t.classList.remove('active'));
      app.querySelectorAll('.panel').forEach(p => p.classList.remove('active'));
      btn.classList.add('active');
      document.getElementById(`panel-${btn.dataset.tab}`).classList.add('active');
      if (btn.dataset.tab === 'notifiers') loadNotifiers();
      if (btn.dataset.tab === 'maintenances') loadMaintenances();
      if (btn.dataset.tab === 'boards') loadBoards();
    });
  });

  document.getElementById('status-filters').addEventListener('click', e => {
    const chip = e.target.closest('.chip');
    if (!chip) return;
    document.querySelectorAll('#status-filters .chip').forEach(c => c.classList.remove('active'));
    chip.classList.add('active');
    activeFilter = chip.dataset.filter;
    renderMonitors();
  });

  const filterInput = document.getElementById('quick-filter');
  filterInput.addEventListener('input', e => { searchQuery = e.target.value; renderMonitors(); });
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape') { closeModals(); closeDrawer(); }
    if (e.key === '/' && document.activeElement.tagName !== 'INPUT' && document.activeElement.tagName !== 'SELECT') {
      e.preventDefault(); filterInput.focus();
    }
  });

  // Forms
  document.getElementById('form-monitor').addEventListener('submit', async e => {
    e.preventDefault();
    const fd = new FormData(e.target);
    await api('POST', '/api/monitors', {
      name: fd.get('name'),
      kind: fd.get('kind'),
      target: fd.get('target'),
      group_name: fd.get('group_name') || 'Core Services',
      expected_status: Number(fd.get('expected_status') || 200),
      keyword: fd.get('keyword') || '',
      interval_sec: Number(fd.get('interval_sec') || 60),
      max_retries: Number(fd.get('max_retries') || 1),
    });
    e.target.reset();
    closeModals();
    loadDashboard();
  });

  document.getElementById('form-notifier').addEventListener('submit', async e => {
    e.preventDefault();
    const fd = new FormData(e.target);
    await api('POST', '/api/notifiers', {
      name: fd.get('name'),
      kind: fd.get('kind'),
      url: fd.get('url'),
      secret: fd.get('secret') || '',
    });
    e.target.reset();
    closeModals();
    loadNotifiers();
  });

  document.getElementById('form-maint').addEventListener('submit', async e => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const now = Math.floor(Date.now() / 1000);
    await api('POST', '/api/maintenances', {
      title: fd.get('title'),
      message: fd.get('message') || '',
      starts_at: now,
      ends_at: now + Number(fd.get('duration_min') || 30) * 60,
    });
    e.target.reset();
    closeModals();
    loadMaintenances();
  });

  document.getElementById('form-board').addEventListener('submit', async e => {
    e.preventDefault();
    const fd = new FormData(e.target);
    await api('POST', '/api/boards', {
      slug: fd.get('slug'),
      title: fd.get('title'),
      description: fd.get('description') || '',
      is_public: true,
      monitor_ids: lastMonitors.map(m => m.id),
    });
    e.target.reset();
    closeModals();
    loadBoards();
  });

  // Delegated row clicks
  app.addEventListener('click', async e => {
    const t = e.target;
    if (t.dataset.check) { e.stopPropagation(); await api('POST', `/api/monitors/${t.dataset.check}/check`); return; }
    if (t.dataset.toggle) { e.stopPropagation(); await api('PUT', `/api/monitors/${t.dataset.toggle}`, { active: t.dataset.active === '0' }); loadDashboard(); return; }
    if (t.dataset.resolve) { await api('POST', `/api/incidents/${t.dataset.resolve}/resolve`); loadDashboard(); return; }
    if (t.dataset.testNot) { await api('POST', `/api/notifiers/${t.dataset.testNot}/test`); loadNotifiers(); return; }
    if (t.dataset.delNot) { await api('DELETE', `/api/notifiers/${t.dataset.delNot}`); loadNotifiers(); return; }
    if (t.dataset.delMaint) { await api('DELETE', `/api/maintenances/${t.dataset.delMaint}`); loadMaintenances(); return; }
    if (t.dataset.delBoard) { await api('DELETE', `/api/boards/${t.dataset.delBoard}`); loadBoards(); return; }
    const row = t.closest('[data-inspect]');
    if (row) openDrawer(Number(row.dataset.inspect));
  });

  function connectLive() {
    const pill = document.getElementById('live-pill');
    const txt = pill.querySelector('.live-text');
    const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
    const ws = new WebSocket(`${proto}//${location.host}/live/me`);
    ws.onopen = () => { txt.textContent = 'Live telemetry'; pill.classList.add('ok'); };
    ws.onmessage = () => { loadDashboard(); };
    ws.onclose = () => { txt.textContent = 'Reconnecting…'; pill.classList.remove('ok'); setTimeout(connectLive, 2000); };
  }

  loadDashboard();
  connectLive();
})();
