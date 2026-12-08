(() => {
  "use strict";

  const CATALOG = window.CATALOG || { totals: {}, datasets: [], categories: [] };
  const state = {
    view: "overview",
    category: "Semua",
    sort: "records",
    dense: false,
    dataset: CATALOG.datasets[0] ? CATALOG.datasets[0].id : null,
    file: null,
    previewMeta: null,
    classDataset: CATALOG.datasets[0] ? CATALOG.datasets[0].id : null,
  };

  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

  const nf = new Intl.NumberFormat("id-ID");
  const num = (v) => nf.format(v || 0);
  const bytes = (b) => {
    if (!b) return "0 B";
    const units = ["B", "KB", "MB", "GB"];
    let i = 0;
    let v = b;
    while (v >= 1024 && i < units.length - 1) { v /= 1024; i++; }
    return `${v.toFixed(v >= 100 || i === 0 ? 0 : 1)} ${units[i]}`;
  };
  const pct = (a, b) => (b ? Math.round((a / b) * 100) : 0);
  const shortNum = (v) => {
    if (v >= 1e6) return (v / 1e6).toFixed(1).replace(".0", "") + "M";
    if (v >= 1e3) return (v / 1e3).toFixed(1).replace(".0", "") + "K";
    return String(v || 0);
  };
  const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const ds = (id) => CATALOG.datasets.find((d) => d.id === id);

  function toast(msg) {
    const el = $("#toast");
    el.textContent = msg;
    el.classList.add("show");
    clearTimeout(toast._t);
    toast._t = setTimeout(() => el.classList.remove("show"), 2400);
  }

  // ---------- navigation ----------
  const VIEW_META = {
    overview: ["Dashboard", "Ringkasan seluruh dataset sensor gas"],
    datasets: ["Katalog Dataset", "Semua paket data beserta kategori dan kelasnya"],
    browse: ["Penjelajah Berkas", "Telusuri struktur folder dan pratinjau isi berkas"],
    sensors: ["Sensor & Kanal", "Inventaris sensor MOS/NIR dan jumlah kanal data"],
    classes: ["Kelas & Label", "Sebaran label pada setiap dataset"],
    explorer: ["Studio Data", "Bandingkan kolom antar berkas secara visual"],
    analysis: ["Analisis PCA / LDA / Silhouette", "Hasil analisis fitur e-nose dari Class_test.py"],
    tools: ["Alat & Ekspor", "Ekspor, pemindaian ulang, dan pemeriksaan kualitas"],
    docs: ["Dokumentasi", "Dokumen PDF dan catatan teknis dataset"],
  };

  function setView(view, push) {
    if (!VIEW_META[view]) view = "overview";
    state.view = view;
    if (push !== false && location.hash.slice(1) !== view) {
      history.replaceState(null, "", "#" + view);
    }
    $$(".nav-item").forEach((b) => b.classList.toggle("active", b.dataset.view === view));
    $$(".view").forEach((s) => s.classList.toggle("hidden", s.id !== `view-${view}`));
    const [title, sub] = VIEW_META[view];
    $("#pageTitle").textContent = title;
    $("#pageSub").textContent = sub;
    if (view === "datasets") renderDatasets();
    if (view === "browse") renderBrowse();
    if (view === "sensors") renderSensors();
    if (view === "classes") renderClasses();
    if (view === "explorer") renderStudio();
    if (view === "analysis") renderAnalysis();
    if (view === "tools") renderTools();
    if (view === "docs") renderDocs();
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  $$(".nav-item").forEach((b) => b.addEventListener("click", () => setView(b.dataset.view)));
  $$("[data-view-jump]").forEach((b) => b.addEventListener("click", () => setView(b.dataset.viewJump)));

  // ---------- overview ----------
  function renderSidebar() {
    const t = CATALOG.totals || {};
    $("#storageSize").textContent = bytes(t.bytes);
    const limit = 2 * 1024 * 1024 * 1024;
    $("#storageBar").style.width = Math.min(100, Math.round(((t.bytes || 0) / limit) * 100)) + "%";
    $("#storageMeta").textContent = `${num(t.files)} berkas · ${num(t.datasets)} dataset · ${num(t.records)} baris`;
    $("#rescanHint").textContent = `Terakhir dipindai: ${CATALOG.generatedAt || "-"}`;
  }

  function kpis() {
    const t = CATALOG.totals || {};
    const typeCounts = {};
    CATALOG.datasets.forEach((d) => Object.entries(d.formats || {}).forEach(([ext, c]) => {
      typeCounts[ext] = (typeCounts[ext] || 0) + c;
    }));
    const fmtTop = Object.entries(typeCounts).sort((a, b) => b[1] - a[1]).slice(0, 3)
      .map(([e, c]) => `${e.replace(".", "")}:${c}`).join("  ");
    const ready = CATALOG.datasets.filter((d) => d.status === "siap").length;
    return [
      { label: "Total Dataset", value: num(t.datasets), foot: `${num(t.categories)} kategori`, pill: ["up", "siap pakai"] },
      { label: "Total Berkas", value: num(t.files), foot: fmtTop, pill: ["flat", "format"] },
      { label: "Rekaman Data", value: shortNum(t.records), foot: `${num(t.records)} baris terbaca`, pill: ["up", "siap"] },
      { label: "Kelas / Label", value: num(t.classes), foot: `dari ${ready} dataset bertanda`, pill: ["flat", "label"] },
      { label: "Ukuran Data", value: bytes(t.bytes), foot: `${num(t.docs)} dokumen PDF`, pill: ["down", "disk"] },
    ];
  }

  function renderOverview() {
    renderSidebar();
    const row = $("#kpiRow");
    row.innerHTML = kpis().map((k) => `
      <div class="kpi">
        <div class="label"><span>${esc(k.label)}</span><span class="pill ${k.pill[0]}">${esc(k.pill[1])}</span></div>
        <div class="value">${k.value}</div>
        <div class="foot">${esc(k.foot)}</div>
      </div>`).join("");

    $("#chartMetric").onchange = renderCategoryBars;
    renderCategoryBars();
    renderStatusDonut();
    renderOverviewTable();
  }

  function renderCategoryBars() {
    const metric = $("#chartMetric").value;
    const groups = {};
    CATALOG.datasets.forEach((d) => {
      const key = d.category;
      groups[key] = groups[key] || { records: 0, files: 0, size: 0, n: 0 };
      groups[key].records += d.records;
      groups[key].files += d.files;
      groups[key].size += d.bytes;
      groups[key].n += 1;
    });
    const rows = Object.entries(groups).map(([k, v]) => ({ name: k, value: v[metric], detail: v }))
      .sort((a, b) => b.value - a.value);
    const max = Math.max(1, ...rows.map((r) => r.value));
    $("#categoryBars").innerHTML = rows.map((r) => `
      <div class="bar-row">
        <div class="n" title="${esc(r.name)}">${esc(r.name)}</div>
        <div class="track"><div class="fill" style="width:${Math.max(3, (r.value / max) * 100)}%"></div></div>
        <div class="v">${metric === "size" ? bytes(r.value) : num(r.value)}</div>
      </div>`).join("");
  }

  function renderStatusDonut() {
    const counts = {};
    CATALOG.datasets.forEach((d) => { counts[d.status] = (counts[d.status] || 0) + 1; });
    const colors = { siap: "#31c48d", biner: "#f0a92c", metadata: "#4f9cf9" };
    const labels = { siap: "Siap dipakai", biner: "Biner (HDF5)", metadata: "Metadata / dokumen" };
    const total = CATALOG.datasets.length || 1;
    let acc = 0;
    const stops = Object.entries(counts).map(([k, v]) => {
      const start = (acc / total) * 360;
      acc += v;
      const end = (acc / total) * 360;
      return `${colors[k] || "#9ca3af"} ${start}deg ${end}deg`;
    });
    $("#statusDonut").style.background = `conic-gradient(${stops.join(",")})`;
    $("#statusDonut").innerHTML = `<div class="center"><div><strong>${CATALOG.datasets.length}</strong><span>dataset</span></div></div>`;
    $("#statusLegend").innerHTML = Object.entries(counts).map(([k, v]) => `
      <div><b style="background:${colors[k] || "#9ca3af"}"></b>${esc(labels[k] || k)}<strong>${v}</strong></div>`).join("");
  }

  function renderOverviewTable() {
    const maxRecords = Math.max(...CATALOG.datasets.map((d) => d.records), 1);
    $("#overviewTable").innerHTML = `
      <thead><tr>
        <th>Dataset</th><th>Kategori</th><th class="num">Berkas</th><th class="num">Rekaman</th>
        <th class="num">Kanal</th><th class="num">Kelas</th><th>Status</th><th>Kolom Data</th>
      </tr></thead>
      <tbody>${CATALOG.datasets.map((d) => `
        <tr data-ds="${d.id}">
          <td><strong>${esc(d.short)}</strong><div class="muted" style="font-size:11px">${esc(d.subject)}</div></td>
          <td><span class="badge cat">${esc(d.category)}</span></td>
          <td class="num">${num(d.files)}</td>
          <td class="num">${num(d.records)}</td>
          <td class="num">${d.sensors.length ? num(d.sensors.length) : "-"}</td>
          <td class="num">${d.classes.length ? num(d.classes.length) : "-"}</td>
          <td><span class="badge ${d.status}">${d.status === "siap" ? "Siap" : d.status === "biner" ? "Biner" : "Metadata"}</span></td>
          <td><div class="bar-row" style="grid-template-columns:1fr;gap:0"><div class="track" style="height:8px"><div class="fill" style="width:${Math.max(2, (d.records / maxRecords) * 100)}%;background:${d.status === "siap" ? "linear-gradient(90deg,#b9b8f7,#6f6ee8)" : "#e3e6ee"}"></div></div></div></td>
        </tr>`).join("")}</tbody>`;
    $$("#overviewTable tbody tr").forEach((tr) => tr.addEventListener("click", () => openDataset(tr.dataset.ds)));
  }

  // ---------- datasets ----------
  function renderDatasets() {
    const cats = ["Semua", ...CATALOG.categories];
    $("#categoryChips").innerHTML = cats.map((c) => {
      const count = c === "Semua" ? CATALOG.datasets.length : CATALOG.datasets.filter((d) => d.category === c).length;
      return `<button class="chip ${state.category === c ? "active" : ""}" data-cat="${esc(c)}">${esc(c)} <span style="opacity:.6">${count}</span></button>`;
    }).join("");
    $$("#categoryChips .chip").forEach((b) => b.addEventListener("click", () => { state.category = b.dataset.cat; renderDatasets(); }));

    $("#sortDatasets").value = state.sort;
    $("#sortDatasets").onchange = (e) => { state.sort = e.target.value; renderDatasets(); };
    $("#toggleDensity").onclick = () => {
      state.dense = !state.dense;
      $("#toggleDensity").textContent = state.dense ? "Tampilan Normal" : "Tampilan Padat";
      renderDatasets();
    };

    let list = CATALOG.datasets.filter((d) => state.category === "Semua" || d.category === state.category);
    const key = state.sort;
    list = list.slice().sort((a, b) => {
      if (key === "name") return a.short.localeCompare(b.short);
      if (key === "size") return b.bytes - a.bytes;
      if (key === "classes") return b.classes.length - a.classes.length;
      if (key === "files") return b.files - a.files;
      return b.records - a.records;
    });

    $("#datasetGrid").classList.toggle("dense", state.dense);
    $("#datasetGrid").innerHTML = list.map((d) => `
      <article class="ds-card" data-ds="${d.id}">
        <div class="ds-top">
          <div>
            <div class="ds-title">${esc(d.short)}</div>
            <div class="ds-subject">${esc(d.subject)}</div>
          </div>
          <span class="badge ${d.status}">${d.status === "siap" ? "Siap" : d.status === "biner" ? "Biner" : "Metadata"}</span>
        </div>
        <div class="ds-metrics">
          <div class="ds-metric"><span>Berkas</span><strong>${num(d.files)}</strong></div>
          <div class="ds-metric"><span>Rekaman</span><strong>${shortNum(d.records)}</strong></div>
          <div class="ds-metric"><span>Kelas</span><strong>${d.classes.length || "-"}</strong></div>
        </div>
        <div class="ds-tags">${Object.keys(d.formats).slice(0, 5).map((f) => `<span class="tag">${esc(f || "bin")}</span>`).join("")}</div>
        <div class="ds-meta">
          <span class="badge cat">${esc(d.category)}</span>
          <span>${bytes(d.bytes)} · ${d.columns ? d.columns + " kolom" : "tanpa tabel"}</span>
        </div>
      </article>`).join("");
    $$("#datasetGrid .ds-card").forEach((c) => c.addEventListener("click", () => openDataset(c.dataset.ds)));
  }

  function openDataset(id) {
    const d = ds(id);
    if (!d) return;
    $("#modalTitle").textContent = d.short;
    $("#modalSub").textContent = d.subject;
    const cls = d.classes.map((c) => `<span class="tag">${esc(c.name)}${c.group ? ` · ${esc(c.group)}` : ""}</span>`).join("");
    $("#modalBody").innerHTML = `
      <p class="desc">${esc(d.desc)}</p>
      <div class="kv">
        <div><span>Kategori</span><strong>${esc(d.category)}</strong></div>
        <div><span>Berkas</span><strong>${num(d.files)}</strong></div>
        <div><span>Berkas data</span><strong>${num(d.dataFiles)}</strong></div>
        <div><span>Rekaman</span><strong>${num(d.records)}</strong></div>
        <div><span>Kolom</span><strong>${d.columns ? num(d.columns) : "-"}</strong></div>
        <div><span>Ukuran</span><strong>${bytes(d.bytes)}</strong></div>
        <div><span>Satuan</span><strong>${esc(d.unit)}</strong></div>
        <div><span>Status</span><strong>${esc(d.status)}</strong></div>
      </div>
      ${d.sensors.length ? `<h3>Sensor &amp; Kanal (${d.sensors.length})</h3><div class="mini-tags">${d.sensors.slice(0, 60).map((s) => `<span class="tag">${esc(s)}</span>`).join("")}${d.sensors.length > 60 ? `<span class="tag">+${d.sensors.length - 60}</span>` : ""}</div>` : ""}
      ${d.classes.length ? `<h3>Kelas / Label (${d.classes.length})</h3><div class="mini-tags">${cls}</div>` : ""}
      ${d.notes.length ? `<h3>Catatan</h3><ul class="notes">${d.notes.map((n) => `<li>${esc(n)}</li>`).join("")}</ul>` : ""}
      <h3>Berkas Utama</h3>
      <div class="table-scroll"><table class="table"><thead><tr><th>Berkas</th><th>Format</th><th class="num">Ukuran</th></tr></thead><tbody>
      ${d.fileList.filter((f) => f.ext !== ".csv" || d.fileList.filter((x) => x.ext === ".csv").length <= 8)
        .slice(0, 25).map((f) => `<tr><td class="mono">${esc(f.rel)}</td><td>${esc(f.ext)}</td><td class="num">${bytes(f.size)}</td></tr>`).join("")}
      ${d.fileList.some((f) => f.ext === ".csv") && d.fileList.filter((x) => x.ext === ".csv").length > 8
        ? `<tr><td class="muted">… ${d.fileList.filter((x) => x.ext === ".csv").length} berkas CSV lainnya</td><td>${esc(".csv")}</td><td class="num">-</td></tr>` : ""}
      </tbody></table></div>
      <div style="display:flex;gap:8px;margin-top:16px;flex-wrap:wrap">
        <button class="btn small" data-open-browse="${d.id}">Telusuri Berkas</button>
        <button class="btn ghost small" data-open-reveal="${d.id}">Buka Folder</button>
      </div>`;
    $("#modal").classList.remove("hidden");
    $("[data-open-browse]", $("#modalBody")).onclick = () => { closeModal(); state.dataset = d.id; setView("browse"); };
    $("[data-open-reveal]", $("#modalBody")).onclick = () => reveal(d.directory);
  }

  function closeModal() { $("#modal").classList.add("hidden"); }
  $("#modalClose").onclick = closeModal;
  $("#modal").addEventListener("click", (e) => { if (e.target.id === "modal") closeModal(); });

  // ---------- file browser ----------
  function buildTree(files) {
    const root = { name: "", dirs: {}, files: [] };
    files.forEach((f) => {
      const parts = f.rel.split("/");
      let node = root;
      parts.slice(0, -1).forEach((p) => {
        node.dirs[p] = node.dirs[p] || { name: p, dirs: {}, files: [] };
        node = node.dirs[p];
      });
      node.files.push({ ...f, name: parts[parts.length - 1] });
    });
    return root;
  }

  function treeHtml(node, depth) {
    const dirs = Object.values(node.dirs).sort((a, b) => a.name.localeCompare(b.name));
    const files = node.files.slice().sort((a, b) => a.name.localeCompare(b.name));
    let html = "";
    dirs.forEach((dir) => {
      const count = countFiles(dir);
      html += `<div class="tnode">
        <div class="trow" data-dir="1" data-depth="${depth}">
          <span class="tw">▸</span><span class="tf">📁</span>
          <span>${esc(dir.name)}</span><span class="tsz">${count}</span>
        </div>
        <div class="tkids hidden">${treeHtml(dir, depth + 1)}</div>
      </div>`;
    });
    files.forEach((f) => {
      html += `<div class="tnode">
        <div class="trow" data-path="${esc(f.path)}" data-ext="${esc(f.ext)}">
          <span class="tw"></span><span class="tf">${fileIcon(f.ext)}</span>
          <span>${esc(f.name)}</span><span class="tsz">${bytes(f.size)}</span>
        </div>
      </div>`;
    });
    return html;
  }

  function countFiles(node) {
    let n = node.files.length;
    Object.values(node.dirs).forEach((d) => { n += countFiles(d); });
    return n;
  }

  function fileIcon(ext) {
    const map = { ".pdf": "📄", ".csv": "📊", ".txt": "📝", ".xlsx": "📈", ".zip": "🗜", ".h5": "🧮", ".py": "🐍" };
    return map[ext] || "📃";
  }

  function renderBrowse() {
    const opts = CATALOG.datasets.map((d) => `<option value="${d.id}">${esc(d.short)}</option>`).join("");
    $("#fileTree").innerHTML = `<select class="select tree-sel" id="treeDataset">${opts}</select><div id="treeBody"></div>`;
    const sel = $("#treeDataset");
    sel.value = state.dataset || CATALOG.datasets[0].id;
    sel.onchange = () => { state.dataset = sel.value; drawTree(); state.file = null; resetPreview(); };
    drawTree();
  }

  function drawTree() {
    const d = ds(state.dataset);
    if (!d) return;
    $("#treeRootLabel").textContent = d.directory;
    const root = buildTree(d.fileList);
    const body = $("#treeBody");
    body.innerHTML = treeHtml(root, 0);
    $$(".trow[data-dir]", body).forEach((row) => {
      row.onclick = () => {
        const kids = row.nextElementSibling;
        kids.classList.toggle("hidden");
        $(".tw", row).textContent = kids.classList.contains("hidden") ? "▸" : "▾";
      };
    });
    $$(".trow[data-path]", body).forEach((row) => {
      row.onclick = () => {
        $$(".trow.sel", body).forEach((r) => r.classList.remove("sel"));
        row.classList.add("sel");
        preview(row.dataset.path, d);
      };
    });
  }

  $("#btnExpandAll").onclick = () => {
    const anyHidden = $$("#treeBody .tkids.hidden").length > 0;
    $$("#treeBody .tkids").forEach((k) => k.classList.toggle("hidden", !anyHidden));
    $$("#treeBody .trow[data-dir] .tw").forEach((w) => { w.textContent = anyHidden ? "▾" : "▸"; });
    $("#btnExpandAll").textContent = anyHidden ? "Tutup Semua" : "Buka Semua";
  };

  function resetPreview() {
    $("#previewTitle").textContent = "Pratinjau Berkas";
    $("#previewSub").textContent = "Pilih berkas di pohon sebelah kiri";
    $("#previewBody").innerHTML = `<div class="empty">Belum ada berkas dipilih.</div>`;
    $("#btnDownload").disabled = true;
    $("#btnProfile").disabled = true;
    state.file = null;
  }

  async function preview(path, dataset) {
    state.file = { path, dataset };
    const name = path.split("/").pop();
    $("#previewTitle").textContent = name;
    $("#previewSub").textContent = path;
    $("#previewBody").innerHTML = `<div class="empty">Memuat pratinjau…</div>`;
    $("#btnDownload").disabled = false;
    $("#btnProfile").disabled = true;
    $("#btnDownload").onclick = () => {
      window.location.href = `/api/file?path=${encodeURIComponent(path)}`;
    };

    try {
      const res = await fetch(`/api/preview?path=${encodeURIComponent(path)}&rows=80`);
      if (!res.ok) throw new Error((await res.json()).error || res.statusText);
      const data = await res.json();
      state.previewMeta = data;
      if (data.kind === "pdf") {
        $("#previewBody").innerHTML = `<div class="preview-note">Dokumen PDF. Gunakan tombol Unduh atau buka langsung dari folder data.</div>`;
        return;
      }
      if (!data.columns.length) {
        $("#previewBody").innerHTML = `<div class="preview-note">Berkas biner (${esc(data.kind || "h5")}) tidak dapat dipratinjau sebagai tabel. Gunakan skrip Python (h5py) atau unduh berkasnya.</div>`;
        return;
      }
      $("#btnProfile").disabled = false;
      const cols = data.columns;
      const numericSet = new Set(data.numericColumns);
      const head = cols.map((c) => `<th>${esc(c)}</th>`).join("");
      const body = data.rows.map((r) => `<tr>${r.map((v, i) => `<td class="${numericSet.has(i) ? "num mono" : ""}">${esc(v)}</td>`).join("")}</tr>`).join("");
      $("#previewBody").innerHTML = `
        ${data.truncated ? `<div class="preview-note">Menampilkan ${cols.length} dari ${num(data.totalColumns)} kolom.</div>` : ""}
        <div class="table-scroll"><table class="table preview-table">
          <thead><tr>${head}</tr></thead><tbody>${body}</tbody>
        </table></div>
        <div class="rowcount">${num(data.rowCount)} baris ditampilkan · ukuran ${bytes(data.size)}</div>`;
    } catch (err) {
      $("#previewBody").innerHTML = `<div class="preview-note">Pratinjau butuh server dashboard aktif. Jalankan <b>python dashboard/server.py</b> lalu buka http://127.0.0.1:8765. (${esc(err.message)})</div>`;
    }
  }

  $("#btnProfile").onclick = async () => {
    if (!state.file) return;
    $("#previewBody").innerHTML = `<div class="empty">Menghitung profil kolom…</div>`;
    try {
      const res = await fetch(`/api/profile?path=${encodeURIComponent(state.file.path)}`);
      if (!res.ok) throw new Error((await res.json()).error || res.statusText);
      const data = await res.json();
      const rows = data.columns.map((c) => `
        <tr>
          <td class="mono">${esc(c.column)}</td>
          <td class="num">${num(c.numeric)}</td>
          <td class="num">${num(c.blank)}</td>
          <td class="num">${c.min !== undefined ? c.min.toFixed(4) : "-"}</td>
          <td class="num">${c.max !== undefined ? c.max.toFixed(4) : "-"}</td>
          <td class="num">${c.mean !== undefined ? c.mean.toFixed(4) : "-"}</td>
          <td class="num">${c.std !== undefined ? c.std.toFixed(4) : "-"}</td>
        </tr>`).join("");
      $("#previewBody").innerHTML = `
        <div class="table-scroll"><table class="table preview-table">
          <thead><tr><th>Kolom</th><th class="num">Nilai</th><th class="num">Kosong</th><th class="num">Min</th><th class="num">Maks</th><th class="num">Rata-rata</th><th class="num">Std. Dev</th></tr></thead>
          <tbody>${rows}</tbody></table></div>
        <div class="rowcount">${num(data.rowCount)} baris diprofilkan</div>`;
    } catch (err) {
      $("#previewBody").innerHTML = `<div class="preview-note">Gagal memprofilkan: ${esc(err.message)}</div>`;
    }
  };

  // ---------- sensors ----------
  function sensorType(name) {
    if (/^MQ/.test(name)) return "MOS · MQ series";
    if (/^TGS/.test(name)) return "MOS · Figaro TGS";
    if (/^AS\d/.test(name)) return "Spektral NIR";
    if (/^CH\d/.test(name)) return "Kanal generik";
    return "Kanal sensor";
  }

  function renderSensors() {
    const generic = {};
    const named = {};
    CATALOG.datasets.forEach((d) => {
      const gen = d.sensors.filter((s) => /^CH\d+$/.test(s));
      if (gen.length) {
        generic[d.short] = generic[d.short] || { count: 0, datasets: [] };
        generic[d.short].count = Math.max(generic[d.short].count, gen.length);
        generic[d.short].datasets.push(d.short);
      }
      d.sensors.filter((s) => !/^CH\d+$/.test(s)).forEach((s) => {
        named[s] = named[s] || [];
        if (!named[s].includes(d.short)) named[s].push(d.short);
      });
    });

    const cards = Object.entries(named).sort((a, b) => a[0].localeCompare(b[0], undefined, { numeric: true })).map(([s, uses]) => `
      <div class="sensor">
        <div class="sname">${esc(s)}</div>
        <div class="stype">${esc(sensorType(s))}</div>
        <div class="suse">${uses.map((u) => `<div>▸ <b>${esc(u)}</b></div>`).join("")}</div>
      </div>`);

    const genericCards = Object.entries(generic).map(([name, info]) => `
      <div class="sensor">
        <div class="sname">CH1 – CH${info.count}</div>
        <div class="stype">kanal generik · ${info.count} kanal</div>
        <div class="suse"><div>▸ <b>${esc(name)}</b></div><div class="muted" style="font-size:11px">Nama kanal tidak tertulis di berkas, dipetakan berurutan.</div></div>
      </div>`);

    const all = cards.concat(genericCards);
    $("#sensorGrid").innerHTML = all.length ? all.join("") : `<div class="empty">Tidak ada nama sensor eksplisit pada data.</div>`;

    const chans = CATALOG.datasets.filter((d) => d.columns).slice()
      .sort((a, b) => b.columns - a.columns);
    const max = Math.max(...chans.map((d) => d.columns), 1);
    $("#channelList").innerHTML = chans.map((d) => `
      <div class="ch-row">
        <div class="n" title="${esc(d.short)}">${esc(d.short)}</div>
        <div class="track"><div class="fill" style="width:${Math.max(1, (d.columns / max) * 100)}%"></div></div>
        <div class="v">${num(d.columns)}</div>
      </div>`).join("");
  }

  // ---------- classes ----------
  function renderClasses() {
    const opts = CATALOG.datasets.filter((d) => d.classes.length)
      .map((d) => `<option value="${d.id}">${esc(d.short)} (${d.classes.length})</option>`).join("");
    const sel = $("#classDataset");
    sel.innerHTML = opts;
    if (!state.classDataset || !CATALOG.datasets.find((d) => d.id === state.classDataset && d.classes.length)) {
      state.classDataset = sel.options.length ? sel.value : null;
    }
    if (state.classDataset) sel.value = state.classDataset;
    sel.onchange = () => { state.classDataset = sel.value; paintClasses(); };
    paintClasses();
  }

  function paintClasses() {
    const d = ds(state.classDataset);
    if (!d) {
      $("#classBars").innerHTML = `<div class="empty">Tidak ada dataset berlabel.</div>`;
      $("#classList").innerHTML = "";
      return;
    }
    const total = d.classes.reduce((s, c) => s + c.count, 0) || 1;
    const max = Math.max(...d.classes.map((c) => c.count), 1);
    $("#classChartSub").textContent = `${d.short} · ${d.classes.length} label`;
    $("#classBars").innerHTML = d.classes.map((c) => `
      <div class="cb-row">
        <div class="n" title="${esc(c.name)}">${esc(c.name)}</div>
        <div class="track"><div class="fill" style="width:${Math.max(2, (c.count / max) * 100)}%"></div></div>
        <div class="v">${num(c.count)}</div>
      </div>`).join("");
    $("#classList").innerHTML = d.classes.map((c) => `
      <div class="cl-row"><span>${esc(c.name)}${c.code ? ` <em class="mono" style="opacity:.55">${esc(c.code)}</em>` : ""}${c.group ? ` <em style="opacity:.65">· ${esc(c.group)}</em>` : ""}</span><b>${num(c.count)} <em style="font-weight:400;color:var(--ink-faint)">(${pct(c.count, total)}%)</em></b></div>`).join("");
  }

  // ---------- studio ----------
  function fillStudioFiles() {
    const d = ds($("#studioDataset").value);
    const files = d.fileList.filter((f) => [".csv", ".txt", ".tsv", ".xlsx"].includes(f.ext));
    $("#studioFile").innerHTML = files.map((f) => `<option value="${esc(f.path)}">${esc(f.rel)}</option>`).join("")
      || `<option value="">(tidak ada berkas tabel)</option>`;
  }

  function renderStudio() {
    $("#studioDataset").innerHTML = CATALOG.datasets.map((d) => `<option value="${d.id}">${esc(d.short)}</option>`).join("");
    $("#studioDataset").value = state.dataset || CATALOG.datasets[0].id;
    $("#studioDataset").onchange = () => { fillStudioFiles(); loadStudioColumns(); };
    $("#studioFile").onchange = loadStudioColumns;
    $("#btnPlot").onclick = plotStudio;
    fillStudioFiles();
    loadStudioColumns();
  }

  async function loadStudioColumns() {
    const path = $("#studioFile").value;
    $("#studioColumn").innerHTML = "";
    if (!path) return;
    $("#studioColumn").innerHTML = `<option>Memuat…</option>`;
    try {
      const res = await fetch(`/api/preview?path=${encodeURIComponent(path)}&rows=20`);
      const data = await res.json();
      if (data.error) throw new Error(data.error);
      const nums = data.numericColumns;
      $("#studioColumn").innerHTML = data.columns.map((c, i) =>
        `<option value="${i}" ${nums.slice(0, 4).includes(i) ? "selected" : ""}>${esc(c)}</option>`).join("");
    } catch (err) {
      $("#studioColumn").innerHTML = `<option value="">Server tidak aktif</option>`;
    }
  }

  async function plotStudio() {
    const path = $("#studioFile").value;
    const picked = Array.from($("#studioColumn").selectedOptions).map((o) => Number(o.value));
    const points = Number($("#studioPoints").value);
    if (!path || !picked.length) { toast("Pilih berkas dan minimal satu kolom."); return; }
    $("#studioChart").innerHTML = `<div class="empty">Memuat seri data…</div>`;
    try {
      const series = [];
      for (const col of picked) {
        const res = await fetch(`/api/series?path=${encodeURIComponent(path)}&column=${col}&points=${points}`);
        const data = await res.json();
        if (data.error) throw new Error(data.error);
        series.push(data);
      }
      renderSeriesChart(series, path.split("/").pop());
      renderStudioStats(series);
    } catch (err) {
      $("#studioChart").innerHTML = `<div class="preview-note">Gagal memuat grafik: ${esc(err.message)}</div>`;
    }
  }

  function renderSeriesChart(series, title) {
    const W = 1000, H = 320, P = { l: 52, r: 16, t: 18, b: 34 };
    const colors = ["#6f6ee8", "#31c48d", "#f0a92c", "#ef6461", "#4f9cf9", "#a06cf0", "#12a4a4", "#c65c9b"];
    const all = series.flatMap((s) => s.y);
    const ys = all.length ? [Math.min(...all), Math.max(...all)] : [0, 1];
    let [y0, y1] = ys;
    if (y0 === y1) { y0 -= 1; y1 += 1; }
    const xMax = Math.max(...series.map((s) => s.x.length - 1), 1);
    const px = (i) => P.l + (i / xMax) * (W - P.l - P.r);
    const py = (v) => H - P.b - ((v - y0) / (y1 - y0)) * (H - P.t - P.b);

    let grid = "";
    for (let g = 0; g <= 4; g++) {
      const val = y0 + ((y1 - y0) * g) / 4;
      const y = py(val);
      grid += `<line x1="${P.l}" y1="${y}" x2="${W - P.r}" y2="${y}" stroke="#eef0f6" stroke-width="1"/>`;
      grid += `<text x="${P.l - 8}" y="${y + 4}" text-anchor="end" font-size="9" fill="#9ca3af">${val.toFixed(2)}</text>`;
    }

    const paths = series.map((s, si) => {
      const n = s.x.length;
      const d = s.y.map((v, i) => `${i === 0 ? "M" : "L"}${px(i).toFixed(1)},${py(v).toFixed(1)}`).join(" ");
      const c = colors[si % colors.length];
      return `
        <path d="${d}" fill="none" stroke="${c}" stroke-width="1.9" stroke-linejoin="round" stroke-linecap="round" opacity=".92"/>
        <g transform="translate(${P.l + 6},${P.t + 16 + si * 15})">
          <rect width="9" height="9" rx="2" fill="${c}"/>
          <text x="14" y="8" font-size="10" fill="#4b5563">${esc(s.column)} (n=${num(s.totalRows)})</text>
        </g>`;
    }).join("");

    $("#studioChart").innerHTML = `
      <svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none">
        ${grid}
        <line x1="${P.l}" y1="${H - P.b}" x2="${W - P.r}" y2="${H - P.b}" stroke="#e3e6ee"/>
        ${paths}
        <text x="${W - P.r}" y="${H - 8}" text-anchor="end" font-size="9" fill="#9ca3af">${esc(title)}</text>
      </svg>`;
  }

  function renderStudioStats(series) {
    const stats = series.map((s) => {
      const n = s.y.length;
      const mean = s.y.reduce((a, b) => a + b, 0) / n;
      const sd = Math.sqrt(s.y.reduce((a, b) => a + (b - mean) ** 2, 0) / n);
      return { column: s.column, n, min: Math.min(...s.y), max: Math.max(...s.y), mean, sd, total: s.totalRows };
    });
    $("#studioStats").innerHTML = `
      <thead><tr><th>Kolom</th><th class="num">Sampel</th><th class="num">Baris total</th><th class="num">Min</th><th class="num">Maks</th><th class="num">Rata-rata</th><th class="num">Std. Dev</th></tr></thead>
      <tbody>${stats.map((s) => `<tr>
        <td>${esc(s.column)}</td><td class="num">${num(s.n)}</td><td class="num">${num(s.total)}</td>
        <td class="num mono">${s.min.toFixed(4)}</td><td class="num mono">${s.max.toFixed(4)}</td>
        <td class="num mono">${s.mean.toFixed(4)}</td><td class="num mono">${s.sd.toFixed(4)}</td>
      </tr>`).join("")}</tbody>`;
  }

  // ---------- analysis (PCA / LDA / Silhouette) ----------
  const AN = window.ANALYSIS || null;
  const AN_COLORS = ["#e5484d", "#3e63dd", "#30a46c", "#8b8d98", "#f5b400", "#1f2937", "#ff7a59",
    "#8e4ec6", "#f76b15", "#7ccf35", "#0d9488", "#d6409f", "#a0522d", "#ff8fab", "#00a2c7", "#6e56cf"];
  const anState = { id: null, hidden: new Set() };
  const anColor = (label) => AN_COLORS[(label - 1 + AN_COLORS.length) % AN_COLORS.length];
  const fmt = (v, d = 3) => (v == null || isNaN(v) ? "-" : Number(v).toFixed(d));

  function anCurrent() {
    return AN && AN.datasets.find((d) => d.id === anState.id);
  }

  function niceTicks(lo, hi, n = 5) {
    const span = hi - lo || 1;
    const step0 = span / n;
    const mag = Math.pow(10, Math.floor(Math.log10(step0)));
    const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= step0) || step0;
    const out = [];
    for (let v = Math.ceil(lo / step) * step; v <= hi + 1e-9; v += step) out.push(+v.toFixed(10));
    return out;
  }

  function renderAnalysis() {
    const has = AN && AN.datasets && AN.datasets.length;
    $("#anEmpty").classList.toggle("hidden", !!has);
    $("#anBody").classList.toggle("hidden", !has);
    if (!has) { $("#anSource").textContent = ""; return; }
    if (!anState.id) anState.id = AN.datasets[0].id;

    const sel = $("#anDataset");
    sel.innerHTML = AN.datasets.map((d) => `<option value="${d.id}">${esc(d.title)}</option>`).join("");
    sel.value = anState.id;
    sel.onchange = () => { anState.id = sel.value; anState.hidden.clear(); drawAnalysis(); };

    const silSel = $("#anSilMode");
    const d0 = anCurrent();
    silSel.innerHTML = Object.entries(d0.silhouette).map(([k, v]) => `<option value="${k}">${esc(v.title)}</option>`).join("");
    if (!silSel.dataset.init) { silSel.value = "true_pca"; silSel.dataset.init = "1"; }
    silSel.onchange = () => { drawSilBars(); drawSilPlot(); };
    $("#anScatterMode").onchange = drawScatter;
    $("#anVarMode").onchange = drawVariance;
    $$(".an-dl").forEach((b) => { b.onclick = () => downloadChartPng(b.dataset.dl, b.dataset.name); });
    $("#btnCopySummary").onclick = copySummary;

    $("#anSource").innerHTML = `<b>Sumber:</b> ${esc(AN.source)}<br><span class="muted">${esc(AN.method)} · dihitung ${esc(AN.generatedAt)}</span>`;
    drawAnalysis();
  }

  function drawAnalysis() {
    const d = anCurrent();
    if (!d) return;
    const sil = d.silhouette;
    const hasCv = d.lda.cv_mean != null;
    const cvStr = hasCv ? `${(d.lda.cv_mean * 100).toFixed(1)}%` : (d.lda.accuracy * 100).toFixed(1) + "%";
    const cvFoot = hasCv
      ? `± ${(d.lda.cv_std * 100).toFixed(1)}% · uji 75/25: ${(d.lda.accuracy * 100).toFixed(1)}%`
      : `F1 makro ${fmt(d.lda.f1_macro)} · uji ${d.lda.test_size} sampel`;
    const k = [
      { label: "Sampel", value: num(d.samples), foot: "berkas pengukuran", pill: ["flat", "data"] },
      { label: "Fitur", value: num(d.features), foot: "43 sensor x 5 fitur", pill: ["flat", "Z-score"] },
      { label: "Kelas Zat", value: num(d.classes.length), foot: "senyawa kimia", pill: ["flat", "label"] },
      { label: hasCv ? "Akurasi LDA (5-Fold CV)" : "Akurasi LDA", value: cvStr, foot: cvFoot, pill: [(hasCv ? d.lda.cv_mean : d.lda.accuracy) >= 0.9 ? "up" : "down", "klasifikasi"] },
      { label: "Silhouette PCA 2D", value: fmt(sil.true_pca.score), foot: `semua fitur ${fmt(sil.true_full.score)} · LDA ${fmt(sil.true_lda.score)}`, pill: [sil.true_pca.score >= 0.25 ? "up" : "down", "klaster"] },
    ];
    $("#anKpis").innerHTML = k.map((x) => `
      <div class="kpi">
        <div class="label"><span>${esc(x.label)}</span><span class="pill ${x.pill[0]}">${esc(x.pill[1])}</span></div>
        <div class="value">${x.value}</div>
        <div class="foot">${esc(x.foot)}</div>
      </div>`).join("");
    drawSummary();
    drawScatter();
    drawVariance();
    drawSilBars();
    drawSilPlot();
    drawConfusion();
    drawReport();
  }

  function drawSummary() {
    const d = anCurrent();
    const names = Object.fromEntries(d.classes.map((c) => [c.label, c.name]));
    const pv = d.pca.variance;
    const pca2 = (pv[0] || 0) + (pv[1] || 0);
    const pca3 = pca2 + (pv[2] || 0);
    const silFull = d.silhouette.true_full;
    const silPca = d.silhouette.true_pca;
    const silLda = d.silhouette.true_lda;
    const bySil = silPca.clusters.slice().sort((a, b) => b.mean - a.mean);
    const bestSil = bySil[0];
    const worstSil = bySil[bySil.length - 1];

    const cm = d.lda.confusion;
    const cls = d.classes;
    const errs = [];
    cm.forEach((row, i) => row.forEach((v, j) => {
      if (i !== j && v > 0) errs.push({ from: cls[i].name, to: cls[j].name, count: v });
    }));
    errs.sort((a, b) => b.count - a.count);
    const errTxt = errs.length
      ? `Pasangan kelas yang paling sering tertukar pada uji 25%: ${errs.slice(0, 2).map((e) => `${e.from} → ${e.to} (${e.count}x)`).join(", ")}.`
      : "Pada uji 25%, seluruh sampel uji terklasifikasi tepat tanpa kesalahan.";

    const cvTxt = d.lda.cv_mean != null
      ? `Validasi silang 5-fold (StratifiedKFold) menghasilkan akurasi rata-rata <b>${(d.lda.cv_mean * 100).toFixed(1)}% ± ${(d.lda.cv_std * 100).toFixed(1)}%</b> (split tunggal 75/25: ${(d.lda.accuracy * 100).toFixed(1)}%, F1 makro ${fmt(d.lda.f1_macro)}).`
      : `Uji split 75/25 menghasilkan akurasi <b>${(d.lda.accuracy * 100).toFixed(1)}%</b> (F1 makro ${fmt(d.lda.f1_macro)}).`;

    const bullets = [
      `<b>Dimensi & PCA:</b> Dari ${d.samples} berkas pengukuran (${d.classes.length} senyawa, ${d.features} fitur Z-score), 2 komponen utama pertama (PC1–PC2) menangkap <b>${pca2.toFixed(1)}%</b> variansi total, dan 3 komponen pertama menangkap <b>${pca3.toFixed(1)}%</b>.`,
      `<b>Klasifikasi LDA:</b> ${cvTxt} ${errTxt}`,
      `<b>Koefisien Silhouette:</b> Rata-rata silhouette label asli pada ruang penuh adalah <b>${fmt(silFull.score)}</b>, meningkat pada ruang PCA 2D menjadi <b>${fmt(silPca.score)}</b> dan pada ruang LDA 2D menjadi <b>${fmt(silLda.score)}</b>. Pada PCA 2D, pemisahan terbaik ada pada kelas <b>${esc(names[bestSil.label])}</b> (${fmt(bestSil.mean)}) dan terendah pada <b>${esc(names[worstSil.label])}</b> (${fmt(worstSil.mean)}).`,
    ];
    $("#anSummary").innerHTML = `<ul>${bullets.map((b) => `<li>${b}</li>`).join("")}</ul>`;
  }

  function copySummary() {
    const items = $$("#anSummary li").map((li) => "• " + li.textContent.trim()).join("\n");
    if (!items) return;
    navigator.clipboard.writeText(items).then(
      () => toast("Kesimpulan disalin ke clipboard."),
      () => toast("Gagal menyalin otomatis; silakan blok teksnya secara manual.")
    );
  }

  function downloadChartPng(containerId, name) {
    const svg = $(`#${containerId} svg`);
    if (!svg) { toast("Grafik belum tersedia untuk diunduh."); return; }
    const d = anCurrent();
    const vb = (svg.getAttribute("viewBox") || "0 0 800 400").split(/\s+/).map(Number);
    const w = vb[2] || 800, h = vb[3] || 400, scale = 2;
    const clone = svg.cloneNode(true);
    clone.setAttribute("xmlns", "http://www.w3.org/2000/svg");
    clone.setAttribute("width", w);
    clone.setAttribute("height", h);
    const bg = document.createElementNS("http://www.w3.org/2000/svg", "rect");
    bg.setAttribute("width", "100%");
    bg.setAttribute("height", "100%");
    bg.setAttribute("fill", "#ffffff");
    clone.insertBefore(bg, clone.firstChild);

    const xml = new XMLSerializer().serializeToString(clone);
    const blob = new Blob([xml], { type: "image/svg+xml;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => {
      const canvas = document.createElement("canvas");
      canvas.width = w * scale;
      canvas.height = h * scale;
      const ctx = canvas.getContext("2d");
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      URL.revokeObjectURL(url);
      canvas.toBlob((png) => {
        if (!png) { toast("Gagal membuat PNG."); return; }
        const a = document.createElement("a");
        a.href = URL.createObjectURL(png);
        a.download = `${d ? d.id : "analisis"}-${name}.png`;
        a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 1500);
        toast(`Mengunduh ${a.download}`);
      }, "image/png");
    };
    img.onerror = () => { URL.revokeObjectURL(url); toast("Gagal mengekspor grafik."); };
    img.src = url;
  }

  function drawScatter() {
    const d = anCurrent();
    const mode = $("#anScatterMode").value;
    const names = Object.fromEntries(d.classes.map((c) => [c.label, c.name]));
    let pts, ax, groups, groupName, title;
    const pv = d.pca.variance, lv = d.lda.variance || [];
    const pick = (src, i, j) => src.points.map((p) => [p[i], p[j]]);
    if (mode.startsWith("pca")) {
      const i = +mode[3] - 1, j = +mode[4] - 1;
      pts = pick(d.pca, i, j);
      ax = [`PC${i + 1} (${fmt(pv[i], 2)}%)`, `PC${j + 1} (${fmt(pv[j], 2)}%)`];
      groups = d.y; groupName = (g) => names[g]; title = "PCA";
    } else if (mode.startsWith("lda")) {
      const i = +mode[3] - 1, j = +mode[4] - 1;
      pts = pick(d.lda, i, j);
      ax = [`LD${i + 1}${lv[i] != null ? ` (${fmt(lv[i], 2)}%)` : ""}`, `LD${j + 1}${lv[j] != null ? ` (${fmt(lv[j], 2)}%)` : ""}`];
      groups = d.y; groupName = (g) => names[g]; title = "LDA";
    } else {
      pts = pick(d.pca, 0, 1);
      ax = [`PC1 (${fmt(pv[0], 2)}%)`, `PC2 (${fmt(pv[1], 2)}%)`];
      groups = d.kmeans_labels; groupName = (g) => `Klaster ${g}`; title = "KMeans";
    }
    $("#anScatterTitle").textContent = {
      PCA: "Plot PCA", LDA: "Plot LDA", KMeans: "Klaster KMeans (k = " + d.classes.length + ")",
    }[title];

    const W = 760, H = 460, P = { l: 58, r: 18, t: 16, b: 46 };
    const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
    let [x0, x1] = [Math.min(...xs), Math.max(...xs)];
    let [y0, y1] = [Math.min(...ys), Math.max(...ys)];
    const px0 = (x1 - x0) * 0.06 || 1, py0 = (y1 - y0) * 0.06 || 1;
    x0 -= px0; x1 += px0; y0 -= py0; y1 += py0;
    const sx = (v) => P.l + ((v - x0) / (x1 - x0)) * (W - P.l - P.r);
    const sy = (v) => H - P.b - ((v - y0) / (y1 - y0)) * (H - P.t - P.b);

    let grid = "";
    niceTicks(x0, x1, 6).forEach((t) => {
      grid += `<line x1="${sx(t)}" y1="${P.t}" x2="${sx(t)}" y2="${H - P.b}" stroke="#eef0f6"/>`;
      grid += `<text x="${sx(t)}" y="${H - P.b + 15}" text-anchor="middle" font-size="10" fill="#9ca3af">${+t.toFixed(3)}</text>`;
    });
    niceTicks(y0, y1, 6).forEach((t) => {
      grid += `<line x1="${P.l}" y1="${sy(t)}" x2="${W - P.r}" y2="${sy(t)}" stroke="#eef0f6"/>`;
      grid += `<text x="${P.l - 7}" y="${sy(t) + 3}" text-anchor="end" font-size="10" fill="#9ca3af">${+t.toFixed(3)}</text>`;
    });
    if (x0 < 0 && x1 > 0) grid += `<line x1="${sx(0)}" y1="${P.t}" x2="${sx(0)}" y2="${H - P.b}" stroke="#d5d9e4" stroke-dasharray="3 3"/>`;
    if (y0 < 0 && y1 > 0) grid += `<line x1="${P.l}" y1="${sy(0)}" x2="${W - P.r}" y2="${sy(0)}" stroke="#d5d9e4" stroke-dasharray="3 3"/>`;

    const dots = pts.map((p, i) => {
      const g = groups[i];
      if (anState.hidden.has(g)) return "";
      return `<circle class="an-dot" data-i="${i}" cx="${sx(p[0]).toFixed(1)}" cy="${sy(p[1]).toFixed(1)}" r="4.6" fill="${anColor(g)}" fill-opacity=".82" stroke="#fff" stroke-width=".8"/>`;
    }).join("");

    $("#anScatter").innerHTML = `
      <svg viewBox="0 0 ${W} ${H}">
        ${grid}
        <rect x="${P.l}" y="${P.t}" width="${W - P.l - P.r}" height="${H - P.t - P.b}" fill="none" stroke="#e3e6ee"/>
        ${dots}
        <text x="${(P.l + W - P.r) / 2}" y="${H - 8}" text-anchor="middle" font-size="12" font-weight="600" fill="#4b5563">${esc(ax[0])}</text>
        <text transform="translate(15,${(P.t + H - P.b) / 2}) rotate(-90)" text-anchor="middle" font-size="12" font-weight="600" fill="#4b5563">${esc(ax[1])}</text>
      </svg>`;

    const uniq = [...new Set(groups)].sort((a, b) => a - b);
    const counts = {};
    groups.forEach((g) => { counts[g] = (counts[g] || 0) + 1; });
    $("#anLegend").innerHTML = uniq.map((g) => `
      <button class="an-leg ${anState.hidden.has(g) ? "off" : ""}" data-g="${g}">
        <i style="background:${anColor(g)}"></i><span>${esc(groupName(g))}</span><b>${counts[g]}</b>
      </button>`).join("") + `<button class="btn ghost small an-leg-all">Tampilkan semua</button>`;
    $$("#anLegend .an-leg").forEach((b) => b.addEventListener("click", () => {
      const g = +b.dataset.g;
      anState.hidden.has(g) ? anState.hidden.delete(g) : anState.hidden.add(g);
      drawScatter();
    }));
    $("#anLegend .an-leg-all").onclick = () => { anState.hidden.clear(); drawScatter(); };

    const tip = $("#anTip");
    $$("#anScatter .an-dot").forEach((c) => {
      c.addEventListener("mouseenter", (e) => {
        const i = +c.dataset.i;
        tip.innerHTML = `<b>${esc(d.files[i])}</b><br>${esc(names[d.y[i]])}${title === "KMeans" ? ` · Klaster ${d.kmeans_labels[i]}` : ""}<br><span class="mono">${ax[0].split(" ")[0]}=${fmt(pts[i][0])}, ${ax[1].split(" ")[0]}=${fmt(pts[i][1])}</span>`;
        tip.classList.remove("hidden");
      });
      c.addEventListener("mousemove", (e) => { tip.style.left = e.clientX + 14 + "px"; tip.style.top = e.clientY + 12 + "px"; });
      c.addEventListener("mouseleave", () => tip.classList.add("hidden"));
    });
  }

  function drawVariance() {
    const d = anCurrent();
    const mode = $("#anVarMode").value;
    const vals = (mode === "pca" ? d.pca.variance : d.lda.variance || []).slice(0, 10);
    const pre = mode === "pca" ? "PC" : "LD";
    if (!vals.length) { $("#anVariance").innerHTML = `<div class="empty">Tidak tersedia.</div>`; return; }
    let cum = 0;
    const cums = vals.map((v) => (cum += v));
    $("#anVarSub").textContent = `${vals.length} komponen pertama menjelaskan ${fmt(cums[cums.length - 1], 1)}% variansi`;
    const W = 640, H = 300, P = { l: 44, r: 16, t: 14, b: 34 };
    const bw = (W - P.l - P.r) / vals.length;
    const sy = (v) => H - P.b - (v / 100) * (H - P.t - P.b);
    let g = "";
    [0, 25, 50, 75, 100].forEach((t) => {
      g += `<line x1="${P.l}" y1="${sy(t)}" x2="${W - P.r}" y2="${sy(t)}" stroke="#eef0f6"/><text x="${P.l - 6}" y="${sy(t) + 3}" text-anchor="end" font-size="10" fill="#9ca3af">${t}%</text>`;
    });
    const bars = vals.map((v, i) => {
      const x = P.l + i * bw + bw * 0.18, w = bw * 0.64;
      return `<rect x="${x}" y="${sy(v)}" width="${w}" height="${sy(0) - sy(v)}" rx="4" fill="#6f6ee8" opacity=".85"><title>${pre}${i + 1}: ${fmt(v, 2)}%</title></rect>
        <text x="${x + w / 2}" y="${sy(v) - 4}" text-anchor="middle" font-size="9.5" fill="#4b5563">${fmt(v, 1)}</text>
        <text x="${x + w / 2}" y="${H - P.b + 15}" text-anchor="middle" font-size="10" fill="#6b7280">${pre}${i + 1}</text>`;
    }).join("");
    const line = cums.map((v, i) => `${i ? "L" : "M"}${(P.l + i * bw + bw / 2).toFixed(1)},${sy(v).toFixed(1)}`).join(" ");
    const dots = cums.map((v, i) => `<circle cx="${P.l + i * bw + bw / 2}" cy="${sy(v)}" r="3" fill="#31c48d"><title>Kumulatif ${pre}1-${pre}${i + 1}: ${fmt(v, 2)}%</title></circle>`).join("");
    $("#anVariance").innerHTML = `<svg viewBox="0 0 ${W} ${H}">${g}${bars}<path d="${line}" fill="none" stroke="#31c48d" stroke-width="2"/>${dots}
      <g transform="translate(${W - P.r - 190},${P.t + 4})"><rect width="10" height="10" rx="2" fill="#6f6ee8"/><text x="15" y="9" font-size="10.5" fill="#4b5563">Per komponen</text>
      <line x1="95" y1="5" x2="110" y2="5" stroke="#31c48d" stroke-width="2"/><text x="115" y="9" font-size="10.5" fill="#4b5563">Kumulatif</text></g></svg>`;
  }

  function silColor(v) {
    return v >= 0.5 ? "#30a46c" : v >= 0.25 ? "#7ccf35" : v >= 0 ? "#f5b400" : "#e5484d";
  }

  function drawSilBars() {
    const d = anCurrent();
    const s = d.silhouette[$("#anSilMode").value] || d.silhouette.true_full;
    const isKm = $("#anSilMode").value.startsWith("kmeans");
    const names = Object.fromEntries(d.classes.map((c) => [c.label, c.name]));
    $("#anSilSub").innerHTML = `Skor rata-rata: <b style="color:${silColor(s.score)}">${fmt(s.score)}</b> · rentang -1 (buruk) s/d 1 (terpisah sempurna)`;
    const rows = s.clusters.slice().sort((a, b) => b.mean - a.mean);
    const lo = Math.min(-0.1, ...rows.map((r) => r.mean)), hi = Math.max(0.6, ...rows.map((r) => r.mean));
    const W = 520, rowH = 19, P = { l: 128, r: 46, t: 8, b: 24 };
    const H = P.t + P.b + rows.length * rowH;
    const sx = (v) => P.l + ((v - lo) / (hi - lo)) * (W - P.l - P.r);
    let g = "";
    niceTicks(lo, hi, 5).forEach((t) => {
      g += `<line x1="${sx(t)}" y1="${P.t}" x2="${sx(t)}" y2="${H - P.b}" stroke="${t === 0 ? "#c7cbd6" : "#eef0f6"}"/><text x="${sx(t)}" y="${H - P.b + 14}" text-anchor="middle" font-size="9.5" fill="#9ca3af">${+t.toFixed(2)}</text>`;
    });
    const bars = rows.map((r, i) => {
      const y = P.t + i * rowH + 3, x = Math.min(sx(0), sx(r.mean)), w = Math.abs(sx(r.mean) - sx(0));
      const nm = isKm ? `Klaster ${r.label}` : names[r.label];
      return `<text x="${P.l - 8}" y="${y + 10}" text-anchor="end" font-size="10.5" fill="#4b5563">${esc(nm)}</text>
        <rect x="${x}" y="${y}" width="${Math.max(w, 1)}" height="${rowH - 6}" rx="3" fill="${silColor(r.mean)}"><title>${esc(nm)}: ${fmt(r.mean)} (${r.values.length} sampel)</title></rect>
        <text x="${W - P.r + 6}" y="${y + 10}" font-size="10" fill="#6b7280" class="mono">${fmt(r.mean)}</text>`;
    }).join("");
    const avg = `<line x1="${sx(s.score)}" y1="${P.t}" x2="${sx(s.score)}" y2="${H - P.b}" stroke="#e5484d" stroke-dasharray="4 3" stroke-width="1.4"/>`;
    $("#anSilBars").innerHTML = `<svg viewBox="0 0 ${W} ${H}">${g}${bars}${avg}</svg>`;
  }

  function drawSilPlot() {
    const d = anCurrent();
    const key = $("#anSilMode").value;
    const s = d.silhouette[key] || d.silhouette.true_full;
    const isKm = key.startsWith("kmeans");
    const names = Object.fromEntries(d.classes.map((c) => [c.label, c.name]));
    const all = s.clusters.flatMap((c) => c.values);
    const lo = Math.min(-0.2, ...all), hi = Math.max(0.6, ...all);
    const W = 1000, gap = 3, bh = 3, P = { l: 130, r: 20, t: 10, b: 30 };
    const H = P.t + P.b + all.length * bh + s.clusters.length * gap;
    const sx = (v) => P.l + ((v - lo) / (hi - lo)) * (W - P.l - P.r);
    let g = "";
    niceTicks(lo, hi, 8).forEach((t) => {
      g += `<line x1="${sx(t)}" y1="${P.t}" x2="${sx(t)}" y2="${H - P.b}" stroke="${t === 0 ? "#c7cbd6" : "#eef0f6"}"/><text x="${sx(t)}" y="${H - P.b + 15}" text-anchor="middle" font-size="10" fill="#9ca3af">${+t.toFixed(2)}</text>`;
    });
    let y = P.t, body = "";
    s.clusters.forEach((c) => {
      const top = y;
      let path = `M${sx(0)},${y}`;
      c.values.forEach((v) => { path += ` L${sx(v).toFixed(1)},${y} L${sx(v).toFixed(1)},${y + bh}`; y += bh; });
      path += ` L${sx(0)},${y} Z`;
      const col = anColor(c.label);
      const nm = isKm ? `Klaster ${c.label}` : names[c.label];
      body += `<path d="${path}" fill="${col}" fill-opacity=".78" stroke="${col}" stroke-width=".4"><title>${esc(nm)}: rata-rata ${fmt(c.mean)}</title></path>
        <text x="${P.l - 8}" y="${(top + y) / 2 + 3.5}" text-anchor="end" font-size="10.5" fill="#4b5563">${esc(nm)}</text>`;
      y += gap;
    });
    const avg = `<line x1="${sx(s.score)}" y1="${P.t}" x2="${sx(s.score)}" y2="${H - P.b}" stroke="#e5484d" stroke-dasharray="5 4" stroke-width="1.6"/>
      <text x="${sx(s.score) + 5}" y="${P.t + 10}" font-size="10.5" fill="#e5484d" font-weight="600">rata-rata ${fmt(s.score)}</text>`;
    $("#anSilPlot").innerHTML = `<svg viewBox="0 0 ${W} ${H}">${g}${body}${avg}
      <text x="${(P.l + W - P.r) / 2}" y="${H - 4}" text-anchor="middle" font-size="11" fill="#6b7280">Koefisien silhouette · ${esc(s.title)}</text></svg>`;
  }

  function drawConfusion() {
    const d = anCurrent();
    const cm = d.lda.confusion;
    const cls = d.classes;
    $("#anCmSub").textContent = `Baris = kelas sebenarnya, kolom = prediksi · ${d.lda.test_size} sampel uji (25%), ${d.lda.train_size} latih`;
    const n = cls.length, cell = 30, P = { l: 120, t: 104, r: 8, b: 8 };
    const W = P.l + n * cell + P.r, H = P.t + n * cell + P.b;
    const max = Math.max(1, ...cm.flat());
    let s = "";
    cls.forEach((c, i) => {
      s += `<text x="${P.l - 6}" y="${P.t + i * cell + cell / 2 + 3.5}" text-anchor="end" font-size="10" fill="#4b5563">${esc(c.name)}</text>`;
      s += `<text transform="translate(${P.l + i * cell + cell / 2 + 3},${P.t - 6}) rotate(-55)" font-size="10" fill="#4b5563">${esc(c.name)}</text>`;
      cm[i].forEach((v, j) => {
        const a = v / max;
        const fill = v === 0 ? "#f7f8fb" : i === j ? `rgba(48,164,108,${0.25 + a * 0.75})` : `rgba(229,72,77,${0.25 + a * 0.75})`;
        s += `<rect x="${P.l + j * cell}" y="${P.t + i * cell}" width="${cell - 2}" height="${cell - 2}" rx="4" fill="${fill}"><title>${esc(c.name)} → ${esc(cls[j].name)}: ${v}</title></rect>`;
        if (v) s += `<text x="${P.l + j * cell + (cell - 2) / 2}" y="${P.t + i * cell + cell / 2 + 3}" text-anchor="middle" font-size="10.5" font-weight="600" fill="${a > 0.5 ? "#fff" : "#1f2937"}">${v}</text>`;
      });
    });
    $("#anConfusion").innerHTML = `<svg viewBox="0 0 ${W} ${H}" class="an-cm">${s}</svg>`;
  }

  function drawReport() {
    const d = anCurrent();
    const names = Object.fromEntries(d.classes.map((c) => [c.label, c.name]));
    const bar = (v) => `<div class="an-mini"><i style="width:${Math.round(v * 100)}%;background:${silColor(v - 0.5)}"></i></div>`;
    $("#anReport").innerHTML = `
      <thead><tr><th>Kelas</th><th class="num">Precision</th><th class="num">Recall</th><th>F1</th><th class="num">Uji</th></tr></thead>
      <tbody>${d.lda.report.map((r) => `<tr>
        <td><span class="an-sw" style="background:${anColor(r.label)}"></span>${esc(names[r.label])}</td>
        <td class="num mono">${fmt(r.precision, 2)}</td><td class="num mono">${fmt(r.recall, 2)}</td>
        <td><div class="an-f1">${bar(r.f1)}<span class="mono">${fmt(r.f1, 2)}</span></div></td><td class="num">${r.support}</td>
      </tr>`).join("")}
      <tr class="an-total"><td><b>Akurasi keseluruhan</b></td><td></td><td></td><td><b class="mono">${(d.lda.accuracy * 100).toFixed(1)}%</b></td><td class="num">${d.lda.test_size}</td></tr>
      </tbody>`;
  }

  // ---------- tools ----------
  function renderTools() {
    const opts = `<option value="">Semua dataset</option>` + CATALOG.datasets.map((d) => `<option value="${d.id}">${esc(d.short)}</option>`).join("");
    $("#exportDataset").innerHTML = opts;
    $("#revealDataset").innerHTML = CATALOG.datasets.map((d) => `<option value="${d.id}">${esc(d.short)}</option>`).join("");
    $("#btnExportOne").onclick = () => {
      const id = $("#exportDataset").value;
      window.location.href = `/api/export${id ? `?dataset=${encodeURIComponent(id)}` : ""}`;
    };
    $("#btnExportAll").onclick = () => { window.location.href = "/api/export"; };
    $("#btnReveal").onclick = () => reveal(ds($("#revealDataset").value).directory);
    $("#btnRescan2").onclick = rescan;
    $("#btnRescan").onclick = rescan;
    $("#btnQuality").onclick = qualityCheck;
  }

  async function reveal(directory) {
    try {
      const res = await fetch(`/api/reveal?path=${encodeURIComponent(directory)}`);
      const data = await res.json();
      if (data.error) throw new Error(data.error);
      toast("Folder dibuka di Explorer");
    } catch (err) {
      toast("Gagal membuka folder: " + err.message);
    }
  }

  async function rescan() {
    toast("Memindai ulang dataset…");
    try {
      const res = await fetch("/api/rescan");
      const data = await res.json();
      if (data.error) throw new Error(data.error);
      const count = data.catalog.totals.datasets;
      $("#rescanHint").textContent = `Terakhir dipindai: ${data.catalog.generatedAt}`;
      toast(`Pemindaian selesai: ${count} dataset diperbarui. Muat ulang halaman untuk data terbaru.`);
    } catch (err) {
      toast("Pemindaian gagal: " + err.message);
    }
  }

  function qualityCheck() {
    const out = $("#qualityResult");
    const items = [];
    CATALOG.datasets.forEach((d) => {
      if (d.dataFiles === 0) items.push({ cls: "warn", text: `${d.short}: tidak ada berkas data, hanya dokumen` });
      else if (d.records === 0) items.push({ cls: "warn", text: `${d.short}: data biner, butuh pembaca HDF5` });
      else if (d.classes.length === 0) items.push({ cls: "warn", text: `${d.short}: belum ada label terdeteksi` });
      else items.push({ cls: "ok", text: `${d.short}: ${num(d.records)} baris, ${d.classes.length} kelas` });
    });
    out.innerHTML = items.map((i) => `<div class="q-item ${i.cls}"><span>${i.cls === "ok" ? "✓" : "!"}</span><span>${esc(i.text)}</span></div>`).join("");
    toast("Pemeriksaan kualitas selesai.");
  }

  // ---------- docs ----------
  function renderDocs() {
    const docs = [];
    CATALOG.datasets.forEach((d) => d.docs.forEach((doc) => docs.push({ dataset: d.short, ...doc })));
    $("#docsList").innerHTML = docs.length ? docs.map((doc) => `
      <div class="doc-row">
        <div class="dico">PDF</div>
        <div>
          <div class="dname">${esc(doc.name)} · ${esc(doc.dataset)}</div>
          <div class="dpath">${esc(doc.path)}</div>
        </div>
        <div class="dact">
          <span class="muted" style="font-size:11px">${bytes(doc.size)}</span>
          <button class="btn ghost small" data-doc-open="${esc(doc.path)}">Buka</button>
        </div>
      </div>`).join("") : `<div class="empty">Tidak ada dokumen PDF.</div>`;
    $$("[data-doc-open]").forEach((b) => b.addEventListener("click", () => {
      window.open(`/api/file?path=${encodeURIComponent(b.dataset.docOpen)}`, "_blank");
    }));

    const notes = [];
    notes.push(`Folder data: <code>Data Sensor Gas-20261207/Datasets/Datasets</code> (${num(CATALOG.totals.files)} berkas).`);
    CATALOG.datasets.forEach((d) => d.notes.forEach((n) => notes.push(`<b>${esc(d.short)}</b> — ${esc(n)}`)));
    notes.push("Label kelas diturunkan dari nama berkas atau kolom label; beberapa dataset memakai kode (mis. S000 = 0% babi).");
    notes.push("Berkas HDF5 (.h5) dan ZIP tidak dibaca langsung oleh dashboard; gunakan h5py atau ekstrak terlebih dahulu.");
    $("#notesList").innerHTML = notes.map((n) => `<li>${n}</li>`).join("");
  }

  // ---------- global search ----------
  $("#globalSearch").addEventListener("input", (e) => {
    const term = e.target.value.trim().toLowerCase();
    if (!term) { if (state.view === "datasets") renderDatasets(); return; }
    const matches = CATALOG.datasets.filter((d) =>
      [d.short, d.subject, d.category, d.name, ...d.sensors, ...d.classes.map((c) => c.name)]
        .join(" ").toLowerCase().includes(term));
    if (!matches.length) { toast("Tidak ada hasil untuk: " + term); return; }
    setView("datasets");
    state.category = "Semua";
    $("#datasetGrid").innerHTML = matches.map((d) => `
      <article class="ds-card" data-ds="${d.id}">
        <div class="ds-top"><div><div class="ds-title">${esc(d.short)}</div>
        <div class="ds-subject">${esc(d.subject)}</div></div><span class="badge ${d.status}">${d.status}</span></div>
        <div class="ds-metrics">
          <div class="ds-metric"><span>Berkas</span><strong>${num(d.files)}</strong></div>
          <div class="ds-metric"><span>Rekaman</span><strong>${shortNum(d.records)}</strong></div>
          <div class="ds-metric"><span>Kelas</span><strong>${d.classes.length || "-"}</strong></div>
        </div>
        <div class="ds-meta"><span class="badge cat">${esc(d.category)}</span><span>${bytes(d.bytes)}</span></div>
      </article>`).join("");
    $$("#datasetGrid .ds-card").forEach((c) => c.addEventListener("click", () => openDataset(c.dataset.ds)));
  });

  // ---------- init ----------
  renderOverview();
  setView(location.hash.slice(1) || "overview", false);
  window.addEventListener("hashchange", () => setView(location.hash.slice(1) || "overview", false));
})();
