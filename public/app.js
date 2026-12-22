/* DualVel CRM — single-page shell: dashboard, BDE (leads), employees. */

const $ = (sel, root = document) => root.querySelector(sel);
const view = () => $('#view');
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g,
  (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const pad = (n) => String(n).padStart(2, '0');
const todayStr = () => { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const money = (n) => '₹' + new Intl.NumberFormat('en-IN', { maximumFractionDigits: 0 }).format(Number(n) || 0);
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
  leads: { stage: 'all', q: '', owner: '', mode: 'all', date: todayStr(), from: todayStr(), to: todayStr() },
  openLeadId: null,
  leadEditing: false,
};

const initials = (name) => String(name || '?').trim().split(/\s+/).slice(0, 2)
  .map((w) => w[0]).join('').toUpperCase();

// each stage gets an icon that reads like its name, next to its colour
const STAGE_ICONS = {
  all: 'grid', new_lead: 'user-plus', rnr: 'phone-off', follow_up: 'clock',
  prospect: 'target', hot_prospect: 'flame', converted: 'check-circle', junk: 'trash',
};
const stageIcon = (key) => icon(STAGE_ICONS[key] || 'users');

const greeting = () => {
  const h = new Date().getHours();
  return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
};
const pct = (part, whole) => (whole > 0 ? Math.round((part / whole) * 100) : 0);
const progress = (part, whole) =>
  `<div class="progress"><i class="${part > 0 ? '' : 'zero'}" style="width:${pct(part, whole)}%"></i></div>`;

// Re-rendering the page that is already on screen keeps it until fresh data arrives, so
// refreshes behind the lead popup and filter clicks don't flash "Loading…".
function startPage(page) {
  if (view().dataset.page !== page) view().innerHTML = '<div class="loading">Loading…</div>';
}
const endPage = (page) => { view().dataset.page = page; };

const stageLabel = (key) => (state.stages.find((s) => s.key === key) || {}).label || key;
const isAdmin = () => state.me && state.me.role === 'admin';

async function api(path, options = {}) {
  const res = await fetch(path, {
    headers: { 'Content-Type': 'application/json' },
    ...options,
    ...(options.body ? { body: JSON.stringify(options.body) } : {}),
  });
  if (res.status === 401) { location.href = '/admin'; throw new Error('Not logged in'); }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (data.passwordChangeRequired) { location.hash = '#/password'; }
    throw Object.assign(new Error(data.error || 'Something went wrong'), { data });
  }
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

  if (state.me.mustChangePassword) {
    $('#topNav').innerHTML = '';
    renderPasswordView(true);
    return;
  }

  const meta = await api('/api/meta');
  state.stages = meta.stages;
  state.team = await api('/api/team');

  renderNav();
  window.addEventListener('hashchange', route);
  route();
}

function renderNav() {
  const items = [
    ['#/dashboard', 'grid', 'Dashboard'],
    ['#/leads', 'users', 'BDE'],
    ...(isAdmin() ? [['#/employees', 'badge', 'Employees']] : []),
  ];
  const current = location.hash || '#/dashboard';
  $('#topNav').innerHTML = items.map(([href, ic, label]) =>
    `<a href="${href}" class="nav-item ${current.startsWith(href) ? 'active' : ''}">
       ${icon(ic)}<span>${label}</span></a>`).join('');
}

function route() {
  renderNav();
  closeLead();
  renderPage();
}

function renderPage() {
  const hash = location.hash || '#/dashboard';
  if (hash.startsWith('#/leads')) return renderLeads();
  if (hash.startsWith('#/employees')) return isAdmin() ? renderTeamPage(hash) : renderDashboard();
  if (hash.startsWith('#/password')) return renderPasswordView(false);
  if (hash.startsWith('#/profile')) return renderProfile(null);
  return renderDashboard();
}

