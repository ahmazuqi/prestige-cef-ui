/* =====================================================================
   Prestige Bank ATM - NUI / CEF
   ---------------------------------------------------------------------
   LUA -> UI  (SendNUIMessage)
     { action='open',    data={ account='8801234567', name='Nama Pemilik', balance=2500000, tier='Prestige Gold'(opsional), atmId='0427'(opsional) } }
     { action='close' }
     { action='balance', balance=2400000 }

   UI -> LUA  (RegisterNUICallback, balas dengan cb({...}))
     close     {}                                 -> cb('ok')
     withdraw  { amount }  (amount = bilangan bulat, bisa input manual atau nominal cepat)                         -> { success, message?, balance }
     lookup    { account }                        -> { success, name }
     transfer  { account, amount }                -> { success, message?, balance }
     history   { filter, cursor, limit }          -> { items=[...], nextCursor, hasMore }
        filter : 'all' | 'deposit' | 'withdraw' | 'transfer_out' | 'transfer_in'
        cursor : id transaksi paling lama yang sudah tampil (null = halaman pertama)
        item   : { id, type, amount(positif), counterparty?, title?, time(unix detik) }
        type   : deposit, withdraw, transfer_out, transfer_in, salary (atau lainnya + title)

   Query database (keyset pagination, cepat walau data jutaan baris):
     SELECT id, type, amount, counterparty, UNIX_TIMESTAMP(created_at) AS time
     FROM atm_transactions
     WHERE account = ? [AND type = ?] [AND id < ?]
     ORDER BY id DESC LIMIT 11       -- ambil limit+1 untuk menentukan hasMore
     Index: (account, id) dan (account, type, id)
   ===================================================================== */
