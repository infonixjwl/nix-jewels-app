/* Nix app: Expenses (phone and desktop). Everything in CAD.
   Add, edit and delete expenses (with an optional receipt photo), filter by date range, category or words,
   see totals by category and by month next to sales and profit, export to Excel, and make a monthly statement.
   Data comes with the inventory data (window.NixInv, unlocked with the inventory PIN); saves go to the
   Expenses tab through the backend (saveExpense / deleteExpense / statement). */
(function () {
  'use strict';
  const $ = id => document.getElementById(id);
  const keep = { get: k => { try { return localStorage.getItem(k); } catch (e) { return null; } },
                 set: (k, v) => { try { localStorage.setItem(k, v); } catch (e) {} } };
  const sess = { get: k => { try { return sessionStorage.getItem(k); } catch (e) { return null; } },
                 set: (k, v) => { try { sessionStorage.setItem(k, v); } catch (e) {} } };
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const fC = (v, d) => new Intl.NumberFormat('en-CA', { style: 'currency', currency: 'CAD', minimumFractionDigits: d == null ? 2 : d, maximumFractionDigits: d == null ? 2 : d }).format(v || 0);
  const ymd = d => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const monthName = m => MON[+m.slice(5, 7) - 1] + ' ' + m.slice(0, 4);
  const cents = v => Math.round(v * 100);                 // add money in cents so totals never drift
  const sumC = (a, f) => a.reduce((t, x) => t + cents(f(x) || 0), 0) / 100;

  const inv = () => window.NixInv || null;
  const data = () => { const i = inv(); return i ? i.data() : null; };
  const full = () => { const d = data(); return !!(d && d.role === 'full' && d.pieces); };
  const expRows = () => { const d = data(); return (d && d.exp && d.exp.rows) || []; };
  const sales = () => { const d = data(); return (d && d.sales) || []; };

  /* ---------- Screen and menu button ---------- */
  const view = document.createElement('main');
  view.id = 'viewExp'; view.className = 'ex'; view.hidden = true;
  $('viewInv').insertAdjacentElement('afterend', view);
  const nav = document.querySelector('.nv');
  const navBtn = document.createElement('button');
  navBtn.type = 'button'; navBtn.dataset.v = 'exp'; navBtn.innerHTML = '<span>🧾</span>Expenses';
  const invBtn = nav && nav.querySelector('button[data-v="inv"]');
  if (invBtn) invBtn.insertAdjacentElement('afterend', navBtn); else if (nav) nav.appendChild(navBtn);

  function show() {
    $('viewCalc').hidden = true; $('viewInv').hidden = true; const est = $('viewEst'); if (est) est.hidden = true;
    view.hidden = false;
    document.querySelectorAll('.nv button').forEach(b => { const on = b === navBtn; b.classList.toggle('on', on); if (on) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current'); });
    if (window.NixApp) { NixApp.view = 'exp'; NixApp.emit('view', 'exp'); }
    sess.set('nix_exp_open', '1');
    window.scrollTo(0, 0);
    render();
  }
  navBtn.onclick = show;
  if (window.NixApp) {
    NixApp.on('view', v => { if (v !== 'exp') { view.hidden = true; navBtn.classList.remove('on'); navBtn.removeAttribute('aria-current'); sess.set('nix_exp_open', '0'); } });
    NixApp.on('unlock', () => { if (sess.get('nix_exp_open') === '1') setTimeout(show, 0); });
  }
  window.addEventListener('nix:data', () => { if (!view.hidden) render(); });
  window.addEventListener('nix:lock', () => { if (!view.hidden) render(); });

  /* ---------- Filter (kept in this browser) ---------- */
  let F = { p: 'month', from: '', to: '', cat: '', q: '' }, limit = 100;
  try { Object.assign(F, JSON.parse(keep.get('nixExpF') || '{}')); } catch (e) {}
  function range() {
    const n = new Date(), y = n.getFullYear(), m = n.getMonth();
    if (F.p === 'month') return [ymd(new Date(y, m, 1)), ymd(new Date(y, m + 1, 0))];
    if (F.p === 'last') return [ymd(new Date(y, m - 1, 1)), ymd(new Date(y, m, 0))];
    if (F.p === 'year') return [y + '-01-01', y + '-12-31'];
    if (F.p === '12m') return [ymd(new Date(y, m - 11, 1)), ymd(new Date(y, m + 1, 0))];
    if (F.p === 'all') return ['', ''];
    return [F.from || '', F.to || ''];
  }
  const inRange = (d, r) => !!d && (!r[0] || d >= r[0]) && (!r[1] || d <= r[1]);
  const saveF = () => keep.set('nixExpF', JSON.stringify({ p: F.p, from: F.from, to: F.to, cat: F.cat }));

  function filtered() {
    const r = range(), terms = F.q.toLowerCase().split(/\s+/).filter(Boolean);
    return expRows().filter(e => inRange(e.date, r) && (!F.cat || e.cat === F.cat) &&
      terms.every(t => (e.id + ' ' + e.desc + ' ' + e.vendor + ' ' + e.notes + ' ' + e.cat + ' ' + e.amt).toLowerCase().indexOf(t) > -1))
      .sort((a, b) => a.date < b.date ? 1 : a.date > b.date ? -1 : a.id < b.id ? 1 : -1);
  }

  /* ---------- Render ---------- */
  let built = false;
  function render() {
    if (!full()) {
      built = false;
      view.innerHTML = '<div class="ex-wrap" id="exLock"></div>';
      const I = inv();
      if (I && I.unlockCard) I.unlockCard($('exLock'), 'Expenses', 'Enter your PIN. It unlocks Expenses, Transfers and Inventory together, and stays unlocked until you press Lock.');
      return;
    }
    const d = data();
    if (!d.exp || !d.exp.ready) {
      built = false;
      view.innerHTML = '<div class="ex-wrap"><div class="card ex-locked"><h2>Expenses</h2>' +
        '<p class="note">' + (d.exp && d.exp.error ? esc(d.exp.error) : 'One step left in the tracker: Nix Admin > Set up expenses, transfers and monthly statements.') + '</p>' +
        '<p class="sub">Then come back here and press Refresh on the Inventory screen.</p></div></div>';
      return;
    }
    if (!built) build();
    paint();
  }

  function build() {
    built = true;
    const ps = [['month', 'This month'], ['last', 'Last month'], ['year', 'This year'], ['12m', '12 months'], ['all', 'All'], ['custom', 'Dates']];
    view.innerHTML =
      '<div class="ex-wrap">' +
      '<div class="ex-head"><h2>Expenses</h2><button type="button" class="btn sm" id="exAdd">+ Add expense</button></div>' +
      '<section class="card ex-filter">' +
        '<div class="seg ex-pre" id="exPre">' + ps.map(p => '<button type="button" data-p="' + p[0] + '">' + p[1] + '</button>').join('') + '</div>' +
        '<div class="ex-dates"><div><label for="exFrom">From</label><input type="date" id="exFrom"></div><div><label for="exTo">To</label><input type="date" id="exTo"></div></div>' +
        '<div class="ex-dates"><div><label for="exCat">Category</label><select id="exCat"></select></div><div><label for="exQ">Search</label><input type="search" id="exQ" placeholder="Words, vendor, amount" autocomplete="off"></div></div>' +
      '</section>' +
      '<div class="iv-kpis ex-kpis" id="exKpis"></div><div id="exWarn"></div>' +
      '<div class="ex-cols"><div class="ex-main">' +
        '<h3 class="iv-h" id="exListH">Expenses</h3><div id="exList"></div>' +
        '<button type="button" class="ghost ex-more" id="exMore" hidden>Show more</button>' +
        '<div class="ex-acts"><button type="button" class="ghost sm" id="exCsv">Export to Excel</button></div>' +
      '</div><div class="ex-side">' +
        '<h3 class="iv-h">By category</h3><div class="card ex-cats" id="exCats"></div>' +
        '<h3 class="iv-h">By month</h3><div class="card ex-months" id="exMonths"></div>' +
        '<h3 class="iv-h">Monthly statement</h3><div class="card ex-stmt">' +
          '<p class="sub">Made by itself on the 1st of each month for the month before: saved as a PDF in your Drive (Nix Jewels statements) and emailed to you. Make one now for any month:</p>' +
          '<div class="ex-dates"><select id="exMon"></select><button type="button" class="btn sm" id="exStmt">Make and email</button></div><div id="exStmtRes"></div>' +
        '</div>' +
      '</div></div>' +
      '<div class="ex-logbar"><button type="button" class="ghost" id="exLog">🗑 Delete log</button></div></div>';
    $('exAdd').onclick = () => openExp(null);
    $('exLog').onclick = openLog;
    $('exPre').onclick = e => { const b = e.target.closest('button'); if (!b) return;
      if (b.dataset.p === 'custom' && F.p !== 'custom') { const r = range(); F.from = r[0]; F.to = r[1]; }
      F.p = b.dataset.p; limit = 100; saveF(); paint(); };
    const dateChg = () => { F.p = 'custom'; F.from = $('exFrom').value; F.to = $('exTo').value; limit = 100; saveF(); paint(); };
    $('exFrom').onchange = dateChg; $('exTo').onchange = dateChg;
    $('exCat').onchange = () => { F.cat = $('exCat').value; limit = 100; saveF(); paint(); };
    $('exQ').oninput = () => { F.q = $('exQ').value.trim(); limit = 100; paint(); };
    $('exMore').onclick = () => { limit += 200; paint(); };
    $('exCsv').onclick = exportCsv;
    $('exList').onclick = e => { const b = e.target.closest('[data-id]'); if (b && !e.target.closest('a')) openExp(expRows().find(x => x.id === b.dataset.id)); };
    $('exList').onkeydown = e => { if (e.key !== 'Enter' && e.key !== ' ') return; const b = e.target.closest('[data-id]'); if (b) { e.preventDefault(); openExp(expRows().find(x => x.id === b.dataset.id)); } };
    $('exStmt').onclick = makeStatement;
    const ms = $('exMon'), n = new Date();
    for (let i = 1; i <= 24; i++) { const m = ymd(new Date(n.getFullYear(), n.getMonth() - i, 1)).slice(0, 7); ms.appendChild(new Option(monthName(m), m)); }
    ms.insertBefore(new Option(monthName(ymd(n).slice(0, 7)) + ' (so far)', ymd(n).slice(0, 7)), ms.firstChild);
    ms.selectedIndex = 1;
  }

  function paint() {
    const r = range(), rows = filtered(), d = data();
    document.querySelectorAll('#exPre button').forEach(b => b.classList.toggle('on', b.dataset.p === F.p));
    $('exFrom').value = r[0]; $('exTo').value = r[1];
    const cats = ((d.lists || {}).expCat || []).slice();
    expRows().forEach(e => { if (e.cat && cats.indexOf(e.cat) < 0) cats.push(e.cat); });
    $('exCat').innerHTML = '<option value="">All categories</option>' + cats.map(c => '<option' + (c === F.cat ? ' selected' : '') + '>' + esc(c) + '</option>').join('');
    if (F.cat && cats.indexOf(F.cat) < 0) F.cat = '';

    // Totals for the range (sales and profit ignore the category and search, which only apply to expenses)
    const sl = sales().filter(s => inRange(s.date, r));
    const known = sl.filter(s => s.profit != null);
    const tot = sumC(rows, e => e.amt), salesT = sumC(sl, s => s.price), profit = sumC(known, s => s.profit);
    const narrowed = !!(F.cat || F.q);
    const label = (F.p === 'all' ? 'All time' : r[0] && r[1] ? (r[0] === r[1] ? r[0] : r[0] + ' to ' + r[1]) : r[0] ? 'From ' + r[0] : r[1] ? 'Up to ' + r[1] : 'All time');
    const k = (l, v, s, cls) => '<div class="iv-kpi' + (cls ? ' ' + cls : '') + '"><small>' + l + '</small><b>' + v + '</b>' + (s ? '<small>' + s + '</small>' : '') + '</div>';
    $('exKpis').innerHTML =
      k(narrowed ? 'Expenses (filtered)' : 'Expenses', fC(tot), rows.length + ' expense' + (rows.length === 1 ? '' : 's')) +
      k('Sales', fC(salesT), sl.length + ' sale' + (sl.length === 1 ? '' : 's')) +
      k('Profit on sales', fC(profit), 'sold price − landed cost') +
      k('Profit after expenses', narrowed ? '–' : fC(profit - tot), narrowed ? 'clear the category and search to see this' : 'profit on sales − expenses', !narrowed && profit - tot < 0 ? 'neg' : '');
    const miss = sl.length - known.length;
    $('exWarn').innerHTML = (miss ? '<p class="note">' + miss + ' sale' + (miss === 1 ? ' has' : 's have') + ' no landed cost yet, so ' + (miss === 1 ? 'its' : 'their') + ' profit is not counted.</p>' : '');
    $('exListH').textContent = 'Expenses · ' + label;

    // List
    const list = $('exList');
    if (!rows.length) list.innerHTML = '<p class="iv-note">' + (expRows().length ? 'No expense matches. Change the dates, category or search.' : 'No expenses yet. Press + Add expense.') + '</p>';
    else list.innerHTML = rows.slice(0, limit).map(e =>
      '<div class="iv-row ex-row" role="button" tabindex="0" data-id="' + esc(e.id) + '"><span class="ex-l"><b>' + esc(e.desc) + '</b>' +
      '<small>' + esc(e.date) + ' · ' + esc(e.cat) + (e.vendor ? ' · ' + esc(e.vendor) : '') + '</small></span>' +
      '<span class="ex-r"><b>' + fC(e.amt) + '</b>' + (e.receipt ? '<a href="' + esc(e.receipt) + '" target="_blank" rel="noopener" class="ex-rc" title="Open receipt">🧾 receipt</a>' : '<small>' + esc(e.id) + '</small>') + '</span></div>').join('') +
      '<div class="ex-total"><span>Total · ' + rows.length + '</span><b>' + fC(tot) + '</b></div>';
    $('exMore').hidden = rows.length <= limit;
    $('exMore').textContent = 'Show more (' + (rows.length - limit) + ' more)';
    const nDel = ((d && d.expDel) || []).length;
    $('exLog').textContent = '🗑 Delete log' + (nDel ? ' (' + nDel + ')' : '');

    // By category
    const bc = {};
    rows.forEach(e => { const c = e.cat || 'Other'; bc[c] = (bc[c] || 0) + cents(e.amt); });
    const ck = Object.keys(bc).sort((a, b) => bc[b] - bc[a]), max = ck.length ? bc[ck[0]] : 1;
    $('exCats').innerHTML = ck.length ? ck.map(c => '<button type="button" class="ex-bar" data-c="' + esc(c) + '"><span class="ex-bl"><span>' + esc(c) + '</span><b>' + fC(bc[c] / 100) + '</b></span>' +
      '<span class="ex-bt"><i style="width:' + Math.max(2, Math.round(bc[c] / max * 100)) + '%"></i></span><small>' + (tot ? Math.round(bc[c] / cents(tot) * 100) : 0) + '%</small></button>').join('') : '<p class="sub">Nothing in this range.</p>';
    $('exCats').onclick = e => { const b = e.target.closest('.ex-bar'); if (!b) return; F.cat = F.cat === b.dataset.c ? '' : b.dataset.c; saveF(); paint(); };

    // By month: every month in the range (newest first), sales and profit beside expenses
    const months = {};
    const add = (m, key, v) => { (months[m] = months[m] || { s: 0, p: 0, e: 0, miss: 0 })[key] += v; };
    rows.forEach(e => add(e.date.slice(0, 7), 'e', cents(e.amt)));
    sl.forEach(s => { add(s.date.slice(0, 7), 's', cents(s.price)); if (s.profit != null) add(s.date.slice(0, 7), 'p', cents(s.profit)); else add(s.date.slice(0, 7), 'miss', 1); });
    const mk = Object.keys(months).sort().reverse().slice(0, 36);
    $('exMonths').innerHTML = mk.length ? '<table class="ex-mt"><thead><tr><th>Month</th><th>Sales</th><th>Profit</th><th>Expenses</th><th>After exp.</th></tr></thead><tbody>' +
      mk.map(m => { const x = months[m], net = x.p - x.e; return '<tr><td>' + monthName(m) + (x.miss ? ' <span class="ex-miss" title="Sales without a landed cost are not in the profit">*</span>' : '') + '</td><td>' + fC(x.s / 100, 0) + '</td><td>' + fC(x.p / 100, 0) + '</td><td>' + fC(x.e / 100, 0) + '</td><td class="' + (narrowed ? '' : net < 0 ? 'neg' : '') + '">' + (narrowed ? '–' : fC(net / 100, 0)) + '</td></tr>'; }).join('') +
      '</tbody></table>' + (mk.some(m => months[m].miss) ? '<p class="sub ex-foot">* some sales that month have no landed cost yet</p>' : '') : '<p class="sub">Nothing in this range.</p>';
  }

  /* ---------- Add / edit an expense (opens in the same panel as pieces) ---------- */
  function openExp(e) {
    const I = inv(); if (!I || !I.ui) return;
    const U = I.ui, el = U.el;
    const body = U.openPanel(e ? 'Expense ' + e.id : 'New expense');
    if (U.needOnline(body)) return;
    const res = el('div'); body.appendChild(res);
    const amt = U.field({ q: 'Amount (CAD)', t: 'num', req: 1, ph: '0.00' });
    const cat = U.field({ q: 'Category', t: 'sel', o: 'expCat', req: 1, blank: 'Choose…', help: 'Edit this list on the Lookups tab in the tracker (Expense Category).' });
    const desc = U.field({ q: 'Description', req: 1, ph: 'What it was for' });
    const date = U.field({ q: 'Date', req: 1 }); date.inp.type = 'date';
    const vend = U.field({ q: 'Vendor / Paid to', ph: 'Optional' });
    const rec = U.field({ q: 'Receipt', t: 'url', ph: 'Link (optional), or choose a photo below' });
    const notes = U.textarea('Notes');
    const grid = (cls, xs) => { const g = el('div', 'fm' + (cls ? ' ' + cls : '')); xs.forEach(x => g.appendChild(x.w)); body.appendChild(g); return g; };
    grid('two ex-two', [amt, date]); grid('', [cat, desc]); grid('two', [vend, rec]); grid('', [notes]);
    const pic = U.photoPicker(rec, () => (e ? e.id : 'the new expense number') + ' ' + (date.val() || 'date') + ' receipt', '"Nix Jewels receipts" folder');
    if (e) {
      amt.set(e.amt); cat.set(e.cat); desc.set(e.desc); date.set(e.date); vend.set(e.vendor); rec.set(e.receipt); notes.ta.value = e.notes || '';
      if (e.receipt) { const a = el('a', 'iv-link ex-open', 'Open the saved receipt'); a.href = e.receipt; a.target = '_blank'; a.rel = 'noopener'; rec.w.insertBefore(a, rec.er); }
    } else { date.set(ymd(new Date())); setTimeout(() => { try { amt.inp.focus(); } catch (x) {} }, 80); }
    date.inp.addEventListener('change', () => pic.refresh());
    // Saved receipts go to the "Nix Jewels receipts" Drive folder, named after the expense number
    const btn = U.saveBtn(body, e ? 'Save changes' : 'Save expense');
    btn.onclick = () => {
      let bad = false;
      const need = (F2, msg) => { if (!F2.val()) { F2.er.textContent = msg; bad = true; } };
      need(amt, 'Enter the amount.'); need(cat, 'Choose a category.'); need(desc, 'Write what it was for.'); need(date, 'Choose the date.');
      const a = parseFloat(amt.val().replace(/[^\d.]/g, ''));
      if (amt.val() && !(a > 0)) { amt.er.textContent = 'Enter an amount above 0.'; bad = true; }
      if (rec.val() && !/^https?:\/\//.test(rec.val()) && !pic.payload()) { rec.er.textContent = 'Paste a full link starting with https://, or choose a photo.'; bad = true; }
      if (bad) { U.showRes(res, 'Check the fields marked below.', false); return; }
      const out = { 'Expense ID': e ? e.id : '', 'Date': date.val(), 'Amount (CAD)': String(Math.round(a * 100) / 100), 'Category': cat.val(),
        'Description': desc.val(), 'Vendor / Paid to': vend.val(), 'Notes': notes.ta.value.trim() };
      const p = pic.payload();
      if (p) out.photo = p; else if (rec.val()) out['Receipt'] = rec.val();
      if (e && e.receipt && !rec.val() && !p) out.clear = ['Receipt'];
      U.submit(btn, 'saveExpense', out, r => {
        if (!r.ok) { U.showRes(res, r.text, false); return; }
        toast(r.text); if (!$('ivDet').hidden) history.back();
      });
    };
    if (e) {
      // Delete needs a reason; the expense is copied to the delete log (Deleted Expenses tab) before it is removed
      const del = el('button', 'fm-del', 'Delete this expense'); del.type = 'button'; body.appendChild(del);
      const box = el('div', 'ex-delbox'); box.hidden = true; body.appendChild(box);
      const why = U.textarea('Reason for deleting *', 'Required. Saved in the delete log with a copy of the expense.');
      box.appendChild(why.w);
      const wErr = el('div', 'fm-err'); box.appendChild(wErr);
      const row = el('div', 'ex-delrow'); box.appendChild(row);
      const cancel = el('button', 'ghost', 'Keep it'); cancel.type = 'button'; row.appendChild(cancel);
      const go = el('button', 'fm-del armed', 'Delete ' + e.id + ' (' + fC(e.amt) + ')'); go.type = 'button'; row.appendChild(go);
      del.onclick = () => { del.hidden = true; box.hidden = false; setTimeout(() => { try { why.ta.focus(); box.scrollIntoView({ block: 'center' }); } catch (x) {} }, 50); };
      cancel.onclick = () => { box.hidden = true; del.hidden = false; why.ta.value = ''; wErr.textContent = ''; };
      why.ta.addEventListener('input', () => { wErr.textContent = ''; });
      go.onclick = () => {
        const reason = why.ta.value.trim();
        if (reason.length < 3) { wErr.textContent = 'Write why you are deleting it. Without a reason it cannot be deleted.'; why.ta.focus(); return; }
        U.submit(go, 'deleteExpense', { 'Expense ID': e.id, 'Reason': reason }, r => {
          if (!r.ok) { U.showRes(res, r.text, false); return; }
          toast('Deleted ' + e.id + '. It is in the delete log.'); if (!$('ivDet').hidden) history.back();
        });
      };
    }
  }

  /* ---------- Delete log (read only) ---------- */
  function openLog() {
    const I = inv(); if (!I || !I.ui) return;
    const U = I.ui, el = U.el, d = data(), rows = (d && d.expDel) || [];
    const body = U.openPanel('Delete log');
    body.appendChild(el('p', 'fm-hint', 'Every deleted expense, newest first, with the reason. Kept on the Deleted Expenses tab in the tracker. Deleted expenses are not counted in any totals.'));
    if (!rows.length) { body.appendChild(el('p', 'iv-note', 'Nothing has been deleted.')); return; }
    const sum = el('div', 'ex-total'); sum.innerHTML = '<span>' + rows.length + ' deleted</span><b>' + fC(sumC(rows, x => x.amt)) + '</b>'; body.appendChild(sum);
    rows.forEach(x => {
      const c = el('div', 'iv-card ex-logc');
      c.innerHTML = '<div class="ex-logh"><span><b>' + esc(x.desc) + '</b><small>' + esc(x.date) + ' · ' + esc(x.cat) + (x.vendor ? ' · ' + esc(x.vendor) : '') + ' · ' + esc(x.id) + '</small></span><b>' + fC(x.amt) + '</b></div>' +
        '<div class="ex-why"><small>Deleted ' + esc(x.on) + '</small>' + esc(x.reason) + '</div>' +
        (x.notes ? '<p class="fm-help">Notes: ' + esc(x.notes) + '</p>' : '') +
        (x.receipt ? '<a class="iv-link ex-open" href="' + esc(x.receipt) + '" target="_blank" rel="noopener">Open the receipt</a>' : '');
      body.appendChild(c);
    });
  }

  function toast(m) { const t = $('toast'); if (!t) return; t.textContent = m; t.hidden = false; clearTimeout(toast.h); toast.h = setTimeout(() => { t.hidden = true; }, 3500); }

  /* ---------- Export (CSV opens in Excel and Google Sheets) ---------- */
  function exportCsv() {
    const rows = filtered().slice().reverse(), r = range();
    if (!rows.length) { toast('Nothing to export in this range'); return; }
    const q = v => { const s = String(v == null ? '' : v); return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
    const lines = [['Date', 'Expense ID', 'Category', 'Description', 'Vendor / Paid to', 'Amount (CAD)', 'Receipt', 'Notes'].join(',')];
    rows.forEach(e => lines.push([e.date, e.id, e.cat, e.desc, e.vendor, e.amt.toFixed(2), e.receipt, e.notes].map(q).join(',')));
    lines.push(['', '', '', 'Total', '', sumC(rows, e => e.amt).toFixed(2), '', ''].map(q).join(','));
    const blob = new Blob(['\ufeff' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'Nix expenses ' + (r[0] || 'start') + ' to ' + (r[1] || ymd(new Date())) + (F.cat ? ' ' + F.cat.replace(/[^\w ]+/g, '') : '') + '.csv';
    document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  }

  /* ---------- Monthly statement on demand ---------- */
  function makeStatement() {
    const I = inv(), b = $('exStmt'), out = $('exStmtRes'), m = $('exMon').value;
    if (!I || !I.online()) { out.innerHTML = '<p class="note">Needs internet and an unlocked inventory.</p>'; return; }
    b.disabled = true; b.textContent = 'Making…'; out.innerHTML = '';
    I.api('statement', { month: m, email: true }).then(j => {
      b.disabled = false; b.textContent = 'Make and email';
      if (!j.ok) { out.innerHTML = '<div class="res bad">' + esc(j.error || 'Not made.') + '</div>'; return; }
      out.innerHTML = '<div class="res ok">' + esc(j.result) + (j.url ? ' <a href="' + esc(j.url) + '" target="_blank" rel="noopener">Open the PDF</a>' : '') + '</div>';
    }, err => { b.disabled = false; b.textContent = 'Make and email'; out.innerHTML = '<div class="res bad">' + esc(err.message || 'Could not reach the server.') + '</div>'; });
  }
})();
