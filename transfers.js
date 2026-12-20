/* Nix app: Transfers to India, money left in Canada, and deposits on pieces (phone and desktop).
   Money in = deposits on the day received (minus refunds) + each sale's sold price minus its deposits, on the sale date.
   Money left in Canada = money in − expenses − transfers (amount sent + fee). Backend.gs works it out the same way
   for the monthly statement. Data comes with the inventory data (window.NixInv); saves go through the backend
   (saveTransfer / deleteTransfer / saveDeposit / depositStatus). */
(function () {
  'use strict';
  const $ = id => document.getElementById(id);
  const keep = { get: k => { try { return localStorage.getItem(k); } catch (e) { return null; } },
                 set: (k, v) => { try { localStorage.setItem(k, v); } catch (e) {} } };
  const sess = { get: k => { try { return sessionStorage.getItem(k); } catch (e) { return null; } },
                 set: (k, v) => { try { sessionStorage.setItem(k, v); } catch (e) {} } };
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const fC = (v, d) => new Intl.NumberFormat('en-CA', { style: 'currency', currency: 'CAD', minimumFractionDigits: d == null ? 2 : d, maximumFractionDigits: d == null ? 2 : d }).format(v || 0);
  const fI = v => '₹' + Math.round(v || 0).toLocaleString('en-IN');
  const ymd = d => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const monthName = m => MON[+m.slice(5, 7) - 1] + ' ' + m.slice(0, 4);
  const cents = v => Math.round((v || 0) * 100);
  const sumC = (a, f) => a.reduce((t, x) => t + cents(f(x)), 0) / 100;
  const num = v => { const n = parseFloat(String(v == null ? '' : v).replace(/[^\d.\-]/g, '')); return isNaN(n) ? null : n; };

  const inv = () => window.NixInv || null;
  const data = () => { const i = inv(); return i ? i.data() : null; };
  const full = () => { const d = data(); return !!(d && d.role === 'full' && d.pieces); };
  const trRows = () => { const d = data(); return (d && d.tr && d.tr.rows) || []; };
  const deps = () => { const d = data(); return (d && d.dep) || []; };
  function toast(m) { const t = $('toast'); if (!t) return; t.textContent = m; t.hidden = false; clearTimeout(toast.h); toast.h = setTimeout(() => { t.hidden = true; }, 3500); }

  /* ---------- Money in Canada (same rules as the backend) ---------- */
  function moneyEvents() {
    const d = data(), ev = [], held = {};
    deps().forEach(x => {
      if (x.status === 'Cancelled') return;
      ev.push({ date: x.date, amt: x.amt });
      if (x.status === 'Refunded') ev.push({ date: x.rdate || x.date, amt: -x.amt });
      else held[x.sku] = (held[x.sku] || 0) + x.amt;
    });
    ((d && d.sales) || []).forEach(s => ev.push({ date: s.date, amt: s.price - (held[String(s.sku).toUpperCase()] || 0) }));
    return ev;
  }
  function money(from, to) {
    const d = data(), inR = x => !!x && (!from || x >= from) && (!to || x <= to);
    const mi = moneyEvents().filter(e => inR(e.date)).reduce((t, e) => t + cents(e.amt), 0);
    const ex = ((d && d.exp && d.exp.rows) || []).filter(e => inR(e.date)).reduce((t, e) => t + cents(e.amt), 0);
    const tr = trRows().filter(e => inR(e.date)).reduce((t, e) => t + cents(e.amt) + cents(e.fee), 0);
    return { moneyIn: mi / 100, exp: ex / 100, tr: tr / 100, net: (mi - ex - tr) / 100 };
  }

  /* ---------- Screen and menu button ---------- */
  const view = document.createElement('main');
  view.id = 'viewTr'; view.className = 'ex tr'; view.hidden = true;
  (($('viewExp') || $('viewInv'))).insertAdjacentElement('afterend', view);
  const nav = document.querySelector('.nv');
  const navBtn = document.createElement('button');
  navBtn.type = 'button'; navBtn.dataset.v = 'tr'; navBtn.innerHTML = '<span>💸</span>Transfers';
  const after = nav && (nav.querySelector('button[data-v="exp"]') || nav.querySelector('button[data-v="inv"]'));
  if (after) after.insertAdjacentElement('afterend', navBtn); else if (nav) nav.appendChild(navBtn);

  function show() {
    ['viewCalc', 'viewInv', 'viewExp', 'viewEst'].forEach(i => { const v = $(i); if (v) v.hidden = true; });
    view.hidden = false;
    document.querySelectorAll('.nv button').forEach(b => { const on = b === navBtn; b.classList.toggle('on', on); if (on) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current'); });
    if (window.NixApp) { NixApp.view = 'tr'; NixApp.emit('view', 'tr'); }
    sess.set('nix_tr_open', '1');
    window.scrollTo(0, 0);
    render();
  }
  navBtn.onclick = show;
  if (window.NixApp) {
    NixApp.on('view', v => { if (v !== 'tr') { view.hidden = true; navBtn.classList.remove('on'); navBtn.removeAttribute('aria-current'); sess.set('nix_tr_open', '0'); } });
    NixApp.on('unlock', () => { if (sess.get('nix_tr_open') === '1') setTimeout(show, 0); });
  }
  window.addEventListener('nix:data', () => { if (!view.hidden) render(); });
  window.addEventListener('nix:lock', () => { if (!view.hidden) render(); });

  /* ---------- Filter ---------- */
  let F = { p: 'year', from: '', to: '', fr: '', q: '' }, limit = 100;
  try { Object.assign(F, JSON.parse(keep.get('nixTrF') || '{}')); } catch (e) {}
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
  const saveF = () => keep.set('nixTrF', JSON.stringify({ p: F.p, from: F.from, to: F.to, fr: F.fr }));
  function filtered() {
    const r = range(), terms = F.q.toLowerCase().split(/\s+/).filter(Boolean);
    return trRows().filter(t => inRange(t.date, r) && (!F.fr || t.purpose === F.fr) &&
      terms.every(w => [t.id, t.to, t.purpose, t.method, t.ship, t.ref, t.notes, t.amt, t.inr].join(' ').toLowerCase().indexOf(w) > -1))
      .sort((a, b) => a.date < b.date ? 1 : a.date > b.date ? -1 : a.id < b.id ? 1 : -1);
  }

  /* ---------- Render ---------- */
  let built = false;
  function render() {
    if (!full()) {
      built = false;
      view.innerHTML = '<div class="ex-wrap" id="trLock"></div>';
      const I = inv();
      if (I && I.unlockCard) I.unlockCard($('trLock'), 'Transfers', 'Enter your PIN. It unlocks Transfers, Expenses and Inventory together, and stays unlocked until you press Lock.');
      return;
    }
    const d = data();
    if (!d.tr || !d.tr.ready) {
      built = false;
      view.innerHTML = '<div class="ex-wrap"><div class="card ex-locked"><h2>Transfers</h2>' +
        '<p class="note">' + (d.tr && d.tr.error ? esc(d.tr.error) : 'One step left in the tracker: Nix Admin > Set up expenses, transfers and monthly statements.') + '</p>' +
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
      '<div class="ex-head"><h2>Transfers</h2><button type="button" class="btn sm" id="trAdd">+ New transfer</button></div>' +
      '<section class="card tr-bal" id="trBal"></section>' +
      '<section class="card ex-filter">' +
        '<div class="seg ex-pre" id="trPre">' + ps.map(p => '<button type="button" data-p="' + p[0] + '">' + p[1] + '</button>').join('') + '</div>' +
        '<div class="ex-dates"><div><label for="trFrom">From</label><input type="date" id="trFrom"></div><div><label for="trTo">To</label><input type="date" id="trTo"></div></div>' +
        '<div class="ex-dates"><div><label for="trFor">For</label><select id="trFor"></select></div><div><label for="trQ">Search</label><input type="search" id="trQ" placeholder="Name, reference, amount" autocomplete="off"></div></div>' +
      '</section>' +
      '<div class="iv-kpis ex-kpis" id="trKpis"></div>' +
      '<div class="ex-cols"><div class="ex-main">' +
        '<h3 class="iv-h" id="trListH">Transfers</h3><div id="trList"></div>' +
        '<button type="button" class="ghost ex-more" id="trMore" hidden>Show more</button>' +
        '<div class="ex-acts"><button type="button" class="ghost sm" id="trCsv">Export to Excel</button></div>' +
      '</div><div class="ex-side">' +
        '<h3 class="iv-h">Money in Canada by month</h3><div class="card ex-months" id="trMonths"></div>' +
      '</div></div>' +
      '<div class="ex-logbar"><button type="button" class="ghost" id="trLog">🗑 Delete log</button></div></div>';
    $('trAdd').onclick = () => openTr(null);
    $('trPre').onclick = e => { const b = e.target.closest('button'); if (!b) return;
      if (b.dataset.p === 'custom' && F.p !== 'custom') { const r = range(); F.from = r[0]; F.to = r[1]; }
      F.p = b.dataset.p; limit = 100; saveF(); paint(); };
    const dateChg = () => { F.p = 'custom'; F.from = $('trFrom').value; F.to = $('trTo').value; limit = 100; saveF(); paint(); };
    $('trFrom').onchange = dateChg; $('trTo').onchange = dateChg;
    $('trFor').onchange = () => { F.fr = $('trFor').value; limit = 100; saveF(); paint(); };
    $('trQ').oninput = () => { F.q = $('trQ').value.trim(); limit = 100; paint(); };
    $('trMore').onclick = () => { limit += 200; paint(); };
    $('trCsv').onclick = exportCsv;
    $('trLog').onclick = openLog;
    const pick = e => { const b = e.target.closest('[data-id]'); if (b && !e.target.closest('a')) openTr(trRows().find(x => x.id === b.dataset.id)); };
    $('trList').onclick = pick;
    $('trList').onkeydown = e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pick(e); } };
  }

  function paint() {
    const d = data(), r = range(), rows = filtered();
    // Balance today (all time)
    const all = money('', ymd(new Date())), held = deps().filter(x => x.status === 'Received');
    const unsoldHeld = held.filter(x => !((d.sales || []).some(s => String(s.sku).toUpperCase() === x.sku)));
    $('trBal').innerHTML =
      '<div class="tr-bt"><small>Money left in Canada</small><b class="' + (all.net < 0 ? 'neg' : '') + '">' + fC(all.net) + '</b><small>as of today</small></div>' +
      '<div class="tr-bl">' +
        '<div><span>Money received</span><b>' + fC(all.moneyIn) + '</b></div>' +
        '<div><span>− Expenses</span><b>' + fC(all.exp) + '</b></div>' +
        '<div><span>− Transfers to India <small>(sent + fees)</small></span><b>' + fC(all.tr) + '</b></div>' +
      '</div>' +
      '<p class="sub tr-how">Money received = sold price of every sale' + (unsoldHeld.length ? ', plus ' + unsoldHeld.length + ' deposit' + (unsoldHeld.length === 1 ? '' : 's') + ' (' + fC(sumC(unsoldHeld, x => x.amt)) + ') on pieces not sold yet' : '') + '.</p>';

    document.querySelectorAll('#trPre button').forEach(b => b.classList.toggle('on', b.dataset.p === F.p));
    $('trFrom').value = r[0]; $('trTo').value = r[1];
    const fors = (((d.lists || {}).trFor) || []).slice();
    trRows().forEach(t => { if (t.purpose && fors.indexOf(t.purpose) < 0) fors.push(t.purpose); });
    $('trFor').innerHTML = '<option value="">Everything</option>' + fors.map(c => '<option' + (c === F.fr ? ' selected' : '') + '>' + esc(c) + '</option>').join('');

    const sent = sumC(rows, t => t.amt), fee = sumC(rows, t => t.fee), withInr = rows.filter(t => t.inr != null);
    const inr = withInr.reduce((s, t) => s + t.inr, 0), sentKnown = sumC(withInr, t => t.amt), feeKnown = sumC(withInr, t => t.fee);
    const k = (l, v, s) => '<div class="iv-kpi"><small>' + l + '</small><b>' + v + '</b>' + (s ? '<small>' + s + '</small>' : '') + '</div>';
    $('trKpis').innerHTML =
      k('Sent to India', fC(sent), rows.length + ' transfer' + (rows.length === 1 ? '' : 's')) +
      k('Fees', fC(fee), sent ? (fee / sent * 100).toFixed(2) + '% of the amount sent' : '') +
      k('Received in India', fI(inr), withInr.length < rows.length ? (rows.length - withInr.length) + ' without the INR amount yet' : '') +
      k('Average rate', sentKnown ? (inr / sentKnown).toFixed(2) : '–', sentKnown ? (inr / (sentKnown + feeKnown)).toFixed(2) + ' after fees · INR per CAD' : 'INR per CAD');
    $('trListH').textContent = 'Transfers · ' + (F.p === 'all' ? 'All time' : r[0] && r[1] ? r[0] + ' to ' + r[1] : r[0] ? 'From ' + r[0] : r[1] ? 'Up to ' + r[1] : 'All time');

    const list = $('trList');
    if (!rows.length) list.innerHTML = '<p class="iv-note">' + (trRows().length ? 'No transfer matches. Change the dates, For or search.' : 'No transfers yet. Press + New transfer.') + '</p>';
    else list.innerHTML = rows.slice(0, limit).map(t =>
      '<div class="iv-row ex-row" role="button" tabindex="0" data-id="' + esc(t.id) + '"><span class="ex-l"><b>' + esc([t.to, t.purpose].filter(String).join(' · ') || 'Transfer') + '</b>' +
      '<small>' + esc(t.date) + (t.method ? ' · ' + esc(t.method) : '') + (t.ship ? ' · ' + esc(t.ship) : '') + (t.ref ? ' · Ref ' + esc(t.ref) : '') + '</small></span>' +
      '<span class="ex-r"><b>' + fC(t.amt) + '</b><small>' + (t.inr != null ? fI(t.inr) : 'INR not entered') + (t.fee ? ' · fee ' + fC(t.fee) : '') + '</small>' +
      (t.receipt ? '<a href="' + esc(t.receipt) + '" target="_blank" rel="noopener" class="ex-rc">🧾 receipt</a>' : '') + '</span></div>').join('') +
      '<div class="ex-total"><span>Total · ' + rows.length + '</span><b>' + fC(sent) + (fee ? ' + ' + fC(fee) + ' fees' : '') + '</b></div>';
    $('trMore').hidden = rows.length <= limit;
    $('trMore').textContent = 'Show more (' + (rows.length - limit) + ' more)';

    // By month: money in, expenses, transfers, change, balance at month end
    const ms = {}, add = (m, key, v) => { (ms[m] = ms[m] || { i: 0, e: 0, t: 0 })[key] += v; };
    moneyEvents().forEach(e => { if (e.date && inRange(e.date, r)) add(e.date.slice(0, 7), 'i', cents(e.amt)); });
    ((d.exp && d.exp.rows) || []).forEach(e => { if (inRange(e.date, r)) add(e.date.slice(0, 7), 'e', cents(e.amt)); });
    trRows().forEach(t => { if (inRange(t.date, r)) add(t.date.slice(0, 7), 't', cents(t.amt) + cents(t.fee)); });
    const mk = Object.keys(ms).sort().reverse().slice(0, 36);
    $('trMonths').innerHTML = mk.length ? '<table class="ex-mt"><thead><tr><th>Month</th><th>In</th><th>Expenses</th><th>Transfers</th><th>Left at end</th></tr></thead><tbody>' +
      mk.map(m => { const x = ms[m], end = money('', m + '-31').net; return '<tr><td>' + monthName(m) + '</td><td>' + fC(x.i / 100, 0) + '</td><td>' + fC(x.e / 100, 0) + '</td><td>' + fC(x.t / 100, 0) + '</td><td class="' + (end < 0 ? 'neg' : '') + '"><b>' + fC(end, 0) + '</b></td></tr>'; }).join('') +
      '</tbody></table>' : '<p class="sub">Nothing in this range.</p>';
    const nDel = ((d.trDel) || []).length;
    $('trLog').textContent = '🗑 Delete log' + (nDel ? ' (' + nDel + ')' : '');
  }

  /* ---------- New / edit transfer ---------- */
  function openTr(t) {
    const I = inv(); if (!I || !I.ui) return;
    const U = I.ui, el = U.el;
    const body = U.openPanel(t ? 'Transfer ' + t.id : 'New transfer');
    if (U.needOnline(body)) return;
    const res = el('div'); body.appendChild(res);
    const amt = U.field({ q: 'Amount sent (CAD)', t: 'num', req: 1, ph: '0.00' });
    const date = U.field({ q: 'Date', req: 1 }); date.inp.type = 'date';
    const fee = U.field({ q: 'Fee (CAD)', t: 'num', ph: '0.00', help: 'What the bank or Wise charged.' });
    const inrF = U.field({ q: 'Amount received (INR)', t: 'num', ph: 'Add later if not known', help: 'What arrived in India.' });
    const meth = U.field({ q: 'Sent with', t: 'sel', o: 'trMethod', blank: 'Choose…' });
    const forF = U.field({ q: 'For', t: 'sel', o: 'trFor', blank: 'Choose…' });
    const to = U.field({ q: 'Sent to', ph: 'Account or person' });
    const ship = U.field({ q: 'Shipment ID', t: 'sel', o: 'shipments', blank: 'None' });
    const ref = U.field({ q: 'Reference no.', ph: 'Optional' });
    const rec = U.field({ q: 'Receipt / screenshot', t: 'url', ph: 'Link (optional), or choose a photo below' });
    const notes = U.textarea('Notes');
    const dl = el('datalist'); dl.id = 'trTos'; Array.from(new Set(trRows().map(x => x.to).filter(String))).forEach(v => { const o = el('option'); o.value = v; dl.appendChild(o); });
    body.appendChild(dl); to.inp.setAttribute('list', 'trTos');
    const grid = (cls, xs) => { const g = el('div', 'fm' + (cls ? ' ' + cls : '')); xs.forEach(x => g.appendChild(x.w)); body.appendChild(g); };
    grid('two ex-two', [amt, date]); grid('two ex-two', [fee, inrF]);
    const rateLine = el('div', 'fm-sku tr-rate'); rateLine.hidden = true; body.appendChild(rateLine);
    grid('two', [meth, forF]); grid('two', [to, ship]); grid('two', [ref, rec]); grid('', [notes]);
    const pic = U.photoPicker(rec, () => (t ? t.id : 'the new transfer number') + ' ' + (date.val() || 'date') + ' transfer', '"Nix Jewels receipts" folder');
    const rate = () => {
      const a = num(amt.val()), f = num(fee.val()) || 0, i = num(inrF.val());
      rateLine.hidden = !(a > 0 && i > 0);
      if (!rateLine.hidden) rateLine.innerHTML = '<div class="fm-help">Rate you got</div><b>' + (i / a).toFixed(2) + ' INR per CAD</b><div class="fm-help">' + (i / (a + f)).toFixed(2) + ' after the fee · total cost ' + fC(a + f) + '</div>';
    };
    [amt, fee, inrF].forEach(x => x.inp.addEventListener('input', rate));
    if (t) {
      amt.set(t.amt); date.set(t.date); fee.set(t.fee || ''); inrF.set(t.inr == null ? '' : t.inr); meth.set(t.method); forF.set(t.purpose);
      to.set(t.to); ship.set(t.ship); ref.set(t.ref); rec.set(t.receipt); notes.ta.value = t.notes || '';
      if (t.receipt) { const a = el('a', 'iv-link ex-open', 'Open the saved receipt'); a.href = t.receipt; a.target = '_blank'; a.rel = 'noopener'; rec.w.insertBefore(a, rec.er); }
    } else { date.set(ymd(new Date())); setTimeout(() => { try { amt.inp.focus(); } catch (x) {} }, 80); }
    rate();
    date.inp.addEventListener('change', () => pic.refresh());
    const btn = U.saveBtn(body, t ? 'Save changes' : 'Save transfer');
    btn.onclick = () => {
      let bad = false;
      const a = num(amt.val());
      if (!(a > 0)) { amt.er.textContent = 'Enter the amount sent (more than 0).'; bad = true; }
      if (!date.val()) { date.er.textContent = 'Choose the date.'; bad = true; }
      [fee, inrF].forEach(x => { if (x.val() && num(x.val()) == null) { x.er.textContent = 'Numbers only.'; bad = true; } });
      if (rec.val() && !/^https?:\/\//.test(rec.val()) && !pic.payload()) { rec.er.textContent = 'Paste a full link starting with https://, or choose a photo.'; bad = true; }
      if (bad) { U.showRes(res, 'Check the fields marked below.', false); return; }
      const out = { 'Transfer ID': t ? t.id : '', 'Date': date.val(), 'Amount Sent (CAD)': String(a), 'Fee (CAD)': fee.val() ? String(num(fee.val())) : '0',
        'Amount Received (INR)': inrF.val() ? String(num(inrF.val())) : '', 'Sent With': meth.val(), 'Sent To': to.val(), 'For': forF.val(),
        'Shipment ID': ship.val(), 'Reference No.': ref.val(), 'Notes': notes.ta.value.trim() };
      const p = pic.payload();
      if (p) out.photo = p; else if (rec.val()) out['Receipt'] = rec.val();
      if (t && t.receipt && !rec.val() && !p) out.clear = ['Receipt'];
      U.submit(btn, 'saveTransfer', out, r => { if (!r.ok) { U.showRes(res, r.text, false); return; } toast(r.text); if (!$('ivDet').hidden) history.back(); });
    };
    if (t) deleteWithReason(U, body, res, 'transfer', t.id + ' (' + fC(t.amt) + ')', reason =>
      ['deleteTransfer', { 'Transfer ID': t.id, 'Reason': reason }, 'Deleted ' + t.id + '. It is in the delete log.']);
  }

  // "Delete" opens a reason box; nothing is deleted without a reason
  function deleteWithReason(U, body, res, what, label, make) {
    const el = U.el;
    const del = el('button', 'fm-del', 'Delete this ' + what); del.type = 'button'; body.appendChild(del);
    const box = el('div', 'ex-delbox'); box.hidden = true; body.appendChild(box);
    const why = U.textarea('Reason for deleting *', 'Required. Saved in the delete log with a copy of the ' + what + '.');
    box.appendChild(why.w);
    const wErr = el('div', 'fm-err'); box.appendChild(wErr);
    const row = el('div', 'ex-delrow'); box.appendChild(row);
    const cancel = el('button', 'ghost', 'Keep it'); cancel.type = 'button'; row.appendChild(cancel);
    const go = el('button', 'fm-del armed', 'Delete ' + label); go.type = 'button'; row.appendChild(go);
    del.onclick = () => { del.hidden = true; box.hidden = false; setTimeout(() => { try { why.ta.focus(); box.scrollIntoView({ block: 'center' }); } catch (x) {} }, 50); };
    cancel.onclick = () => { box.hidden = true; del.hidden = false; why.ta.value = ''; wErr.textContent = ''; };
    why.ta.addEventListener('input', () => { wErr.textContent = ''; });
    go.onclick = () => {
      const reason = why.ta.value.trim();
      if (reason.length < 3) { wErr.textContent = 'Write why you are deleting it. Without a reason it cannot be deleted.'; why.ta.focus(); return; }
      const [action, fields, msg] = make(reason);
      U.submit(go, action, fields, r => { if (!r.ok) { U.showRes(res, r.text, false); return; } toast(msg); if (!$('ivDet').hidden) history.back(); });
    };
  }

  function openLog() {
    const I = inv(); if (!I || !I.ui) return;
    const U = I.ui, el = U.el, rows = (data() && data().trDel) || [];
    const body = U.openPanel('Delete log');
    body.appendChild(el('p', 'fm-hint', 'Every deleted transfer, newest first, with the reason. Kept on the Deleted Transfers tab in the tracker. Deleted transfers are not counted anywhere.'));
    if (!rows.length) { body.appendChild(el('p', 'iv-note', 'Nothing has been deleted.')); return; }
    const sum = el('div', 'ex-total'); sum.innerHTML = '<span>' + rows.length + ' deleted</span><b>' + fC(sumC(rows, x => x.amt)) + '</b>'; body.appendChild(sum);
    rows.forEach(x => {
      const c = el('div', 'iv-card ex-logc');
      c.innerHTML = '<div class="ex-logh"><span><b>' + esc([x.to, x.purpose].filter(String).join(' · ') || 'Transfer') + '</b><small>' + esc(x.date) + (x.method ? ' · ' + esc(x.method) : '') + ' · ' + esc(x.id) +
        (x.inr != null ? ' · ' + fI(x.inr) : '') + (x.fee ? ' · fee ' + fC(x.fee) : '') + '</small></span><b>' + fC(x.amt) + '</b></div>' +
        '<div class="ex-why"><small>Deleted ' + esc(x.on) + '</small>' + esc(x.reason) + '</div>' +
        (x.notes ? '<p class="fm-help">Notes: ' + esc(x.notes) + '</p>' : '') +
        (x.receipt ? '<a class="iv-link ex-open" href="' + esc(x.receipt) + '" target="_blank" rel="noopener">Open the receipt</a>' : '');
      body.appendChild(c);
    });
  }

  function exportCsv() {
    const rows = filtered().slice().reverse(), r = range();
    if (!rows.length) { toast('Nothing to export in this range'); return; }
    const q = v => { const s = String(v == null ? '' : v); return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
    const lines = [['Date', 'Transfer ID', 'Amount Sent (CAD)', 'Fee (CAD)', 'Amount Received (INR)', 'Rate (INR per CAD)', 'Sent With', 'Sent To', 'For', 'Shipment ID', 'Reference No.', 'Receipt', 'Notes'].join(',')];
    rows.forEach(t => lines.push([t.date, t.id, t.amt.toFixed(2), (t.fee || 0).toFixed(2), t.inr == null ? '' : t.inr, t.inr ? (t.inr / t.amt).toFixed(4) : '', t.method, t.to, t.purpose, t.ship, t.ref, t.receipt, t.notes].map(q).join(',')));
    lines.push(['', 'Total', sumC(rows, t => t.amt).toFixed(2), sumC(rows, t => t.fee).toFixed(2), rows.reduce((s, t) => s + (t.inr || 0), 0), '', '', '', '', '', '', '', ''].map(q).join(','));
    const blob = new Blob(['\ufeff' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'Nix transfers ' + (r[0] || 'start') + ' to ' + (r[1] || ymd(new Date())) + '.csv';
    document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  }

  /* ---------- Deposits on a piece (shown on the piece screen and the sale form) ---------- */
  const depsFor = sku => deps().filter(x => x.sku === String(sku).toUpperCase()).sort((a, b) => a.date < b.date ? -1 : 1);
  const heldFor = sku => sumC(depsFor(sku).filter(x => x.status === 'Received'), x => x.amt);
  window.NixDeposits = {
    // Piece screen: list of deposits, and buttons to record, refund or cancel one
    detail: (body, p, online) => {
      const I = inv(); if (!I || !I.ui) return;
      const d = data(); if (!d || !d.tr || !d.tr.ready) return;     // deposits need the transfers setup
      const el = I.ui.el, list = depsFor(p._sku), sold = /^sold$/i.test(String(p['Status'] || '').trim());
      if (!list.length && (sold || !online)) return;
      body.appendChild(el('h2', 'iv-h', 'Deposits' + (list.length ? ' (' + list.length + ')' : '')));
      if (!list.length) body.appendChild(el('p', 'iv-note', 'No deposit yet. If a client pays part before the sale, record it here: it counts as money in Canada on the day it is received.'));
      list.forEach(x => {
        const c = el('div', 'iv-card dp-c');
        c.innerHTML = '<div class="ex-logh"><span><b>' + fC(x.amt) + '</b><small>' + esc(x.date) + (x.method ? ' · ' + esc(x.method) : '') + ' · ' + esc(x.id) + '</small></span>' +
          '<span class="pill dp-' + x.status.toLowerCase() + '">' + esc(x.status) + '</span></div>' +
          (x.status !== 'Received' ? '<div class="ex-why"><small>' + esc(x.status) + ' ' + esc(x.rdate) + '</small>' + esc(x.reason) + '</div>' : '') +
          (x.notes ? '<p class="fm-help">' + esc(x.notes) + '</p>' : '');
        if (x.status === 'Received' && online) { const b = el('button', 'iv-link', 'Refund or cancel'); b.type = 'button'; b.onclick = () => openDepStatus(x, p); c.appendChild(b); }
        body.appendChild(c);
      });
      const held = heldFor(p._sku);
      if (held) {
        const ask = num(p['Asking Price (CAD)']);
        body.appendChild(el('p', 'iv-note', 'Deposits held: ' + fC(held) + (ask && !sold ? ' · still to pay: ' + fC(Math.max(0, ask - held)) + ' of the ' + fC(ask) + ' asking price' : '')));
      }
      if (!sold && online) { const b = el('button', 'ghost dp-add', '+ Record a deposit'); b.type = 'button'; b.onclick = () => openDep(p); body.appendChild(b); }
    },
    // Sale form: how the deposits are counted
    saleNote: (box, p) => {
      const I = inv(); if (!I || !I.ui) return;
      const held = heldFor(p._sku); if (!held) return;
      box.appendChild(I.ui.el('div', 'fm-help', 'Deposits already received: ' + fC(held) + '. Enter the full sold price: the sale adds only the rest to money in Canada.'));
    }
  };
  function openDep(p) {
    const I = inv(); if (!I || !I.ui) return;
    const U = I.ui, el = U.el;
    const body = U.openPanel('Record a deposit');
    if (U.needOnline(body)) return;
    body.appendChild(el('p', 'fm-hint', p._sku + (p['Design / Name'] ? ' · ' + p['Design / Name'] : '')));
    const res = el('div'); body.appendChild(res);
    const amt = U.field({ q: 'Amount (CAD)', t: 'num', req: 1, ph: '0.00' });
    const date = U.field({ q: 'Date received', req: 1 }); date.inp.type = 'date'; date.set(ymd(new Date()));
    const meth = U.field({ q: 'Paid by', t: 'sel', o: 'payMethod', blank: 'Choose…' });
    const notes = U.textarea('Notes');
    const g1 = el('div', 'fm two ex-two'); g1.appendChild(amt.w); g1.appendChild(date.w); body.appendChild(g1);
    const g2 = el('div', 'fm'); g2.appendChild(meth.w); g2.appendChild(notes.w); body.appendChild(g2);
    setTimeout(() => { try { amt.inp.focus(); } catch (x) {} }, 80);
    const btn = U.saveBtn(body, 'Save deposit');
    btn.onclick = () => {
      const a = num(amt.val());
      if (!(a > 0)) { amt.er.textContent = 'Enter the amount (more than 0).'; U.showRes(res, 'Check the fields marked below.', false); return; }
      U.submit(btn, 'saveDeposit', { 'SKU': p._sku, 'Amount (CAD)': String(a), 'Date': date.val(), 'Method': meth.val(), 'Notes': notes.ta.value.trim() }, r => {
        if (!r.ok) { U.showRes(res, r.text, false); return; } toast(r.text); if (!$('ivDet').hidden) history.back();
      });
    };
  }
  function openDepStatus(x, p) {
    const I = inv(); if (!I || !I.ui) return;
    const U = I.ui, el = U.el;
    const body = U.openPanel('Deposit ' + x.id);
    if (U.needOnline(body)) return;
    body.appendChild(el('p', 'fm-hint', fC(x.amt) + ' received ' + x.date + ' for ' + p._sku + '.'));
    const res = el('div'); body.appendChild(res);
    const seg = el('div', 'seg'); seg.innerHTML = '<button type="button" class="on" data-s="Refunded">Refunded to client</button><button type="button" data-s="Cancelled">Entered by mistake</button>';
    body.appendChild(seg);
    const help = el('p', 'fm-help'); body.appendChild(help);
    let st = 'Refunded';
    const setHelp = () => { help.textContent = st === 'Refunded' ? 'The money went back to the client: it leaves money in Canada on the date below.' : 'It was never really received: it is taken out of every total.'; };
    seg.onclick = e => { const b = e.target.closest('button'); if (!b) return; st = b.dataset.s; seg.querySelectorAll('button').forEach(y => y.classList.toggle('on', y === b)); setHelp(); };
    setHelp();
    const date = U.field({ q: 'Date', req: 1 }); date.inp.type = 'date'; date.set(ymd(new Date()));
    const why = U.textarea('Reason *', 'Required. Kept on the Deposits tab.');
    const g = el('div', 'fm'); g.appendChild(date.w); g.appendChild(why.w); body.appendChild(g);
    const btn = U.saveBtn(body, 'Save');
    btn.onclick = () => {
      const reason = why.ta.value.trim();
      if (reason.length < 3) { U.showRes(res, 'Write the reason. Without it nothing is changed.', false); why.ta.focus(); return; }
      U.submit(btn, 'depositStatus', { 'Deposit ID': x.id, 'Status': st, 'Reason': reason, 'Date': date.val() }, r => {
        if (!r.ok) { U.showRes(res, r.text, false); return; } toast(r.text); if (!$('ivDet').hidden) history.back();
      });
    };
  }
})();
