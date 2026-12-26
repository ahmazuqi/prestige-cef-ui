(function () {
  var $ = function (id) { return document.getElementById(id); };
  var adaCef = typeof window.cef !== 'undefined' && typeof window.cef.on === 'function';
  var _govHandshake = false, _govMode = 0;

  function minta(mode) {
    _govMode = mode;
    if (adaCef) window.cef.emit("gov:minta", JSON.stringify({ mode: mode }));
  }
  var canvas = $("ttd"), ctx = canvas.getContext("2d");
  var goresan = [], garis = null, panjang = 0, MAKS = 1800;

  ctx.lineWidth = 4;
  ctx.lineCap = ctx.lineJoin = "round";
  ctx.strokeStyle = "#0b1454";

  function titik(e) {
    var r = canvas.getBoundingClientRect();
    var x = Math.round((e.clientX - r.left) / r.width * 300);
    var y = Math.round((e.clientY - r.top) / r.height * 100);
    return [Math.max(0, Math.min(300, x)), Math.max(0, Math.min(100, y))];
  }
  function gambar(a, b) {
    ctx.beginPath();
    ctx.moveTo(a[0] * 2, a[1] * 2);
    ctx.lineTo(b[0] * 2 + 0.1, b[1] * 2);
    ctx.stroke();
  }
  function mulai(x) {
    if (panjang >= MAKS) return;
    var p = titik(x);
    garis = [p];
    goresan.push(garis);
    panjang += 8;
    gambar(p, p);
  }
  function gerak(x) {
    if (!garis || panjang >= MAKS) return;
    var p = titik(x), q = garis[garis.length - 1];
    if (Math.abs(p[0] - q[0]) + Math.abs(p[1] - q[1]) < 3) return;
    gambar(q, p);
    garis.push(p);
    panjang += 8;
  }
  function selesai() { garis = null; }

  if (window.PointerEvent) {
    canvas.addEventListener("pointerdown", function (e) { e.preventDefault(); mulai(e); });
    canvas.addEventListener("pointermove", gerak);
    window.addEventListener("pointerup", selesai);
    window.addEventListener("pointercancel", selesai);
  } else {
    canvas.addEventListener("mousedown", mulai);
    canvas.addEventListener("mousemove", gerak);
    window.addEventListener("mouseup", selesai);
    canvas.addEventListener("touchstart", function (e) { e.preventDefault(); mulai(e.touches[0]); });
    canvas.addEventListener("touchmove", function (e) { e.preventDefault(); gerak(e.touches[0]); });
    canvas.addEventListener("touchend", selesai);
  }

  function hapus() {
    goresan = []; garis = null; panjang = 0;
    ctx.clearRect(0, 0, 600, 200);
  }
  $("hapus").onclick = hapus;

  $("status").onchange = function () {
    $("boxPasangan").hidden = this.value !== "1";
  };

  function pesan(teks, ok) {
    $("pesan").textContent = teks;
    $("pesan").className = ok ? "ok" : "";
  }
  function isiData(nama, lahir, kelamin) {
    $("nama").placeholder = nama;
    $("lahir").placeholder = lahir;
    $("kelamin").placeholder = kelamin;
    $("nama").value = "";
    $("lahir").value = "";
    $("kelamin").value = "";
  }
  function hasil(ok, teks) {
    pesan(teks, ok == 1);
    $("kirim").disabled = ok == 1;
    if (ok == 1) {
      setTimeout(function () {
        if (adaCef) minta(1);
        else bukaHome($("nama").value || $("nama").placeholder, "");
      }, 1200);
    }
  }

  $("form").onsubmit = function (e) {
    e.preventDefault();
    var tinggi = Number($("tinggi").value), berat = Number($("berat").value);
    var status = $("status").value;
    var pasangan = status === "1" ? $("pasangan").value.trim().replace(/\s+/g, "_") : "-";
    var jumlah = goresan.reduce(function (n, g) { return n + g.length; }, 0);

    var namaKirim = $("nama").value || $("nama").placeholder;
    if (!namaKirim) return pesan("Data karakter belum diterima. Tutup lalu buka lagi.");
    if (tinggi % 1 || tinggi < 140 || tinggi > 210) return pesan("Isi tinggi badan 140 sampai 210 cm.");
    if (berat % 1 || berat < 40 || berat > 150) return pesan("Isi berat badan 40 sampai 150 kg.");
    if (status === "") return pesan("Pilih status pernikahan.");
    if (!/^([A-Za-z_]{3,24}|-)$/.test(pasangan)) return pesan("Isi nama pasangan, contoh: Jane_Doe.");
    if (jumlah < 8) return pesan("Buat tanda tangan terlebih dahulu.");
    if (!$("setuju").checked) return pesan("Centang pernyataan bahwa data sudah benar.");

    var ttd = goresan.map(function (g) {
      return g.map(function (p) { return p.join(","); }).join(";");
    }).join("|");

    $("kirim").disabled = true;
    pesan("Mengirim data...", true);

    if (!adaCef) return setTimeout(function () { hasil(1, "Mode pratinjau: form valid."); }, 400);

    window.cef.emit("gov:ktp_mulai", "{}");
    for (var i = 0; i < ttd.length; i += 200) window.cef.emit("gov:ktp_ttd", ttd.substr(i, 200));
    window.cef.emit("gov:ktp_kirim", JSON.stringify({
      nama: namaKirim,
      tinggi: tinggi,
      berat: berat,
      status: Number(status),
      pasangan: pasangan
    }));
  };

  $("tutup").onclick = function () {
    if (adaCef) window.cef.emit("gov:tutup", "{}");
  };

  if (adaCef) {
    window.cef.on("gov:renew_price", function (harga) {
      window._govRenewPrice = Number(harga);
    });
    window.cef.on("ktp:home", function (j) {
      _govHandshake = true;
      var d = typeof j === 'string' ? JSON.parse(j) : j;
      bukaHome(d.nama || '', d.berlaku || '');
    });
    window.cef.on("ktp:data", function (j) {
      _govHandshake = true;
      var d = typeof j === 'string' ? JSON.parse(j) : j;
      tutupHome();
      $("form").reset();
      hapus();
      pesan("");
      $("boxPasangan").hidden = true;
      $("kirim").disabled = false;
      isiData(d.nama || '', d.lahir || '', d.kelamin || '');
    });
    window.cef.on("ktp:hasil", function (j) {
      var d = typeof j === 'string' ? JSON.parse(j) : j;
      hasil(d.ok, d.teks);
    });
    minta(0);
    setTimeout(function () {
      if (adaCef && !_govHandshake) minta(_govMode);
    }, 2500);
  } else {
    isiData("John_Prestige", "14/05/1998", "Laki-laki");
  }
})();
