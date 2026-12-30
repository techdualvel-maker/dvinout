/* DualVel CRM — single-page shell: dashboard, leads, tasks, finance, HR admin, messages, settings. */

const $ = (sel, root = document) => root.querySelector(sel);
const view = () => $('#view');
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g,
  (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const pad = (n) => String(n).padStart(2, '0');
const todayStr = () => { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const money = (n) => '₹' + new Intl.NumberFormat('en-IN', { maximumFractionDigits: 0 }).format(Number(n) || 0);
// short form for axes and tight spots: ₹12.5K, ₹3.2L, ₹1.1Cr
const moneyShort = (n) => {
  const [div, unit] = n >= 1e7 ? [1e7, 'Cr'] : n >= 1e5 ? [1e5, 'L'] : n >= 1e3 ? [1e3, 'K'] : [1, ''];
  return `₹${Number((n / div).toFixed(1))}${unit}`;
};
const parseLocal = (s) => (s ? new Date(String(s).replace(' ', 'T')) : null);
const fmtDateTime = (s) => (s ? parseLocal(s).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }) : '');
const fmtDate = (s) => (s ? parseLocal(s).toLocaleDateString([], { dateStyle: 'medium' }) : '');
// 'YYYY-MM-DD' read as a local day, not UTC midnight
const fmtDay = (s) => (s ? fmtDate(`${s} 00:00`) : '');
const fmtTime = (s) => (s ? parseLocal(s).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '');
const icon = (name) => `<svg class="i"><use href="#i-${name}"/></svg>`;

const state = {
  me: null,
  stages: [],
  team: [],
  finance: { month: todayStr().slice(0, 7) },
  leads: { stage: 'all', quotation: '', q: '', owner: '', mode: 'all', date: todayStr(), from: todayStr(), to: todayStr() },
  openLeadId: null,
  leadEditing: false,
};

const initials = (name) => String(name || '?').trim().split(/\s+/).slice(0, 2)
  .map((w) => w[0]).join('').toUpperCase();

// each stage gets an icon that reads like its name, next to its colour
const STAGE_ICONS = {
  all: 'grid', new_lead: 'user-plus', rnr: 'phone-off', follow_up: 'clock',
  prospect: 'target', appointment: 'calendar', quotation: 'file', converted: 'check-circle', junk: 'trash',
};
const stageIcon = (key) => icon(STAGE_ICONS[key] || 'users');

const greeting = () => {
  const h = new Date().getHours();
  return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
};
// Re-rendering the page that is already on screen keeps it until fresh data arrives, so
// refreshes behind the lead popup and filter clicks don't flash "Loading…".
function startPage(page) {
  if (view().dataset.page !== page) view().innerHTML = '<div class="loading">Loading…</div>';
}
const endPage = (page) => { view().dataset.page = page; };

const stageLabel = (key) => (state.stages.find((s) => s.key === key) || {}).label || key;
const QUOTATION_LABELS = { yet_to_be: 'Yet to be given', given: 'Given' };
const isSuper = () => state.me && state.me.role === 'super_admin';
const isAdmin = () => state.me && ['super_admin', 'admin'].includes(state.me.role);
// Admins manage employee accounts; only a Super Admin manages admins and other Super Admins.
const canManage = (person) => isSuper() || (isAdmin() && person.role === 'employee');

async function api(path, options = {}) {
  const res = await fetch(path, {
    headers: { 'Content-Type': 'application/json' },
    ...options,
    ...(options.body ? { body: JSON.stringify(options.body) } : {}),
  });
  if (res.status === 401) { location.href = '/admin'; throw new Error('Not logged in'); }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error || 'Something went wrong'), { data });
  return data;
}

// ---------- date range helpers ----------
function rangeOf(conf) {
  if (conf.mode === 'today') return { from: todayStr(), to: todayStr() };
  if (conf.mode === 'date') return { from: conf.date, to: conf.date };
  if (conf.mode === 'range') return { from: conf.from, to: conf.to };
  return {};
}

function dateFilterBar(conf, scope, modes) {
  const buttons = modes.map(([mode, label]) =>
    `<button data-act="date-mode" data-scope="${scope}" data-mode="${mode}"
       class="${conf.mode === mode ? 'active' : ''}">${label}</button>`).join('');
  let inputs = '';
  if (conf.mode === 'date') {
    inputs = `<input type="date" data-act="date-one" data-scope="${scope}" value="${conf.date}">`;
  } else if (conf.mode === 'range') {
    inputs = `<input type="date" data-act="date-from" data-scope="${scope}" value="${conf.from}">
              <span class="muted">to</span>
              <input type="date" data-act="date-to" data-scope="${scope}" value="${conf.to}">`;
  }
  return `<div class="filters"><div class="seg">${buttons}</div><div class="filter-inputs">${inputs}</div></div>`;
}

function ownerSelect(selected, { act, allLabel }) {
  if (!isAdmin()) return '';
  const opts = state.team.map((u) =>
    `<option value="${u.id}" ${String(selected) === String(u.id) ? 'selected' : ''}>${esc(u.name)}</option>`).join('');
  return `<select data-act="${act}"><option value="">${allLabel}</option>${opts}</select>`;
}

const stageChip = (key) => `<span class="chip s-${key}">${esc(stageLabel(key))}</span>`;

const stageOptions = (current) => state.stages.map((s) =>
  `<option value="${s.key}" ${s.key === current ? 'selected' : ''}>${esc(s.label)}</option>`).join('');

// ================= boot =================
init();

async function init() {
  try {
    state.me = await api('/api/me');
  } catch { return; }

  $('#userName').textContent = state.me.name;
  $('#userRole').textContent = roleLabel(state.me);
  $('#userAvatar').textContent = initials(state.me.name);

  const meta = await api('/api/meta');
  state.stages = meta.stages;
  state.team = await api('/api/team');

  renderNav();
  window.addEventListener('hashchange', route);
  route();
}

// [link, icon, label, other pages that belong to it]
function navItems() {
  if (!isAdmin()) return [['#/tasks', 'check-circle', 'My Tasks', '#/leads'], ['#/profile', 'user', 'Profile']];
  return [
    ['#/dashboard', 'grid', 'Dashboard'],
    ['#/leads', 'users', 'Leads', '#/tasks'],
    ...(isSuper() ? [['#/finance', 'rupee', 'Finance']] : []),
    ['#/employees', 'badge', 'HR Admin'],
    ['#/messages', 'message', 'Message'],
    ...(isSuper() ? [['#/settings', 'settings', 'Settings']] : []),
    ['#/profile', 'user', 'Profile'],
  ];
}
const homePage = () => (isAdmin() ? '#/dashboard' : '#/tasks');

function renderNav() {
  const current = location.hash || homePage();
  $('#topNav').innerHTML = navItems().map(([href, ic, label, also]) =>
    `<a href="${href}" class="nav-item ${current.startsWith(href) || (also && current.startsWith(also)) ? 'active' : ''}">
       ${icon(ic)}<span>${label}</span></a>`).join('');
}

function route() {
  renderNav();
  closeLead();
  renderPage();
}

function renderPage() {
  const hash = location.hash || homePage();
  if (hash.startsWith('#/leads')) return renderLeads();
  if (hash.startsWith('#/tasks')) return renderTasks();
  if (hash.startsWith('#/profile')) return renderProfile(null);
  if (!isAdmin()) return renderTasks();
  if (hash.startsWith('#/employees')) return renderTeamPage(hash);
  if (hash.startsWith('#/messages')) return renderMessages();
  if (isSuper() && hash.startsWith('#/finance')) return renderFinance();
  if (isSuper() && hash.startsWith('#/settings')) return renderSettings();
  return renderDashboard();
}

// ================= dashboard (admins) =================
const nameList = (names, shown = 2) => names.slice(0, shown).map(esc).join(', ')
  + (names.length > shown ? ` +${names.length - shown} more` : '');