// ================= dashboard =================
async function renderDashboard() {
  startPage('dashboard');
  const d = await api('/api/dashboard');
  const by = d.byStage;
  const converted = by.converted || 0;
  const hot = by.hot_prospect || 0;
  const open = d.totalLeads - converted - (by.junk || 0);
  const fuTotal = d.todayFollowups.length;
  const fuDone = d.todayFollowups.filter((f) => f.done).length;
  const firstName = String(state.me.name || '').trim().split(/\s+/)[0];
  const today = new Date().toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long' });

  const goLink = (stage, label) =>
    `<a class="link-more" href="#/leads" data-act="go-stage" data-stage="${stage}">${label}${icon('chevron')}</a>`;
  const ovCard = (cls, ic, title, link, value, foot) => `
    <div class="ov-card ${cls}">
      <div class="ov-head"><span class="ico-chip">${icon(ic)}</span>${title}${link}</div>
      <div class="ov-value">${value}</div>
      <div class="ov-foot">${foot}</div>
    </div>`;
  const row = (label, value) => `<div class="ov-row"><span>${label}</span><b>${value}</b></div>`;

  view().innerHTML = `
    <div class="page-head">
      <div>
        <h1>${greeting()}, ${esc(firstName)} <span class="wave">👋</span></h1>
        <p class="muted">${isAdmin()
          ? "Here's a look at the team's pipeline today."
          : "Here's a look at your leads and follow-ups today."}</p>
      </div>
      <button class="btn-add" data-act="new-lead">${icon('plus')} New lead</button>
    </div>

    <div class="overview">
      ${ovCard('s-converted', 'trend', 'Conversion', goLink('converted', 'View'),
        `${pct(converted, d.totalLeads)}%`,
        row('Converted leads', `${converted} / ${d.totalLeads}`) + progress(converted, d.totalLeads))}
      ${ovCard('s-prospect', 'clock', 'Follow-ups today', '',
        `${fuTotal}<small>scheduled</small>`,
        row('Completed', `${fuDone} / ${fuTotal}`) + progress(fuDone, fuTotal))}
      ${ovCard('s-hot_prospect', 'rupee', 'Open pipeline', goLink('hot_prospect', 'Hot'),
        money(d.openValue),
        row('Hot prospects', `${hot} / ${open}`) + progress(hot, open))}
      ${ovCard('s-all', 'calendar', 'This month', '',
        money(d.month.amount),
        row('Deals closed', d.month.deals)
          + (d.employees != null ? row('Active employees', d.employees) : row('Total leads', d.totalLeads)))}
    </div>

    <div class="section-title"><h2>Pipeline</h2>${goLink('all', 'All leads')}</div>
    <div class="stage-tiles">
      ${state.stages.map((s) => `
        <a class="stage-tile s-${s.key}" href="#/leads" data-act="go-stage" data-stage="${s.key}">
          <span class="tile-badge">${stageIcon(s.key)}</span>
          <span class="tile-text"><span class="n">${by[s.key] || 0}</span><span class="l">${esc(s.label)}</span></span>
          <svg class="i chev"><use href="#i-chevron"/></svg>
        </a>`).join('')}
    </div>

    <div class="two-up">
      <div class="card">
        <div class="card-head">
          <h2><span class="ico-chip s-prospect">${icon('calendar')}</span>Today's follow-ups</h2>
          <span class="muted">${today}</span>
        </div>
        ${fuTotal ? `<ul class="sched">${d.todayFollowups.map((f) => `
          <li class="${f.done ? 'done' : ''}">
            <span class="sched-time">${fmtTime(f.start_at)}</span>
            <label class="check">
              <span class="grow"><b>${esc(f.title)}</b>
                <div class="muted">${esc(f.lead_name)} · until ${fmtTime(f.end_at)}</div></span>
              <input type="checkbox" data-act="fu-done" data-id="${f.id}" ${f.done ? 'checked' : ''} title="Mark done">
            </label>
          </li>`).join('')}</ul>` : '<p class="empty">Nothing scheduled today.</p>'}
      </div>

      <div class="card">
        <div class="card-head">
          <h2><span class="ico-chip">${icon('users')}</span>Recently updated</h2>
          ${goLink('all', 'View all')}
        </div>
        ${d.recentLeads.length ? `<ul class="people">${d.recentLeads.map((l) => `
          <li data-act="open-lead" data-id="${l.id}">
            <span class="avatar sm tinted s-${l.stage}">${esc(initials(l.name))}</span>
            <div class="grow"><b>${esc(l.name)}</b><span class="muted">${esc(l.company || '—')}</span></div>
            ${stageChip(l.stage)}
            <span class="num">${money(l.value)}</span>
          </li>`).join('')}</ul>` : '<p class="empty">No leads yet.</p>'}
      </div>
    </div>`;
  endPage('dashboard');
}