(() => {
'use strict';

const CFG = {
  currency: '$',
  amounts: [1000, 2000, 5000, 10000, 20000, 50000, 75000, 100000],
  pageSize: 5,
  minAccountLength: 6,
  minAmount: 1,           // jumlah minimal untuk input manual
  maxAmount: 0,           // batas per transaksi untuk input manual (0 = tanpa batas di UI, server tetap yang memvalidasi)
  fee: 0,                 // biaya admin per transaksi (tampilan saja, server yang menghitung)
};

const IN_GAME = typeof GetParentResourceName === 'function';
const RES = IN_GAME ? GetParentResourceName() : 'prestige_atm';
const $  = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
const nf = new Intl.NumberFormat('id-ID');
const df = new Intl.DateTimeFormat('id-ID', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false });
const money = n => `${CFG.currency} ${nf.format(Math.max(0, Math.round(n)))}`;
const shortAmt = n => (n >= 1000 ? (n / 1000) + 'K' : String(n));
const fmtAcc = a => String(a).replace(/(\d{4})(?=\d)/g, '$1 ');
const fmtDate = t => df.format(new Date(t < 1e12 ? t * 1000 : t));

/* ---------- Transport CEF (Aurora) / Mock (preview) ----------
   window.cef disuntik setelah load — listener pending di-flush lewat polling.
   emit tidak mengembalikan promise, jadi tiap request menyimpan resolver pending
   yang diselesaikan listener atm:result / atm:lookupResult / atm:historyResult. */
const _cefPending = [];
let _cefFlushed = false;

function _hasCef() {
  return typeof window.cef !== 'undefined'
    && typeof window.cef.on   === 'function'
    && typeof window.cef.emit === 'function';
}
function _cefOn(ev, fn) {
  if (_hasCef()) window.cef.on(ev, fn);
  else _cefPending.push({ e: ev, fn });
}
function _cefFlush() {
  if (_cefFlushed || !_hasCef()) return;
  _cefFlushed = true;
  for (const p of _cefPending.slice()) { try { window.cef.on(p.e, p.fn); } catch (_) {} }
  _cefPending.length = 0;
  // Handshake ke Pawn: halaman + listener sudah hidup, minta payload atm:open
  try { window.cef.emit('atm:ready', '{}'); } catch (_) {}
}
let _cefTries = 0;
const _cefTimer = setInterval(() => {
  _cefTries++;
  if (_hasCef()) { clearInterval(_cefTimer); _cefFlush(); }
  if (_cefTries > 100) clearInterval(_cefTimer);
}, 100);

const _replies = {}; // name -> resolver untuk satu aksi berjalan
function _waitReply(name) {
  return new Promise(res => {
    _replies[name] = res;
    setTimeout(() => { if (_replies[name] === res) { _replies[name] = null; res(null); } }, 8000);
  });
}
function _parseJson(s) { try { return JSON.parse(s); } catch (e) { return null; } }

function post(name, data = {}) {
  if (_hasCef()) {
    window.cef.emit('atm:' + name, JSON.stringify(data));
    if (name === 'close') return Promise.resolve('ok');
    return _waitReply(name);
  }
  return Mock.handle(name, data);
}

_cefOn('atm:open', j => { const d = _parseJson(j); if (d) openAtm({ account: d.rek, name: d.name, balance: Number(d.balance) || 0, atmId: d.atmId }); });
_cefOn('atm:close', () => closeAtm(false));
// Retry handshake sekali bila emit ready pertama jatuh sebelum browser open di Pawn
setTimeout(() => { if (_hasCef() && app.hidden) { try { window.cef.emit('atm:ready', '{}'); } catch (_) {} } }, 2500);
_cefOn('atm:balance', j => { const d = _parseJson(j); if (d) setBalance(Number(d.balance)); });
_cefOn('atm:result', j => {
  const d = _parseJson(j);
  const done = r => { for (const k of ['withdraw', 'transfer', 'deposit']) if (_replies[k]) { _replies[k](r); _replies[k] = null; } };
  done(d);
});
_cefOn('atm:lookupResult', j => {
  const d = _parseJson(j);
  if (_replies.lookup) { _replies.lookup(d); _replies.lookup = null; }
});
_cefOn('atm:historyResult', j => {
  const d = _parseJson(j);
  if (_replies.history) { _replies.history(d); _replies.history = null; }
});

/* ---------- Ikon ---------- */
const svg = p => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round">${p}</svg>`;
const ICONS = {
  plus:  svg('<path d="M12 5v14M5 12h14"/>'),
  minus: svg('<path d="M5 12h14"/>'),
  up:    svg('<path d="M7 17 17 7M9 7h8v8"/>'),
  down:  svg('<path d="M17 7 7 17M15 17H7V9"/>'),
  bag:   svg('<path d="M4 8h16v11H4zM9 8V5h6v3"/>'),
  dot:   svg('<circle cx="12" cy="12" r="2"/>'),
  check: svg('<path d="m5 13 4 4 10-10"/>'),
  cross: svg('<path d="M6 6l12 12M18 6 6 18"/>'),
  ask:   svg('<path d="M9.5 9a2.5 2.5 0 1 1 3.5 2.3c-.7.4-1 1-1 1.7M12 17h.01"/>'),
};

const TYPES = {
  deposit:      { label: ()  => 'Setor tunai',   sign:  1, icon: 'plus'  },
  withdraw:     { label: ()  => 'Tarik tunai',   sign: -1, icon: 'minus' },
  transfer_out: { label: c   => c ? `Transfer ke ${c}` : 'Transfer keluar', sign: -1, icon: 'up' },
  transfer_in:  { label: c   => c ? `Diterima dari ${c}` : 'Transfer diterima', sign: 1, icon: 'down' },
  salary:       { label: ()  => 'Gaji',          sign:  1, icon: 'bag'   },
};
const FILTERS = [['all', 'Semua'], ['deposit', 'Setor'], ['withdraw', 'Tarik'], ['transfer_out', 'Transfer'], ['transfer_in', 'Diterima']];

const MODES = {
  withdraw: { title: 'Tarik tunai', hint: 'Atau pilih nominal cepat untuk ditarik',  cta: 'Tarik tunai', done: 'Tarik tunai berhasil' },
  transfer: { title: 'Transfer',    hint: 'Atau pilih nominal cepat untuk dikirim',  cta: 'Lanjut',      done: 'Transfer berhasil'    },
};

/* ---------- State ---------- */
const state = { account: '', name: '', balance: 0, hide: false, screen: 'home', mode: null, amount: 0, busy: false, dirty: false, filter: 'all' };
let views = {}; // cache riwayat per filter

/* ---------- Elemen ---------- */
const app = $('#app'), atm = $('#atm'), sheet = $('#sheet');
const E = {}; // cache elemen ringkasan
const elAcc = $('#acc'), elOwner = $('#owner'), elBal = $('#bal');
const inAmt = $('#inAmt'), fields = $('#fields');
const inAcc = $('#inAcc'), fAcc = $('#fAcc'), sum = $('#sum'), btnGo = $('#btnGo');
const amts = $('#amts'), tabs = $('#tabs'), hhost = $('#hhost');

/* ---------- Saldo ---------- */
function paintBalance() {
  const t = money(state.balance);
  elBal.textContent = state.hide ? `${CFG.currency} ******` : t;
  $('#miniBal').textContent = t;
  $('#miniBal2').textContent = t;
  $('#btnEye').setAttribute('aria-label', state.hide ? 'Tampilkan saldo' : 'Sembunyikan saldo');
}
function setBalance(n) {
  if (typeof n !== 'number' || isNaN(n)) return;
  state.balance = n;
  paintBalance();
  refreshTx();
}

/* ---------- Navigasi ---------- */
function go(name) {
  $$('.screen').forEach(s => s.classList.toggle('on', s.id === 's-' + name));
  state.screen = name;
  if (name === 'history') enterHistory();
}

let clockTimer = null;
const tfmt = new Intl.DateTimeFormat('id-ID', { weekday: 'short', day: 'numeric', month: 'short' });
function tickClock() {
  const n = new Date();
  $('#clkT').textContent = String(n.getHours()).padStart(2, '0') + ':' + String(n.getMinutes()).padStart(2, '0');
  $('#clkD').textContent = tfmt.format(n);
}
function startClock() { tickClock(); clearInterval(clockTimer); clockTimer = setInterval(tickClock, 20000); }
function stopClock() { clearInterval(clockTimer); clockTimer = null; }

function openAtm(d = {}) {
  state.account = String(d.account || '');
  state.name = d.name || '-';
  state.hide = false;
  elAcc.textContent = fmtAcc(state.account) || '-';
  elOwner.textContent = state.name;
  $('#tier').textContent = d.tier || 'Prestige';
  $('#atmId').textContent = 'ATM ' + (d.atmId || '0001');
  $('#limitTxt').textContent = CFG.maxAmount ? 'Batas per transaksi ' + money(CFG.maxAmount) : 'Minimal transaksi ' + money(CFG.minAmount);
  $('#curSym').textContent = CFG.currency;
  startClock();
  closeSheet();
  resetHistory();
  setBalance(Number(d.balance) || 0);
  go('home');
  app.hidden = false;
  app.classList.remove('show');
  void app.offsetWidth;
  app.classList.add('show');
}

function closeAtm(notify = true) {
  closeSheet();
  stopClock();
  app.hidden = true;
  app.classList.remove('show');
  if (notify) post('close');
  if (!_hasCef()) setTimeout(() => openAtm(Mock.session()), 500); // mode preview browser
}

/* ---------- Tarik / Setor / Transfer ---------- */
function buildAmounts() {
  const f = document.createDocumentFragment();
  CFG.amounts.forEach(v => {
    const b = document.createElement('button');
    b.className = 'amt bv';
    b.dataset.v = v;
    b.setAttribute('aria-pressed', 'false');
    b.innerHTML = `<b>${shortAmt(v)}</b><span>${money(v)}</span>`;
    f.appendChild(b);
  });
  amts.appendChild(f);
}

function enterTx(mode) {
  state.mode = mode;
  state.amount = 0;
  inAcc.value = '';
  inAmt.value = '';
  fAcc.hidden = mode !== 'transfer';
  fields.classList.toggle('two', mode === 'transfer');
  $('#rowTo').hidden = mode !== 'transfer';
  $('#txTitle').textContent = MODES[mode].title;
  $('#txHint').textContent = MODES[mode].hint;
  btnGo.textContent = MODES[mode].cta;
  $$('.amt', amts).forEach(b => { b.classList.remove('sel'); b.setAttribute('aria-pressed', 'false'); });
  refreshTx();
  go('tx');
  setTimeout(() => (mode === 'transfer' ? inAcc : inAmt).focus(), 60);
}

function syncSel() {
  $$('.amt', amts).forEach(b => {
    const on = Number(b.dataset.v) === state.amount;
    b.classList.toggle('sel', on);
    b.setAttribute('aria-pressed', on ? 'true' : 'false');
  });
}

function pickAmount(v) {
  state.amount = v;
  inAmt.value = nf.format(v);
  syncSel();
  refreshTx();
}

function typeAmount() {
  const n = Number(inAmt.value.replace(/\D/g, '').slice(0, 12)) || 0;
  state.amount = n;
  inAmt.value = n ? nf.format(n) : '';
  syncSel();
  refreshTx();
}

function refreshTx() {
  const m = state.mode;
  if (!m) return;
  const amt = state.amount, fee = CFG.fee;
  const after = state.balance - amt - fee;
  let msg, ok = false, err = false;
  if (m === 'transfer' && inAcc.value.length < CFG.minAccountLength) msg = 'Masukkan nomor rekening tujuan.';
  else if (!amt) msg = 'Ketik jumlah atau pilih nominal cepat.';
  else if (amt < CFG.minAmount) { msg = `Minimal ${money(CFG.minAmount)}.`; err = true; }
  else if (CFG.maxAmount && amt > CFG.maxAmount) { msg = `Maksimal ${money(CFG.maxAmount)} per transaksi.`; err = true; }
  else if (amt + fee > state.balance) { msg = 'Saldo tidak cukup untuk jumlah ini.'; err = true; }
  else { ok = true; msg = m === 'transfer' ? 'Cek nama penerima di langkah berikutnya.' : 'Siap diproses.'; }
  E.bal.textContent = money(state.balance);
  E.amt.textContent = amt ? money(amt) : '-';
  E.fee.textContent = money(fee);
  E.after.textContent = amt && !err ? money(after) : '-';
  E.to.textContent = inAcc.value ? fmtAcc(inAcc.value) : '-';
  sum.textContent = msg;
  sum.classList.toggle('err', err);
  btnGo.disabled = !ok || state.busy;
}

async function onGo() {
  if (state.busy) return;
  if (state.mode === 'transfer') return startTransfer();
  return submit();
}

async function startTransfer() {
  const acc = inAcc.value;
  if (acc === state.account) return showResult(false, 'Transfer dibatalkan', 'Tidak bisa transfer ke rekening sendiri.');
  state.busy = true; refreshTx();
  let r;
  try { r = await post('lookup', { account: acc }); }
  catch (e) { r = null; }
  state.busy = false; refreshTx();
  if (!r || !r.success) return showResult(false, 'Rekening tidak ditemukan', 'Periksa kembali nomor rekening tujuan.');
  openSheet({
    tone: 'ask', icon: 'ask', title: 'Konfirmasi transfer',
    lines: [`Kirim <strong>${money(state.amount)}</strong> ke`, `<strong>${esc(r.name)}</strong>`, `Rekening ${fmtAcc(acc)}`],
    buttons: [
      { label: 'Batal', onClick: closeSheet },
      { label: 'Kirim', cls: 'primary', onClick: () => { closeSheet(); submit(); } },
    ],
  });
}

async function submit() {
  if (state.busy) return;
  const mode = state.mode, amount = state.amount;
  state.busy = true; refreshTx();
  try {
    const payload = { amount };
    if (mode === 'transfer') payload.account = inAcc.value;
    const res = await post(mode, payload);
    if (res && typeof res.balance === 'number') setBalance(res.balance);
    if (res && res.success) {
      state.dirty = true;
      const verb = { withdraw: 'ditarik', transfer: 'dikirim' }[mode];
      showResult(true, MODES[mode].done, res.message || `${money(amount)} berhasil ${verb}. Saldo kamu sekarang ${money(state.balance)}.`);
    } else {
      showResult(false, 'Transaksi gagal', (res && res.message) || 'Transaksi tidak dapat diproses. Coba lagi.');
    }
  } catch (e) {
    showResult(false, 'Koneksi gagal', 'Tidak dapat terhubung ke server. Coba lagi.');
  } finally {
    state.busy = false; refreshTx();
  }
}

/* ---------- Dialog ---------- */
function esc(s) { return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }

function openSheet({ tone, icon, title, lines, buttons }) {
  const ic = $('#sIcon');
  ic.className = 'sicon ' + tone;
  ic.innerHTML = ICONS[icon];
  $('#sTitle').textContent = title;
  $('#sBody').innerHTML = lines.map(l => `<p>${l}</p>`).join('');
  const box = $('#sBtns');
  box.textContent = '';
  buttons.forEach(b => {
    const el = document.createElement('button');
    el.className = 'btn bv ' + (b.cls || '');
    el.textContent = b.label;
    el.addEventListener('click', b.onClick);
    box.appendChild(el);
  });
  sheet.classList.add('on');
  const last = box.lastElementChild;
  if (last) last.focus();
}
function closeSheet() { sheet.classList.remove('on'); }

function showResult(ok, title, text) {
  openSheet({
    tone: ok ? 'ok' : 'bad', icon: ok ? 'check' : 'cross', title, lines: [esc(text)],
    buttons: [{ label: 'Selesai', cls: 'primary', onClick: () => { closeSheet(); if (ok) go('home'); } }],
  });
}

/* ---------- Riwayat (infinite scroll + cache) ---------- */
function buildTabs() {
  const f = document.createDocumentFragment();
  FILTERS.forEach(([key, label]) => {
    const b = document.createElement('button');
    b.className = 'tab bv';
    b.dataset.f = key;
    b.setAttribute('role', 'tab');
    b.textContent = label;
    f.appendChild(b);
  });
  tabs.appendChild(f);
}

function getView(f) {
  if (views[f]) return views[f];
  const scroller = document.createElement('div');
  scroller.className = 'hscroll';
  const rows = document.createElement('div');
  const sentinel = document.createElement('div');
  sentinel.className = 'hsent';
  scroller.append(rows, sentinel);
  scroller.hidden = true;
  hhost.appendChild(scroller);
  const v = { f, scroller, rows, sentinel, cursor: null, done: false, loading: false, error: false, count: 0, io: null };
  v.io = new IntersectionObserver(es => { if (es[0].isIntersecting) loadMore(v); }, { root: scroller, rootMargin: '0px 0px 80px 0px' });
  v.io.observe(sentinel);
  sentinel.addEventListener('click', () => { if (v.error) loadMore(v); });
  views[f] = v;
  return v;
}

function resetHistory() {
  Object.values(views).forEach(v => { v.io.disconnect(); v.scroller.remove(); });
  views = {};
  state.dirty = false;
}

function enterHistory() {
  if (state.dirty) resetHistory(); // ada transaksi baru -> cache lama tidak valid
  setFilter(state.filter);
}

function setFilter(f) {
  state.filter = f;
  $$('.tab', tabs).forEach(b => b.setAttribute('aria-selected', b.dataset.f === f ? 'true' : 'false'));
  Object.values(views).forEach(v => { v.scroller.hidden = true; });
  const v = getView(f);
  v.scroller.hidden = false;
  paintCount(v);
  if (!v.count && !v.done) loadMore(v);
  else { v.io.unobserve(v.sentinel); v.io.observe(v.sentinel); }
}

function buildRow(it) {
  const t = TYPES[it.type];
  const sign = t ? t.sign : (it.amount < 0 ? -1 : 1);
  const label = it.title || (t ? t.label(it.counterparty) : 'Transaksi');
  const row = document.createElement('div');
  row.className = 'row ' + (sign > 0 ? 'in' : 'out');
  const ic = document.createElement('span');
  ic.className = 'ric';
  ic.innerHTML = ICONS[t ? t.icon : 'dot'];
  const mid = document.createElement('div');
  const t1 = document.createElement('div'); t1.className = 'rt'; t1.textContent = label;
  const t2 = document.createElement('div'); t2.className = 'rd'; t2.textContent = fmtDate(it.time);
  mid.append(t1, t2);
  const am = document.createElement('div');
  am.className = 'ram';
  am.textContent = (sign > 0 ? '+ ' : '- ') + money(Math.abs(it.amount));
  row.append(ic, mid, am);
  return row;
}

function paintCount(v) {
  $('#hcount').textContent = v.count ? `${v.count} transaksi dimuat` : '';
}

function paintSentinel(v) {
  const s = v.sentinel;
  s.classList.toggle('empty', v.done && !v.count);
  s.textContent = '';
  if (v.loading) {
    const sp = document.createElement('span'); sp.className = 'spin';
    s.append(sp, 'Memuat riwayat');
  } else if (v.error) {
    const b = document.createElement('button'); b.textContent = 'Gagal memuat. Ketuk untuk coba lagi';
    s.appendChild(b);
  } else if (v.done) {
    s.textContent = v.count ? 'Semua transaksi sudah tampil' : 'Belum ada transaksi di kategori ini';
  }
}

async function loadMore(v) {
  if (v.loading || v.done) return;
  v.loading = true; v.error = false; paintSentinel(v);
  try {
    const res = await post('history', { filter: v.f, cursor: v.cursor, limit: CFG.pageSize });
    if (views[v.f] !== v) return;
    const items = (res && res.items) || [];
    const frag = document.createDocumentFragment();
    for (const it of items) frag.appendChild(buildRow(it));
    v.rows.appendChild(frag);
    v.count += items.length;
    if (items.length) v.cursor = res.nextCursor != null ? res.nextCursor : items[items.length - 1].id;
    v.done = !items.length || !res.hasMore;
  } catch (e) {
    v.error = true;
  } finally {
    if (views[v.f] === v) {
      v.loading = false;
      paintSentinel(v);
      if (state.filter === v.f) paintCount(v);
      // jika sentinel masih terlihat (10 item belum memenuhi area), cek ulang agar lanjut memuat
      if (!v.done && !v.error && !v.scroller.hidden) { v.io.unobserve(v.sentinel); v.io.observe(v.sentinel); }
    }
  }
}

/* ---------- Event ---------- */
function bind() {
  atm.addEventListener('click', e => {
    const goBtn = e.target.closest('[data-go]');
    if (goBtn) {
      const t = goBtn.dataset.go;
      if (t === 'home' || t === 'history') go(t); else enterTx(t);
      return;
    }
    const act = e.target.closest('[data-act]');
    if (act) {
      if (act.dataset.act === 'close') closeAtm(true);
      if (act.dataset.act === 'eye') { state.hide = !state.hide; paintBalance(); }
      return;
    }
    const q = e.target.closest('[data-quick]');
    if (q) { enterTx('withdraw'); pickAmount(Number(q.dataset.quick)); return; }
    const amt = e.target.closest('.amt');
    if (amt) return pickAmount(Number(amt.dataset.v));
    const tab = e.target.closest('.tab');
    if (tab) setFilter(tab.dataset.f);
  });
  btnGo.addEventListener('click', onGo);
  inAmt.addEventListener('input', typeAmount);
  const onEnter = e => { if (e.key === 'Enter' && !btnGo.disabled) onGo(); };
  inAmt.addEventListener('keydown', onEnter);
  inAcc.addEventListener('keydown', onEnter);
  inAcc.addEventListener('input', () => { inAcc.value = inAcc.value.replace(/\D/g, ''); refreshTx(); });
  document.addEventListener('keydown', e => {
    if (e.key !== 'Escape' || app.hidden) return;
    if (sheet.classList.contains('on')) closeSheet(); else closeAtm(true);
  });
  window.addEventListener('message', e => {
    const d = e.data || {};
    if (d.action === 'open') openAtm(d.data);
    else if (d.action === 'close') closeAtm(false);
    else if (d.action === 'balance') setBalance(Number(d.balance));
  });
}

/* =====================================================================
   Mock backend (hanya aktif saat dibuka di browser biasa, bukan di game)
   ===================================================================== */
const Mock = (() => {
  const ACCOUNT = '8801234567';
  const names = ['Budi Santoso', 'Sari Wulandari', 'Raka Pratama', 'Dewi Lestari', 'Carl Johnson', 'Maya Anindita'];
  const types = ['deposit', 'withdraw', 'transfer_out', 'transfer_in', 'transfer_in', 'transfer_out', 'salary', 'withdraw'];
  let balance = 2540000, id = 0;
  const tx = [];
  let time = Math.floor(Date.now() / 1000) - 137 * 5400;
  for (let i = 0; i < 137; i++) {
    const type = types[(i * 7 + (i >> 2)) % types.length];
    time += 3600 + ((i * 977) % 3600);
    tx.push({
      id: ++id, type, time,
      amount: CFG.amounts[(i * 5) % CFG.amounts.length],
      counterparty: type.startsWith('transfer') ? names[i % names.length] : null,
    });
  }
  const wait = v => new Promise(r => setTimeout(() => r(v), 280));
  const push = (type, amount, counterparty) => tx.push({ id: ++id, type, amount, counterparty: counterparty || null, time: Math.floor(Date.now() / 1000) });

  function handle(name, d) {
    switch (name) {
      case 'history': {
        const list = tx.filter(x => (d.filter === 'all' || x.type === d.filter) && (d.cursor == null || x.id < d.cursor)).sort((a, b) => b.id - a.id);
        const items = list.slice(0, d.limit);
        return wait({ items, hasMore: list.length > d.limit, nextCursor: items.length ? items[items.length - 1].id : null });
      }
      case 'lookup':
        return wait(d.account.length >= 6 ? { success: true, name: names[Number(d.account.slice(-1)) % names.length] } : { success: false });
      case 'withdraw':
      case 'transfer':
        if (d.amount > balance) return wait({ success: false, message: 'Saldo tidak cukup.', balance });
        balance -= d.amount;
        push(name === 'withdraw' ? 'withdraw' : 'transfer_out', d.amount, name === 'transfer' ? names[Number(d.account.slice(-1)) % names.length] : null);
        return wait({ success: true, balance });
      default:
        return wait('ok');
    }
  }
  return { handle, session: () => ({ account: ACCOUNT, name: 'Carl Johnson', balance, tier: 'Prestige Gold', atmId: '0427' }) };
})();

/* ---------- Mulai ---------- */
Object.assign(E, { bal: $('#sBal'), amt: $('#sAmt'), fee: $('#sFee'), after: $('#sAfter'), to: $('#sTo') });
buildAmounts();
buildTabs();
bind();
if (!IN_GAME) {
  if (/[?&]bg/.test(location.search)) document.body.classList.add('dev'); // latar preview opsional
  setTimeout(() => { if (!_hasCef()) openAtm(Mock.session()); }, 600);
}
})();