async function renderDashboard() {
  startPage('dashboard');
  const d = await api('/api/dashboard');
  const f = d.finance; // only for Super Admins
  const by = d.byStage;
  const firstName = String(state.me.name || '').trim().split(/\s+/)[0];

  const tile = (color, ic, title, value, foot, link) => `
    <a class="kpi ${color}" ${link}>
      <span class="kpi-head"><span class="ico-chip">${icon(ic)}</span>${title}</span>
      <span class="kpi-value">${value}</span>
      <span class="kpi-foot">${foot}</span>
    </a>`;
  const toStage = (stage, quotation = '') =>
    `href="#/leads" data-act="go-stage" data-stage="${stage}" data-quotation="${quotation}"`;
  const row = (label, value) => `<span class="kpi-row"><span>${label}</span><b>${value}</b></span>`;

  const next = d.appointments.find((a) => a.at);
  const undated = d.appointments.filter((a) => !a.at).length;
  const appointmentFoot = !d.appointments.length ? 'None coming up'
    : [next && `Next: ${esc(next.name)}, ${fmtDateTime(next.at)}`, undated && `${undated} without a date`].filter(Boolean).join(' · ');
  const pending = d.quotationsPending;

  const big = f ? `
    <a class="kpi kpi-big s-all" href="#/finance">
      <span class="kpi-head"><span class="ico-chip">${icon('rupee')}</span>Total revenue</span>
      <span class="kpi-value">${money(f.revenue)}</span>
      <span class="kpi-foot">
        ${row('This month', money(f.revenueMonth))}
        ${row('Deals closed', f.deals)}
        ${row('Revenue less expenses', money(f.revenue - f.expenses))}
        ${row('Open pipeline', money(f.openValue))}
      </span>
    </a>` : `
    <a class="kpi kpi-big s-all" ${toStage('all')}>
      <span class="kpi-head"><span class="ico-chip">${icon('users')}</span>Total leads</span>
      <span class="kpi-value">${d.totalLeads}</span>
      <span class="kpi-foot">
        ${row('Added this month', d.newThisMonth)}
        ${row('New leads', by.new_lead)}
        ${row('Converted', by.converted)}
        ${row('Junk', by.junk)}
      </span>
    </a>`;

  view().innerHTML = `
    <div class="page-head">
      <div>
        <h1>${greeting()}, ${esc(firstName)} <span class="wave">👋</span></h1>
        <p class="muted">Here's how the business looks today.</p>
      </div>
      <button class="btn-add" data-act="new-lead">${icon('plus')} New lead</button>
    </div>

    <div class="kpis">
      ${big}
      ${tile('s-appointment', 'calendar', 'Appointments', d.appointments.length, appointmentFoot, toStage('appointment'))}
      ${tile('s-quotation', 'file', 'Proposal requests', by.quotation,
        pending.length ? `To send: ${nameList(pending.map((l) => l.name))}` : 'Nothing waiting to be sent',
        toStage('quotation', pending.length ? 'yet_to_be' : ''))}
      ${tile('s-converted', 'folder', 'Active projects', d.activeProjects, `${d.completedProjects} completed`, toStage('converted'))}
      ${tile('s-new_lead', 'badge', 'Active employees', d.activeEmployees, 'See everyone', 'href="#/employees"')}
      ${tile('s-prospect', 'target', 'Prospect list', by.prospect, 'See the list', toStage('prospect'))}
      ${f
        ? tile('s-junk', 'wallet', 'Expenses', money(f.expenses), `${money(f.expensesMonth)} this month`, 'href="#/finance"')
        : tile('s-follow_up', 'clock', 'Follow-ups today', d.followupsToday, `${d.followupsOverdue} overdue`, 'href="#/tasks"')}
    </div>

    <div class="section-title"><h2>Analytics</h2></div>
    <div class="charts">
      ${f ? moneyChart(f.months) : ''}
      ${leadPie(by, d.totalLeads)}
      ${barList('Leads by stage', state.stages.map((s) => ({
        label: s.label, value: by[s.key], color: `s-${s.key}`, link: toStage(s.key) })))}
      ${barList('Top lead sources', d.sources)}
      ${barList('Leads by employee', d.owners.map((o) => ({ ...o, tip: `${o.value} leads, ${o.converted} converted` })))}
    </div>`;
  endPage('dashboard');
}

// ---------- charts: plain HTML and SVG; anything with data-tip gets the shared tooltip ----------
const emptyChart = (title) => `<div class="card"><h2>${title}</h2><p class="empty">Nothing to show yet.</p></div>`;

// Revenue and expenses side by side for each month.
function moneyChart(months) {
  const title = 'Revenue and expenses, last 6 months';
  const max = Math.max(...months.flatMap((m) => [m.revenue, m.expenses]));
  if (!max) return emptyChart(title).replace('class="card"', 'class="card chart-wide"');
  // a round top for the axis: 1, 2, 4, 5 or 10 times a power of ten
  const unit = 10 ** Math.floor(Math.log10(max));
  const top = [1, 2, 4, 5, 10].find((n) => n * unit >= max) * unit;
  const name = (m, opts) => new Date(`${m}-01T00:00`).toLocaleDateString([], opts);
  const col = (cls, label, m, value) =>
    `<i class="${cls}" style="height:${(value / top) * 100}%" tabindex="0"
        data-tip="${name(m, { month: 'long', year: 'numeric' })} · ${label} ${money(value)}"></i>`;
  return `
    <div class="card chart-wide">
      <div class="card-head"><h2>${title}</h2>
        <div class="legend"><span><i class="c-revenue"></i>Revenue</span><span><i class="c-expense"></i>Expenses</span></div>
      </div>
      <div class="columns">
        ${[1, 0.5, 0].map((t) => `<span class="grid-line" style="bottom:${t * 100}%"><em>${moneyShort(top * t)}</em></span>`).join('')}
        ${months.map((m) => `<div class="col-group">
          ${col('c-revenue', 'Revenue', m.month, m.revenue)}${col('c-expense', 'Expenses', m.month, m.expenses)}
        </div>`).join('')}
      </div>
      <div class="col-names">${months.map((m) => `<span>${name(m.month, { month: 'short' })}</span>`).join('')}</div>
      <details class="chart-table"><summary>View as table</summary>
        <table><thead><tr><th>Month</th><th class="num">Revenue</th><th class="num">Expenses</th></tr></thead>
          <tbody>${months.map((m) => `<tr><td>${name(m.month, { month: 'long', year: 'numeric' })}</td>
            <td class="num">${money(m.revenue)}</td><td class="num">${money(m.expenses)}</td></tr>`).join('')}</tbody></table>
      </details>
    </div>`;
}

// Where all leads stand, in five groups; the stage list beside it has the detail.
function leadPie(by, total) {
  const title = 'Lead status';
  if (!total) return emptyChart(title);
  const parts = [
    ['New', by.new_lead, '#dcb043'],
    ['Following up', by.follow_up + by.rnr, '#8f6b14'],
    ['Interested', by.prospect + by.appointment + by.quotation, '#f0d48a'],
    ['Converted', by.converted, '#2f8f5b'],
    ['Junk', by.junk, '#a3a3a8'],
  ].filter(([, n]) => n);
  const gap = parts.length > 1 ? 0.8 : 0;
  let at = 0;
  const slices = parts.map(([label, n, color]) => {
    const size = (n / total) * 100;
    const slice = `<circle cx="60" cy="60" r="46" pathLength="100" stroke="${color}" tabindex="0"
      stroke-dasharray="${Math.max(size - gap, 0.4)} 100" stroke-dashoffset="${-at}"
      data-tip="${label}: ${n} of ${total} (${Math.round(size)}%)"></circle>`;
    at += size;
    return slice;
  }).join('');
  return `
    <div class="card"><h2>${title}</h2>
      <div class="pie">
        <div class="pie-ring"><svg viewBox="0 0 120 120" role="group" aria-label="${title}">${slices}</svg>
          <span><b>${total}</b>leads</span></div>
        <ul>${parts.map(([label, n, color]) => `<li><i style="background:${color}"></i>${label}
          <b>${n}</b><span class="muted">${Math.round((n / total) * 100)}%</span></li>`).join('')}</ul>
      </div>
    </div>`;
}

// rows: { label, value, color?, link?, tip? }
function barList(title, rows) {
  const max = Math.max(0, ...rows.map((r) => r.value));
  if (!max) return emptyChart(title);
  return `
    <div class="card"><h2>${title}</h2>
      <div class="bars">${rows.map((r) => {
        const tag = r.link ? 'a' : 'div';
        return `<${tag} class="bar-row ${r.color || ''}" ${r.link || ''} data-tip="${esc(r.tip || `${r.label}: ${r.value}`)}">
          <span class="bar-label">${esc(r.label)}</span>
          <span class="bar-track">${r.value ? `<i style="width:${(r.value / max) * 100}%"></i>` : ''}<b>${r.value}</b></span>
        </${tag}>`;
      }).join('')}</div>
    </div>`;
}

const tipBox = document.body.appendChild(Object.assign(document.createElement('div'), { className: 'tip hidden' }));
function showTip(e) {
  const el = e.target.closest && e.target.closest('[data-tip]');
  tipBox.classList.toggle('hidden', !el);
  if (!el) return;
  tipBox.textContent = el.dataset.tip;
  const box = el.getBoundingClientRect();
  const x = e.clientX || box.left + box.width / 2;
  const y = e.clientX ? e.clientY : box.top;
  const half = tipBox.offsetWidth / 2 + 8;
  tipBox.style.left = `${Math.min(Math.max(x, half), innerWidth - half)}px`;
  tipBox.style.top = `${Math.max(y - tipBox.offsetHeight - 12, 6)}px`;
}
document.addEventListener('pointermove', showTip);
document.addEventListener('focusin', showTip);

// ================= tasks: follow-ups to do, messages, and (for employees) the way to their leads =================
const subTabs = (tabs, current) => `
  <nav class="sub-tabs">${tabs.map(([href, ic, label]) =>
    `<a href="${href}" class="sub-tab ${href === current ? 'active' : ''}">${icon(ic)}<span>${label}</span></a>`).join('')}
  </nav>`;
const leadTabs = (current) => subTabs(isAdmin()
  ? [['#/leads', 'users', 'Leads'], ['#/tasks', 'clock', 'Follow-ups']]
  : [['#/tasks', 'clock', 'To do'], ['#/leads', 'users', 'My leads']], current);

const messageList = (messages) => `<ul class="messages">${messages.map((m) => `
  <li>
    <div class="muted"><b>${m.sender_id === state.me.id ? 'You' : esc(m.sender_name)}</b>
      to ${m.recipient_id == null ? 'everyone' : m.recipient_id === state.me.id ? 'you' : esc(m.recipient_name)}
      · ${fmtDateTime(m.created_at)}</div>
    <p>${esc(m.body)}</p>
  </li>`).join('')}</ul>`;

// Assigned tasks as rows; admins also see whose each one is and can delete it.
const taskList = (tasks) => `<ul class="sched">${tasks.map((t) => `
  <li class="${t.done_at ? 'done' : ''}">
    <span class="sched-time">Due<br>${fmtDay(t.due_on)}</span>
    <div class="grow"><b class="remarks">${esc(t.title)}</b>
      ${t.details ? `<div class="remarks">${esc(t.details)}</div>` : ''}
      <div class="muted">${isAdmin() ? `For ${esc(t.assignee_name)}` : `From ${esc(t.creator_name || 'Admin')}`}
        ${t.done_at ? ` · done ${fmtDateTime(t.done_at)}` : ''}</div></div>
    ${!t.done_at && t.due_on < todayStr() ? '<span class="chip s-junk">Overdue</span>' : ''}
    <label class="check inline"><input type="checkbox" data-act="task-done" data-id="${t.id}" ${t.done_at ? 'checked' : ''}> Done</label>
    ${isAdmin() ? `<button class="btn-del" data-act="del-task" data-id="${t.id}" data-name="${esc(t.title)}">Delete</button>` : ''}
  </li>`).join('')}</ul>`;