// ================= leads =================
async function renderLeads() {
  const conf = state.leads;
  const { from, to } = rangeOf(conf);
  const params = new URLSearchParams();
  if (conf.stage !== 'all') params.set('stage', conf.stage);
  if (conf.q) params.set('q', conf.q);
  if (conf.owner) params.set('owner', conf.owner);
  if (from) params.set('from', from);
  if (to) params.set('to', to);

  startPage('leads');
  const { leads, counts } = await api(`/api/leads?${params}`);

  const tabs = [{ key: 'all', label: 'All Leads' }, ...state.stages].map((s) => `
    <button class="stage-tab s-${s.key} ${conf.stage === s.key ? 'active' : ''}"
            data-act="stage-tab" data-stage="${s.key}">
      ${stageIcon(s.key)}<span class="lbl">${esc(s.label)}</span><span class="tab-count">${counts[s.key] || 0}</span>
    </button>`).join('');

  view().innerHTML = `
    <div class="page-head">
      <div><h1>BDE</h1><p class="muted">${leads.length} shown</p></div>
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
  const start = `${todayStr()}T10:00`;
  const end = `${todayStr()}T10:30`;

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
                  <span><b>${esc(f.title)}</b>
                    <div class="muted">${fmtDate(f.start_at)} · ${fmtTime(f.start_at)} – ${fmtTime(f.end_at)} · ${esc(f.user_name || '')}</div>
                  </span>
                </label>
                <button class="btn-del" data-act="fu-del" data-id="${f.id}">Remove</button>
              </li>`).join('')}</ul>` : '<p class="muted">No follow-ups yet.</p>'}
            <form id="followupForm" class="followup-form">
              <div><label>Title</label><input name="title" placeholder="Call back about quote" required></div>
              <div><label>Start</label><input name="start_at" type="datetime-local" value="${start}" required></div>
              <div><label>End</label><input name="end_at" type="datetime-local" value="${end}" required></div>
              <button class="btn-add" type="submit">Add follow-up</button>
            </form>
            <div class="msg error" id="followupMsg"></div>
          </section>
        </div>

        <div class="pop-col">
          <section class="pop-sec">
            <h3>Add a note</h3>
            <form id="noteForm">
              <textarea name="note" rows="3" placeholder="Call summary, requirement, next step" required></textarea>
              <div class="msg error" id="noteMsg"></div>
              <button type="submit">Add note</button>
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
const ACCESS_LABELS = { admin: 'Full access', sales: 'Own leads only' };
const team = { employees: [], roles: [], departments: [], dept: '' };

function roleLabel(me) {
  return me.roleName || (me.role === 'admin' ? 'Administrator' : 'Sales');
}

const TEAM_TABS = [
  ['#/employees', 'badge', 'Employees'],
  ['#/employees/credentials', 'key', 'Credentials'],
  ['#/employees/roles', 'org', 'Roles &amp; Departments'],
];

function renderTeamPage(hash) {
  const profileId = hash.match(/^#\/employees\/(\d+)/);
  if (profileId) return renderProfile(profileId[1]);
  if (hash.startsWith('#/employees/credentials')) return renderCredentials();
  if (hash.startsWith('#/employees/roles')) return renderRolesDepts();
  return renderEmployees();
}

const teamTabs = (current) => `
  <nav class="sub-tabs">${TEAM_TABS.map(([href, ic, label]) =>
    `<a href="${href}" class="sub-tab ${href === current ? 'active' : ''}">${icon(ic)}<span>${label}</span></a>`).join('')}
  </nav>`;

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
  return (known ? '' : '<option value="" selected disabled>Pick a role</option>') + team.roles.map((r) =>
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
            <td class="num">${e.sale_count} · ${money(e.sale_total)}</td>
            <td>${e.active ? '<span class="chip ok">Active</span>' : '<span class="chip off">Disabled</span>'}</td>
            <td class="actions">
              <button class="btn-ico" data-act="edit-employee" data-id="${e.id}">${icon('edit')} Edit</button>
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
          <select name="roleId" ${self ? 'disabled' : ''}>${roleOptions(creating ? (team.roles.find((r) => r.access === 'sales') || {}).id : e.role_id)}</select>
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
        They sign in with the work email or phone, and must set their own password on first login.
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
  const canEdit = isAdmin();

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
    <p class="muted">Hand these over now — the password is not shown again.</p>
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
      </p>
      <div class="table-wrap"><table>
        <thead><tr>
          <th>Employee</th><th>Login</th><th>Password</th><th>Last sign-in</th>
          <th class="num">Devices</th><th>Access</th><th></th>
        </tr></thead>
        <tbody>${employees.map((e) => `
          <tr class="${e.active ? '' : 'inactive'}">
            <td><b>${esc(e.name)}</b><div class="muted">${esc(e.role_name || '')}</div></td>
            <td>${esc(e.email)}<div class="muted">${esc(e.phone)}</div></td>
            <td>${e.must_change_password
              ? '<span class="pill">Temporary</span><div class="muted">changes at next sign-in</div>'
              : '<span class="chip ok">Set by employee</span>'}</td>
            <td>${e.last_login_at ? fmtDateTime(e.last_login_at) : '<span class="muted">Never</span>'}</td>
            <td class="num">${e.device_count}</td>
            <td>${e.active ? '<span class="chip ok">Active</span>' : '<span class="chip off">Disabled</span>'}</td>
            <td class="actions">
              <button class="btn-ico" data-act="reset-pw" data-id="${e.id}" data-name="${esc(e.name)}"
                      data-email="${esc(e.email)}">${icon('key')} Reset password</button>
              <button data-act="forget-devices" data-id="${e.id}" data-name="${esc(e.name)}"
                      ${e.device_count ? '' : 'disabled'}>Forget devices</button>
              ${e.id === state.me.id ? '' : `<button data-act="toggle-active" data-id="${e.id}" data-active="${e.active ? 0 : 1}">
                 ${e.active ? 'Disable' : 'Enable'}</button>`}
            </td>
          </tr>`).join('')}</tbody>
      </table></div>
    </div>`;
  endPage('credentials');
}

