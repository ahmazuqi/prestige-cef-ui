(function () {
  'use strict';
  var $ = function (id) { return document.getElementById(id); };
  var all = function (q) { return document.querySelectorAll(q); };
  var state = {}, gender = '', mode = '', confirmKey = '';

  var forms = {
    deposit: { title: 'Deposit', btn: 'Setor uang', amount: true },
    withdraw: { title: 'Tarik tunai', btn: 'Tarik uang', amount: true },
    transfer: { title: 'Transfer', btn: 'Kirim transfer', amount: true, to: 'Nomor rekening tujuan' },
    changeNumber: { title: 'Ganti nomor rekening (acak dari server)', btn: 'Buat nomor baru' }
  };

  // ── Bridge CEF Aurora ─────────────────────────────────────────────────────
  var _cefPending = [];
  var _cefFlushed = false;
  var _replies = {};

  function _hasCef() {
    return typeof window.cef !== 'undefined'
      && typeof window.cef.on   === 'function'
      && typeof window.cef.emit === 'function';
  }
  function _cefOn(ev, fn) {
    if (_hasCef()) window.cef.on(ev, fn);
    else _cefPending.push({ e: ev, fn: fn });
  }
  function _cefFlush() {
    if (_cefFlushed || !_hasCef()) return;
    _cefFlushed = true;
    for (var i = 0; i < _cefPending.length; i++) {
      try { window.cef.on(_cefPending[i].e, _cefPending[i].fn); } catch (_) {}
    }
    _cefPending.length = 0;
    try { window.cef.emit('bank:ready', '{}'); } catch (_) {}
  }
  var _cefTries = 0;
  var _cefTimer = setInterval(function () {
    _cefTries++;
    if (_hasCef()) { clearInterval(_cefTimer); _cefFlush(); }
    if (_cefTries > 100) clearInterval(_cefTimer);
  }, 100);

  function _parseJson(j) {
    try { return (typeof j === 'string') ? JSON.parse(j) : j; } catch (_) { return null; }
  }

  // Resolver pending per aksi — timeout 8 s
  function _waitReply(name) {
    return new Promise(function (resolve) {
      var tid = setTimeout(function () {
        if (_replies[name]) { _replies[name] = null; resolve({ success: false, message: 'Timeout.' }); }
      }, 8000);
      _replies[name] = function (d) { clearTimeout(tid); resolve(d); };
    });
  }

  function post(name, data) {
    data = data || {};
    if (_hasCef()) {
      window.cef.emit('bank:' + name, JSON.stringify(data));
      if (name === 'close') return Promise.resolve('ok');
      return _waitReply(name);
    }
    return Mock.handle(name, data);
  }

  // ── Listener dari Pawn ───────────────────────────────────────────────────
  _cefOn('bank:open', function (j) {
    var d = _parseJson(j);
    if (d) openBank(d);
  });
  _cefOn('bank:close', function () {
    closeBank(false);
  });
  _cefOn('bank:balance', function (j) {
    var d = _parseJson(j);
    if (d && typeof d.balance === 'number') setBalance(d.balance);
  });
  _cefOn('bank:result', function (j) {
    var d = _parseJson(j);
    var resolvers = ['deposit', 'withdraw', 'transfer', 'register', 'changerek'];
    for (var i = 0; i < resolvers.length; i++) {
      if (_replies[resolvers[i]]) { _replies[resolvers[i]](d); _replies[resolvers[i]] = null; break; }
    }
  });
  _cefOn('bank:lookupResult', function (j) {
    var d = _parseJson(j);
    if (_replies.lookup) { _replies.lookup(d); _replies.lookup = null; }
  });
  _cefOn('bank:historyResult', function (j) {
    var d = _parseJson(j);
    if (_replies.history) { _replies.history(d); _replies.history = null; }
  });
  _cefOn('bank:signResult', function (j) {
    var d = _parseJson(j);
    if (_replies.signpreview) { _replies.signpreview(d); _replies.signpreview = null; }
  });

  // Retry handshake sekali setelah 2500 ms
  setTimeout(function () {
    if (_hasCef() && $('app').classList.contains('hide'))
      try { window.cef.emit('bank:ready', '{}'); } catch (_) {}
  }, 2500);

  // ── Fungsi UI ────────────────────────────────────────────────────────────
  function money(n) { return '$' + String(n || 0).replace(/\B(?=(\d{3})+(?!\d))/g, '.'); }
  function msg(text, ok) { $('msg').textContent = text || ''; $('msg').className = ok ? '' : 'err'; }
  function digits(e) { e.target.value = e.target.value.replace(/\D/g, ''); }

  // Konversi payload server ke format state render
  function openBank(d) {
    if (d.mode === 'register') {
      state = {
        registered: false,
        name: d.charname || '',
        gender: d.gender === 2 ? 'P' : 'L',
        birth: d.birth || '',
        balance: 0,
        cash: 0,
        history: []
      };
    } else {
      state = {
        registered: true,
        name: d.name || '',
        number: d.rek || '',
        birth: d.birth || '',
        gender: (d.gender === 2) ? 'P' : 'L',
        sign: d.signature || '',
        balance: d.balance || 0,
        cash: 0,
        history: []
      };
    }
    render(state);
    $('app').classList.remove('hide');
    if (_hasCef()) try { window.cef.set_focus(true); } catch (_) {}
  }

  function closeBank(notify) {
    $('app').classList.add('hide');
    if (_hasCef()) try { window.cef.set_focus(false); } catch (_) {}
    if (notify) post('close');
  }

  function setBalance(n) {
    state.balance = n;
    $('balance').textContent = money(n);
  }

  function render(s) {
    state = (typeof s === 'string') ? _parseJson(s) : s;
    $('register').classList.toggle('hide', !!state.registered);
    $('home').classList.toggle('hide', !state.registered);
    [].forEach.call(all('[data-t]'), function (el) { el.textContent = state[el.getAttribute('data-t')] || '-'; });
    $('balance').textContent = money(state.balance);
    $('cash').textContent = money(state.cash);
    $('genderText').textContent = state.gender === 'L' ? 'Laki-laki' : 'Perempuan';
    drawSign($('signView'), state.sign);
    $('rows').textContent = '';
    var list = state.history || [];
    (list.length ? list : [['Belum ada transaksi', '', '']]).forEach(function (h) {
      var tr = $('rows').insertRow();
      h.forEach(function (v, i) { tr.insertCell().textContent = i === 2 && v !== '' ? money(v).replace('$-', '-$') : v; });
    });
  }

  // ── Tanda tangan ─────────────────────────────────────────────────────────
  var sign = '', points = 0, drawing = false, last = null;
  function drawSign(canvas, data) {
    var c = canvas.getContext('2d'), w = canvas.width / 99, h = canvas.height / 99;
    c.clearRect(0, 0, canvas.width, canvas.height);
    c.strokeStyle = '#0b1a5c'; c.lineWidth = 2; c.lineCap = c.lineJoin = 'round';
    (data || '').split('_').forEach(function (line) {
      c.beginPath();
      for (var i = 0; i < line.length; i += 4) {
        var x = line.substr(i, 2) * w, y = line.substr(i + 2, 2) * h;
        if (!i) c.moveTo(x, y);
        c.lineTo(x, y);
      }
      c.stroke();
    });
  }
  function getXY(e) {
    // Normalise mouse dan touch ke koordinat yang sama
    var src = (e.touches && e.touches.length) ? e.touches[0] : e;
    return { clientX: src.clientX, clientY: src.clientY };
  }
  function addPoint(e) {
    var p = getXY(e);
    var r = $('sign').getBoundingClientRect();
    var x = Math.max(0, Math.min(99, Math.round((p.clientX - r.left) / r.width * 99)));
    var y = Math.max(0, Math.min(99, Math.round((p.clientY - r.top) / r.height * 99)));
    if (points >= 120 || (last && Math.abs(x - last[0]) < 2 && Math.abs(y - last[1]) < 6)) return;
    last = [x, y]; points++;
    sign += ('0' + x).slice(-2) + ('0' + y).slice(-2);
    drawSign($('sign'), sign);
  }
  function signStart(e) {
    e.preventDefault(); drawing = true; last = null;
    if (sign) sign += '_';
    addPoint(e);
  }
  function signMove(e) {
    if (!drawing) return;
    e.preventDefault();
    addPoint(e);
  }
  function signEnd() { drawing = false; }
  // Mouse
  $('sign').addEventListener('mousedown', signStart);
  document.addEventListener('mousemove', signMove);
  document.addEventListener('mouseup', signEnd);
  // Touch
  $('sign').addEventListener('touchstart', signStart, { passive: false });
  $('sign').addEventListener('touchmove', signMove, { passive: false });
  $('sign').addEventListener('touchend', signEnd);
  $('clear').onclick = function () { sign = ''; points = 0; drawSign($('sign'), sign); };

  // ── Register ─────────────────────────────────────────────────────────────
  $('gender').onclick = function (e) {
    var g = e.target.getAttribute('data-g');
    if (!g) return;
    gender = g;
    [].forEach.call(this.children, function (b) { b.className = b === e.target ? 'on' : ''; });
  };

  $('submit').onclick = function () {
    var name = $('inName').value.trim(), birth = $('inBirth').value.trim();
    if (!/^[A-Za-z]+_[A-Za-z]+$/.test(name)) return msg('Nama (In Character) harus berformat Nama_Karakter.');
    if (!/^\d{2}\/\d{2}\/\d{4}$/.test(birth)) return msg('Tanggal lahir (In Character) harus berformat HH/BB/TTTT.');
    if (!gender) return msg('Pilih jenis kelamin (In Character).');
    if (points < 8) return msg('Tanda tangan dulu di kotak yang tersedia.');
    var genderNum = (gender === 'P') ? 2 : 1;
    post('register', { name: name, birth: birth, gender: genderNum, signature: sign })
      .then(function (d) {
        if (d && d.success) msg('Rekening berhasil didaftarkan.', true);
        else msg((d && d.message) || 'Gagal mendaftar.', false);
      });
  };

  // ── Navigasi dan form ────────────────────────────────────────────────────
  function open(tab) {
    mode = tab; confirmKey = ''; msg('');
    [].forEach.call(all('nav button'), function (b) { b.className = b.getAttribute('data-tab') === tab ? 'on' : ''; });
    var f = forms[tab];
    $('detail').classList.toggle('hide', tab !== 'detail');
    $('history').classList.toggle('hide', tab !== 'history');
    $('form').classList.toggle('hide', !f);
    if (!f) {
      if (tab === 'history') loadHistory();
      return;
    }
    $('formTitle').textContent = f.title;
    $('go').textContent = f.btn;
    $('toLabel').textContent = f.to || '';
    $('toWrap').classList.toggle('hide', !f.to);
    $('amountWrap').classList.toggle('hide', !f.amount);
    $('to').value = $('amount').value = '';
  }

  $('to').oninput = $('amount').oninput = function (e) { digits(e); confirmKey = ''; $('go').textContent = forms[mode].btn; };

  [].forEach.call(all('nav button'), function (b) { b.onclick = function () { open(b.getAttribute('data-tab')); }; });
  $('quick').onclick = function (e) {
    if (e.target.tagName !== 'BUTTON') return;
    $('amount').value = e.target.textContent;
    confirmKey = ''; $('go').textContent = forms[mode].btn;
  };

  $('go').onclick = function () {
    var f = forms[mode], to = $('to').value, amount = Number($('amount').value);
    if (f.to && !/^\d+$/.test(to)) return msg('Nomor rekening harus angka.');
    if (f.amount && !amount) return msg('Isi jumlah lebih dari 0.');
    if (f.to || mode === 'changeNumber') {
      var key = mode + to + amount;
      if (confirmKey !== key) {
        confirmKey = key;
        this.textContent = 'Klik lagi untuk konfirmasi';
        return msg(f.to ? 'Periksa lagi nomor ' + to + ' dan jumlah ' + money(amount) + '.' : 'Nomor lama akan diganti.', true);
      }
      confirmKey = ''; this.textContent = f.btn;
    }
    var btn = this;
    if (mode === 'deposit') {
      post('deposit', { amount: amount }).then(function (d) {
        if (d && d.success) { msg(d.message || 'Deposit berhasil.', true); if (d.balance != null) setBalance(d.balance); }
        else msg((d && d.message) || 'Gagal.', false);
      });
    } else if (mode === 'withdraw') {
      post('withdraw', { amount: amount }).then(function (d) {
        if (d && d.success) { msg(d.message || 'Tarik berhasil.', true); if (d.balance != null) setBalance(d.balance); }
        else msg((d && d.message) || 'Gagal.', false);
      });
    } else if (mode === 'transfer') {
      post('lookup', { account: parseInt(to, 10) }).then(function (d) {
        if (!d || !d.success) { msg('Rekening tujuan tidak ditemukan.', false); return; }
        return post('transfer', { account: parseInt(to, 10), amount: amount });
      }).then(function (d) {
        if (!d) return;
        if (d.success) { msg(d.message || 'Transfer berhasil.', true); if (d.balance != null) setBalance(d.balance); }
        else msg(d.message || 'Gagal.', false);
      });
    } else if (mode === 'changeNumber') {
      post('changerek', { confirm: true }).then(function (d) {
        if (d && d.success) {
          msg('Nomor rekening diganti menjadi ' + d.rek + '.', true);
          if (d.balance != null) setBalance(d.balance);
          state.number = d.rek;
          [].forEach.call(all('[data-t="number"]'), function (el) { el.textContent = d.rek; });
        } else msg((d && d.message) || 'Gagal.', false);
      });
    }
  };

  // ── History dengan keyset pagination dan cache per filter ─────────────────
  var _histCache = {}, _histCursor = {}, _histMore = {}, _histFilter = 'all';
  var pageSize = 10;

  function loadHistory(reset) {
    if (reset) { _histCache = {}; _histCursor = {}; _histMore = {}; }
    var f = _histFilter;
    if (!reset && _histCache[f] && _histCache[f].length > 0 && !_histMore[f]) return renderHistory(f);
    var cursor = reset ? 0 : (_histCursor[f] || 0);
    post('history', { filter: f, cursor: cursor, limit: pageSize }).then(function (d) {
      if (!d) return;
      if (!_histCache[f]) _histCache[f] = [];
      if (d.items) {
        for (var i = 0; i < d.items.length; i++) _histCache[f].push(d.items[i]);
      }
      _histMore[f] = !!d.hasMore;
      _histCursor[f] = d.nextCursor || 0;
      renderHistory(f);
    });
  }

  function renderHistory(f) {
    var rows = $('rows');
    rows.textContent = '';
    var items = _histCache[f] || [];
    if (!items.length) {
      var tr = rows.insertRow();
      tr.insertCell().textContent = 'Belum ada transaksi';
      tr.insertCell(); tr.insertCell();
      return;
    }
    for (var i = 0; i < items.length; i++) {
      var it = items[i], tr = rows.insertRow();
      var ts = it.time ? new Date(it.time * 1000).toLocaleString('id-ID') : '-';
      tr.insertCell().textContent = ts;
      tr.insertCell().textContent = it.type || '-';
      var amt = it.amount || 0;
      tr.insertCell().textContent = money(amt);
    }
    // "Load more" row
    if (_histMore[f]) {
      var tr = rows.insertRow();
      var td = tr.insertCell();
      td.colSpan = 3;
      var btn = document.createElement('button');
      btn.className = 'btn line';
      btn.textContent = 'Muat lebih banyak';
      btn.onclick = function () { loadHistory(false); };
      td.appendChild(btn);
    }
  }

  $('close').onclick = function () { post('close'); closeBank(false); };

  // ── Mock (simulasi untuk browser biasa) ──────────────────────────────────
  var Mock = (function () {
    var db = { registered: false, name: 'Enid_Sinclair', birth: '14/02/2004', gender: 'L',
               number: '', cash: 5000, balance: 0, history: [], sign: '' };
    function log(type, amount) { db.history.unshift([new Date().toLocaleString('id-ID'), type, amount]); }
    return {
      handle: function (name, data) {
        return Promise.resolve((function () {
          if (name === 'register') {
            db.registered = true; db.sign = data.signature; db.number = '123456';
            return { success: true };
          }
          if (name === 'deposit') {
            if (data.amount > db.cash) return { success: false, message: 'Uang di tangan tidak cukup.' };
            db.cash -= data.amount; db.balance += data.amount; log('deposit', data.amount);
            return { success: true, balance: db.balance, message: 'Deposit berhasil.' };
          }
          if (name === 'withdraw') {
            if (data.amount > db.balance) return { success: false, message: 'Saldo tidak cukup.' };
            db.balance -= data.amount; db.cash += data.amount; log('withdraw', data.amount);
            return { success: true, balance: db.balance, message: 'Tarik berhasil.' };
          }
          if (name === 'lookup') return { success: true, name: 'Mock Recipient' };
          if (name === 'transfer') {
            if (data.amount > db.balance) return { success: false, message: 'Saldo tidak cukup.' };
            db.balance -= data.amount; log('transfer_out', data.amount);
            return { success: true, balance: db.balance, message: 'Transfer berhasil.' };
          }
          if (name === 'changerek') {
            db.number = '654321';
            return { success: true, rek: db.number, balance: db.balance };
          }
          if (name === 'history') return { items: db.history.slice(0, 10).map(function (h) { return { type: h[1], amount: h[2], time: Date.now() / 1000 | 0 }; }), hasMore: false, nextCursor: 0 };
          if (name === 'signpreview') return { valid: (data.signature || '').length <= 699 };
          return { success: false, message: 'Unknown.' };
        })());
      }
    };
  }());

  // Mulai: kalau bukan in-game, buka langsung dengan data mock
  if (!_hasCef()) {
    openBank({ mode: 'register', charname: 'Enid_Sinclair', gender: 0, birth: '' });
  }
})();