async function renderTasks() {
  startPage('tasks');
  // admins have their own pages for messages and assigned tasks
  const [followups, messages, tasks] = await Promise.all([
    api('/api/followups?open=1'),
    isAdmin() ? [] : api('/api/messages'),
    isAdmin() ? [] : api('/api/tasks'),
  ]);
  const today = todayStr();
  const openTasks = tasks.filter((t) => !t.done_at);
  const groups = [
    ['Overdue', followups.filter((f) => f.start_at.slice(0, 10) < today)],
    ['Today', followups.filter((f) => f.start_at.slice(0, 10) === today)],
    ['Upcoming', followups.filter((f) => f.start_at.slice(0, 10) > today)],
  ];
  const overdue = groups[0][1].length + openTasks.filter((t) => t.due_on < today).length;
  view().innerHTML = `
    ${leadTabs('#/tasks')}
    <div class="page-head">
      <div><h1>${isAdmin() ? 'Follow-ups' : 'My Tasks'}</h1>
        <p class="muted">${followups.length + openTasks.length} to do${overdue ? ` · ${overdue} overdue` : ''}</p></div>
    </div>
    ${isAdmin() ? '' : `<div class="card"><h2>Assigned to me</h2>
      ${tasks.length ? taskList(tasks) : '<p class="empty">No tasks assigned to you.</p>'}</div>`}
    ${groups.filter(([label, list]) => label === 'Today' || list.length).map(([label, list]) => `
      <div class="card">
        <h2>${isAdmin() ? label : `Follow-ups: ${label.toLowerCase()}`}</h2>
        ${list.length ? `<ul class="sched">${list.map((f) => `
          <li>
            <span class="sched-time">${label === 'Today' ? '' : `${fmtDate(f.start_at)}<br>`}${fmtTime(f.start_at)}</span>
            <div class="grow"><b class="remarks">${esc(f.title)}</b>
              <div class="muted">${esc(f.lead_name)} · ${esc(stageLabel(f.lead_stage))}${isAdmin() ? ` · ${esc(f.user_name || '')}` : ''}</div></div>
            <button data-act="open-lead" data-id="${f.lead_id}">Open lead</button>
            <label class="check inline"><input type="checkbox" data-act="fu-done" data-id="${f.id}"> Done</label>
          </li>`).join('')}</ul>` : '<p class="empty">Nothing scheduled today.</p>'}
      </div>`).join('')}
    ${isAdmin() ? '' : `<div class="card"><h2>Messages</h2>
      ${messages.length ? messageList(messages) : '<p class="empty">No messages yet.</p>'}</div>`}`;
  endPage('tasks');
}

// ---------- HR Admin → Tasks: assign work to an employee and see what is done ----------
async function renderAssignTasks() {
  startPage('assign-tasks');
  const tasks = await api('/api/tasks');
  const open = tasks.filter((t) => !t.done_at);
  const done = tasks.filter((t) => t.done_at);
  const people = state.team.filter((u) => u.role === 'employee');
  view().innerHTML = `
    ${teamTabs('#/employees/tasks')}
    <div class="page-head"><div><h1>Tasks</h1>
      <p class="muted">Employees see these on their My Tasks page. ${open.length} to do.</p></div></div>
    <div class="card"><h2>Assign a task</h2>
      ${people.length ? `<form id="taskForm" class="expense-form">
        <div><label for="taskWho">Employee *</label><select id="taskWho" name="assigneeId" required>
          <option value="">Pick an employee</option>${people.map((u) => `<option value="${u.id}">${esc(u.name)}</option>`).join('')}</select></div>
        <div><label for="taskDue">Due date *</label><input id="taskDue" name="dueOn" type="date" required></div>
        <div><label for="taskTitle">Task *</label><input id="taskTitle" name="title" maxlength="120" placeholder="Update the client website" required></div>
        <div><label for="taskDetails">Details</label><textarea id="taskDetails" name="details" rows="2" maxlength="2000"></textarea></div>
        <button class="btn-add" type="submit">${icon('plus')} Assign task</button>
      </form>
      <div class="msg error" id="taskMsg"></div>` : '<p class="empty">Add an employee first.</p>'}
    </div>
    <div class="card"><h2>To do</h2>${open.length ? taskList(open) : '<p class="empty">No open tasks.</p>'}</div>
    ${done.length ? `<div class="card"><h2>Done</h2>${taskList(done)}</div>` : ''}`;
  endPage('assign-tasks');
}

// ================= messages (admins write; employees read theirs under My Tasks) =================
async function renderMessages() {
  startPage('messages');
  const messages = await api('/api/messages');
  view().innerHTML = `
    <div class="page-head"><div><h1>Message</h1>
      <p class="muted">Employees see these on their My Tasks page.</p></div></div>
    <div class="card">
      <form id="messageForm">
        <label style="margin-top:0">To</label>
        <select name="recipientId"><option value="">Everyone</option>${state.team.filter((u) => u.id !== state.me.id)
          .map((u) => `<option value="${u.id}">${esc(u.name)}</option>`).join('')}</select>
        <label>Message</label>
        <textarea name="body" rows="3" maxlength="2000" required></textarea>
        <div class="msg error" id="messageMsg"></div>
        <div class="form-actions"><button class="btn-add" type="submit">Send message</button></div>
      </form>
    </div>
    <div class="card"><h2>Recent messages</h2>
      ${messages.length ? messageList(messages) : '<p class="empty">No messages yet.</p>'}</div>`;
  endPage('messages');
}

// ================= finance (Super Admin) =================
async function renderFinance() {
  startPage('finance');
  const { month } = state.finance;
  const { income, expenses } = await api(`/api/finance?month=${month}`);
  const sum = (rows) => rows.reduce((total, r) => total + r.amount, 0);
  const box = (label, value) => `<div class="card fin-total"><span class="muted">${label}</span><b>${money(value)}</b></div>`;

  view().innerHTML = `
    <div class="page-head">
      <div><h1>Finance</h1><p class="muted">Revenue comes from converted leads. Add expenses here.</p></div>
      <div class="fin-month">
        <input type="month" data-act="fin-month" value="${month}" aria-label="Month">
        <button data-act="fin-all" ${month ? '' : 'disabled'}>All time</button>
      </div>
    </div>
    <div class="fin-totals">
      ${box('Revenue', sum(income))}${box('Expenses', sum(expenses))}${box('Revenue less expenses', sum(income) - sum(expenses))}
    </div>
    <div class="two-up team-split">
      <div class="card"><h2>Revenue</h2>
        ${income.length ? `<div class="table-scroll"><table>
          <thead><tr><th>Lead</th><th>Closed on</th><th class="num">Amount</th></tr></thead>
          <tbody>${income.map((s) => `<tr class="row-link" data-act="open-lead" data-id="${s.lead_id}">
            <td><b>${esc(s.lead_name)}</b><div class="muted">${esc(s.user_name)}</div></td>
            <td>${fmtDay(s.closed_on)}</td><td class="num">${money(s.amount)}</td></tr>`).join('')}</tbody>
        </table></div>` : '<p class="empty">No revenue in this period.</p>'}
      </div>
      <div class="card"><h2>Expenses</h2>
        <form id="expenseForm" class="expense-form">
          <div><label>What for</label><input name="title" maxlength="120" placeholder="Office rent" required></div>
          <div><label>Category</label><input name="category" maxlength="60" placeholder="Rent"></div>
          <div><label>Amount (₹)</label><input name="amount" type="number" min="0.01" step="0.01" required></div>
          <div><label>Date</label><input name="spentOn" type="date" value="${todayStr()}" required></div>
          <button class="btn-add" type="submit">${icon('plus')} Add expense</button>
        </form>
        <div class="msg error" id="expenseMsg"></div>
        ${expenses.length ? `<div class="table-scroll"><table>
          <thead><tr><th>Expense</th><th>Date</th><th class="num">Amount</th><th></th></tr></thead>
          <tbody>${expenses.map((x) => `<tr>
            <td><b>${esc(x.title)}</b><div class="muted">${esc(x.category || '')}</div></td>
            <td>${fmtDay(x.spent_on)}</td><td class="num">${money(x.amount)}</td>
            <td class="actions"><button class="btn-del" data-act="del-expense" data-id="${x.id}" data-name="${esc(x.title)}">Delete</button></td>
          </tr>`).join('')}</tbody>
        </table></div>` : '<p class="empty">No expenses in this period.</p>'}
      </div>
    </div>`;
  endPage('finance');
}