// ---------- roles & departments ----------
async function renderRolesDepts() {
  startPage('roles');
  await loadTeamLists();

  view().innerHTML = `
    ${teamTabs('#/employees/roles')}
    <div class="page-head">
      <div><h1>Roles &amp; Departments</h1>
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
              <td><span class="${r.access === 'admin' ? 'pill' : 'chip'}">${ACCESS_LABELS[r.access]}</span></td>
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
            <option value="sales">${ACCESS_LABELS.sales}</option>
            <option value="admin">${ACCESS_LABELS.admin}</option>
          </select>
          <button class="btn-add" type="submit">${icon('plus')} Add</button>
        </form>
        <div class="msg error" id="roleMsg"></div>
        <p class="muted card-note">
          <b>${ACCESS_LABELS.admin}</b> sees every lead and manages employees.
          <b>${ACCESS_LABELS.sales}</b> sees only the leads assigned to them.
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
  endPage('roles');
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

// ================= password =================
function renderPasswordView(forced) {
  $('#view').innerHTML = `
    <div class="page-head"><div>
      <h1>${forced ? 'Set your password' : 'Change password'}</h1>
      <p class="muted">${forced
        ? 'This account was created by an admin. Choose your own password to continue.'
        : 'Pick something only you know.'}</p>
    </div></div>

    <div class="card narrow">
      <form id="passwordForm">
        <label>Current password</label>
        <input name="currentPassword" type="password" autocomplete="current-password" required>
        <label>New password</label>
        <input name="newPassword" type="password" autocomplete="new-password" required>
        <ul class="rules" id="pwRules">
          <li data-rule="len">10+ characters</li>
          <li data-rule="lower">Lowercase letter</li>
          <li data-rule="upper">Uppercase letter</li>
          <li data-rule="digit">Number</li>
          <li data-rule="symbol">Symbol (!@#$...)</li>
        </ul>
        <label>Re-enter new password</label>
        <input name="confirmPassword" type="password" autocomplete="new-password" required>
        <div class="msg error" id="passwordMsg"></div>
        <button class="btn-gold" type="submit">Save password</button>
      </form>
    </div>`;
  endPage('password');

  const rules = {
    len: (v) => v.length >= 10, lower: (v) => /[a-z]/.test(v), upper: (v) => /[A-Z]/.test(v),
    digit: (v) => /\d/.test(v), symbol: (v) => /[^A-Za-z0-9]/.test(v),
  };
  $('[name=newPassword]').oninput = (e) => {
    document.querySelectorAll('#pwRules li').forEach((li) =>
      li.classList.toggle('met', rules[li.dataset.rule](e.target.value)));
  };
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

  if (act === 'pop-stage') {
    el.closest('.stage-move').querySelectorAll('button').forEach((b) => { b.disabled = true; });
    try {
      await api(`/api/leads/${state.openLeadId}`, { method: 'PATCH', body: { stage: el.dataset.stage } });
    } catch (err) {
      el.closest('.stage-move').querySelectorAll('button').forEach((b) => { b.disabled = false; });
      $('#stageMsg').textContent = err.message;
      return;
    }
    return refreshLead();
  }

  if (act === 'go-stage') {
    e.preventDefault();
    state.leads.stage = el.dataset.stage;
    state.leads.mode = 'all';
    location.hash = '#/leads';
    if (location.hash === '#/leads') renderLeads();
    return;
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

  if (act === 'reset-pw') {
    if (!confirm(`Reset the password for ${el.dataset.name}? Their current one stops working.`)) return;
    const { password } = await api(`/api/employees/${id}/password`, { method: 'POST', body: {} });
    showCredentials('New password', { name: el.dataset.name, email: el.dataset.email, password });
    return renderPage();
  }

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

  if (act === 'emp-dept-filter') { team.dept = el.value; return renderEmployees(); }

  if (act === 'same-address') {
    const form = el.closest('form');
    form.permanentAddress.value = el.checked ? form.currentAddress.value : '';
    form.permanentAddress.readOnly = el.checked;
    return;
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
    return renderRolesDepts();
  }

  if (form.id === 'editRoleForm' || form.id === 'editDeptForm') {
    const isRole = form.id === 'editRoleForm';
    try {
      await api(`/api/${isRole ? 'roles' : 'departments'}/${form.dataset.id}`, { method: 'PATCH', body: formData(form) });
    } catch (err) { return fail(isRole ? '#editRoleMsg' : '#editDeptMsg', err); }
    closeModal();
    if (isRole) await refreshMe();
    return renderRolesDepts();
  }

  if (form.id === 'passwordForm') {
    try {
      await api('/api/me/password', { method: 'POST', body: formData(form) });
      state.me.mustChangePassword = false;
      $('#passwordMsg').className = 'msg ok';
      $('#passwordMsg').textContent = 'Password updated.';
      setTimeout(() => location.reload(), 800);
    } catch (err) { return fail('#passwordMsg', err); }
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

$('#passwordBtn').onclick = () => { location.hash = '#/password'; };
$('#profileBtn').onclick = () => { location.hash = '#/profile'; };
$('#logoutBtn').onclick = async () => {
  await fetch('/api/logout', { method: 'POST' });
  location.href = '/admin';
};
