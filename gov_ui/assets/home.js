(function () {
  var $ = function (id) { return document.getElementById(id); };
  var adaCef = typeof window.cef !== 'undefined' && typeof window.cef.on === 'function';
  var JENIS = ["Rumah", "Bisnis", "Workshop", "Dealer"];
  var jenis = 0, aksi = null, sibuk = false;

  function getBiaya() { return typeof window._govRenewPrice === 'number' ? window._govRenewPrice : 500; }
  function uang(n) { return "$" + String(n).replace(/\B(?=(\d{3})+(?!\d))/g, "."); }
  function info(teks) { $("info").textContent = teks || ""; }
  function tampil(menu) {
    $("menu").hidden = !menu;
    $("daftar").hidden = menu;
    $("kembali").hidden = menu;
    $("konfirmasi").hidden = true;
    info("");
  }
  function tanya(teks, jalankan) {
    if (sibuk) return;
    aksi = jalankan;
    $("tanya").textContent = teks;
    $("konfirmasi").hidden = false;
    $("konfirmasi").scrollIntoView(false);
  }
  function minta() {
    $("daftar").textContent = "";
    info("Memuat data...");
    if (adaCef) return window.cef.emit("gov:prop_minta", JSON.stringify({ jenis: jenis }));
    tambah(jenis, 12, jenis < 2 ? "Medium" : "-", "Idlewood, Los Santos", 75000);
    selesai(jenis);
  }
  function tambah(j, id, tipe, lokasi, harga) {
    if (j != jenis) return;
    var baris = document.createElement("div"), isi = document.createElement("div");
    baris.className = "item";
    [["b", JENIS[j] + " ID " + id], ["span", lokasi], ["span", tipe === "-" ? "" : "Tipe: " + tipe], ["span", "Harga jual: " + uang(harga)]]
      .forEach(function (x) {
        var el = document.createElement(x[0]);
        el.textContent = x[1];
        isi.appendChild(el);
      });
    var tombol = document.createElement("button");
    tombol.textContent = "Jual";
    tombol.onclick = function () {
      tanya("Jual " + JENIS[j].toLowerCase() + " ID " + id + " seharga " + uang(harga) + "? Penjualan tidak bisa dibatalkan.", function () {
        if (!adaCef) return hasil(1, "Mode pratinjau: properti terjual.");
        window.cef.emit("gov:prop_jual", JSON.stringify({ jenis: j, id: Number(id) }));
      });
    };
    baris.appendChild(isi);
    baris.appendChild(tombol);
    $("daftar").appendChild(baris);
  }
  function selesai(j) {
    if (j == jenis) info($("daftar").children.length ? "" : "Kamu belum punya " + JENIS[j].toLowerCase() + ".");
  }
  function hasil(ok, teks) {
    sibuk = false;
    if (ok == 1 && !$("daftar").hidden) {
      $("daftar").textContent = "";
      if (adaCef) minta();
    }
    info(teks);
  }

  [].forEach.call(document.querySelectorAll("[data-jenis]"), function (b) {
    b.onclick = function () {
      jenis = Number(b.getAttribute("data-jenis"));
      tampil(false);
      minta();
    };
  });
  $("perpanjang").onclick = function () {
    tanya("Perpanjang ID card selama 30 hari dengan biaya " + uang(getBiaya()) + "?", function () {
      if (!adaCef) return hasil(1, "Mode pratinjau: ID card diperpanjang.");
      window.cef.emit("gov:perpanjang", "{}");
    });
  };
  $("ya").onclick = function () {
    $("konfirmasi").hidden = true;
    sibuk = true;
    info("Memproses...");
    aksi();
  };
  $("batal").onclick = function () { $("konfirmasi").hidden = true; };
  $("kembali").onclick = function () { tampil(true); };

  window.bukaHome = function (nama, berlaku) {
    sibuk = false;
    $("form").hidden = true;
    $("home").hidden = false;
    $("judul").textContent = "Layanan Pemerintah";
    $("warga").textContent = "Selamat datang, " + nama + (berlaku && berlaku !== "-" ? ". ID card berlaku sampai " + berlaku : "");
    tampil(true);
  };
  window.tutupHome = function () {
    $("home").hidden = true;
    $("form").hidden = false;
    $("judul").textContent = "Pendaftaran Kartu Identitas";
  };

  if (adaCef) {
    window.cef.on("prop:item", function (data) {
      var d = typeof data === 'string' ? JSON.parse(data) : data;
      tambah(d.j, d.id, d.tipe, d.lokasi, d.harga);
    });
    window.cef.on("prop:selesai", function (data) {
      var d = typeof data === 'string' ? JSON.parse(data) : data;
      selesai(d.jenis);
    });
    window.cef.on("home:hasil", function (data) {
      var d = typeof data === 'string' ? JSON.parse(data) : data;
      hasil(d.ok, d.teks);
    });
  }
})();
