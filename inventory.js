/* Nix app: Inventory view – dashboard, piece search and details, and the Piece and Diamond forms.
   Talks to the Apps Script web app (doPost in the AppApi file). A PIN unlocks Inventory and it stays unlocked on this device until you press Lock. */
(function () {
  const LIVE_URL = 'https://script.google.com/macros/s/AKfycby4IDr0w-aAu54uZzLpOZu2XEE0y2k7pR-zzFK9obZwg9Os_Z6qi-aMZJm5aRIcCMhQBQ/exec';
  const COST_HELP = 'Enter 0 if there is no cost. Leave blank if not known yet.';

  const $ = id => document.getElementById(id);
  const wrap = s => ({ get: k => { try { return s.getItem(k); } catch (e) { return null; } },
                       set: (k, v) => { try { s.setItem(k, v); } catch (e) {} },
                       del: k => { try { s.removeItem(k); } catch (e) {} } });
  const ls = wrap(localStorage), ss = wrap(sessionStorage);
  ls.del('nixKey'); ss.del('nix_inv_key');   // older versions kept the access code; remove it
  ss.del('nix_inv_tok'); ss.del('nix_inv_end'); ss.del('nix_inv_tok_test'); ss.del('nix_inv_end_test');   // 15-minute sessions (before Dec 2026)

  /* ----- test mode: open the app once with ?api=<test web app link>; ?api=live switches back ----- */
  let API_URL = LIVE_URL, TEST = false, BAD_TEST = false;
  try {
    const raw = new URLSearchParams(location.search).get('api');
    if (raw !== null) {
      const q = raw.trim();
      if (q === 'live') ls.del('nixApiTest');
      else if (/^https:\/\/script\.google\.com\/(a\/macros\/[^/]+|macros)\/s\/[\w-]+\/exec$/.test(q) && q !== LIVE_URL) ls.set('nixApiTest', q);
      else BAD_TEST = true;
      history.replaceState(null, '', location.pathname);
    }
    const t = ls.get('nixApiTest');
    if (t) { API_URL = t; TEST = true; }
  } catch (e) {}
  const sfx = TEST ? '_test' : '';
  const TOKK = 'nix_inv_token' + sfx, LS_DATA = 'nixData' + sfx, LS_CHK = 'nixChk' + sfx;

  const root = $('viewInv');
  let DATA = null, token = '';
  const el = (t, c, txt) => { const e = document.createElement(t); if (c) e.className = c; if (txt != null) e.textContent = txt; return e; };
  const get = (o, name) => { const k = Object.keys(o || {}).find(x => x.toLowerCase() === name.toLowerCase()); return k ? o[k] : ''; };
  const sha = s => crypto.subtle.digest('SHA-256', new TextEncoder().encode('nixInv1|' + s))
    .then(b => btoa(String.fromCharCode.apply(null, new Uint8Array(b))));
  const call = body => fetch(API_URL, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify(body) })
    .then(r => { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); });

  root.innerHTML = (TEST ? '<div class="iv-test"><span>Test mode: this is your test copy, not live data.</span><button type="button" class="iv-link" id="ivLive">Switch to live</button></div>' : '') +
    (BAD_TEST ? '<div class="iv-test"><span>That test link was not recognised, so you are on the LIVE tracker. Use the test copy\'s web app address ending in /exec (not your live one).</span></div>' : '') +
    '<div class="iv-wrap"><div id="ivLogin"></div><div id="ivMain" hidden>' +
    '<div class="iv-meta"><span id="ivInfo"></span><span><button class="iv-link" id="ivRef" type="button">Refresh</button><button class="iv-link" id="ivLock" type="button">Lock</button></span></div>' +
    '<div id="ivForms"></div><div id="ivDash"></div>' +
    '<div id="ivFind" hidden><h2 class="iv-h">Find a piece</h2><div class="seg iv-tabs" id="ivTabs"></div><div class="iv-bar"><input id="ivQ" type="search" placeholder="SKU, name, metal, certificate" autocomplete="off" enterkeyhint="search"><select id="ivSt"></select></div><div id="ivRes"></div></div>' +
    '</div></div>';
  const det = el('div', 'iv-det'); det.id = 'ivDet'; det.hidden = true; document.body.appendChild(det);
  const stamp = () => new Date(DATA.fetched || Date.now()).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  if (TEST) $('ivLive').onclick = () => { ls.del('nixApiTest'); location.reload(); };

  /* ================= LOGIN AND SESSION ================= */
  // Unlock screen: a numpad for a numbers-only code (no phone keyboard), or a text box for a code with letters.
  // After the first unlock the app remembers how many digits the code has (never the code), so it unlocks as soon as the last digit is pressed.
  const PADK = 'nix_inv_pad', LENK = 'nix_inv_len';
  let padKeys = [];   // keyboard handlers of the numpads on screen (Inventory, Expenses, PIN pop-up)
  function showLogin(msg, isErr) {
    $('ivMain').hidden = true;
    const box = $('ivLogin'); box.innerHTML = '';
    const pad = ls.get(PADK) !== 'text';
    const c = el('div', 'card iv-login' + (pad ? ' iv-padmode' : ''));
    c.appendChild(el('h2', '', 'Inventory'));
    c.appendChild(el('p', 'sub', pad ? 'Enter your inventory PIN. It stays unlocked on this device until you press Lock.' : 'Enter your inventory access code. It stays unlocked on this device until you press Lock.'));
    c.appendChild(el('p', 'iv-conn' + (TEST ? ' test' : ''), TEST ? 'Connected to: TEST COPY' : 'Connected to: live master tracker'));
    if (msg && !isErr) c.appendChild(el('p', 'sub', msg));
    const er = el('div', 'err', isErr ? msg : ''); er.id = 'ivErr'; er.setAttribute('role', 'alert');
    if (pad) buildPad(c, er, isErr); else {
      const inp = el('input'); inp.type = 'password'; inp.id = 'ivCode'; inp.placeholder = 'Access code'; inp.autocomplete = 'off'; c.appendChild(inp);
      c.appendChild(er);
      const go = el('button', 'btn', 'Unlock'); go.type = 'button'; go.id = 'ivGo'; c.appendChild(go);
      const submit = () => { const v = inp.value.trim(); if (v) login(v); };
      go.onclick = submit; inp.onkeydown = e => { if (e.key === 'Enter') submit(); };
    }
    const sw = el('button', 'iv-link iv-swap', pad ? 'Code has letters? Type it instead' : 'Use the numpad');
    sw.type = 'button'; sw.onclick = () => { ls.set(PADK, pad ? 'text' : 'pad'); showLogin(); if (pad) setTimeout(() => { const i = $('ivCode'); if (i) i.focus(); }, 50); };
    c.appendChild(sw);
    box.appendChild(c);
  }
  function buildPad(c, er, isErr, send) {
    send = send || login;
    const len = parseInt(ls.get(LENK) || '0', 10) || 0, chk = ls.get(LS_CHK);
    let pin = '', busy = false, idle = null;
    const dots = el('div', 'iv-dots' + (isErr ? ' shake' : '')); dots.setAttribute('aria-live', 'polite');
    const paint = () => {
      const n = Math.max(len || 4, pin.length);
      dots.innerHTML = ''; for (let i = 0; i < n; i++) dots.appendChild(el('i', i < pin.length ? 'on' : ''));
      dots.setAttribute('aria-label', pin.length + ' digit' + (pin.length === 1 ? '' : 's') + ' entered');
      ok.disabled = busy || !pin.length; del.disabled = busy || !pin.length;
    };
    c.appendChild(dots); c.appendChild(er);
    const grid = el('div', 'iv-pad');
    const key = (t, cls, lbl) => { const b = el('button', 'iv-key' + (cls ? ' ' + cls : ''), t); b.type = 'button'; if (lbl) b.setAttribute('aria-label', lbl); grid.appendChild(b); return b; };
    const press = d => {
      if (busy || pin.length >= 12) return;
      pin += d; er.textContent = ''; dots.classList.remove('shake');
      try { navigator.vibrate && navigator.vibrate(8); } catch (x) {}
      paint(); clearTimeout(idle);
      // Opens by itself, no Unlock press needed:
      // 1. this device has unlocked before: the PIN is checked on the phone after every digit and opens the moment it matches
      // 2. the PIN's length is known: it is sent when the last digit is tapped (catches a PIN changed on another device)
      // 3. first time on this device: it is sent 1 second after the last tap
      const now = pin;
      if (chk && now.length >= 4) sha(now).then(h => { if (h === chk && pin === now) submit(); });
      if (len && now.length === len) { if (!chk) submit(); else idle = setTimeout(submit, 350); }
      else if (!len && now.length >= 4) idle = setTimeout(submit, 1000);
    };
    const back = () => { if (busy || !pin.length) return; clearTimeout(idle); pin = pin.slice(0, -1); paint(); };
    const submit = () => {
      clearTimeout(idle);
      if (busy || !pin.length) return;
      busy = true; dots.classList.add('wait'); paint();
      send(pin);   // on a wrong code the screen is redrawn with the message
    };
    ['1','2','3','4','5','6','7','8','9'].forEach(d => { key(d).onclick = () => press(d); });
    const del = key('⌫', 'fn', 'Delete'); del.onclick = back;
    key('0').onclick = () => press('0');
    const ok = key(len ? '✓' : 'Unlock', 'go', 'Unlock'); ok.id = 'ivGo'; ok.onclick = submit;
    c.appendChild(grid); paint();
    // Typing numbers on a computer keyboard works too
    padKeys.push(e => {
      if (!dots.isConnected || dots.offsetParent === null || e.ctrlKey || e.metaKey || e.altKey) return;
      const t = e.target; if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT')) return;
      if (/^[0-9]$/.test(e.key)) { e.preventDefault(); press(e.key); }
      else if (e.key === 'Backspace') { e.preventDefault(); back(); }
      else if (e.key === 'Enter') { e.preventDefault(); submit(); }
    });
    const h = padKeys[padKeys.length - 1];
    h.live = () => dots.isConnected; h.shown = () => dots.isConnected && dots.offsetParent !== null;
  }
  document.addEventListener('keydown', e => {
    padKeys = padKeys.filter(f => f.live());
    const top = padKeys.filter(f => f.shown()); if (top.length) top[top.length - 1](e);   // the newest visible numpad gets the keys
  });
  function clearSession() { token = ''; ls.del(TOKK); }
  function lockInv(msg) { clearSession(); DATA = null; closePanel(); showLogin(msg, false); window.dispatchEvent(new Event('nix:lock')); }
  let lastFail = '';
  function fail(msg) { lastFail = msg || ''; clearSession(); showLogin(msg, true); }
  function store(d) { d.fetched = Date.now(); ls.set(LS_DATA, JSON.stringify(d)); setData(d); }

  function login(code) {
    const go = $('ivGo'); if (go) { go.disabled = true; if (!go.classList.contains('go')) go.textContent = 'Checking…'; }
    return call({ action: 'login', code: code }).then(j => {
      if (!j.ok) {
        // A typo keeps what this device knows. If the PIN this device knew is now refused, it was changed: forget it and the offline copy.
        if (/^Wrong/.test(j.error)) sha(code).then(h => { if (h === ls.get(LS_CHK)) { ls.del(LS_DATA); ls.del(LS_CHK); ls.del(LENK); } });
        return fail(j.error);
      }
      token = j.token; ls.set(TOKK, token);
      if (/^[0-9]{4,12}$/.test(code)) ls.set(LENK, String(code.length)); else ls.del(LENK);
      return sha(code).then(h => { ls.set(LS_CHK, h); store(j.data); });
    }, () => offline(code));
  }
  // No internet: the saved copy opens only if the code matches the one used last time. Saving needs a connection.
  function offline(code) {
    const c = ls.get(LS_DATA), h = ls.get(LS_CHK);
    if (!c || !h) return fail('Could not reach the server. Check your internet.');
    return sha(code).then(x => {
      if (x !== h) return fail('Could not reach the server, and that code does not match the saved copy.');
      try { clearSession(); setData(JSON.parse(c)); $('ivInfo').textContent += ' (offline copy)'; }
      catch (e) { fail('Could not load. Check your internet.'); }
    });
  }
  function refresh() {
    if (!token) return lockInv('Enter the code again to reconnect.');
    $('ivInfo').textContent = 'Updating…';
    return call({ action: 'data', token: token }).then(j => {
      if (!j.ok) { if (/session/i.test(j.error)) return lockInv('Please enter your PIN again.'); $('ivInfo').textContent = j.error; return; }
      store(j.data);
    }, () => { if (DATA) $('ivInfo').textContent = 'Could not reach the server. Showing the last copy (' + stamp() + ').'; });
  }

  /* ================= DASHBOARD ================= */
  function renderDash(d) {
    const box = $('ivDash'); box.innerHTML = ''; if (!d) return;
    box.appendChild(el('h2', 'iv-h', 'Dashboard'));
    const g = el('div', 'iv-kpis');
    d.cards.forEach(c => { const k = el('div', 'iv-kpi'); k.appendChild(el('small', '', c.label)); k.appendChild(el('b', '', c.value)); g.appendChild(k); });
    box.appendChild(g);
    const rows = d.status.filter(s => !(/^Other/.test(s.label) && s.value === 0));
    const max = Math.max.apply(null, [1].concat(rows.map(s => s.value)));
    box.appendChild(el('h2', 'iv-h', 'Pieces by status'));
    const card = el('div', 'iv-card');
    rows.forEach(s => {
      const r = el('div', 'iv-st'), tr = el('i'), fl = el('em');
      fl.style.width = (s.value / max * 100) + '%'; tr.appendChild(fl);
      r.appendChild(el('span', '', s.label)); r.appendChild(tr); r.appendChild(el('b', '', String(s.value))); card.appendChild(r);
    });
    box.appendChild(card);
    if (d.rate) box.appendChild(el('p', 'iv-note', 'INR conversion uses CAD to INR ' + d.rate + '.'));
  }

  /* ================= FORM TILES ================= */
  function renderForms() {
    const box = $('ivForms'); box.innerHTML = '';
    if (!DATA || DATA.role !== 'full') return;
    box.appendChild(el('h2', 'iv-h', 'Forms'));
    const grid = el('div', 'ftiles');
    const tile = (icon, title, desc, act) => {
      const t = el(typeof act === 'string' ? 'a' : 'button', 'ftile');
      if (typeof act === 'string') { t.href = act; t.target = '_blank'; t.rel = 'noopener'; } else { t.type = 'button'; t.onclick = act; }
      const tx = el('span'); tx.appendChild(el('b', '', title)); tx.appendChild(el('small', '', desc));
      t.appendChild(el('span', 'ic', icon)); t.appendChild(tx); grid.appendChild(t);
    };
    tile('💎', 'Piece', 'Add or update a piece', () => openPiece());
    tile('🔹', 'Diamond', 'Add or update diamonds', () => openDiamond());
    box.appendChild(grid);
  }

  /* ================= PIECE LIST AND DETAIL ================= */
  // In stock = in Canada (including reserved); Sold; In progress = everything before arrival
  const group = p => { const s = String(get(p, 'Status')).trim(); return /^sold$/i.test(s) ? 'sold' : /in stock|reserved/i.test(s) ? 'stock' : 'progress'; };
  const TABS = [['stock', 'In stock'], ['progress', 'In progress'], ['sold', 'Sold'], ['all', 'All']];
  let tab = 'stock';
  try { tab = ss.get('nix_inv_tab') || 'stock'; } catch (e) {}
  function renderTabs() {
    const box = $('ivTabs'); box.innerHTML = '';
    const n = { stock: 0, progress: 0, sold: 0, all: DATA.pieces.length };
    DATA.pieces.forEach(p => n[group(p)]++);
    TABS.forEach(([k, label]) => {
      const b = el('button', k === tab ? 'on' : '', label + ' (' + n[k] + ')'); b.type = 'button';
      b.onclick = () => { tab = k; ss.set('nix_inv_tab', k); renderTabs(); render(); };
      box.appendChild(b);
    });
  }
  function render() {
    const terms = $('ivQ').value.trim().toLowerCase().split(/\s+/).filter(Boolean), st = $('ivSt').value, res = $('ivRes');
    // a search looks through every piece; without one, the chosen tab is shown
    let rows = DATA.pieces.slice().reverse().filter(p => (terms.length || tab === 'all' || group(p) === tab) && (!st || String(get(p, 'Status')).toLowerCase() === st.toLowerCase()) && terms.every(t => p._h.indexOf(t) > -1));
    const total = rows.length, filtered = terms.length || st, limit = filtered ? 50 : 30;
    rows = rows.slice(0, limit); res.innerHTML = '';
    if (!rows.length) res.appendChild(el('p', 'iv-note', terms.length || st ? 'No piece matches. Try a shorter search.' : 'No pieces here yet.'));
    rows.forEach(p => {
      const b = el('button', 'iv-row'), left = el('span'); b.type = 'button';
      left.appendChild(el('b', '', p._sku));
      const sub = get(p, 'Design / Name') || get(p, 'Item Type'); if (sub) left.appendChild(el('small', '', sub));
      b.appendChild(left);
      const right = el('span', 'iv-right');
      const s = get(p, 'Status'); if (s) right.appendChild(el('span', 'pill', s));
      right.appendChild(thumb(p));
      b.appendChild(right);
      b.onclick = () => openDetail(p); res.appendChild(b);
    });
    $('ivInfo').textContent = (terms.length ? total + ' found in all pieces' : filtered ? total + ' found' : 'Latest ' + rows.length + ' of ' + total) + (total > limit ? ', showing ' + limit : '') + '. Updated ' + stamp();
  }
  // Small photo from the piece's Drive link (loaded only when the row is on screen)
  const driveId = p => { const k = Object.keys(p).find(x => /photo/i.test(x) && /^https?:/.test(p[x])); return k ? (p[k].match(/[-\w]{25,}/) || [])[0] : ''; };
  function thumb(p) {
    const box = el('span', 'iv-thumb'), id = driveId(p);
    if (!id) return box;
    const im = el('img'); im.alt = ''; im.loading = 'lazy'; im.decoding = 'async';
    im.src = 'https://drive.google.com/thumbnail?id=' + id + '&sz=w160';
    im.onerror = () => im.remove();
    box.appendChild(im);
    return box;
  }
  function fields(obj, skip) {
    const card = el('div', 'iv-card');
    Object.keys(obj).forEach(k => {
      if (k[0] === '_' || skip.indexOf(k.toLowerCase()) > -1) return;
      const row = el('div', 'iv-f'), b = el('b'), v = obj[k]; row.appendChild(el('span', '', k));
      if (/^https?:\/\//.test(v)) { const a = el('a', '', 'Open link'); a.href = v; a.target = '_blank'; a.rel = 'noopener'; b.appendChild(a); } else b.textContent = v;
      row.appendChild(b); card.appendChild(row);
    });
    return card.children.length ? card : null;
  }
  function openPanel(title) {
    det.innerHTML = '';
    const body = el('div', 'iv-body'); det.appendChild(body);
    const back = el('button', 'iv-back', '‹ Back'); back.type = 'button'; back.onclick = () => history.back(); body.appendChild(back);
    body.appendChild(el('h3', '', title));
    if (det.hidden) { det.hidden = false; document.body.style.overflow = 'hidden'; history.pushState({ iv: 1 }, ''); }
    det.scrollTop = 0;
    return body;
  }
  function closePanel() { det.hidden = true; document.body.style.overflow = ''; }
  window.addEventListener('popstate', closePanel);

  function openDetail(p, res) {
    const body = openPanel(p._sku);
    if (res) resultBox(body, res);
    const nm = get(p, 'Design / Name'); if (nm) body.appendChild(el('p', 'nm', nm));
    const st = get(p, 'Status'); if (st) body.appendChild(el('span', 'pill', st));
    const pk = Object.keys(p).find(k => /photo/i.test(k) && /^https?:/.test(p[k]));
    if (pk) {
      const id = (p[pk].match(/[-\w]{25,}/) || [])[0];
      if (id) { const im = el('img'); im.alt = 'Photo of ' + p._sku; im.src = 'https://drive.google.com/thumbnail?id=' + id + '&sz=w800'; im.onerror = () => im.remove(); body.appendChild(im); }
    }
    const main = fields(p, ['sku', 'status', 'design / name', 'notes']); if (main) body.appendChild(main);
    const dia = DATA.diamonds[p._sku] || [];
    body.appendChild(el('h2', 'iv-h', 'Diamonds (' + dia.length + ')'));
    if (!dia.length) body.appendChild(el('p', 'iv-note', 'No diamond details entered yet.'));
    dia.forEach(d => {
      const role = get(d, 'Diamond Role') || 'Diamond', shape = get(d, 'Shape');
      body.appendChild(el('div', 'iv-note', role + (shape ? ', ' + shape : '')));
      const c = fields(d, ['diamond role']); if (c) body.appendChild(c);
    });
    const note = get(p, 'Notes'); if (note) { body.appendChild(el('h2', 'iv-h', 'Notes')); body.appendChild(el('p', 'iv-note', note)); }
    if (window.NixDeposits && DATA.role === 'full') { try { window.NixDeposits.detail(body, p, !!token); } catch (e) {} }   // transfers.js
    if (DATA.role === 'full' && token) {
      const sold = group(p) === 'sold';
      const top = el('div', 'fm-row1');
      const bs = el('button', 'btn', sold ? 'Edit sale' : 'Mark as sold'); bs.type = 'button'; bs.onclick = () => openSale(p._sku);
      top.appendChild(bs); body.appendChild(top);
      const acts = el('div', 'fm-row2');
      const b1 = el('button', 'ghost', 'Update this piece'); b1.type = 'button'; b1.onclick = () => openPiece({ mode: 'upd', sku: p._sku });
      const b2 = el('button', 'ghost', 'Add or update diamonds'); b2.type = 'button'; b2.onclick = () => openDiamond({ sku: p._sku });
      acts.appendChild(b1); acts.appendChild(b2); body.appendChild(acts);
      if (sold) { const bu = el('button', 'fm-del', 'Undo sale'); bu.type = 'button'; bu.hidden = false; bu.onclick = () => openUndo(p._sku); body.appendChild(bu); }
    }
  }

  /* ----- Mark as sold / Edit sale ----- */
  const today = () => { const d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };
  const money = v => { const n = parseFloat(String(v || '').replace(/[^\d.\-]/g, '')); return isNaN(n) ? null : n; };
  function openSale(sku, res) {
    const p = findPiece(sku); if (!p) return;
    const sold = group(p) === 'sold';
    const body = openPanel(sold ? 'Edit sale' : 'Mark as sold');
    if (needOnline(body)) return;
    const resBox = resultBox(body, res);
    body.appendChild(el('p', 'fm-hint', p._sku + (get(p, 'Design / Name') ? ' · ' + get(p, 'Design / Name') : '')));
    const landed = money(get(p, 'Total Landed Cost (CAD)')), asking = money(get(p, 'Asking Price (CAD)'));
    const facts = el('div', 'fm-sku');
    facts.appendChild(el('div', 'fm-help', 'Landed cost: ' + (landed !== null ? 'CAD ' + landed.toFixed(2) : 'not calculated yet') + (asking !== null ? ' · Asking price: CAD ' + asking.toFixed(2) : '')));
    const profit = el('b'); facts.appendChild(profit); body.appendChild(facts);
    if (window.NixDeposits) { try { window.NixDeposits.saleNote(facts, p); } catch (e) {} }
    const priceF = field({ q: 'Sold Price (CAD)', t: 'num', req: true });
    const dateF = field({ q: 'Sold Date', t: 'text' }); dateF.inp.type = 'date';
    const buyerF = field({ q: 'Buyer / Order ID', t: 'text' });
    const chanF = field({ q: 'Sales Channel', t: 'sel', o: 'channel' });
    const grid = el('div', 'fm two'); [priceF, dateF, buyerF, chanF].forEach(x => grid.appendChild(x.w)); body.appendChild(grid);
    const notes = textarea('Notes', 'Added to the piece notes.'); body.appendChild(notes.w);
    priceF.set(sold ? get(p, 'Sold Price (CAD)') : (asking !== null ? asking : ''));
    const sd = String(get(p, 'Sold Date') || '');
    dateF.inp.value = /^\d{4}-\d{2}-\d{2}/.test(sd) ? sd.slice(0, 10) : today();
    buyerF.set(get(p, 'Buyer / Order ID')); chanF.set(get(p, 'Sales Channel'));
    function showProfit() {
      const pr = money(priceF.val());
      profit.textContent = pr !== null && landed !== null ? 'Profit: CAD ' + (pr - landed).toFixed(2) : '';
    }
    priceF.inp.addEventListener('input', showProfit); showProfit();
    const btn = saveBtn(body, sold ? 'Save sale changes' : 'Mark as sold');
    btn.onclick = () => {
      if (!check(priceF)) return;
      if (!(money(priceF.val()) > 0)) { priceF.er.textContent = 'Enter the sold price.'; return; }
      const out = { SKU: p._sku, 'Sold Price (CAD)': priceF.val().replace(/,/g, ''), 'Sold Date': dateF.inp.value || today(), 'Buyer / Order ID': buyerF.val(), 'Sales Channel': chanF.val() };
      const n = notes.ta.value.trim(); if (n) out.Notes = n;
      submit(btn, 'markSold', out, r => {
        if (!r.ok) return showRes(resBox, r.text, false);
        openDetail(findPiece(p._sku) || p, r);
      });
    };
  }

  /* ----- Undo sale ----- */
  function openUndo(sku) {
    const p = findPiece(sku); if (!p) return;
    const body = openPanel('Undo sale');
    if (needOnline(body)) return;
    const resBox = resultBox(body);
    body.appendChild(el('p', 'fm-hint', p._sku + ' goes back into inventory. Its row on the Sales tab is kept and marked Returned.'));
    const stF = field({ q: 'Status after undo', t: 'sel', o: 'status' });
    Array.prototype.slice.call(stF.inp.options).forEach(o => { if (/^sold$/i.test(o.value)) o.remove(); });
    stF.set('In stock (Canada)');
    const reasonF = field({ q: 'Reason', t: 'text', ph: 'e.g. customer returned it' });
    const grid = el('div', 'fm two'); grid.appendChild(stF.w); grid.appendChild(reasonF.w); body.appendChild(grid);
    const go = dangerBtn(body, 'Undo sale', () => 'Tap again to undo the sale of ' + p._sku, b => {
      submit(b, 'undoSale', { SKU: p._sku, Status: stF.val() || 'In stock (Canada)', Reason: reasonF.val() }, r => {
        if (!r.ok) return showRes(resBox, r.text, false);
        openDetail(findPiece(p._sku) || p, r);
      });
    });
    go.hidden = false;
  }

  /* ================= IN-APP FORMS ================= */
  // q = name the backend expects (the Google Form question), h = column header on the sheet
  const PIECE_F = [
    { q: 'Status', h: 'Status', t: 'sel', o: 'status' },
    { q: 'Item Type', h: 'Item Type', t: 'sel', o: 'itemType' },
    { q: 'Metal', h: 'Metal', t: 'sel', o: 'metal' },
    { q: 'Main Diamond Shape', h: 'Diamond Shape', t: 'sel', o: 'shape' },
    { q: 'Design / Name', h: 'Design / Name', t: 'text' },
    { q: 'Size', h: 'Size', t: 'text' },
    { q: 'Gold Weight (g)', h: 'Gold Weight (g)', t: 'num' },
    { q: 'Photo Link', h: 'Photo Link (Drive)', t: 'url', help: 'Paste the Google Drive link, or choose a photo below' },
    { q: 'Gold Cost (INR)', h: 'Gold Cost (INR)', t: 'num', help: COST_HELP },
    { q: 'Labour (INR)', h: 'Labour (INR)', t: 'num', help: COST_HELP },
    { q: 'Other Charges (INR)', h: 'Other Charges (INR)', t: 'num', help: COST_HELP },
    { q: 'Asking Price (CAD)', h: 'Asking Price (CAD)', t: 'num' },
    { q: 'Shipment ID', h: 'Shipment ID', t: 'sel', o: 'shipments', help: 'Leave blank until the piece ships. New shipments are added on the Shipments tab.' }
  ];
  const DIA_F = [
    { q: 'Shape', h: 'Shape', t: 'sel', o: 'shape' },
    { q: 'Pieces (count)', h: 'Pieces (count)', t: 'num', help: 'Number of stones in this group' },
    { q: 'Total Carat Weight', h: 'Total Carat Weight', t: 'num', help: 'Combined carats for this group' },
    { q: 'Color / Clarity', h: 'Color / Clarity', t: 'text', ph: 'e.g. F / VS1' },
    { q: 'Certificate No.', h: 'Certificate No.', t: 'text' },
    { q: 'Cost (INR)', h: 'Cost (INR)', t: 'num', help: 'Total cost for this group. Leave blank if not known yet.' },
    { q: 'Certificate Photo Link', h: 'Certificate Photo', t: 'url', help: 'Paste the Google Drive link to the certificate, or choose a photo below' }
  ];
  let uid = 0;
  function field(f) {
    const w = el('div', 'fm-f'), id = 'fm' + (++uid);
    const lab = el('label', '', f.q + (f.req ? ' *' : '')); lab.htmlFor = id; w.appendChild(lab);
    let inp;
    if (f.t === 'sel') {
      inp = el('select');
      const o0 = el('option', '', f.blank || '—'); o0.value = ''; inp.appendChild(o0);
      ((DATA.lists || {})[f.o] || []).forEach(v => { const o = el('option', '', v); o.value = v; inp.appendChild(o); });
    } else {
      inp = el('input'); inp.type = f.t === 'url' ? 'url' : 'text'; inp.autocomplete = 'off';
      if (f.t === 'num') inp.inputMode = 'decimal';
      if (f.ph) inp.placeholder = f.ph;
      if (f.list) inp.setAttribute('list', f.list);
    }
    inp.id = id; w.appendChild(inp);
    if (f.help) w.appendChild(el('div', 'fm-help', f.help));
    const er = el('div', 'fm-err'); w.appendChild(er);
    const F = { f: f, w: w, inp: inp, er: er, orig: '' };
    F.val = () => inp.value.trim();
    F.set = v => {
      v = v == null ? '' : String(v).trim();
      if (f.t === 'num') v = v.replace(/[^\d.]/g, '');
      if (f.t === 'sel' && v) {
        const m = Array.prototype.find.call(inp.options, o => o.value.toLowerCase() === v.toLowerCase());
        if (m) v = m.value; else { const o = el('option', '', v); o.value = v; inp.appendChild(o); }
      }
      inp.value = v; F.orig = v; er.textContent = '';
    };
    inp.addEventListener('input', () => { er.textContent = ''; });
    return F;
  }
  function check(F) {
    const v = F.val();
    if (F.f.t === 'num' && v && !/^\d+(\.\d+)?$/.test(v.replace(/,/g, ''))) F.er.textContent = 'Enter a number, e.g. 2500 or 1.25 (no letters or symbols).';
    else if (F.f.t === 'url' && v && !/^https?:\/\//i.test(v)) F.er.textContent = 'Paste the full link, starting with https://';
    else return true;
    return false;
  }
  function textarea(label, help) {
    const w = el('div', 'fm-f'), id = 'fm' + (++uid);
    const lab = el('label', '', label); lab.htmlFor = id; w.appendChild(lab);
    const ta = el('textarea', 'fm-ta'); ta.id = id; ta.rows = 3; w.appendChild(ta);
    if (help) w.appendChild(el('div', 'fm-help', help));
    return { w: w, ta: ta };
  }
  function resultBox(body, res) {
    const box = el('div'); body.appendChild(box);
    if (res) {
      const r = el('div', 'res ' + (res.ok ? 'ok' : 'bad'), res.text); box.appendChild(r);
      if (res.extra) box.appendChild(res.extra);
    }
    return box;
  }
  function needOnline(body) {
    if (token) return false;
    body.appendChild(el('p', 'note', 'You are viewing an offline copy. Press Lock, then enter your code again with internet on to save entries.'));
    return true;
  }
  function skuList(body) {
    const dl = el('datalist'); dl.id = 'ivSkus' + (++uid);
    DATA.pieces.slice(-2000).reverse().forEach(p => { const o = el('option'); o.value = p._sku; const n = get(p, 'Design / Name'); if (n) o.label = n; dl.appendChild(o); });
    body.appendChild(dl);
    return dl.id;
  }
  const findPiece = s => { s = String(s || '').trim().toUpperCase(); return DATA.pieces.find(p => p._sku === s) || null; };
  function saveBtn(body, label) {
    const bar = el('div', 'fm-actions');
    const btn = el('button', 'btn', label); btn.type = 'button'; bar.appendChild(btn);
    body.appendChild(bar);
    return btn;
  }
  // The server no longer accepts the login: ask for the PIN on top of whatever is open (the form stays as it is),
  // then the caller re-sends the same save. Cancel leaves the form open with nothing saved.
  let reauthP = null;
  function reauth() {
    if (reauthP) return reauthP;
    reauthP = new Promise((resolve, reject) => {
      const ov = el('div', 'iv-reauth'); ov.setAttribute('role', 'dialog'); ov.setAttribute('aria-modal', 'true');
      const done = ok => { ov.remove(); reauthP = null; ok ? resolve() : reject(new Error('cancelled')); };
      const draw = msg => {
        ov.innerHTML = '';
        const c = el('div', 'card iv-login iv-padmode');
        c.appendChild(el('h2', '', 'Enter your PIN'));
        c.appendChild(el('p', 'sub', 'The server asked for your PIN again. Your form is kept, and the save goes through once the PIN is accepted.'));
        const er = el('div', 'err', msg || ''); er.setAttribute('role', 'alert');
        if (ls.get(PADK) === 'text') {
          const inp = el('input'); inp.type = 'password'; inp.placeholder = 'Access code'; inp.autocomplete = 'off'; c.appendChild(inp); c.appendChild(er);
          const go = el('button', 'btn', 'Unlock and save'); go.type = 'button'; c.appendChild(go);
          const sub = () => { const v = inp.value.trim(); if (v) { go.disabled = true; send(v); } };
          go.onclick = sub; inp.onkeydown = e => { if (e.key === 'Enter') sub(); }; setTimeout(() => inp.focus(), 50);
        } else buildPad(c, er, !!msg, send);
        const x = el('button', 'iv-link iv-swap', 'Cancel (nothing is saved)'); x.type = 'button'; x.onclick = () => done(false); c.appendChild(x);
        ov.appendChild(c);
      };
      const send = code => call({ action: 'login', code: code }).then(j => {
        if (!j.ok) return draw(j.error || 'Wrong code.');
        token = j.token; ls.set(TOKK, token);
        if (/^[0-9]{4,12}$/.test(code)) ls.set(LENK, String(code.length));
        sha(code).then(h => ls.set(LS_CHK, h)).catch(() => {});
        done(true);   // resume the save first; refreshing the screen must never block it
        if (j.data) { try { store(j.data); } catch (x) {} }
      }, () => draw('Could not reach the server. Check your internet and try again.'));
      draw(''); document.body.appendChild(ov);
    });
    return reauthP;
  }

  function submit(btn, action, payload, onDone) {
    btn.disabled = true; const label = btn.textContent; btn.textContent = payload && payload.photo ? 'Saving and uploading photo…' : 'Saving…';
    call({ action: action, token: token, fields: payload }).then(j => {
      btn.disabled = false; btn.textContent = label;
      if (!j.ok && /session/i.test(j.error || '')) return reauth().then(() => submit(btn, action, payload, onDone),
        () => onDone({ ok: false, text: 'Not saved yet. Your entries are still here; press Save again when ready.' }));
      if (j.data) store(j.data);
      onDone({ ok: !!j.ok, text: j.ok ? j.result : 'Not saved: ' + (j.error || j.result) });
    }, () => {
      btn.disabled = false; btn.textContent = label;
      onDone({ ok: false, text: 'The app could not reach the server, so it cannot confirm the save. Check the piece in Find a piece before trying again.' }, true);
    });
  }

  // Fields that had a value and were emptied: erased only after a second press of Save.
  // Photo picker: opens the iPhone Photos library or camera, shrinks the photo on the phone, and sends it with Save.
  function shrink(file) {
    return new Promise((ok, bad) => {
      const url = URL.createObjectURL(file), img = new Image();
      img.onload = () => {
        const max = 1800, k = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
        const w = Math.round(img.naturalWidth * k), h = Math.round(img.naturalHeight * k);
        const c = document.createElement('canvas'); c.width = w; c.height = h;
        const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, w, h); x.drawImage(img, 0, 0, w, h);
        URL.revokeObjectURL(url); ok(c.toDataURL('image/jpeg', 0.85));
      };
      img.onerror = () => { URL.revokeObjectURL(url); bad(new Error('This photo could not be read. Try another photo.')); };
      img.src = url;
    });
  }
  function photoPicker(F, nameHint, folder) {
    const box = el('div', 'fm-photo');
    const lab = el('label', 'ghost fm-pick', '📷 Choose photo'); const inp = el('input', 'fm-file'); inp.type = 'file'; inp.accept = 'image/*'; lab.appendChild(inp);
    const prev = el('div', 'fm-prev'); prev.hidden = true;
    const img = el('img'); img.alt = 'Chosen photo'; const info = el('div', 'fm-help');
    const rm = el('button', 'iv-link', 'Remove photo'); rm.type = 'button';
    const side = el('div'); side.appendChild(info); side.appendChild(rm);
    prev.appendChild(img); prev.appendChild(side);
    box.appendChild(lab); box.appendChild(prev);
    F.w.insertBefore(box, F.er);
    const st = { data: null };
    const label = () => 'Saved to your Drive ' + (folder || 'photos folder') + ' as "' + nameHint() + '.jpg" when you press Save. The link is filled in for you.';
    inp.onchange = () => {
      const f = inp.files && inp.files[0]; inp.value = '';
      if (!f) return;
      prev.hidden = false; img.removeAttribute('src'); info.textContent = 'Preparing the photo…'; F.er.textContent = '';
      shrink(f).then(d => { st.data = d; img.src = d; info.textContent = label(); F.inp.disabled = true; },
                     e => { st.data = null; prev.hidden = true; F.er.textContent = e.message; });
    };
    rm.onclick = () => st.reset();
    st.reset = () => { st.data = null; prev.hidden = true; F.inp.disabled = false; };
    st.refresh = () => { if (st.data) info.textContent = label(); };
    st.payload = () => st.data ? { data: st.data.split(',')[1], mime: 'image/jpeg' } : null;
    return st;
  }

  function erased(F, extra) {
    return F.filter(x => x.orig && !x.val()).map(x => x.f.q).concat(extra || []);
  }
  function eraseCheckbox(label) {
    const w = el('label', 'fm-check'); const cb = el('input'); cb.type = 'checkbox';
    w.appendChild(cb); w.appendChild(document.createTextNode(' ' + label)); w.hidden = true;
    return { w: w, cb: cb };
  }
  function dangerBtn(body, label, confirmLabel, run) {
    const b = el('button', 'fm-del', label); b.type = 'button'; b.hidden = true;
    let armed = false, t = null;
    b.onclick = () => {
      if (!armed) { armed = true; b.textContent = confirmLabel(); b.classList.add('armed'); t = setTimeout(reset, 6000); return; }
      clearTimeout(t); reset(); run(b);
    };
    function reset() { armed = false; b.textContent = label; b.classList.remove('armed'); }
    b.reset = reset;
    body.appendChild(b);
    return b;
  }
  function showRes(resBox, text, ok) { resBox.innerHTML = ''; resBox.appendChild(el('div', 'res ' + (ok ? 'ok' : 'bad'), text)); det.scrollTop = 0; }

  /* ----- Piece form ----- */
  function openPiece(opt) {
    opt = opt || {};
    const body = openPanel('Piece');
    if (needOnline(body)) return;
    const L = DATA.lists, H = DATA.hints;
    let mode = opt.mode || 'new';
    const resBox = resultBox(body, opt.res);

    const seg = el('div', 'seg');
    const bNew = el('button', '', 'New piece'), bUpd = el('button', '', 'Update existing piece');
    bNew.type = bUpd.type = 'button'; seg.appendChild(bNew); seg.appendChild(bUpd); body.appendChild(seg);

    // SKU area
    const newBox = el('div', 'fm-sku');
    newBox.appendChild(el('span', 'fm-help', 'SKU (built automatically from item type, metal and shape)'));
    const preview = el('b'); newBox.appendChild(preview);
    const skuNote = el('div', 'fm-help', 'The running number is confirmed when you save. Last created: ' + (H.last.join(', ') || 'none yet'));
    newBox.appendChild(skuNote);
    body.appendChild(newBox);

    const updBox = el('div');
    const updF = field({ q: 'SKU', t: 'text', req: true, ph: 'Start typing to search', list: skuList(body) });
    updBox.appendChild(updF.w);
    const updInfo = el('div', 'fm-help'); updBox.appendChild(updInfo);
    const skuChg = el('div', 'fm-skuchg'); skuChg.hidden = true; updBox.appendChild(skuChg);
    body.appendChild(updBox);

    const F = PIECE_F.map(f => field(f));
    // Status: "Sold" is set only through Mark as sold
    Array.prototype.slice.call(F[0].inp.options).forEach(o => { if (/^sold$/i.test(o.value)) o.remove(); });
    const photo = photoPicker(F.find(x => x.f.q === 'Photo Link'), () => mode === 'new' ? (/^NX-/.test(preview.textContent) ? preview.textContent : 'the new SKU') : ((findPiece(updF.val()) || {})._sku || 'the SKU'));

    // Locked exchange rate (only once the tracker has the Locked Rate column)
    const RATE = 'Locked Rate (INR to CAD)', hasRate = (DATA.ph || []).indexOf(RATE) > -1, live = (DATA.lists || {}).liveRate;
    const rateBox = el('div', 'fm-sku fm-rate'); rateBox.hidden = !hasRate;
    const rateInfo = el('div', 'fm-help'); rateBox.appendChild(rateInfo);
    const rateTick = eraseCheckbox(''); rateBox.appendChild(rateTick.w);
    const rateF = field({ q: 'Exchange rate (1 INR in CAD)', t: 'num', ph: '0.0165' }); rateBox.appendChild(rateF.w);
    const liveText = live ? 'Google rate on ' + live.date + ': ' + live.rate + '. Change it if you paid a different rate.' : 'Google rate is not available right now. Type the rate you paid.';
    const byQ = q => F.find(x => x.f.q === q);
    const grid = el('div', 'fm two');
    F.forEach(x => grid.appendChild(x.w));
    body.appendChild(grid);
    body.appendChild(rateBox);
    function rateUi(p) {
      if (!hasRate) return;
      const lockedNow = p ? get(p, RATE) : '';
      if (mode === 'new') {
        rateInfo.textContent = 'This ring\'s costs are converted to CAD at this rate, locked when you save. ' + liveText;
        rateTick.w.hidden = true; rateF.w.hidden = false; rateF.set(live ? live.rate : '');
        return;
      }
      rateInfo.textContent = !p ? '' : lockedNow ? 'Locked rate: ' + lockedNow + (get(p, 'Rate Date') ? ' (' + get(p, 'Rate Date') + ')' : '') + '.' : 'No locked rate: this piece uses its shipment\'s rate.';
      rateTick.w.hidden = !p;
      rateTick.w.lastChild.textContent = ' ' + (lockedNow ? 'Change the locked rate' : 'Lock a rate for this piece');
      rateTick.cb.checked = false; rateF.w.hidden = true; rateF.set(live ? live.rate : '');
      rateF.w.querySelector('.fm-help') || rateF.w.insertBefore(el('div', 'fm-help', liveText), rateF.er);
    }
    rateTick.cb.addEventListener('change', () => { rateF.w.hidden = !rateTick.cb.checked; });
    const oldNotes = el('p', 'fm-help'); body.appendChild(oldNotes);
    const eraseNotes = eraseCheckbox('Erase the existing notes'); body.appendChild(eraseNotes.w);
    const notes = textarea('Notes', 'Added to any existing notes, never replaces them.'); body.appendChild(notes.w);
    const btn = saveBtn(body, 'Save piece');
    let confirmKey = '';
    const delBtn = dangerBtn(body, 'Delete this piece', () => 'Tap again to delete ' + (findPiece(updF.val()) || {})._sku + ' and its diamonds', b => {
      const p = findPiece(updF.val()); if (!p) return;
      submit(b, 'deletePiece', { SKU: p._sku }, res => {
        if (!res.ok) return showRes(resBox, res.text, false);
        openPiece({ mode: 'new', res: res });
      });
    });

    function code(q) { const v = byQ(q).val(); return v ? L.codes[v] || '' : ''; }
    function updatePreview() {
      const parts = [code('Item Type'), code('Metal'), code('Main Diamond Shape')];
      preview.textContent = parts.every(Boolean) ? ['NX'].concat(parts, [H.next]).join('-') : 'Choose Item Type, Metal and Main Diamond Shape';
    }
    ['Item Type', 'Metal', 'Main Diamond Shape'].forEach(q => byQ(q).inp.addEventListener('change', () => { updatePreview(); updSkuLine(); photo.refresh(); }));
    // Update mode: show what the SKU becomes when item type, metal or shape is corrected
    function updSkuLine() {
      skuChg.innerHTML = ''; skuChg.hidden = true;
      const p = mode === 'upd' ? findPiece(updF.val()) : null;
      if (!p) return;
      const keys = ['Item Type', 'Metal', 'Main Diamond Shape'];
      const missing = keys.filter(q => byQ(q).val() && !code(q));
      const num = (p._sku.match(/-(\d+)$/) || [])[1];
      const expected = !missing.length && num && keys.every(q => code(q)) ? ['NX'].concat(keys.map(code), [num]).join('-') : '';
      const changed = keys.some(q => byQ(q).val() !== byQ(q).orig);
      if (missing.length) { skuChg.textContent = '"' + byQ(missing[0]).val() + '" has no SKU code on the Lookups tab yet, so the SKU cannot be rebuilt.'; skuChg.hidden = false; return; }
      if (!expected || expected === p._sku) return;
      skuChg.hidden = false;
      if (changed) { skuChg.textContent = 'When you save, the SKU changes to ' + expected + ' (same number). Its diamonds move with it.'; return; }
      skuChg.appendChild(el('span', '', 'This SKU does not match the piece details. It should be ' + expected + '. '));
      const fix = el('button', 'iv-link', 'Fix the SKU'); fix.type = 'button';
      fix.onclick = () => submit(fix, 'savePiece', { 'Entry Type': 'Update existing piece', SKU: p._sku, rebuildSku: 'yes' }, res => {
        if (!res.ok) return showRes(resBox, res.text, false);
        openPiece({ mode: 'upd', sku: expected, res: res });
      });
      skuChg.appendChild(fix);
    }
    let loadedSku = null;
    function prefill(force) {
      const key = updF.val().toUpperCase();
      if (force !== true && key === loadedSku) return;     // same piece: keep what has been typed
      loadedSku = key;
      const p = findPiece(updF.val());
      F.forEach(x => x.set(p ? get(p, x.f.h) : ''));
      const soldP = p && group(p) === 'sold';
      F[0].inp.disabled = !!soldP;
      F[0].er.textContent = soldP ? 'Sold. To change the status, use Undo sale on the piece screen.' : '';
      rateUi(p); photo.reset();
      oldNotes.textContent = p && get(p, 'Notes') ? 'Existing notes: ' + get(p, 'Notes') : '';
      eraseNotes.w.hidden = !(p && get(p, 'Notes')); eraseNotes.cb.checked = false;
      delBtn.hidden = !p; delBtn.reset(); confirmKey = '';
      updSkuLine();
      updInfo.textContent = p ? [get(p, 'Design / Name'), get(p, 'Status')].filter(Boolean).join(' · ') + '. Change what you need. To erase a value, empty the box and press Save twice.'
                              : (updF.val() ? 'No piece with this SKU yet.' : '');
    }
    updF.inp.addEventListener('input', prefill); updF.inp.addEventListener('change', prefill);

    function setMode(m) {
      mode = m;
      bNew.classList.toggle('on', m === 'new'); bUpd.classList.toggle('on', m === 'upd');
      newBox.hidden = m !== 'new'; updBox.hidden = m !== 'upd';
      ['Status', 'Item Type'].forEach(q => { byQ(q).w.querySelector('label').textContent = q + (m === 'new' ? ' *' : ''); });
      ['Metal', 'Main Diamond Shape'].forEach(q => { byQ(q).w.querySelector('label').textContent = q + (m === 'new' ? ' *' : ''); });
      if (m === 'new') { F.forEach(x => x.set('')); F[0].inp.disabled = false; oldNotes.textContent = ''; eraseNotes.w.hidden = true; delBtn.hidden = true; skuChg.hidden = true; loadedSku = null; updatePreview(); rateUi(null); photo.reset(); } else prefill(true);
    }
    bNew.onclick = () => setMode('new'); bUpd.onclick = () => setMode('upd');
    if (opt.sku) updF.inp.value = opt.sku;
    setMode(mode);

    btn.onclick = () => {
      let ok = F.map(check).every(Boolean);
      const out = { 'Entry Type': mode === 'new' ? 'New piece' : 'Update existing piece' };
      const sendRate = hasRate && !rateF.w.hidden;
      if (sendRate) {
        const rv = parseFloat(rateF.val().replace(/,/g, ''));
        if (mode === 'new' && !rateF.val()) { rateF.er.textContent = 'Enter the exchange rate (1 INR in CAD), about 0.016.'; ok = false; }
        else if (rateF.val() && !(rv > 0.002 && rv < 0.1)) { rateF.er.textContent = 'This should be 1 INR in CAD, about 0.016 (not CAD to INR).'; ok = false; }
        else if (rateF.val()) out[RATE] = String(rv);
      }
      if (mode === 'new') {
        ['Status', 'Item Type', 'Metal', 'Main Diamond Shape'].forEach(q => {
          if (!byQ(q).val()) { byQ(q).er.textContent = 'Required for a new piece.'; ok = false; }
        });
        ['Item Type', 'Metal', 'Main Diamond Shape'].forEach(q => {
          if (byQ(q).val() && !code(q)) { byQ(q).er.textContent = 'This option has no SKU code on the Lookups tab yet. Add its code there first.'; ok = false; }
        });
      } else {
        const p = findPiece(updF.val());
        if (!p) { updF.er.textContent = updF.val() ? 'No piece with this SKU. Pick one from the list.' : 'Choose the piece to update.'; ok = false; }
        else out.SKU = p._sku;
      }
      if (!ok) { const e = body.querySelector('.fm-err:not(:empty)'); if (e) e.scrollIntoView({ block: 'center' }); return; }
      F.forEach(x => {
        let v = x.val(); if (!v) return;
        if (mode === 'upd' && v === x.orig) return;          // unchanged values are not re-sent
        if (x.f.q === 'Status' && x.inp.disabled) return;
        if (x.f.t === 'num') v = v.replace(/,/g, '');
        out[x.f.q] = v;
      });
      const n = notes.ta.value.trim(); if (n) out.Notes = n;
      const clears = mode === 'upd' ? erased(F.filter(x => !x.inp.disabled), eraseNotes.cb.checked ? ['Notes'] : []) : [];
      if (photo.payload()) out.photo = photo.payload();
      if (mode === 'upd' && Object.keys(out).length <= 2 && !clears.length) return showRes(resBox, 'Nothing changed, so nothing was saved.', false);
      if (clears.length && confirmKey !== clears.join('|')) {
        confirmKey = clears.join('|');
        return showRes(resBox, 'You emptied: ' + clears.join(', ') + '. Press Save piece again to erase ' + (clears.length > 1 ? 'these values' : 'this value') + ', or put the value back.', false);
      }
      if (clears.length) out.clear = clears;
      submit(btn, 'savePiece', out, (res, unsure) => {
        if (!res.ok) return showRes(resBox, res.text, false);
        const m = res.text.match(/^New piece created (\S+)/), rn = res.text.match(/^SKU changed \S+ → (\S+?)\. /);
        const sku = m ? m[1] : rn ? rn[1] : out.SKU;
        let extra = null;
        if (m) { extra = el('button', 'ghost fm-next', 'Add diamonds for ' + sku); extra.type = 'button'; extra.onclick = () => openDiamond({ sku: sku }); }
        openPiece(m ? { mode: 'new', res: { ok: true, text: res.text, extra: extra } } : { mode: 'upd', sku: sku, res: res });
      });
    };
  }

  /* ----- Diamond form ----- */
  function openDiamond(opt) {
    opt = opt || {};
    const body = openPanel('Diamond');
    if (needOnline(body)) return;
    const resBox = resultBox(body, opt.res);
    body.appendChild(el('p', 'fm-hint', 'One entry per diamond group on a piece. Save the same SKU and role again later to update it, for example when the cost arrives. Blank fields stay as they are.'));

    const waiting = (DATA.hints.waiting || []).slice(0, 15);
    let chipsBox = null;
    if (waiting.length) {
      body.appendChild(el('div', 'fm-help', 'Pieces still waiting for diamond details:'));
      chipsBox = el('div', 'chips fm-chips'); body.appendChild(chipsBox);
    }
    const skuF = field({ q: 'SKU', t: 'text', req: true, ph: 'Start typing to search', list: skuList(body) });
    const roleF = field({ q: 'Diamond Role', t: 'sel', o: 'role', req: true, blank: 'Choose…' });
    const top = el('div', 'fm two'); top.appendChild(skuF.w); top.appendChild(roleF.w); body.appendChild(top);
    const have = el('div'); body.appendChild(have);
    const state = el('div', 'fm-state'); body.appendChild(state);

    const F = DIA_F.map(f => field(f));
    const photo = photoPicker(F.find(x => x.f.q === 'Certificate Photo Link'), () => ((findPiece(skuF.val()) || {})._sku || 'SKU') + ' ' + (roleF.val() || 'Role') + ' certificate');
    const grid = el('div', 'fm two'); F.forEach(x => grid.appendChild(x.w)); body.appendChild(grid);
    const oldNotes = el('p', 'fm-help'); body.appendChild(oldNotes);
    const eraseNotes = eraseCheckbox('Erase the existing notes'); body.appendChild(eraseNotes.w);
    const notes = textarea('Notes', 'Added to any existing notes, never replaces them.'); body.appendChild(notes.w);
    const btn = saveBtn(body, 'Save diamond');
    let confirmKey = '';
    const delBtn = dangerBtn(body, 'Remove this diamond group', () => 'Tap again to remove the ' + roleF.val() + ' group', b => {
      const p = findPiece(skuF.val()); if (!p || !current) return;
      submit(b, 'deleteDiamond', { SKU: p._sku, 'Diamond Role': roleF.val() }, res => {
        if (!res.ok) return showRes(resBox, res.text, false);
        openDiamond({ sku: p._sku, res: res });
      });
    });

    if (chipsBox) waiting.forEach(s => {
      const c = el('button', 'chip sm', s); c.type = 'button';
      c.onclick = () => { skuF.inp.value = s; sync(); roleF.inp.focus(); };
      chipsBox.appendChild(c);
    });
    let current = null, loadedKey = null;
    function sync(force) {
      const p = findPiece(skuF.val()), role = roleF.val();
      const key = skuF.val().toUpperCase() + '|' + role;
      if (force !== true && key === loadedKey) return;      // same piece and role: keep what has been typed
      loadedKey = key;
      const list = p ? DATA.diamonds[p._sku] || [] : [];
      have.innerHTML = '';
      if (p) {
        have.appendChild(el('div', 'fm-help', (get(p, 'Design / Name') || p._sku) + (list.length ? '. Already entered (tap to update):' : '. No diamonds entered yet.')));
        if (list.length) {
          const cb = el('div', 'chips fm-chips');
          list.forEach(d => {
            const r = get(d, 'Diamond Role'), bits = [get(d, 'Shape'), get(d, 'Total Carat Weight') ? get(d, 'Total Carat Weight') + ' ct' : ''].filter(Boolean).join(', ');
            const c = el('button', 'chip sm' + (r === role ? ' on' : ''), r + (bits ? ' · ' + bits : '')); c.type = 'button';
            c.onclick = () => { roleF.set(r); sync(); };
            cb.appendChild(c);
          });
          have.appendChild(cb);
        }
      } else if (skuF.val()) have.appendChild(el('div', 'fm-help', 'No piece with this SKU. Add the piece first with the Piece form.'));
      current = p && role ? list.find(d => get(d, 'Diamond Role') === role) || null : null;
      F.forEach(x => x.set(current ? get(current, x.f.h) : ''));
      photo.reset();
      oldNotes.textContent = current && get(current, 'Notes') ? 'Existing notes: ' + get(current, 'Notes') : '';
      eraseNotes.w.hidden = !(current && get(current, 'Notes')); eraseNotes.cb.checked = false;
      delBtn.hidden = !current; delBtn.reset(); confirmKey = '';
      state.textContent = p && role ? (current ? 'Updating the ' + role + ' group. Change what you need; to erase a value, empty the box and press Save twice.' : 'New ' + role + ' group for this piece.') : '';
    }
    skuF.inp.addEventListener('input', sync); skuF.inp.addEventListener('change', sync); roleF.inp.addEventListener('change', sync);
    if (opt.sku) skuF.inp.value = opt.sku;
    if (opt.role) roleF.set(opt.role);
    sync(true);

    btn.onclick = () => {
      let ok = F.map(check).every(Boolean);
      const p = findPiece(skuF.val()), role = roleF.val();
      if (!p) { skuF.er.textContent = skuF.val() ? 'No piece with this SKU. Pick one from the list.' : 'Choose the piece.'; ok = false; }
      if (!role) { roleF.er.textContent = 'Choose the diamond role.'; ok = false; }
      if (!ok) { const e = body.querySelector('.fm-err:not(:empty)'); if (e) e.scrollIntoView({ block: 'center' }); return; }
      const out = { SKU: p._sku, 'Diamond Role': role };
      F.forEach(x => {
        let v = x.val(); if (!v) return;
        if (current && v === x.orig) return;
        if (x.f.t === 'num') v = v.replace(/,/g, '');
        out[x.f.q] = v;
      });
      const n = notes.ta.value.trim(); if (n) out.Notes = n;
      const clears = current ? erased(F, eraseNotes.cb.checked ? ['Notes'] : []) : [];
      if (photo.payload()) out.photo = photo.payload();
      if (current && Object.keys(out).length <= 2 && !clears.length && !out.photo) return showRes(resBox, 'Nothing changed, so nothing was saved.', false);
      if (clears.length && confirmKey !== clears.join('|')) {
        confirmKey = clears.join('|');
        return showRes(resBox, 'You emptied: ' + clears.join(', ') + '. Press Save diamond again to erase ' + (clears.length > 1 ? 'these values' : 'this value') + ', or put the value back.', false);
      }
      if (clears.length) out.clear = clears;
      submit(btn, 'saveDiamond', out, res => {
        if (!res.ok) return showRes(resBox, res.text, false);
        openDiamond({ sku: p._sku, res: res });
      });
    };
  }

  /* ================= DATA ================= */
  // The server sends pieces and diamonds as a header row plus value rows (smaller and faster at scale).
  function expand(d) {
    if (!d.ph || d.pieces) return d;
    const si = d.ph.findIndex(h => h.toUpperCase() === 'SKU');
    d.pieces = d.pr.map(r => {
      const o = {};
      d.ph.forEach((h, i) => { const v = r[i]; if (h && v !== '' && v != null) o[h] = v; });
      o._sku = String(r[si]).trim().toUpperCase();
      return o;
    });
    const di = d.dh.findIndex(h => h.toUpperCase() === 'SKU');
    d.diamonds = {};
    d.dr.forEach(r => {
      const s = String(r[di]).trim().toUpperCase(); if (!s) return;
      const o = {};
      d.dh.forEach((h, i) => { const v = r[i]; if (i !== di && h && v !== '' && v != null) o[h] = v; });
      (d.diamonds[s] = d.diamonds[s] || []).push(o);
    });
    return d;
  }
  function setData(d) {
    DATA = expand(d); $('ivLogin').innerHTML = ''; $('ivMain').hidden = false;
    renderForms(); renderDash(d.dash);
    if (d.role === 'full' && d.pieces) {
      d.pieces.forEach(p => {
        const dv = (d.diamonds[p._sku] || []).map(x => Object.keys(x).map(k => x[k]).join(' ')).join(' ');
        p._h = (Object.keys(p).map(k => p[k]).join(' ') + ' ' + dv).toLowerCase();
      });
      const sts = []; d.pieces.forEach(p => { const s = get(p, 'Status'); if (s && !sts.some(x => x.toLowerCase() === s.toLowerCase())) sts.push(s); }); sts.sort();
      const sel = $('ivSt'), cur = sel.value; sel.innerHTML = '';
      [''].concat(sts).forEach(s => { const o = el('option', '', s || 'All statuses'); o.value = s; sel.appendChild(o); });
      sel.value = sts.indexOf(cur) > -1 ? cur : '';
      $('ivFind').hidden = false; renderTabs(); render();
    } else { $('ivFind').hidden = true; $('ivInfo').textContent = 'Updated ' + stamp(); }
    window.dispatchEvent(new Event('nix:data'));   // desktop.js listens (wide screens only)
  }

  $('ivQ').addEventListener('input', () => { DATA && DATA.pieces && render(); });
  $('ivSt').addEventListener('change', () => { DATA && DATA.pieces && render(); });
  $('ivRef').onclick = () => refresh();
  // Lock also signs this device out on the server, so its saved pass can never be used again.
  $('ivLock').onclick = () => { if (token) call({ action: 'logout', token: token }).catch(() => {}); lockInv(''); };

  // Used by desktop.js on wide screens. Phones never call these.
  // A PIN card for other screens (Expenses): the same PIN unlocks everything, so no switching to Inventory.
  function unlockCard(box, title, text) {
    const draw = msg => {
      box.innerHTML = '';
      const pad = ls.get(PADK) !== 'text';
      const c = el('div', 'card iv-login' + (pad ? ' iv-padmode' : ''));
      c.appendChild(el('h2', '', title));
      c.appendChild(el('p', 'sub', text));
      const er = el('div', 'err', msg || ''); er.setAttribute('role', 'alert');
      const send = code => { lastFail = ''; return login(code).then(() => { if (!token && !DATA) draw(lastFail || 'Wrong code.'); }); };
      if (pad) buildPad(c, er, !!msg, send);
      else {
        const inp = el('input'); inp.type = 'password'; inp.placeholder = 'Access code'; inp.autocomplete = 'off'; c.appendChild(inp); c.appendChild(er);
        const go = el('button', 'btn', 'Unlock'); go.type = 'button'; c.appendChild(go);
        const sub = () => { const v = inp.value.trim(); if (v) { go.disabled = true; send(v); } };
        go.onclick = sub; inp.onkeydown = e => { if (e.key === 'Enter') sub(); };
      }
      box.appendChild(c);
    };
    draw('');
  }

  window.NixInv = {
    data: () => DATA,
    unlockCard: unlockCard,
    online: () => !!token,
    // Form pieces shared with expenses.js (same look, same PIN pop-up when a save needs the PIN again)
    ui: { el: el, openPanel: openPanel, field: field, photoPicker: photoPicker, saveBtn: saveBtn, showRes: showRes,
          needOnline: needOnline, submit: submit, textarea: textarea, dangerBtn: dangerBtn },
    open: s => { const p = DATA && findPiece(s); if (p) openDetail(p); },
    edit: s => { if (DATA) openPiece({ mode: 'upd', sku: s }); },
    newPiece: () => { if (DATA) openPiece(); },
    diamond: s => { if (DATA) openDiamond(s ? { sku: s } : {}); },
    // Sends a save to the backend with the current session (used by the desktop estimator)
    api: (action, fields) => {
      if (!token) return Promise.reject(new Error('Inventory is locked or offline. Unlock it with your code (internet on), then try again.'));
      return call({ action: action, token: token, fields: fields }).then(j => {
        if (!j.ok && /session/i.test(j.error || '')) return reauth().then(() => window.NixInv.api(action, fields),
          () => { throw new Error('Not saved yet. Your estimate is still here; save again when ready.'); });
        if (j.data) store(j.data);
        return j;
      });
    }
  };

  NixApp.on('unlock', () => {
    const t = ls.get(TOKK);
    if (t) {
      token = t;
      try { const c = ls.get(LS_DATA); if (c) setData(JSON.parse(c)); } catch (x) {}
      refresh();
    } else showLogin();
  });
  NixApp.on('lock', () => lockInv(''));
  NixApp.on('view', v => {
    if (v !== 'inv') return;
    const c = $('ivCode'); if (c) setTimeout(() => c.focus(), 50);
  });
})();