// ================= leads =================
async function renderLeads() {
  const conf = state.leads;
  const { from, to } = rangeOf(conf);
  const params = new URLSearchParams();
  if (conf.stage !== 'all') params.set('stage', conf.stage);
  if (conf.stage === 'quotation' && conf.quotation) params.set('quotation', conf.quotation);
  if (conf.q) params.set('q', conf.q);
  if (conf.owner) params.set('owner', conf.owner);
  if (from) params.set('from', from);
  if (to) params.set('to', to);

  startPage('leads');
  const { leads, counts, quotation } = await api(`/api/leads?${params}`);

  const tabs = [{ key: 'all', label: 'All Leads' }, ...state.stages].map((s) => `
    <button class="stage-tab s-${s.key} ${conf.stage === s.key ? 'active' : ''}"
            data-act="stage-tab" data-stage="${s.key}">
      ${stageIcon(s.key)}<span class="lbl">${esc(s.label)}</span><span class="tab-count">${counts[s.key] || 0}</span>
    </button>`).join('');

  const quotationSeg = conf.stage !== 'quotation' ? '' : `
    <div class="filters"><div class="seg">
      ${[['', 'All quotations', counts.quotation], ...Object.entries(QUOTATION_LABELS).map(([k, l]) => [k, l, quotation[k]])]
        .map(([key, label, n]) => `<button data-act="quotation-tab" data-quotation="${key}"
          class="${conf.quotation === key ? 'active' : ''}">${label} (${n})</button>`).join('')}
    </div></div>`;

  view().innerHTML = `
    ${leadTabs('#/leads')}
    <div class="page-head">
      <div><h1>${isAdmin() ? 'Leads' : 'My leads'}</h1><p class="muted">${leads.length} shown</p></div>
      <button class="btn-add" data-act="new-lead">${icon('plus')} New lead</button>
    </div>

    <div class="card leads-card">
      <div class="toolbar">
        <div class="search">
          ${icon('search')}
          <input id="leadSearch" placeholder="Search name, company, phone or email" value="${esc(conf.q)}">
        </div>
        ${dateFilterBar(conf, 'leads', [['all', 'All time'], ['today', 'Today'], ['date', 'Single date'], ['range', 'Custom range']])}
        ${ownerSelect(conf.owner, { act: 'lead-owner-filter', allLabel: 'All employees' })}
      </div>
      <div class="stage-tabs">${tabs}</div>
      ${quotationSeg}

      ${leads.length ? `
      <div class="table-wrap"><table>
        <thead><tr>
          <th>Lead</th><th>Contact</th>${isAdmin() ? '<th>Owner</th>' : ''}
          <th>Stage</th><th class="num">Value</th><th>Updated</th><th></th>
        </tr></thead>
        <tbody>
          ${leads.map((l) => `
            <tr class="row-link" data-act="open-lead" data-id="${l.id}">
              <td><div class="lead-cell">
                <span class="avatar sm tinted s-${l.stage}">${esc(initials(l.name))}</span>
                <div><b>${esc(l.name)}</b><div class="muted">${esc(l.company || '—')}</div></div>
              </div></td>
              <td>${esc(l.phone || '—')}<div class="muted">${esc(l.email || '')}</div></td>
              ${isAdmin() ? `<td>${esc(l.owner_name)}</td>` : ''}
              <td>
                <select class="stage-select s-${l.stage}" data-act="set-stage" data-id="${l.id}">
                  ${stageOptions(l.stage)}
                </select>
                ${l.stage === 'quotation' ? `<select class="stage-select s-quotation" data-act="set-quotation" data-id="${l.id}" aria-label="Quotation">
                  ${Object.entries(QUOTATION_LABELS).map(([key, label]) =>
                    `<option value="${key}" ${key === l.quotation_status ? 'selected' : ''}>${label}</option>`).join('')}
                </select>` : ''}
              </td>
              <td class="num">${money(l.value)}</td>
              <td class="muted">${fmtDate(l.updated_at)}</td>
              <td class="actions">
                <button data-act="open-lead" data-id="${l.id}">Open</button>
                ${isAdmin() ? `<button class="btn-del" data-act="del-lead" data-id="${l.id}" data-name="${esc(l.name)}">Delete</button>` : ''}
              </td>
            </tr>`).join('')}
        </tbody>
      </table></div>` : '<p class="empty">No leads match this filter.</p>'}
    </div>`;
  endPage('leads');

  const search = $('#leadSearch');
  // the list re-renders while typing, so put the cursor back where the user left it
  if (conf.typing) {
    search.focus();
    search.setSelectionRange(search.value.length, search.value.length);
    conf.typing = false;
  }
  let timer;
  search.oninput = () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      state.leads.q = search.value.trim();
      state.leads.typing = document.activeElement === search;
      renderLeads();
    }, 300);
  };
}

function leadFormFields(lead = {}, { withStage = true } = {}) {
  return `
    <div class="two-col">
      <div><label>Name *</label><input name="name" value="${esc(lead.name || '')}" required></div>
      <div><label>Company</label><input name="company" value="${esc(lead.company || '')}"></div>
    </div>
    <div class="two-col">
      <div><label>Phone</label><input name="phone" value="${esc(lead.phone || '')}" placeholder="+91 9876543210"></div>
      <div><label>Email</label><input name="email" type="email" value="${esc(lead.email || '')}"></div>
    </div>
    <div class="two-col">
      <div><label>Source</label><input name="source" value="${esc(lead.source || '')}" placeholder="Referral, website, walk-in"></div>
      <div><label>Value (₹)</label><input name="value" type="number" min="0" step="1" value="${lead.value || 0}"></div>
    </div>
    <div class="two-col">
      ${withStage ? `<div><label>Stage</label><select name="stage">${stageOptions(lead.stage || 'new_lead')}</select></div>` : ''}
      <div>
        <label>Owner</label>
        ${isAdmin()
          ? `<select name="ownerId">${state.team.map((u) =>
              `<option value="${u.id}" ${String(lead.owner_id || state.me.id) === String(u.id) ? 'selected' : ''}>${esc(u.name)}</option>`).join('')}</select>`
          : `<input value="${esc(state.me.name)}" disabled>`}
      </div>
    </div>
    <label>Notes</label>
    <textarea name="notes" rows="3" placeholder="Anything worth remembering">${esc(lead.notes || '')}</textarea>`;
}

function openLeadModal() {
  openModal('New lead', `
    <form id="leadForm">
      ${leadFormFields()}
      <div class="msg error" id="leadFormMsg"></div>
      <div class="modal-actions">
        <button type="button" data-act="close-modal">Cancel</button>
        <button class="btn-add" type="submit">Create lead</button>
      </div>
    </form>`);
}

// ---------- lead popup ----------
function leadInfo(lead, sale) {
  const item = (label, value, cls = '') =>
    `<div class="${cls}"><dt>${label}</dt><dd class="${value ? '' : 'blank'}">${value || '—'}</dd></div>`;
  return `
    <dl class="info-grid">
      ${item('Phone', lead.phone ? `<a href="tel:${esc(lead.phone)}">${esc(lead.phone)}</a>` : '')}
      ${item('Email', lead.email ? `<a href="mailto:${esc(lead.email)}">${esc(lead.email)}</a>` : '')}
      ${item('Company', esc(lead.company))}
      ${item('Source', esc(lead.source))}
      ${item('Value', money(lead.value))}
      ${item('Owner', esc(lead.owner_name))}
      ${item('Created', fmtDateTime(lead.created_at))}
      ${item('Last updated', fmtDateTime(lead.updated_at))}
      ${sale ? item('Sale', `<span class="pill ok">Booked ${fmtDate(sale.closed_on)} · ${money(sale.amount)}</span>`, 'wide') : ''}
      ${sale ? item('Project', `<span class="project-line">${sale.completed_on
        ? `<span class="chip off">Completed ${fmtDay(sale.completed_on)}</span>` : '<span class="chip ok">Active</span>'}
        ${isAdmin() ? `<button data-act="project-done" data-done="${sale.completed_on ? 0 : 1}">${sale.completed_on ? 'Reopen' : 'Mark completed'}</button>` : ''}</span>`, 'wide') : ''}
      <div class="wide"><dt>Notes</dt>
        <dd class="notes ${lead.notes ? '' : 'blank'}">${esc(lead.notes) || 'No notes yet.'}</dd></div>
    </dl>`;
}

