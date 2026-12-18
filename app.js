/* IT Helpdesk - web statis + Supabase (Auth + Postgres + RLS) */
(function () {
  "use strict";
  const CFG = window.HELPDESK_CONFIG || {};
  const STATUSES = ["Open", "On Proses", "Done", "Close"];
  const PRIORITIES = ["Rendah", "Sedang", "Tinggi"];
  const $app = document.getElementById("app");
  const $nav = document.getElementById("nav");

  if (!CFG.SUPABASE_URL || CFG.SUPABASE_URL.includes("ISI-") || !CFG.SUPABASE_ANON_KEY || CFG.SUPABASE_ANON_KEY.includes("ISI-")) {
    $app.innerHTML = '<div class="card"><h1>Konfigurasi belum diisi</h1><p>Buka file <b>config.js</b>, isi <b>SUPABASE_URL</b> dan <b>SUPABASE_ANON_KEY</b> dari Supabase (Project Settings &gt; API), lalu unggah ulang.</p></div>';
    return;
  }

  const sb = supabase.createClient(CFG.SUPABASE_URL, CFG.SUPABASE_ANON_KEY);
  // klien kedua tanpa sesi: dipakai admin untuk mendaftarkan user tanpa ikut logout
  const sbReg = supabase.createClient(CFG.SUPABASE_URL, CFG.SUPABASE_ANON_KEY,
    { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } });

  let me = null;       // profil pengguna yang login
  let flash = null;    // {type, msg}

  // ---------- util ----------
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const fmt = (iso) => new Date(iso).toLocaleString("id-ID", { dateStyle: "medium", timeStyle: "short" });
  const badge = (s) => `<span class="badge s-${esc(s).replace(/ /g, "-")}">${esc(s)}</span>`;
  const setFlash = (type, msg) => { flash = { type, msg }; };
  const go = (h) => { if (location.hash === h) route(); else location.hash = h; };
  const errMsg = (e) => (e && (e.message || e.error_description)) || "Terjadi kesalahan.";

  function render(html) {
    const f = flash ? `<div class="flash ${flash.type}">${esc(flash.msg)}</div>` : "";
    flash = null;
    $app.innerHTML = f + html;
  }

  function renderNav() {
    if (!me) { $nav.innerHTML = ""; return; }
    const links = me.role === "admin"
      ? [["#/admin", "Home"], ["#/admin/tickets", "Tiket"], ["#/master", "Master Data"], ["#/users", "User"], ["#/report", "Report"]]
      : [["#/tickets", "Tiket Saya"], ["#/new", "Buat Pengaduan"]];
    const cur = location.hash.split("?")[0];
    $nav.innerHTML = `<nav><span class="brand">IT Helpdesk</span>` +
      links.map(([h, t]) => `<a href="${h}" class="${cur === h ? "on" : ""}">${t}</a>`).join("") +
      `<span class="right"><span>${esc(me.name)}</span><a href="#/password">Ganti Password</a>` +
      `<button class="ghost" id="logout">Keluar</button></span></nav>`;
    document.getElementById("logout").onclick = async () => {
      await sb.auth.signOut(); me = null; setFlash("ok", "Anda sudah keluar."); go("#/login");
    };
  }

  async function loadMe() {
    const { data: { session } } = await sb.auth.getSession();
    if (!session) { me = null; return; }
    const { data, error } = await sb.from("profiles").select("*").eq("id", session.user.id).maybeSingle();
    if (error || !data || !data.active) { await sb.auth.signOut(); me = null; return; }
    me = data;
  }

  // ---------- router ----------
  async function route() {
    const hash = location.hash || "#/";
    const [path, qs] = hash.split("?");
    const params = new URLSearchParams(qs || "");
    const publicRoute = path === "#/login" || path === "#/admin-login";
    if (!me) await loadMe();
    renderNav();
    if (!me) { if (!publicRoute) return go("#/login"); return viewLogin(path === "#/admin-login" ? "admin" : "user"); }
    if (publicRoute || path === "#/") return go(me.role === "admin" ? "#/admin" : "#/tickets");

    const adminOnly = ["#/admin", "#/admin/tickets", "#/master", "#/users", "#/report"];
    const userOnly = ["#/tickets", "#/new"];
    if (adminOnly.includes(path) && me.role !== "admin") return go("#/tickets");
    if (userOnly.includes(path) && me.role !== "user") return go("#/admin");
    try {
      if (path === "#/tickets") return await viewMyTickets();
      if (path === "#/new") return await viewNewTicket();
      if (path.startsWith("#/ticket/")) return await viewTicket(parseInt(path.split("/")[2], 10));
      if (path === "#/admin") return await viewAdminHome();
      if (path === "#/admin/tickets") return await viewAdminTickets(params.get("status") || "");
      if (path === "#/master") return await viewMaster();
      if (path === "#/users") return await viewUsers();
      if (path === "#/report") return await viewReport(params);
      if (path === "#/password") return viewPassword();
      go(me.role === "admin" ? "#/admin" : "#/tickets");
    } catch (e) {
      render(`<div class="card"><h1>Terjadi kesalahan</h1><p class="over">${esc(errMsg(e))}</p></div>`);
    }
  }
  window.addEventListener("hashchange", route);

  // ---------- login ----------
  function viewLogin(role) {
    render(`<div class="login card"><h1>IT Helpdesk</h1>
      <div class="tabs"><a href="#/login" class="${role === "user" ? "on" : ""}">Login User</a>
      <a href="#/admin-login" class="${role === "admin" ? "on" : ""}">Login Administrator</a></div>
      <form id="f"><label>Email</label><input type="email" name="email" required autofocus>
      <label>Password</label><input type="password" name="password" required>
      <p><button style="width:100%">Masuk sebagai ${role === "admin" ? "Administrator" : "User"}</button></p></form>
      ${role === "user" ? '<p class="mut">Belum punya akun? Hubungi administrator IT untuk didaftarkan.</p>' : ""}</div>`);
    document.getElementById("f").onsubmit = async (ev) => {
      ev.preventDefault();
      const btn = ev.target.querySelector("button"); btn.disabled = true;
      const fd = new FormData(ev.target);
      const { error } = await sb.auth.signInWithPassword({ email: fd.get("email").trim().toLowerCase(), password: fd.get("password") });
      if (error) { btn.disabled = false; setFlash("err", "Email atau password salah."); return viewLogin(role); }
      me = null; await loadMe();
      if (!me || me.role !== role) {
        await sb.auth.signOut(); me = null;
        setFlash("err", !me ? "Email atau password salah, atau akun nonaktif / salah tab login." : "");
        return viewLogin(role);
      }
      go(role === "admin" ? "#/admin" : "#/tickets");
    };
  }

  function viewPassword() {
    render(`<h1>Ganti Password</h1><div class="card" style="max-width:420px"><form id="f">
      <label>Password lama</label><input type="password" name="old" required>
      <label>Password baru (min. 8 karakter)</label><input type="password" name="nw" minlength="8" required>
      <p><button>Simpan</button></p></form></div>`);
    document.getElementById("f").onsubmit = async (ev) => {
      ev.preventDefault();
      const fd = new FormData(ev.target);
      const chk = await sbReg.auth.signInWithPassword({ email: me.email, password: fd.get("old") });
      if (chk.error) { setFlash("err", "Password lama salah."); return viewPassword(); }
      const { error } = await sb.auth.updateUser({ password: fd.get("nw") });
      setFlash(error ? "err" : "ok", error ? errMsg(error) : "Password diperbarui.");
      go(me.role === "admin" ? "#/admin" : "#/tickets");
    };
  }

  // ---------- user ----------
  async function viewMyTickets() {
    const { data, error } = await sb.from("tickets")
      .select("id,created_at,title,priority,status,categories(name)")
      .eq("user_id", me.id).order("id", { ascending: false });
    if (error) throw error;
    render(`<h1>Tiket Saya</h1><p><a class="btn" href="#/new">+ Buat Pengaduan</a></p><div class="scroll"><table>
      <tr><th>No</th><th>Tanggal</th><th>Kategori</th><th>Judul</th><th>Prioritas</th><th>Status</th></tr>
      ${data.map((t) => `<tr><td><a href="#/ticket/${t.id}">#${t.id}</a></td><td>${fmt(t.created_at)}</td>
        <td>${esc(t.categories && t.categories.name)}</td><td><a href="#/ticket/${t.id}">${esc(t.title)}</a></td>
        <td>${esc(t.priority)}</td><td>${badge(t.status)}</td></tr>`).join("") ||
        '<tr><td colspan="6" class="mut">Belum ada pengaduan.</td></tr>'}</table></div>`);
  }

  async function viewNewTicket() {
    const { data: cats, error } = await sb.from("categories").select("*").eq("active", true).order("name");
    if (error) throw error;
    render(`<h1>Buat Pengaduan</h1><div class="card" style="max-width:700px"><form id="f">
      <label>Kategori</label><select name="category_id" required>
      ${cats.map((c) => `<option value="${c.id}">${esc(c.name)} (target selesai ${c.sla_hours} jam)</option>`).join("")}</select>
      <label>Prioritas</label><select name="priority">${PRIORITIES.map((p) => `<option ${p === "Sedang" ? "selected" : ""}>${p}</option>`).join("")}</select>
      <label>Judul</label><input name="title" maxlength="150" required>
      <label>Deskripsi masalah</label><textarea name="description" maxlength="5000" required></textarea>
      <p><button>Kirim Pengaduan</button></p></form></div>`);
    document.getElementById("f").onsubmit = async (ev) => {
      ev.preventDefault();
      const btn = ev.target.querySelector("button"); btn.disabled = true;
      const fd = new FormData(ev.target);
      const { data, error } = await sb.from("tickets").insert({
        category_id: Number(fd.get("category_id")), priority: fd.get("priority"),
        title: fd.get("title").trim(), description: fd.get("description").trim()
      }).select("id").single();
      if (error) { btn.disabled = false; setFlash("err", "Gagal mengirim: " + errMsg(error)); return viewNewTicket(); }
      setFlash("ok", `Pengaduan terkirim dengan nomor tiket #${data.id}.`);
      go("#/ticket/" + data.id);
    };
  }

  async function viewTicket(id) {
    if (!id) return go("#/");
    const { data: t, error } = await sb.from("tickets")
      .select("*,categories(name),profiles(name,email)").eq("id", id).maybeSingle();
    if (error) throw error;
    if (!t) return render('<div class="card"><h1>Tiket tidak ditemukan</h1></div>');
    const { data: cms, error: e2 } = await sb.from("comments").select("*").eq("ticket_id", id).order("id");
    if (e2) throw e2;
    const dueAt = new Date(new Date(t.created_at).getTime() + t.sla_hours * 3600e3);
    const over = dueAt < new Date() && (t.status === "Open" || t.status === "On Proses");
    const isAdmin = me.role === "admin";
    render(`<h1>Tiket #${t.id} - ${esc(t.title)}</h1><div class="card">
      <p>${badge(t.status)} &nbsp;Kategori: <b>${esc(t.categories && t.categories.name)}</b> &nbsp;Prioritas: <b>${esc(t.priority)}</b></p>
      <p class="mut">Pelapor: ${esc(t.profiles && t.profiles.name)} (${esc(t.profiles && t.profiles.email)}) &middot; Dibuat: ${fmt(t.created_at)}</p>
      <p>Target selesai (SLA ${t.sla_hours} jam): <b>${fmt(dueAt)}</b>${over ? ' <span class="over">- melewati SLA</span>' : ""}</p>
      <pre>${esc(t.description)}</pre></div>
      ${isAdmin ? `<div class="card"><form id="fs" class="inline"><div><label>Ubah status</label><select name="status">
        ${STATUSES.map((s) => `<option ${s === t.status ? "selected" : ""}>${s}</option>`).join("")}</select></div><button>Simpan Status</button></form></div>` : ""}
      <div class="card"><h3 style="margin-top:0">Percakapan</h3>
      ${cms.map((m) => `<div class="cm ${esc(m.author_role)}"><b>${esc(m.author_name)}${m.author_role === "admin" ? " (IT)" : ""}</b>
        <span class="mut">${fmt(m.created_at)}</span><pre>${esc(m.body)}</pre></div>`).join("") || '<p class="mut">Belum ada balasan.</p>'}
      ${t.status !== "Close" ? `<form id="fc"><label>Tulis balasan</label><textarea name="body" style="min-height:80px" maxlength="5000" required></textarea><p><button>Kirim</button></p></form>`
        : '<p class="mut">Tiket sudah ditutup.</p>'}</div>`);
    const fs = document.getElementById("fs");
    if (fs) fs.onsubmit = async (ev) => {
      ev.preventDefault();
      const { data, error } = await sb.from("tickets").update({ status: new FormData(fs).get("status") }).eq("id", id).select("id");
      setFlash(error || !data.length ? "err" : "ok", error ? errMsg(error) : (!data.length ? "Tidak berhak mengubah tiket." : "Status diperbarui."));
      route();
    };
    const fc = document.getElementById("fc");
    if (fc) fc.onsubmit = async (ev) => {
      ev.preventDefault();
      const { error } = await sb.from("comments").insert({ ticket_id: id, body: new FormData(fc).get("body").trim() });
      if (error) setFlash("err", errMsg(error));
      route();
    };
  }

  // ---------- admin ----------
  async function viewAdminHome() {
    const counts = await Promise.all(STATUSES.map((s) =>
      sb.from("tickets").select("id", { count: "exact", head: true }).eq("status", s)));
    const { data: recent, error } = await sb.from("tickets")
      .select("id,created_at,title,status,categories(name),profiles(name)").order("id", { ascending: false }).limit(10);
    if (error) throw error;
    const col = { "Open": "#e0a100", "On Proses": "#1f6feb", "Done": "#1a7f4b", "Close": "#6b7785" };
    render(`<h1>Dashboard Administrator</h1><div class="stats">
      ${STATUSES.map((s, i) => `<a class="stat" style="--c:${col[s]}" href="#/admin/tickets?status=${encodeURIComponent(s)}"><b>${counts[i].count ?? 0}</b><span>${s}</span></a>`).join("")}
      </div><h3>Tiket terbaru</h3><div class="scroll"><table><tr><th>No</th><th>Tanggal</th><th>Pelapor</th><th>Kategori</th><th>Judul</th><th>Status</th></tr>
      ${recent.map((t) => `<tr><td><a href="#/ticket/${t.id}">#${t.id}</a></td><td>${fmt(t.created_at)}</td><td>${esc(t.profiles && t.profiles.name)}</td>
        <td>${esc(t.categories && t.categories.name)}</td><td>${esc(t.title)}</td><td>${badge(t.status)}</td></tr>`).join("") ||
        '<tr><td colspan="6" class="mut">Belum ada tiket.</td></tr>'}</table></div>`);
  }

  async function viewAdminTickets(st) {
    let q = sb.from("tickets").select("id,created_at,title,priority,status,sla_hours,categories(name),profiles(name)").order("id", { ascending: false }).limit(500);
    if (STATUSES.includes(st)) q = q.eq("status", st);
    const { data, error } = await q;
    if (error) throw error;
    render(`<h1>Semua Tiket</h1><form id="f" class="inline tight" style="margin-bottom:14px">
      <select name="status" style="width:auto"><option value="">Semua status</option>${STATUSES.map((s) => `<option ${s === st ? "selected" : ""}>${s}</option>`).join("")}</select>
      <button class="sec">Filter</button></form><div class="scroll"><table>
      <tr><th>No</th><th>Tanggal</th><th>Pelapor</th><th>Kategori</th><th>Judul</th><th>Prioritas</th><th>SLA</th><th>Status</th></tr>
      ${data.map((t) => `<tr><td><a href="#/ticket/${t.id}">#${t.id}</a></td><td>${fmt(t.created_at)}</td><td>${esc(t.profiles && t.profiles.name)}</td>
        <td>${esc(t.categories && t.categories.name)}</td><td><a href="#/ticket/${t.id}">${esc(t.title)}</a></td><td>${esc(t.priority)}</td>
        <td>${t.sla_hours} jam</td><td>${badge(t.status)}</td></tr>`).join("") || '<tr><td colspan="8" class="mut">Tidak ada tiket.</td></tr>'}</table></div>`);
    document.getElementById("f").onsubmit = (ev) => {
      ev.preventDefault();
      const v = new FormData(ev.target).get("status");
      go("#/admin/tickets" + (v ? "?status=" + encodeURIComponent(v) : ""));
    };
  }

  async function viewMaster() {
    const { data: cats, error } = await sb.from("categories").select("*").order("name");
    if (error) throw error;
    render(`<h1>Master Data: Kategori &amp; SLA</h1><p class="mut">Kategori aktif dan SLA-nya tampil di form pengaduan user.</p>
      <div class="card"><form id="fa" class="inline"><div style="flex:3"><label>Kategori baru</label><input name="name" required></div>
      <div><label>SLA (jam)</label><input type="number" name="sla" min="1" value="24" required></div><button>Tambah</button></form></div>
      <div class="scroll"><table><tr><th>Kategori &amp; SLA (jam)</th><th>Status</th><th></th></tr>
      ${cats.map((c) => `<tr><td><form data-edit="${c.id}" class="inline tight"><input name="name" value="${esc(c.name)}" style="width:260px" required>
        <input type="number" name="sla" min="1" value="${c.sla_hours}" style="width:90px" required><button class="sec">Simpan</button></form></td>
        <td>${c.active ? "Aktif" : "Nonaktif"}</td><td><button class="sec" data-toggle="${c.id}" data-active="${c.active}">${c.active ? "Nonaktifkan" : "Aktifkan"}</button></td></tr>`).join("")}</table></div>`);
    document.getElementById("fa").onsubmit = async (ev) => {
      ev.preventDefault();
      const fd = new FormData(ev.target);
      const { error } = await sb.from("categories").insert({ name: fd.get("name").trim(), sla_hours: Number(fd.get("sla")) });
      setFlash(error ? "err" : "ok", error ? (error.code === "23505" ? "Nama kategori sudah ada." : errMsg(error)) : "Kategori ditambahkan.");
      viewMaster();
    };
    $app.querySelectorAll("form[data-edit]").forEach((f) => f.onsubmit = async (ev) => {
      ev.preventDefault();
      const fd = new FormData(f);
      const { error } = await sb.from("categories").update({ name: fd.get("name").trim(), sla_hours: Number(fd.get("sla")) }).eq("id", f.dataset.edit);
      setFlash(error ? "err" : "ok", error ? (error.code === "23505" ? "Nama kategori sudah ada." : errMsg(error)) : "Kategori diperbarui. SLA baru berlaku untuk tiket berikutnya.");
      viewMaster();
    });
    $app.querySelectorAll("button[data-toggle]").forEach((b) => b.onclick = async () => {
      const { error } = await sb.from("categories").update({ active: b.dataset.active !== "true" }).eq("id", b.dataset.toggle);
      if (error) setFlash("err", errMsg(error));
      viewMaster();
    });
  }

  async function viewUsers() {
    const { data, error } = await sb.from("profiles").select("*").eq("role", "user").order("name");
    if (error) throw error;
    render(`<h1>Daftar User</h1><div class="card"><form id="f" class="inline">
      <div><label>Nama</label><input name="name" required></div>
      <div><label>Email (untuk login)</label><input type="email" name="email" required></div>
      <div><label>Password awal (min. 8)</label><input type="text" name="password" minlength="8" required></div>
      <button>Daftarkan</button></form></div>
      <div class="scroll"><table><tr><th>Nama</th><th>Email</th><th>Status</th><th></th></tr>
      ${data.map((u) => `<tr><td>${esc(u.name)}</td><td>${esc(u.email)}</td><td>${u.active ? "Aktif" : "Nonaktif"}</td>
        <td><button class="sec" data-toggle="${u.id}" data-active="${u.active}">${u.active ? "Nonaktifkan" : "Aktifkan"}</button></td></tr>`).join("") ||
        '<tr><td colspan="4" class="mut">Belum ada user.</td></tr>'}</table></div>
      <p class="mut">Reset password user: Supabase Dashboard &gt; Authentication &gt; Users &gt; pilih user &gt; Send password recovery, atau minta user memakai menu Ganti Password.</p>`);
    document.getElementById("f").onsubmit = async (ev) => {
      ev.preventDefault();
      const btn = ev.target.querySelector("button"); btn.disabled = true;
      const fd = new FormData(ev.target);
      const email = fd.get("email").trim().toLowerCase(), name = fd.get("name").trim();
      const a = await sb.from("allowed_emails").upsert({ email, name, role: "user" });
      if (a.error) { setFlash("err", errMsg(a.error)); return viewUsers(); }
      const r = await sbReg.auth.signUp({ email, password: fd.get("password"), options: { data: { name } } });
      let ok = !r.error && r.data && r.data.user;
      if (ok) {   // pastikan profil benar-benar terbentuk
        const p = await sb.from("profiles").select("id").eq("email", email).maybeSingle();
        ok = !!(p.data);
      }
      if (!ok) {
        await sb.from("allowed_emails").delete().eq("email", email);
        setFlash("err", r.error ? "Gagal mendaftarkan: " + errMsg(r.error)
          : "Akun belum aktif. Pastikan opsi 'Confirm email' dimatikan di Supabase (Authentication > Sign In / Providers > Email), atau email sudah terdaftar.");
      } else setFlash("ok", `User ${email} didaftarkan.`);
      viewUsers();
    };
    $app.querySelectorAll("button[data-toggle]").forEach((b) => b.onclick = async () => {
      const { error } = await sb.from("profiles").update({ active: b.dataset.active !== "true" }).eq("id", b.dataset.toggle);
      if (error) setFlash("err", errMsg(error));
      viewUsers();
    });
  }

  // ---------- report ----------
  async function fetchReport(d1, d2, st) {
    const rows = [];
    for (let from = 0; from < 20000; from += 1000) {   // API membatasi 1000 baris per permintaan
      let q = sb.from("tickets").select("id,created_at,title,priority,status,sla_hours,categories(name),profiles(name,email)")
        .order("id").range(from, from + 999);
      if (d1) q = q.gte("created_at", new Date(d1 + "T00:00:00").toISOString());
      if (d2) { const e = new Date(d2 + "T00:00:00"); e.setDate(e.getDate() + 1); q = q.lt("created_at", e.toISOString()); }
      if (STATUSES.includes(st)) q = q.eq("status", st);
      const { data, error } = await q;
      if (error) throw error;
      rows.push(...data);
      if (data.length < 1000) break;
    }
    return rows;
  }

  async function viewReport(params) {
    const d1 = params.get("from") || "", d2 = params.get("to") || "", st = params.get("status") || "";
    const rows = await fetchReport(d1, d2, st);
    const sum = Object.fromEntries(STATUSES.map((s) => [s, 0]));
    rows.forEach((r) => { sum[r.status]++; });
    render(`<h1>Report Tiket Masuk</h1><div class="card"><form id="f" class="inline">
      <div><label>Dari tanggal</label><input type="date" name="from" value="${esc(d1)}"></div>
      <div><label>Sampai tanggal</label><input type="date" name="to" value="${esc(d2)}"></div>
      <div><label>Status</label><select name="status"><option value="">Semua</option>${STATUSES.map((s) => `<option ${s === st ? "selected" : ""}>${s}</option>`).join("")}</select></div>
      <button>Tampilkan</button><button type="button" id="csv" style="background:#1a7f4b">Unduh CSV</button></form></div>
      <p><b>Total: ${rows.length} tiket</b> &middot; ${STATUSES.map((s) => `${s}: ${sum[s]}`).join(" · ")}</p>
      <div class="scroll"><table><tr><th>No</th><th>Tanggal</th><th>Pelapor</th><th>Kategori</th><th>Judul</th><th>Prioritas</th><th>Status</th></tr>
      ${rows.map((r) => `<tr><td><a href="#/ticket/${r.id}">#${r.id}</a></td><td>${fmt(r.created_at)}</td><td>${esc(r.profiles && r.profiles.name)}</td>
        <td>${esc(r.categories && r.categories.name)}</td><td>${esc(r.title)}</td><td>${esc(r.priority)}</td><td>${badge(r.status)}</td></tr>`).join("") ||
        '<tr><td colspan="7" class="mut">Tidak ada data pada filter ini.</td></tr>'}</table></div>`);
    document.getElementById("f").onsubmit = (ev) => {
      ev.preventDefault();
      const fd = new FormData(ev.target);
      const p = new URLSearchParams();
      ["from", "to", "status"].forEach((k) => { if (fd.get(k)) p.set(k, fd.get(k)); });
      go("#/report" + (p.toString() ? "?" + p : ""));
    };
    document.getElementById("csv").onclick = () => {
      const cell = (v) => { let s = String(v ?? ""); if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; return '"' + s.replace(/"/g, '""') + '"'; };
      const lines = [["No Tiket", "Tanggal", "Nama", "Email", "Kategori", "Judul", "Prioritas", "Status", "SLA (jam)"].map(cell).join(",")];
      rows.forEach((r) => lines.push([r.id, fmt(r.created_at), r.profiles && r.profiles.name, r.profiles && r.profiles.email,
        r.categories && r.categories.name, r.title, r.priority, r.status, r.sla_hours].map(cell).join(",")));
      const blob = new Blob(["\ufeff" + lines.join("\r\n")], { type: "text/csv;charset=utf-8" });
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob); a.download = "laporan_tiket.csv"; a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    };
  }

  sb.auth.onAuthStateChange((ev) => { if (ev === "SIGNED_OUT") { me = null; } });
  route();
})();
