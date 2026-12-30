/* The frame around the pages: the sidebar's width, the phone menu, page-open motion and
   phone-friendly tables. It only watches what app.js draws, so pages need nothing extra. */
(() => {
  const root = document.documentElement;
  const nav = document.getElementById('topNav');
  const view = document.getElementById('view');
  const leadPop = document.getElementById('leadPop');
  const toggle = document.getElementById('sideToggle');

  // ---------- sidebar: narrow on tablets, or when the person collapsed it (remembered) ----------
  const roomy = matchMedia('(min-width: 1181px)');
  const saved = () => { try { return localStorage.getItem('dv-nav') === 'mini'; } catch { return false; } };
  function sizeNav() {
    const mini = !roomy.matches || saved();
    root.classList.toggle('nav-mini', mini);
    toggle.hidden = !roomy.matches;
    toggle.setAttribute('aria-expanded', String(!mini));
    toggle.title = mini ? 'Expand menu' : 'Collapse menu';
    toggle.setAttribute('aria-label', toggle.title);
  }
  toggle.onclick = () => {
    try { localStorage.setItem('dv-nav', saved() ? 'full' : 'mini'); } catch { /* private mode: not remembered */ }
    sizeNav();
  };
  roomy.addEventListener('change', sizeNav);
  sizeNav();

  // app.js redraws the menu on every page change: mark the current page, keep it in sight on phones
  function markCurrent() {
    const active = nav.querySelector('.nav-item.active');
    if (!active) return;
    active.setAttribute('aria-current', 'page');
    nav.scrollLeft = active.offsetLeft - (nav.clientWidth - active.offsetWidth) / 2;
  }
  new MutationObserver(markCurrent).observe(nav, { childList: true });

  // ---------- a different page opened (not a refresh of the same one) ----------
  let page = '';
  new MutationObserver(() => {
    if (view.dataset.page === page) return;
    page = view.dataset.page;
    scrollTo(0, 0);
    view.classList.add('enter');
    setTimeout(() => view.classList.remove('enter'), 800);
  }).observe(view, { attributes: true, attributeFilter: ['data-page'] });

  let leadOpen = false;
  new MutationObserver(() => {
    const open = !leadPop.classList.contains('hidden');
    if (open === leadOpen) return;
    leadOpen = open;
    leadPop.classList.toggle('opening', open);
    if (open) setTimeout(() => leadPop.classList.remove('opening'), 500);
  }).observe(leadPop, { attributes: true, attributeFilter: ['class'] });

  // ---------- each cell learns its column's name, so phones can show rows as cards ----------
  new MutationObserver(() => {
    view.querySelectorAll('.table-wrap table').forEach((table) => {
      const names = [...table.querySelectorAll('thead th')].map((th) => th.textContent.trim());
      table.querySelectorAll('tbody tr').forEach((tr) => [...tr.cells].forEach((td, i) => {
        if (i && names[i]) td.dataset.label = names[i];
      }));
    });
  }).observe(view, { childList: true });
})();