async function openLead(id) {
  if (String(state.openLeadId) !== String(id)) state.leadEditing = false;
  // keep the scroll position when the same lead redraws after an action
  const prevBody = String(state.openLeadId) === String(id) && $('#leadPop .pop-body');
  const scroll = prevBody ? prevBody.scrollTop : 0;
  state.openLeadId = id;

  const { lead, events, followups, sale } = await api(`/api/leads/${id}`);

  $('#leadPop').innerHTML = `
    <div class="pop-card" role="dialog" aria-modal="true" aria-labelledby="popTitle">
      <div class="pop-head">
        <span class="avatar tinted s-${lead.stage}">${esc(initials(lead.name))}</span>
        <div class="pop-title">
          <h2 id="popTitle">${esc(lead.name)}</h2>
          <p class="muted">${esc(lead.company || 'No company')} · Owner ${esc(lead.owner_name)}</p>
        </div>
        ${stageChip(lead.stage)}
        <button class="btn-icon" data-act="close-lead" title="Close">${icon('close')}</button>
      </div>

      <section class="pop-stage">
        <h3>Move stage</h3>
        <div class="stage-move">
          ${state.stages.map((s) => s.key === lead.stage
            ? `<button class="stage-btn s-${s.key} current" aria-pressed="true">${icon('check')}${esc(s.label)}</button>`
            : `<button class="stage-btn s-${s.key}" data-act="pop-stage" data-stage="${s.key}">${stageIcon(s.key)}${esc(s.label)}</button>`).join('')}
        </div>
        ${lead.stage === 'quotation' ? `<div class="quote-status"><b>Quotation</b><div class="seg">
          ${Object.entries(QUOTATION_LABELS).map(([key, label]) => `<button data-act="pop-quotation" data-status="${key}"
            class="${key === lead.quotation_status ? 'active' : ''}" aria-pressed="${key === lead.quotation_status}">${label}</button>`).join('')}
        </div></div>` : ''}
        <div class="msg error" id="stageMsg"></div>
      </section>

      <div class="pop-body">
        <div class="pop-col">
          <section class="pop-sec">
            <div class="sec-head">
              <h3>Lead information</h3>
              ${state.leadEditing ? '' : `<button data-act="lead-edit">${icon('edit')} Edit</button>`}
            </div>
            ${state.leadEditing ? `
              <form id="editLeadForm">
                ${leadFormFields(lead, { withStage: false })}
                <div class="msg error" id="editLeadMsg"></div>
                <div class="form-actions">
                  <button type="button" data-act="lead-edit-cancel">Cancel</button>
                  <button class="btn-add" type="submit">Save changes</button>
                </div>
              </form>` : leadInfo(lead, sale)}
          </section>

          <section class="pop-sec">
            <h3>Follow-ups</h3>
            ${followups.length ? `<ul class="list">${followups.map((f) => `
              <li class="${f.done ? 'done' : ''}">
                <label class="check">
                  <input type="checkbox" data-act="fu-done" data-id="${f.id}" ${f.done ? 'checked' : ''}>
                  <span><b class="remarks">${esc(f.title)}</b>
                    <div class="muted">${fmtDate(f.start_at)} · ${fmtTime(f.start_at)} · ${esc(f.user_name || '')}</div>
                  </span>
                </label>
                <button class="btn-del" data-act="fu-del" data-id="${f.id}">Remove</button>
              </li>`).join('')}</ul>` : '<p class="muted">No follow-ups yet.</p>'}
            <form id="followupForm" class="followup-form">
              <div><label for="fuRemarks">Remarks *</label>
                <textarea id="fuRemarks" name="remarks" rows="2" maxlength="500" placeholder="Call back about quote" required></textarea></div>
              <div><label for="fuDate">Date *</label><input id="fuDate" name="date" type="date" required></div>
              <div><label for="fuTime">Time *</label><input id="fuTime" name="time" type="time" required></div>
              <button class="btn-add" type="submit" disabled>Submit</button>
              <p class="muted hint-line">Fill in the remarks, date and time to submit.</p>
            </form>
            <div class="msg error" id="followupMsg"></div>
          </section>
        </div>

        <div class="pop-col">
          <section class="pop-sec note-sec">
            <h3>${icon('edit')} Add a note</h3>
            <form id="noteForm">
              <textarea name="note" rows="3" placeholder="Call summary, requirement, next step" required></textarea>
              <div class="msg error" id="noteMsg"></div>
              <button class="btn-add" type="submit">${icon('plus')} Add note</button>
            </form>
          </section>

          <section class="pop-sec">
            <h3>History</h3>
            <ul class="timeline">
              ${events.map((e) => `
                <li>
                  <span class="dot t-${esc(e.type)}"></span>
                  <div>
                    <div>${esc(e.detail || e.type)}</div>
                    <div class="muted">${esc(e.user_name || 'System')} · ${fmtDateTime(e.created_at)}</div>
                  </div>
                </li>`).join('')}
            </ul>
          </section>
        </div>
      </div>
    </div>`;

  $('#leadPop').classList.remove('hidden');
  document.body.classList.add('pop-open');
  $('#leadPop .pop-body').scrollTop = scroll;
}

function closeLead() {
  state.openLeadId = null;
  state.leadEditing = false;
  $('#leadPop').classList.add('hidden');
  $('#leadPop').innerHTML = '';
  document.body.classList.remove('pop-open');
}

// redraw the open popup and the page behind it after a change
async function refreshLead() {
  if (state.openLeadId) await openLead(state.openLeadId);
  return renderPage();
}

// ================= employees: people, credentials, roles & departments =================
const ACCESS_LABELS = { super_admin: 'Everything', admin: 'Leads and employees', employee: 'Own tasks and leads' };
const team = { employees: [], roles: [], departments: [], dept: '' };

function roleLabel(me) {
  return me.roleName || { super_admin: 'Super Admin', admin: 'Admin' }[me.role] || 'Employee';
}

const TEAM_TABS = [
  ['#/employees', 'badge', 'Employees'],
  ['#/employees/tasks', 'check-circle', 'Tasks'],
  ['#/employees/credentials', 'key', 'Credentials'],
];

function renderTeamPage(hash) {
  const profileId = hash.match(/^#\/employees\/(\d+)/);
  if (profileId) return renderProfile(profileId[1]);
  if (hash.startsWith('#/employees/tasks')) return renderAssignTasks();
  if (hash.startsWith('#/employees/credentials')) return renderCredentials();
  return renderEmployees();
}

const teamTabs = (current) => subTabs(TEAM_TABS, current);

async function loadTeamLists() {
  [team.roles, team.departments] = await Promise.all([api('/api/roles'), api('/api/departments')]);
}

// The lead owner pickers list active employees, so they go stale when the team changes.
async function refreshTeam() {
  state.team = await api('/api/team');
}

// The signed-in admin may have just renamed themselves or changed their own role.
async function refreshMe() {
  const me = await api('/api/me');
  if (me.role !== state.me.role) return location.reload();
  state.me = me;
  $('#userName').textContent = me.name;
  $('#userRole').textContent = roleLabel(me);
  $('#userAvatar').textContent = initials(me.name);
}

function roleOptions(selected) {
  const known = team.roles.some((r) => String(r.id) === String(selected));
  return (known ? '' : '<option value="" selected disabled>Pick a role</option>')
    + team.roles.filter((r) => canManage({ role: r.access })).map((r) =>
    `<option value="${r.id}" ${String(r.id) === String(selected) ? 'selected' : ''}>${esc(r.name)} · ${ACCESS_LABELS[r.access]}</option>`).join('');
}

const departmentOptions = (selected) => '<option value="">No department</option>' + team.departments.map((d) =>
  `<option value="${d.id}" ${String(d.id) === String(selected) ? 'selected' : ''}>${esc(d.name)}</option>`).join('');

// ---------- employees ----------
async function renderEmployees() {
  startPage('employees');
  const [employees] = await Promise.all([api('/api/employees'), loadTeamLists()]);
  team.employees = employees;
  // the filtered department may have been deleted since
  if (team.dept && !team.departments.some((d) => String(d.id) === team.dept)) team.dept = '';
  const shown = team.dept ? employees.filter((e) => String(e.department_id) === team.dept) : employees;
  const active = employees.filter((e) => e.active).length;

  view().innerHTML = `
    ${teamTabs('#/employees')}
    <div class="page-head">
      <div><h1>Employees</h1><p class="muted">${employees.length} people · ${active} active</p></div>
      <button class="btn-add" data-act="new-employee">${icon('plus')} Add employee</button>
    </div>

    <div class="card">
      ${team.departments.length ? `
      <div class="toolbar">
        <select data-act="emp-dept-filter">
          <option value="">All departments</option>
          ${team.departments.map((d) =>
            `<option value="${d.id}" ${String(d.id) === team.dept ? 'selected' : ''}>${esc(d.name)}</option>`).join('')}
        </select>
      </div>` : ''}
      ${shown.length ? `
      <div class="table-wrap"><table>
        <thead><tr>
          <th>Employee</th><th>Phone</th><th>Department</th><th>Role</th>
          <th class="num">Leads</th><th class="num">Sales</th><th>Status</th><th></th>
        </tr></thead>
        <tbody>${shown.map((e) => `
          <tr class="${e.active ? '' : 'inactive'}">
            <td>
              <a class="emp-link" href="#/employees/${e.id}"><b>${esc(e.name)}</b></a>
              ${e.employee_code ? `<span class="emp-code">${esc(e.employee_code)}</span>` : ''}
              <div class="muted">${esc(e.designation || e.email)}</div>
            </td>
            <td>${esc(e.phone)}</td>
            <td>${e.department_name ? esc(e.department_name) : '<span class="muted">—</span>'}</td>
            <td>${esc(e.role_name || '—')}<div class="muted">${ACCESS_LABELS[e.role] || ''}</div></td>
            <td class="num">${e.lead_count}</td>
            <td class="num">${e.sale_count}${isSuper() ? ` · ${money(e.sale_total)}` : ''}</td>
            <td>${e.active ? '<span class="chip ok">Active</span>' : '<span class="chip off">Disabled</span>'}</td>
            <td class="actions">
              ${canManage(e) ? `<button class="btn-ico" data-act="edit-employee" data-id="${e.id}">${icon('edit')} Edit</button>` : ''}
            </td>
          </tr>`).join('')}</tbody>
      </table></div>` : '<p class="empty">No employees in this department.</p>'}
    </div>`;
  endPage('employees');
}

// ---------- employee form: shared by add and edit ----------
let profileOptions = null;
async function loadProfileOptions() {
  profileOptions = await api('/api/profile-options');
}

const selectOptions = (list, selected, blank) =>
  `<option value="">${blank}</option>` + list.map((v) =>
    `<option ${v === selected ? 'selected' : ''}>${esc(v)}</option>`).join('');

const managerOptions = (selected, exceptId) => '<option value="">No manager</option>' + state.team
  .filter((u) => String(u.id) !== String(exceptId))
  .map((u) => `<option value="${u.id}" ${String(u.id) === String(selected) ? 'selected' : ''}>${esc(u.name)}</option>`)
  .join('');

// e is a profile from the API (snake_case), or {} for a new employee.
function employeeFormHtml(e, { creating }) {
  const o = profileOptions;
  const v = (k) => esc(e[k] || '');
  const req = creating ? ' *' : '';
  const self = !creating && e.id === state.me.id;
  return `
    <form id="${creating ? 'employeeForm' : 'editEmployeeForm'}" data-id="${e.id || ''}" class="emp-form">
      <h3 class="form-section">Basic details</h3>
      <div class="two-col">
        <div><label>Full name *</label><input name="name" value="${v('name')}" required placeholder="Priya Raman"></div>
        <div><label>Employee ID</label><input name="employeeCode" value="${creating ? esc(o.nextEmployeeCode) : v('employee_code')}" maxlength="20"></div>
      </div>
      <div class="two-col">
        <div><label>Gender${req}</label><select name="gender" ${creating ? 'required' : ''}>${selectOptions(o.gender, e.gender, 'Select')}</select></div>
        <div><label>Date of birth${req}</label><input type="date" name="dateOfBirth" value="${v('date_of_birth')}" max="${todayStr()}" ${creating ? 'required' : ''}></div>
      </div>
      <div class="two-col">
        <div><label>Blood group</label><select name="bloodGroup">${selectOptions(o.bloodGroup, e.blood_group, 'Select')}</select></div>
        <div><label>Marital status</label><select name="maritalStatus">${selectOptions(o.maritalStatus, e.marital_status, 'Select')}</select></div>
      </div>

      <h3 class="form-section">Employment details</h3>
      <div class="two-col">
        <div><label>Designation${req}</label><input name="designation" value="${v('designation')}" placeholder="Business Development Executive" ${creating ? 'required' : ''}></div>
        <div><label>Date of joining${req}</label><input type="date" name="dateOfJoining" value="${creating ? todayStr() : v('date_of_joining')}" ${creating ? 'required' : ''}></div>
      </div>
      <div class="two-col">
        <div><label>Employment type${req}</label><select name="employmentType" ${creating ? 'required' : ''}>${selectOptions(o.employmentType, e.employment_type || (creating ? 'Full-time' : ''), 'Select')}</select></div>
        <div><label>Work location</label><input name="workLocation" value="${v('work_location')}" placeholder="Chennai office"></div>
      </div>
      <div class="two-col">
        <div><label>Department</label><select name="departmentId">${departmentOptions(e.department_id || '')}</select></div>
        <div>
          <label>Role${self ? ' <span class="hint">— not your own</span>' : ''}</label>
          <select name="roleId" ${self ? 'disabled' : ''}>${roleOptions(creating ? (team.roles.find((r) => r.name === 'Employee' && r.access === 'employee') || team.roles.find((r) => r.access === 'employee') || {}).id : e.role_id)}</select>
        </div>
      </div>
      <label>Reporting manager</label>
      <select name="reportingManagerId">${managerOptions(e.reporting_manager_id, e.id)}</select>

      <h3 class="form-section">Communication details</h3>
      <div class="two-col">
        <div>
          <label>Work email *${creating ? '' : ' <span class="hint">— their login</span>'}</label>
          ${creating
            ? '<input name="email" type="email" required placeholder="priya@dualvel.com">'
            : `<input value="${v('email')}" disabled>`}
        </div>
        <div><label>Phone *</label><input name="phone" value="${v('phone')}" required placeholder="+91 9876543210"></div>
      </div>
      <div class="two-col">
        <div><label>Personal email</label><input name="personalEmail" type="email" value="${v('personal_email')}"></div>
        <div><label>Alternate phone</label><input name="alternatePhone" value="${v('alternate_phone')}"></div>
      </div>
      <label>Current address${req}</label>
      <textarea name="currentAddress" rows="2" maxlength="300" ${creating ? 'required' : ''}>${v('current_address')}</textarea>
      <div class="label-row">
        <label>Permanent address</label>
        <label class="check inline"><input type="checkbox" data-act="same-address"> Same as current</label>
      </div>
      <textarea name="permanentAddress" rows="2" maxlength="300">${v('permanent_address')}</textarea>
      <div class="three-col">
        <div><label>Emergency contact${req}</label><input name="emergencyName" value="${v('emergency_name')}" placeholder="Name" ${creating ? 'required' : ''}></div>
        <div><label>Relation</label><input name="emergencyRelation" value="${v('emergency_relation')}" placeholder="Father"></div>
        <div><label>Their phone${req}</label><input name="emergencyPhone" value="${v('emergency_phone')}" ${creating ? 'required' : ''}></div>
      </div>

      <h3 class="form-section">Bank details</h3>
      <div class="two-col">
        <div><label>Account holder name</label><input name="bankAccountName" value="${v('bank_account_name')}"></div>
        <div><label>Bank name</label><input name="bankName" value="${v('bank_name')}" placeholder="HDFC Bank"></div>
      </div>
      <div class="two-col">
        <div><label>Account number</label><input name="bankAccountNumber" value="${v('bank_account_number')}" inputmode="numeric" autocomplete="off"></div>
        <div><label>IFSC</label><input name="bankIfsc" value="${v('bank_ifsc')}" placeholder="HDFC0001234" maxlength="11" style="text-transform:uppercase"></div>
      </div>
      <label>Branch</label>
      <input name="bankBranch" value="${v('bank_branch')}">

      ${creating ? `
      <h3 class="form-section">Login</h3>
      <label>Password <span class="hint">— blank generates one</span></label>
      <input name="password" placeholder="Leave blank to generate" autocomplete="new-password">
      <p class="muted" style="margin:10px 0 0">
        They sign in with the work email or phone and this password. Only an admin can change it.
      </p>` : ''}
      <div class="msg error" id="${creating ? 'employeeMsg' : 'editEmployeeMsg'}"></div>
      <div class="modal-actions">
        <button type="button" data-act="close-modal">Cancel</button>
        <button class="btn-add" type="submit">${creating ? 'Create employee' : 'Save changes'}</button>
      </div>
    </form>`;
}

async function openEditEmployeeModal(id) {
  const [e] = await Promise.all([api(`/api/employees/${id}/profile`), loadProfileOptions(), loadTeamLists()]);
  openModal(`Edit ${e.name}`, employeeFormHtml(e, { creating: false }), { wide: true });
}

async function openEmployeeModal() {
  await loadProfileOptions();
  openModal('Add employee', employeeFormHtml({}, { creating: true }), { wide: true });
}

// ---------- profile page: your own (#/profile) or, for admins, anyone's (#/employees/:id) ----------
async function renderProfile(id) {
  startPage('profile');
  const p = await api(id ? `/api/employees/${id}/profile` : '/api/me/profile');
  const item = (label, value, cls = '') =>
    `<div class="${cls}"><dt>${label}</dt><dd class="${value ? '' : 'blank'}">${value || 'Not added'}</dd></div>`;
  const tel = (n) => (n ? `<a href="tel:${esc(n)}">${esc(n)}</a>` : '');
  const mail = (m) => (m ? `<a href="mailto:${esc(m)}">${esc(m)}</a>` : '');
  const section = (ic, title, body) =>
    `<section class="card"><div class="card-head"><h2>${icon(ic)} ${title}</h2></div><dl class="info-grid">${body}</dl></section>`;
  const emergency = [p.emergency_name, p.emergency_relation && `(${p.emergency_relation})`].filter(Boolean).map(esc).join(' ');
  const canEdit = canManage(p);

  view().innerHTML = `
    ${id ? `<a class="back-link" href="#/employees">${icon('back')} Employees</a>` : ''}
    <div class="profile-head">
      <span class="avatar xl">${esc(initials(p.name))}</span>
      <div class="profile-title">
        <h1>${esc(p.name)} ${p.employee_code ? `<span class="emp-code">${esc(p.employee_code)}</span>` : ''}</h1>
        <p class="muted">${[p.designation, p.department_name].filter(Boolean).map(esc).join(' · ') || esc(p.role_name || '')}</p>
        <div class="profile-chips">
          ${p.active ? '<span class="chip ok">Active</span>' : '<span class="chip off">Disabled</span>'}
          ${p.role_name ? `<span class="chip">${esc(p.role_name)}</span>` : ''}
          ${p.employment_type ? `<span class="chip">${esc(p.employment_type)}</span>` : ''}
        </div>
      </div>
      ${canEdit ? `<button class="btn-add" data-act="edit-employee" data-id="${p.id}">${icon('edit')} Edit profile</button>` : ''}
    </div>

    <div class="profile-grid">
      ${section('user', 'Basic details', `
        ${item('Full name', esc(p.name))}
        ${item('Employee ID', esc(p.employee_code))}
        ${item('Gender', esc(p.gender))}
        ${item('Date of birth', fmtDay(p.date_of_birth))}
        ${item('Blood group', esc(p.blood_group))}
        ${item('Marital status', esc(p.marital_status))}`)}
      ${section('badge', 'Employment details', `
        ${item('Designation', esc(p.designation))}
        ${item('Department', esc(p.department_name))}
        ${item('Role', esc(p.role_name))}
        ${item('Employment type', esc(p.employment_type))}
        ${item('Date of joining', fmtDay(p.date_of_joining))}
        ${item('Work location', esc(p.work_location))}
        ${item('Reporting manager', esc(p.reporting_manager_name))}
        ${item('Last sign-in', fmtDateTime(p.last_login_at))}`)}
      ${section('phone', 'Communication details', `
        ${item('Work email', mail(p.email))}
        ${item('Phone', tel(p.phone))}
        ${item('Personal email', mail(p.personal_email))}
        ${item('Alternate phone', tel(p.alternate_phone))}
        ${item('Current address', esc(p.current_address), 'wide pre')}
        ${item('Permanent address', esc(p.permanent_address), 'wide pre')}
        ${item('Emergency contact', emergency)}
        ${item('Emergency phone', tel(p.emergency_phone))}`)}
      ${section('bank', 'Bank details', `
        ${item('Account holder', esc(p.bank_account_name))}
        ${item('Bank', esc(p.bank_name))}
        ${item('Account number', esc(p.bank_account_number))}
        ${item('IFSC', esc(p.bank_ifsc))}
        ${item('Branch', esc(p.bank_branch), 'wide')}`)}
    </div>
    ${canEdit || id ? '' : '<p class="muted card-note">To change any of these details, ask an admin.</p>'}`;
  endPage('profile');
}

function showCredentials(title, { name, email, password }) {
  openModal(title, `
    <p class="muted">Hand these over now — the password is not shown again. Only an admin can change it.</p>
    <div class="cred">
      <div><span class="muted">Name</span><b>${esc(name)}</b></div>
      <div><span class="muted">Login</span><b>${esc(email)}</b></div>
      <div><span class="muted">Password</span><b class="pw">${esc(password)}</b></div>
    </div>
    <div class="modal-actions">
      <button data-act="copy" data-copy="${esc(`${email} / ${password}`)}">${icon('copy')} Copy</button>
      <button class="btn-add" data-act="close-modal">Done</button>
    </div>`);
}

// ---------- credentials ----------
async function renderCredentials() {
  startPage('credentials');
  const employees = await api('/api/employees');

  view().innerHTML = `
    ${teamTabs('#/employees/credentials')}
    <div class="page-head">
      <div><h1>Credentials</h1><p class="muted">Logins, passwords and trusted devices.</p></div>
    </div>

    <div class="card">
      <p class="muted card-note">
        Employees sign in with their email or phone. The first sign-in on a new device asks for a code
        sent to their email; forgetting their devices makes every device ask again.
        Employees cannot change their password: set a new one for them here.
      </p>
      <div class="table-wrap"><table>
        <thead><tr>
          <th>Employee</th><th>Login</th><th>Last sign-in</th>
          <th class="num">Devices</th><th>Access</th><th></th>
        </tr></thead>
        <tbody>${employees.map((e) => `
          <tr class="${e.active ? '' : 'inactive'}">
            <td><b>${esc(e.name)}</b><div class="muted">${esc(e.role_name || '')}</div></td>
            <td>${esc(e.email)}<div class="muted">${esc(e.phone)}</div></td>
            <td>${e.last_login_at ? fmtDateTime(e.last_login_at) : '<span class="muted">Never</span>'}</td>
            <td class="num">${e.device_count}</td>
            <td>${e.active ? '<span class="chip ok">Active</span>' : '<span class="chip off">Disabled</span>'}</td>
            <td class="actions">
              ${canManage(e) ? `<button class="btn-ico" data-act="reset-pw" data-id="${e.id}" data-name="${esc(e.name)}"
                      data-email="${esc(e.email)}">${icon('key')} Change password</button>
              <button data-act="forget-devices" data-id="${e.id}" data-name="${esc(e.name)}"
                      ${e.device_count ? '' : 'disabled'}>Forget devices</button>
              ${e.id === state.me.id ? '' : `<button data-act="toggle-active" data-id="${e.id}" data-active="${e.active ? 0 : 1}">
                 ${e.active ? 'Disable' : 'Enable'}</button>`}` : '<span class="muted">Managed by a Super Admin</span>'}
            </td>
          </tr>`).join('')}</tbody>
      </table></div>
    </div>`;
  endPage('credentials');
}

// ================= settings: roles & departments (Super Admin) =================
async function renderSettings() {
  startPage('settings');
  await loadTeamLists();

  view().innerHTML = `
    <div class="page-head">
      <div><h1>Settings</h1>
        <p class="muted">A role decides what someone can see. A department groups people together.</p></div>
    </div>

    <div class="two-up team-split">
      <div class="card">
        <h2>Roles</h2>
        <div class="table-scroll"><table>
          <thead><tr><th>Role</th><th>Can see</th><th class="num">People</th><th></th></tr></thead>
          <tbody>${team.roles.map((r) => `
            <tr>
              <td><b>${esc(r.name)}</b></td>
              <td><span class="${r.access === 'super_admin' ? 'pill' : 'chip'}">${ACCESS_LABELS[r.access]}</span></td>
              <td class="num">${r.members}</td>
              <td class="actions">
                <button data-act="edit-role" data-id="${r.id}">Edit</button>
                <button class="btn-del" data-act="del-role" data-id="${r.id}" data-name="${esc(r.name)}"
                  ${r.members ? 'disabled title="Move its employees to another role first"' : ''}>Delete</button>
              </td>
            </tr>`).join('')}</tbody>
        </table></div>
        <form id="roleForm" class="inline-form">
          <input name="name" placeholder="New role, e.g. Team Lead" maxlength="40" required>
          <select name="access">
            ${['employee', 'admin', 'super_admin'].map((a) => `<option value="${a}">${ACCESS_LABELS[a]}</option>`).join('')}
          </select>
          <button class="btn-add" type="submit">${icon('plus')} Add</button>
        </form>
        <div class="msg error" id="roleMsg"></div>
        <p class="muted card-note">
          <b>${ACCESS_LABELS.super_admin}</b> includes finance, settings and admin accounts.
          <b>${ACCESS_LABELS.admin}</b> covers every lead, employee accounts and messages, but no finance or settings.
          <b>${ACCESS_LABELS.employee}</b> covers their follow-ups, the leads assigned to them and their profile.
          One role of each kind always stays.
        </p>
      </div>

      <div class="card">
        <h2>Departments</h2>
        ${team.departments.length ? `<div class="table-scroll"><table>
          <thead><tr><th>Department</th><th class="num">People</th><th></th></tr></thead>
          <tbody>${team.departments.map((d) => `
            <tr>
              <td><b>${esc(d.name)}</b></td>
              <td class="num">${d.members}</td>
              <td class="actions">
                <button data-act="edit-dept" data-id="${d.id}">Edit</button>
                <button class="btn-del" data-act="del-dept" data-id="${d.id}" data-name="${esc(d.name)}"
                        data-members="${d.members}">Delete</button>
              </td>
            </tr>`).join('')}</tbody>
        </table></div>` : '<p class="empty">No departments yet.</p>'}
        <form id="deptForm" class="inline-form">
          <input name="name" placeholder="New department, e.g. Marketing" maxlength="40" required>
          <button class="btn-add" type="submit">${icon('plus')} Add</button>
        </form>
        <div class="msg error" id="deptMsg"></div>
      </div>
    </div>`;
  endPage('settings');
}

function openRoleModal(id) {
  const r = team.roles.find((x) => String(x.id) === String(id));
  if (!r) return;
  openModal('Edit role', `
    <form id="editRoleForm" data-id="${r.id}">
      <label>Name</label>
      <input name="name" value="${esc(r.name)}" maxlength="40" required>
      <label>Can see</label>
      <select name="access">
        ${Object.entries(ACCESS_LABELS).map(([key, label]) =>
          `<option value="${key}" ${key === r.access ? 'selected' : ''}>${label}</option>`).join('')}
      </select>
      ${r.members ? `<p class="muted">Applies straight away to its ${r.members} employee${r.members === 1 ? '' : 's'}.</p>` : ''}
      <div class="msg error" id="editRoleMsg"></div>
      <div class="modal-actions">
        <button type="button" data-act="close-modal">Cancel</button>
        <button class="btn-add" type="submit">Save</button>
      </div>
    </form>`);
}

function openDeptModal(id) {
  const d = team.departments.find((x) => String(x.id) === String(id));
  if (!d) return;
  openModal('Edit department', `
    <form id="editDeptForm" data-id="${d.id}">
      <label>Name</label>
      <input name="name" value="${esc(d.name)}" maxlength="40" required>
      <div class="msg error" id="editDeptMsg"></div>
      <div class="modal-actions">
        <button type="button" data-act="close-modal">Cancel</button>
        <button class="btn-add" type="submit">Save</button>
      </div>
    </form>`);
}

// Only admins set passwords: a typed one, or a generated one when left blank.
function openPasswordModal({ id, name, email }) {
  openModal(`Change password for ${name}`, `
    <form id="setPasswordForm" data-id="${id}" data-name="${esc(name)}" data-email="${esc(email)}">
      <label>New password <span class="hint">— blank generates one</span></label>
      <input name="password" autocomplete="new-password" placeholder="Leave blank to generate">
      <p class="muted">At least 10 characters, with upper and lower case, a number and a symbol.
        Their current password stops working and they are signed out.</p>
      <div class="msg error" id="setPasswordMsg"></div>
      <div class="modal-actions">
        <button type="button" data-act="close-modal">Cancel</button>
        <button class="btn-add" type="submit">Change password</button>
      </div>
    </form>`);
}

// ================= modal plumbing =================
function openModal(title, bodyHtml, { wide = false } = {}) {
  $('#modal').innerHTML = `
    <div class="modal-card ${wide ? 'wide' : ''}">
      <div class="modal-head">
        <h2>${esc(title)}</h2>
        <button class="btn-icon" data-act="close-modal">${icon('close')}</button>
      </div>
      ${bodyHtml}
    </div>`;
  $('#modal').classList.remove('hidden');
}
const closeModal = () => $('#modal').classList.add('hidden');

const formData = (form) => Object.fromEntries(new FormData(form).entries());

// ================= events =================
document.addEventListener('click', async (e) => {
  const el = e.target.closest('[data-act]');
  if (!el) return;
  const act = el.dataset.act;
  const id = el.dataset.id;

  if (act === 'close-modal') return closeModal();
  if (act === 'close-lead') return closeLead();
  if (act === 'new-lead') return openLeadModal();
  if (act === 'new-employee') return openEmployeeModal();
  if (act === 'edit-employee') return openEditEmployeeModal(id);
  if (act === 'edit-role') return openRoleModal(id);
  if (act === 'edit-dept') return openDeptModal(id);
  if (act === 'open-lead') return openLead(id);

  if (act === 'lead-edit' || act === 'lead-edit-cancel') {
    state.leadEditing = act === 'lead-edit';
    return openLead(state.openLeadId);
  }

  if (act === 'pop-stage' || act === 'pop-quotation' || act === 'project-done') {
    const buttons = el.parentElement.querySelectorAll('button');
    buttons.forEach((b) => { b.disabled = true; });
    const [path, body] = {
      'pop-stage': ['', { stage: el.dataset.stage }],
      'pop-quotation': ['', { quotationStatus: el.dataset.status }],
      'project-done': ['/project', { completed: el.dataset.done === '1' }],
    }[act];
    try {
      await api(`/api/leads/${state.openLeadId}${path}`, { method: 'PATCH', body });
    } catch (err) {
      buttons.forEach((b) => { b.disabled = false; });
      $('#stageMsg').textContent = err.message;
      return;
    }
    return refreshLead();
  }

  if (act === 'go-stage') {
    e.preventDefault();
    // the tile counted every lead, so drop any filter left on the Leads page
    Object.assign(state.leads, { stage: el.dataset.stage, quotation: el.dataset.quotation || '', mode: 'all', q: '', owner: '' });
    location.hash = '#/leads';
    return;
  }

  if (act === 'quotation-tab') { state.leads.quotation = el.dataset.quotation; return renderLeads(); }
  if (act === 'fin-all') { state.finance.month = ''; return renderFinance(); }

  if (act === 'del-task') {
    if (!confirm(`Delete the task "${el.dataset.name}"?`)) return;
    try {
      await api(`/api/tasks/${id}`, { method: 'DELETE' });
    } catch (err) { return alert(err.message); }
    return renderPage();
  }

  if (act === 'del-expense') {
    if (!confirm(`Delete the expense "${el.dataset.name}"?`)) return;
    try {
      await api(`/api/expenses/${id}`, { method: 'DELETE' });
    } catch (err) { return alert(err.message); }
    return renderFinance();
  }

  if (act === 'stage-tab') { state.leads.stage = el.dataset.stage; return renderLeads(); }

  if (act === 'date-mode') {
    const conf = state[el.dataset.scope];
    conf.mode = el.dataset.mode;
    return renderLeads();
  }

  if (act === 'copy') {
    try {
      await navigator.clipboard.writeText(el.dataset.copy);
      el.textContent = 'Copied';
    } catch { el.textContent = 'Copy failed'; }
    return;
  }

  if (act === 'del-lead') {
    if (!confirm(`Delete lead "${el.dataset.name}"? This also removes its notes, follow-ups and sale.`)) return;
    await api(`/api/leads/${id}`, { method: 'DELETE' });
    return renderLeads();
  }

  if (act === 'fu-del') {
    await api(`/api/followups/${id}`, { method: 'DELETE' });
    return refreshLead();
  }

  if (act === 'toggle-active') {
    try {
      await api(`/api/employees/${id}`, { method: 'PATCH', body: { active: el.dataset.active === '1' } });
    } catch (err) { return alert(err.message); }
    await refreshTeam();
    return renderPage();
  }

  if (act === 'reset-pw') return openPasswordModal(el.dataset);

  if (act === 'forget-devices') {
    if (!confirm(`Forget ${el.dataset.name}'s trusted devices? Their next sign-in on any device asks for an emailed code.`)) return;
    try {
      await api(`/api/employees/${id}/devices`, { method: 'DELETE' });
    } catch (err) { return alert(err.message); }
    return renderPage();
  }

  if (act === 'del-role') {
    if (!confirm(`Delete the role "${el.dataset.name}"?`)) return;
    try {
      await api(`/api/roles/${id}`, { method: 'DELETE' });
    } catch (err) { return alert(err.message); }
    return renderPage();
  }

  if (act === 'del-dept') {
    const n = Number(el.dataset.members);
    const left = n ? ` Its ${n} employee${n === 1 ? '' : 's'} will be left without a department.` : '';
    if (!confirm(`Delete the department "${el.dataset.name}"?${left}`)) return;
    try {
      await api(`/api/departments/${id}`, { method: 'DELETE' });
    } catch (err) { return alert(err.message); }
    return renderPage();
  }
});

document.addEventListener('change', async (e) => {
  const el = e.target.closest('[data-act]');
  if (!el) return;
  const act = el.dataset.act;

  if (act === 'set-stage') {
    try {
      await api(`/api/leads/${el.dataset.id}`, { method: 'PATCH', body: { stage: el.value } });
      return renderLeads();
    } catch (err) { alert(err.message); return renderLeads(); }
  }

  if (act === 'set-quotation') {
    try {
      await api(`/api/leads/${el.dataset.id}`, { method: 'PATCH', body: { quotationStatus: el.value } });
    } catch (err) { alert(err.message); }
    return renderLeads();
  }

  if (act === 'fin-month') { state.finance.month = el.value; return renderFinance(); }

  if (act === 'emp-dept-filter') { team.dept = el.value; return renderEmployees(); }

  if (act === 'same-address') {
    const form = el.closest('form');
    form.permanentAddress.value = el.checked ? form.currentAddress.value : '';
    form.permanentAddress.readOnly = el.checked;
    return;
  }

  if (act === 'task-done') {
    try {
      await api(`/api/tasks/${el.dataset.id}`, { method: 'PATCH', body: { done: el.checked } });
    } catch (err) { alert(err.message); }
    return renderPage();
  }

  if (act === 'fu-done') {
    await api(`/api/followups/${el.dataset.id}`, { method: 'PATCH', body: { done: el.checked } });
    return refreshLead();
  }

  if (act === 'lead-owner-filter') { state.leads.owner = el.value; return renderLeads(); }

  const conf = state[el.dataset.scope || ''];
  if (act === 'date-one') { conf.date = el.value; }
  if (act === 'date-from') { conf.from = el.value; }
  if (act === 'date-to') { conf.to = el.value; }
  if (act.startsWith('date-')) return renderLeads();
});

// A follow-up can be submitted only once its remarks, date and time are all filled in.
document.addEventListener('input', (e) => {
  const form = e.target.closest('#followupForm');
  if (!form) return;
  const { remarks, date, time } = formData(form);
  form.querySelector('[type=submit]').disabled = !(remarks.trim() && date && time);
});

document.addEventListener('submit', async (e) => {
  const form = e.target;
  e.preventDefault();
  const fail = (sel, err) => { $(sel).textContent = err.message; };

  if (form.id === 'leadForm') {
    try {
      await api('/api/leads', { method: 'POST', body: formData(form) });
      closeModal();
      return location.hash === '#/leads' ? renderLeads() : (location.hash = '#/leads');
    } catch (err) { return fail('#leadFormMsg', err); }
  }

  if (form.id === 'editLeadForm') {
    try {
      await api(`/api/leads/${state.openLeadId}`, { method: 'PATCH', body: formData(form) });
      state.leadEditing = false;
      return refreshLead();
    } catch (err) { return fail('#editLeadMsg', err); }
  }

  if (form.id === 'noteForm') {
    try {
      await api(`/api/leads/${state.openLeadId}/notes`, { method: 'POST', body: formData(form) });
      return refreshLead();
    } catch (err) { return fail('#noteMsg', err); }
  }

  if (form.id === 'followupForm') {
    try {
      await api('/api/followups', { method: 'POST', body: { leadId: state.openLeadId, ...formData(form) } });
      return refreshLead();
    } catch (err) { return fail('#followupMsg', err); }
  }

  if (form.id === 'messageForm') {
    try {
      await api('/api/messages', { method: 'POST', body: formData(form) });
    } catch (err) { return fail('#messageMsg', err); }
    return renderMessages();
  }

  if (form.id === 'taskForm') {
    try {
      await api('/api/tasks', { method: 'POST', body: formData(form) });
    } catch (err) { return fail('#taskMsg', err); }
    return renderAssignTasks();
  }

  if (form.id === 'expenseForm') {
    try {
      await api('/api/expenses', { method: 'POST', body: formData(form) });
    } catch (err) { return fail('#expenseMsg', err); }
    return renderFinance();
  }

  if (form.id === 'setPasswordForm') {
    const { id, name, email } = form.dataset;
    let password;
    try {
      ({ password } = await api(`/api/employees/${id}/password`, { method: 'POST', body: formData(form) }));
    } catch (err) { return fail('#setPasswordMsg', err); }
    return showCredentials('New password', { name, email, password });
  }

  if (form.id === 'employeeForm') {
    let created;
    try {
      created = await api('/api/employees', { method: 'POST', body: formData(form) });
    } catch (err) { return fail('#employeeMsg', err); }
    // the password is shown only now, so show it before anything else can fail
    showCredentials('Login created', created);
    await refreshTeam();
    return renderEmployees();
  }

  if (form.id === 'editEmployeeForm') {
    try {
      await api(`/api/employees/${form.dataset.id}`, { method: 'PATCH', body: formData(form) });
    } catch (err) { return fail('#editEmployeeMsg', err); }
    closeModal();
    await Promise.all([refreshTeam(), refreshMe()]);
    return renderPage();
  }

  if (form.id === 'roleForm' || form.id === 'deptForm') {
    const isRole = form.id === 'roleForm';
    try {
      await api(isRole ? '/api/roles' : '/api/departments', { method: 'POST', body: formData(form) });
    } catch (err) { return fail(isRole ? '#roleMsg' : '#deptMsg', err); }
    return renderSettings();
  }

  if (form.id === 'editRoleForm' || form.id === 'editDeptForm') {
    const isRole = form.id === 'editRoleForm';
    try {
      await api(`/api/${isRole ? 'roles' : 'departments'}/${form.dataset.id}`, { method: 'PATCH', body: formData(form) });
    } catch (err) { return fail(isRole ? '#editRoleMsg' : '#editDeptMsg', err); }
    closeModal();
    if (isRole) await refreshMe();
    return renderSettings();
  }
});

$('#leadPop').onclick = (e) => { if (e.target.id === 'leadPop') closeLead(); };
$('#modal').onclick = (e) => { if (e.target.id === 'modal') closeModal(); };
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return;
  // close the topmost layer only
  if (!$('#modal').classList.contains('hidden')) return closeModal();
  closeLead();
});

$('#profileBtn').onclick = () => { location.hash = '#/profile'; };
$('#logoutBtn').onclick = async () => {
  await fetch('/api/logout', { method: 'POST' });
  location.href = '/admin';
};
