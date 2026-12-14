// Begehung JP - photos + notes on site, saved on the tablet, sent to the office as PDF.
// All data stays in this browser (IndexedDB). Nothing is uploaded anywhere.
"use strict";

const OFFICE_EMAIL = "office@jphv.berlin";
const MAX_SIDE = 1600;      // photos are resized to this, keeps the PDF small
const JPEG_QUALITY = 0.75;

// ---------- storage (IndexedDB) ----------
let db;
function openDb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open("begehung-jp", 1);
    req.onupgradeneeded = () => req.result.createObjectStore("begehungen", { keyPath: "id" });
    req.onsuccess = () => { db = req.result; resolve(); };
    req.onerror = () => reject(req.error);
  });
}
function tx(mode) { return db.transaction("begehungen", mode).objectStore("begehungen"); }
function dbGetAll() {
  return new Promise((res, rej) => { const r = tx("readonly").getAll(); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
}
function dbGet(id) {
  return new Promise((res, rej) => { const r = tx("readonly").get(id); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
}
function dbPut(obj) {
  return new Promise((res, rej) => { const r = tx("readwrite").put(obj); r.onsuccess = () => res(); r.onerror = () => rej(r.error); });
}
function dbDelete(id) {
  return new Promise((res, rej) => { const r = tx("readwrite").delete(id); r.onsuccess = () => res(); r.onerror = () => rej(r.error); });
}

// ---------- helpers ----------
const $ = (id) => document.getElementById(id);
const todayIso = () => { const d = new Date(); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 10); };
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const deDate = (iso) => iso ? iso.split("-").reverse().join(".") : "";
function safeName(s) {
  return (s || "ohne-Objekt").replace(/ä/g,"ae").replace(/ö/g,"oe").replace(/ü/g,"ue").replace(/Ä/g,"Ae").replace(/Ö/g,"Oe").replace(/Ü/g,"Ue").replace(/ß/g,"ss")
    .replace(/[^A-Za-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 50) || "ohne-Objekt";
}
function fileNameFor(b) { return `${b.datum || todayIso()}_${safeName(b.objekt)}.pdf`; }
function busy(on, text) { $("busy").style.display = on ? "flex" : "none"; if (text) $("busy").textContent = text; }

// ---------- state ----------
const FIELDS = ["datum","objekt","bereich","anwesend","anlass","feststellungen","schritte","notizen"];
const fieldId = (k) => "f" + k[0].toUpperCase() + k.slice(1);
let current = null;      // the Begehung being edited
let saveTimer = null;

function showSaved(state) {
  const el = $("saved");
  if (state === "saving") { el.textContent = "Speichert ..."; }
  else if (state === "error") { el.textContent = "⚠ NICHT gespeichert"; }
  else { el.textContent = "✓ Gespeichert"; }
}
async function saveNow() {
  clearTimeout(saveTimer);
  if (!current) return;
  current.updated = Date.now();
  try { await dbPut(current); showSaved("ok"); }
  catch (e) { showSaved("error"); alert("Speichern fehlgeschlagen. Ist der Speicher des Tablets voll?"); }
}
function saveSoon() { showSaved("saving"); clearTimeout(saveTimer); saveTimer = setTimeout(saveNow, 400); }

// ---------- list screen ----------
let selectMode = false, selected = new Set(), listCache = [];
function updateSelBar() {
  const n = selected.size;
  $("selCount").textContent = `${n} ausgewählt`;
  $("btnSelDelete").disabled = $("btnSelSend").disabled = n === 0;
  $("btnSelAll").textContent = n && n === listCache.length ? "Keine" : "Alle";
}
function exitSelect() { selectMode = false; selected.clear(); showList(); }
async function deleteSelected() {
  const items = listCache.filter((b) => selected.has(b.id));
  if (!items.length) return;
  const unsent = items.filter((b) => !b.sentAt).length;
  let msg = `${items.length} Begehung(en) wirklich löschen?`;
  if (unsent) msg += `\n\nAchtung: ${unsent} davon wurde(n) noch NICHT gesendet.`;
  if (!confirm(msg)) return;
  for (const b of items) await dbDelete(b.id);
  exitSelect();
}
async function sendSelected() {
  const items = listCache.filter((b) => selected.has(b.id));
  if (!items.length) return;
  busy(true, `${items.length} PDF(s) werden erstellt ...`);
  const files = [];
  try { for (const b of items) files.push(await buildPdf(b)); }
  catch (e) { busy(false); alert("PDF-Fehler: " + e.message); return; }
  busy(false);
  const ok = await shareFiles(files, items.length === 1 ? files[0].name : `Begehungen (${items.length})`);
  if (ok) { for (const b of items) { b.sentAt = Date.now(); await dbPut(b); } exitSelect(); }
}

async function showList() {
  await saveNow();
  current = null;
  $("editScreen").classList.add("hidden");
  $("listScreen").classList.remove("hidden");
  const all = (await dbGetAll()).sort((a, b) => b.updated - a.updated);
  const list = $("list");
  list.innerHTML = "";
  if (!all.length) list.innerHTML = '<div class="empty"><b>Noch keine Begehungen</b>Oben auf „+ Neue Begehung" tippen.</div>';
  list.classList.toggle("selecting", selectMode);
  for (const b of all) {
    const div = document.createElement("div");
    div.className = "item" + (selected.has(b.id) ? " sel" : "");
    div.innerHTML = `<span class="check">✓</span><div class="txt"><div class="t1"></div><div class="t2"></div></div>
      <span class="tag ${b.sentAt ? "sent" : ""}">${b.sentAt ? "gesendet" : "offen"}</span>`;
    div.querySelector(".t1").textContent = b.objekt || "(ohne Objekt)";
    div.querySelector(".t2").textContent = `${deDate(b.datum)}${b.bereich ? " · " + b.bereich : ""} · ${b.photos.length} Fotos`;
    div.onclick = () => {
      if (!selectMode) return openEdit(b.id);
      selected.has(b.id) ? selected.delete(b.id) : selected.add(b.id);
      div.classList.toggle("sel", selected.has(b.id));
      updateSelBar();
    };
    // long press also starts selecting
    let lp;
    div.addEventListener("pointerdown", () => { lp = setTimeout(() => { if (!selectMode) { selectMode = true; selected.add(b.id); showList(); } }, 600); });
    for (const t of ["pointerup", "pointerleave", "pointercancel", "pointermove"]) div.addEventListener(t, () => clearTimeout(lp));
    list.appendChild(div);
  }
  listCache = all;
  $("btnSelect").textContent = selectMode ? "Fertig" : "Auswählen";
  $("btnSelect").classList.toggle("hidden", !all.length);
  $("selBar").classList.toggle("hidden", !selectMode);
  updateSelBar();
  const todays = all.filter((b) => b.datum === todayIso());
  $("btnSendToday").classList.toggle("hidden", todays.length < 2 || selectMode);
}

async function newBegehung() {
  const b = { id: uid(), created: Date.now(), updated: Date.now(), datum: todayIso(), photos: [], sentAt: null };
  for (const k of FIELDS) if (!(k in b)) b[k] = "";
  await dbPut(b);
  openEdit(b.id);
}

// ---------- edit screen ----------
async function openEdit(id) {
  selectMode = false; selected.clear();
  current = await dbGet(id);
  if (!current) return showList();
  $("listScreen").classList.add("hidden");
  $("editScreen").classList.remove("hidden");
  for (const k of FIELDS) $(fieldId(k)).value = current[k] || "";
  if (!current.ink) current.ink = [];
  undoStack = [];
  showSaved("ok");
  renderPhotos();
  fitSheet();
  $("sheetInk")._redraw && $("sheetInk")._redraw();
  window.scrollTo(0, 0);
}

const urlCache = new Map();
function photoUrl(p) {
  if (!urlCache.has(p.id)) urlCache.set(p.id, URL.createObjectURL(p.blob));
  return urlCache.get(p.id);
}

function renderPhotos() {
  const box = $("photos");
  box.innerHTML = "";
  // all photos + always one empty gray box at the end
  for (let i = 0; i <= current.photos.length; i++) {
    const p = current.photos[i];
    const slot = document.createElement("div");
    slot.className = "slot";
    slot.innerHTML = `<div class="gray"></div><div class="no">${i + 1}.</div>`;
    const gray = slot.querySelector(".gray");
    if (!p) {
      const add = document.createElement("button");
      add.className = "add"; add.innerHTML = "<span>📷</span> Foto hinzufügen";
      add.onclick = () => $("camera").click();
      gray.appendChild(add);
    } else {
      // photo with its own ink layer on top: write directly on the picture
      gray.classList.add("has");
      const pw = document.createElement("div"); pw.className = "photowrap";
      pw.style.aspectRatio = `${p.w} / ${p.h}`;
      pw.style.width = `min(100%, calc(70vh * ${p.w / p.h}))`;
      const img = document.createElement("img"); img.src = photoUrl(p); pw.appendChild(img);
      const pcv = document.createElement("canvas"); pcv.className = "ink"; pw.appendChild(pcv);
      gray.appendChild(pw);
      if (!p.photoInk) p.photoInk = [];
      attachInk(pcv, () => p.photoInk, 170, "#e00000");
      const del = document.createElement("button"); del.className = "del"; del.textContent = "✕"; del.title = "Foto löschen";
      del.onclick = async () => {
        if (!confirm(`Foto ${i + 1} wirklich löschen?`)) return;
        current.photos.splice(i, 1); await saveNow(); renderPhotos();
      };
      gray.appendChild(del);
      const wrap = document.createElement("div"); wrap.className = "notewrap";
      const ta = document.createElement("textarea");
      ta.placeholder = `Notiz zu Foto ${i + 1} (Stift oder tippen)`; ta.value = p.note || "";
      const cv = document.createElement("canvas"); cv.className = "ink";
      if (!p.ink) p.ink = [];
      // the note grows with the text and with the handwriting
      const grow = () => {
        const w = ta.clientWidth || 1;
        let inkBottom = 0;
        for (const st of p.ink) for (const q of st) inkBottom = Math.max(inkBottom, q[1] * w);
        ta.style.height = "auto";
        ta.style.height = Math.max(ta.scrollHeight, inkBottom + 40, w * NOTE_H / NOTE_W) + "px";
        p.noteRefW = w;
      };
      ta.oninput = () => { p.note = ta.value; grow(); saveSoon(); };
      wrap.appendChild(ta); wrap.appendChild(cv); slot.appendChild(wrap);
      attachInk(cv, () => p.ink, NOTE_W, "#0b2a6f", true);
      cv._after = grow;
      requestAnimationFrame(grow);
    }
    box.appendChild(slot);
  }
}

// resize a camera photo to a smaller JPEG blob
function resizePhoto(file) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      const scale = Math.min(1, MAX_SIDE / Math.max(img.width, img.height));
      const w = Math.round(img.width * scale), h = Math.round(img.height * scale);
      const c = document.createElement("canvas");
      c.width = w; c.height = h;
      c.getContext("2d").drawImage(img, 0, 0, w, h);
      URL.revokeObjectURL(url);
      c.toBlob((blob) => blob ? resolve({ blob, w, h }) : reject(new Error("Bild")), "image/jpeg", JPEG_QUALITY);
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error("Bild konnte nicht gelesen werden")); };
    img.src = url;
  });
}

async function addPhoto(file) {
  if (!file || !current) return;
  busy(true, "Foto wird gespeichert ...");
  try {
    const { blob, w, h } = await resizePhoto(file);
    current.photos.push({ id: uid(), blob, w, h, note: "" });
    await saveNow();
    renderPhotos();
    const slots = $("photos").querySelectorAll(".slot");
    slots[slots.length - 2].scrollIntoView({ behavior: "smooth", block: "start" });
  } catch (e) {
    alert("Foto konnte nicht gespeichert werden: " + e.message);
  } finally { busy(false); }
}

// ---------- PDF ----------
let logoData = null;
async function loadLogo() {
  try {
    const r = await fetch("logo.png");
    if (!r.ok) return;
    const blob = await r.blob();
    logoData = await new Promise((res) => { const fr = new FileReader(); fr.onload = () => res(fr.result); fr.readAsDataURL(blob); });
  } catch (e) { logoData = null; }
}
function blobToDataUrl(blob) {
  return new Promise((res) => { const fr = new FileReader(); fr.onload = () => res(fr.result); fr.readAsDataURL(blob); });
}

async function buildPdf(b) {
  const { jsPDF } = window.jspdf;
  const doc = new jsPDF({ unit: "mm", format: "a4" });
  const W = 210, M = 20, CW = W - 2 * M;
  const LINE = [156, 163, 175];
  let y = 18;

  function footer() {
    const n = doc.getNumberOfPages();
    for (let i = 1; i <= n; i++) {
      doc.setPage(i);
      doc.setFont("helvetica", "normal"); doc.setFontSize(9); doc.setTextColor(130);
      doc.text("JP Hausverwaltung GmbH  |  Begehung", M, 287);
      doc.text(`Seite ${i}`, W - M, 287, { align: "right" });
    }
  }
  function newPageIfNeeded(y, need) { if (y + need > 278) { doc.addPage(); return 22; } return y; }

  // ---- page 1: same mm layout as the sheet on screen ----
  function drawInk(strokes, x0, y0, w, h, lw, rgb = [11, 42, 111]) {
    doc.setDrawColor(...rgb); doc.setLineWidth(lw); doc.setLineCap("round"); doc.setLineJoin("round");
    for (const st of strokes || []) {
      if (!st.length) continue;
      if (st.length === 1) { doc.setFillColor(...rgb); doc.circle(x0 + st[0][0] * w, y0 + st[0][1] * h, lw / 2, "F"); continue; }
      const segs = [];
      for (let i = 1; i < st.length; i++) segs.push([(st[i][0] - st[i-1][0]) * w, (st[i][1] - st[i-1][1]) * h]);
      doc.lines(segs, x0 + st[0][0] * w, y0 + st[0][1] * h, [1, 1], "S", false);
    }
  }
  if (logoData) doc.addImage(logoData, logoData.startsWith("data:image/jpeg") ? "JPEG" : "PNG", W - M - 22, 12, 22, 22);
  doc.setTextColor(43, 47, 51); doc.setFont("helvetica", "bold"); doc.setFontSize(20);
  doc.text("BEGEHUNG", 20, 15 + 6.5);
  doc.setFont("helvetica", "normal"); doc.setFontSize(9); doc.setTextColor(85);
  doc.text("JP Hausverwaltung GmbH", 20, 23.5 + 3);
  const fields = [["Datum:", deDate(b.datum), 37], ["Objekt (Nr. + Adresse):", b.objekt, 47], ["Wohnung / Bereich:", b.bereich, 57], ["Anwesend:", b.anwesend, 67], ["Anlass:", b.anlass, 77]];
  for (const [k, v, ly] of fields) {
    doc.setFont("helvetica", "bold"); doc.setFontSize(10); doc.setTextColor(43, 47, 51);
    doc.text(k, 20, ly - 1);
    doc.setFont("helvetica", "normal"); doc.setFontSize(11); doc.setTextColor(0);
    if (v) doc.text(doc.splitTextToSize(v, 113)[0], 76, ly - 1.2);
    doc.setDrawColor(...LINE); doc.setLineWidth(0.3); doc.line(75, ly, 190, ly);
  }
  function area(title, ty, top, nLines, text) {
    doc.setFont("helvetica", "bold"); doc.setFontSize(11); doc.setTextColor(43, 47, 51);
    doc.text(title, 20, ty + 3);
    doc.setFont("helvetica", "normal"); doc.setFontSize(11); doc.setTextColor(0);
    const lines = doc.splitTextToSize(text || "", 168);
    for (let i = 0; i < nLines; i++) {
      const ly = top + (i + 1) * 8;
      if (lines[i]) doc.text(lines[i], 21, ly - 2);
      doc.setDrawColor(...LINE); doc.setLineWidth(0.3); doc.line(20, ly, 190, ly);
    }
    return lines.slice(nLines);  // text that didn't fit on the lines
  }
  const extra = [];
  extra.push(...area("FESTSTELLUNGEN", 88, 92, 5, b.feststellungen));
  extra.push(...area("NÄCHSTE SCHRITTE (Was / Wer / Bis wann)", 142, 146, 3, b.schritte));
  extra.push(...area("NOTIZEN", 180, 184, 4, b.notizen));
  drawInk(b.ink, 0, 0, SHEET_W, SHEET_H, 0.45);
  if (extra.length) {   // long typed text: continue on an extra page so nothing is lost
    doc.addPage(); let yy = 22;
    doc.setFont("helvetica", "bold"); doc.text("Fortsetzung", 20, yy); yy += 8;
    doc.setFont("helvetica", "normal");
    for (const ln of extra) { if (yy > 278) { doc.addPage(); yy = 22; } doc.text(ln, 20, yy); yy += 6; }
  }

  // ---- photos: full width like on the screen, number, yellow note with ALL lines ----
  if (b.photos.length) { doc.addPage(); y = 18; }
  for (let i = 0; i < b.photos.length; i++) {
    const p = b.photos[i];
    let ih = CW * p.h / p.w, iw = CW;
    if (ih > 175) { ih = 175; iw = ih * p.w / p.h; }        // tall photos: limit height (like 70% of the screen)
    // note layout: same proportions as on the tablet (font 16px, line-height 1.35, padding 10/12px)
    const k = NOTE_W / (p.noteRefW || 700);                // mm per screen px
    const fontMm = 16 * k, lh = fontMm * 1.35, padT = 10 * k, padL = 12 * k;
    doc.setFont("helvetica", "normal"); doc.setFontSize(fontMm / 0.3528);
    const noteText = p.note || "";
    const lines = noteText ? doc.splitTextToSize(noteText, NOTE_W - 2 * padL) : [];
    let inkBottom = 0;
    for (const st of p.ink || []) for (const q of st) inkBottom = Math.max(inkBottom, q[1] * NOTE_W);
    const hasNote = lines.length || (p.ink && p.ink.length);
    const noteH = hasNote ? Math.max(NOTE_H, lines.length * lh + 2 * padT, inkBottom + 3) : 0;
    const need = ih + 9 + noteH;
    if (y + need > 278 && y > 18) { doc.addPage(); y = 18; }

    doc.setFillColor(229, 231, 235); doc.setDrawColor(209, 213, 219); doc.setLineWidth(0.2);
    doc.roundedRect(M, y, CW, ih, 2, 2, "FD");
    const ix = M + (CW - iw) / 2;
    doc.addImage(await blobToDataUrl(p.blob), "JPEG", ix, y, iw, ih);
    drawInk(p.photoInk, ix, y, iw, ih, 0.6, [224, 0, 0]);
    y += ih + 5;
    doc.setFont("helvetica", "bold"); doc.setFontSize(12); doc.setTextColor(30);
    doc.text(`${i + 1}.`, W / 2, y, { align: "center" });
    y += 3;
    if (hasNote) {
      let ny = y, rest = noteH;
      // very long notes continue on the next page
      doc.setFillColor(255, 246, 191);
      const boxH = Math.min(rest, 280 - ny);
      doc.rect(M, ny, NOTE_W, boxH, "F");
      doc.setFont("helvetica", "normal"); doc.setFontSize(fontMm / 0.3528); doc.setTextColor(0);
      let ly = ny + padT + fontMm * 0.85;
      for (const ln of lines) {
        if (ly > 280) { doc.addPage(); ny = 18; ly = ny + padT + fontMm * 0.85; doc.setFillColor(255, 246, 191); doc.rect(M, ny, NOTE_W, Math.min(260, (lines.length) * lh), "F"); }
        doc.text(ln, M + padL, ly); ly += lh;
      }
      drawInk(p.ink, M, y, NOTE_W, NOTE_W, 0.4);           // uniform: y scaled by width
      y = Math.max(y + boxH, ly - fontMm * 0.85 + padT);
    }
    y += 10;
  }

  footer();
  return new File([doc.output("blob")], fileNameFor(b), { type: "application/pdf" });
}

// ---------- send ----------
async function shareFiles(files, title) {
  const text = `Begehung(en) im Anhang. Bitte an ${OFFICE_EMAIL}.`;
  if (navigator.canShare && navigator.canShare({ files })) {
    try { await navigator.share({ files, title, text }); return true; }
    catch (e) { if (e.name === "AbortError") return false; }
  }
  // fallback: download the PDFs
  for (const f of files) {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(f); a.download = f.name; a.click();
  }
  alert("Teilen geht hier nicht. Die PDF wurde heruntergeladen (Ordner Downloads).");
  return true;
}

async function sendCurrent() {
  await saveNow();
  if (!current.photos.length && !confirm("Keine Fotos. Trotzdem senden?")) return;
  busy(true, "PDF wird erstellt ...");
  let file;
  try { file = await buildPdf(current); }
  catch (e) { busy(false); alert("PDF-Fehler: " + e.message); return; }
  busy(false);
  const ok = await shareFiles([file], file.name);
  if (ok) { current.sentAt = Date.now(); await saveNow(); }
}

async function sendToday() {
  const todays = (await dbGetAll()).filter((b) => b.datum === todayIso());
  if (!todays.length) return;
  busy(true, `${todays.length} PDFs werden erstellt ...`);
  const files = [];
  try { for (const b of todays) files.push(await buildPdf(b)); }
  catch (e) { busy(false); alert("PDF-Fehler: " + e.message); return; }
  busy(false);
  const ok = await shareFiles(files, `Begehungen ${deDate(todayIso())}`);
  if (ok) { for (const b of todays) { b.sentAt = Date.now(); await dbPut(b); } showList(); }
}

// ---------- wire up ----------
function bindField(id, key) {
  $(id).addEventListener("input", () => { if (current) { current[key] = $(id).value; saveSoon(); } });
}


// ---------- handwriting (ink) ----------
// Three modes (toolbar): "pen" = write, "erase" = wipe strokes, "type" = keyboard.
// Strokes are stored as points normalized 0..1 of their area (screen-size independent, exact in the PDF).
const SHEET_W = 210, SHEET_H = 232;   // mm, page-1 sheet
const NOTE_W = 170, NOTE_H = 24;      // mm, yellow note under each photo
const PALM_PX = 45;                   // touch contacts wider than this are treated as a hand/palm
let inkMode = "pen";
let undoStack = [];                   // {type:"add"|"erase", arr, items}

function setMode(m) {
  inkMode = m;
  document.body.dataset.mode = m;
  document.querySelectorAll(".modebtn").forEach((x) => x.classList.toggle("on", x.dataset.mode === m));
  if (m !== "type" && document.activeElement && document.activeElement.blur) document.activeElement.blur();
}

function attachInk(canvas, getStrokes, widthMm, color = "#0b2a6f", uniform = false) {
  // uniform: y is stored relative to the WIDTH too, so the area can grow taller without distorting old strokes
  const yScale = () => (uniform ? canvas.width : canvas.height);
  let drawing = null, drawId = null, erasing = null;
  const touches = new Map();          // active finger/palm contacts
  let scroll = null;                  // two-finger scroll state
  function resize() {
    const r = canvas.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.max(1, Math.round(r.width * dpr));
    canvas.height = Math.max(1, Math.round(r.height * dpr));
    redraw();
  }
  function redraw() {
    const ctx = canvas.getContext("2d");
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.lineCap = "round"; ctx.lineJoin = "round"; ctx.strokeStyle = ctx.fillStyle = color;
    ctx.lineWidth = Math.max(1.5, canvas.width / widthMm * 0.45);
    for (const st of getStrokes()) {
      if (!st.length) continue;
      ctx.beginPath();
      const ys = yScale();
      if (st.length === 1) { ctx.arc(st[0][0] * canvas.width, st[0][1] * ys, ctx.lineWidth / 2, 0, 7); ctx.fill(); continue; }
      ctx.moveTo(st[0][0] * canvas.width, st[0][1] * ys);
      for (let i = 1; i < st.length; i++) ctx.lineTo(st[i][0] * canvas.width, st[i][1] * ys);
      ctx.stroke();
    }
  }
  function pt(e) {
    const r = canvas.getBoundingClientRect();
    const yy = (e.clientY - r.top) / (uniform ? r.width : r.height);
    return [Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)), Math.min(uniform ? 10 : 1, Math.max(0, yy))];
  }
  function eraseAt(e) {
    const r = canvas.getBoundingClientRect();
    const rad = 14;                          // px on screen
    const x = e.clientX - r.left, y = e.clientY - r.top;
    const arr = getStrokes();
    let hit = false;
    for (let i = arr.length - 1; i >= 0; i--) {
      if (arr[i].some((p) => Math.hypot(p[0] * r.width - x, p[1] * (uniform ? r.width : r.height) - y) < rad)) {
        erasing.items.push([i, arr[i]]); arr.splice(i, 1); hit = true;
      }
    }
    if (hit) redraw();
  }
  const isEraserPen = (e) => e.pointerType === "pen" && (e.button === 5 || (e.buttons & 32) || (e.buttons & 2));
  const isPalm = (e) => e.pointerType === "touch" && (e.width > PALM_PX || e.height > PALM_PX);

  canvas.addEventListener("pointerdown", (e) => {
    if (inkMode === "type") return;
    e.preventDefault();
    if (e.pointerType === "pen") lastPen = Date.now();
    if (e.pointerType === "touch") {
      if (isPalm(e)) return;                  // resting hand: ignore completely
      touches.set(e.pointerId, { y: e.clientY });
      // with a real S Pen in use, fingers only scroll; otherwise two fingers scroll
      if (penActive() || touches.size >= 2) {
        if (drawing && drawId !== null && touches.size >= 2) { const arr = getStrokes(); if (arr[arr.length - 1] === drawing) arr.pop(); drawing = null; drawId = null; redraw(); }
        scroll = { y: avgY() };
        return;
      }
    }
    if (drawing || erasing) return;          // only one writing contact at a time
    try { canvas.setPointerCapture(e.pointerId); } catch (er) {}
    drawId = e.pointerId;
    if (inkMode === "erase" || isEraserPen(e)) { erasing = { type: "erase", arr: getStrokes(), items: [] }; eraseAt(e); }
    else { drawing = [pt(e)]; getStrokes().push(drawing); redraw(); }
  });
  function avgY() { let s = 0; for (const t of touches.values()) s += t.y; return s / touches.size; }
  canvas.addEventListener("pointermove", (e) => {
    if (inkMode === "type") return;
    if (e.pointerType === "pen") lastPen = Date.now();
    if (e.pointerType === "touch" && touches.has(e.pointerId)) {
      touches.get(e.pointerId).y = e.clientY;
      if (scroll && touches.size >= 1 && (touches.size >= 2 || penActive())) { const ny = avgY(); window.scrollBy(0, scroll.y - ny); scroll.y = ny; return; }
    }
    if (e.pointerId !== drawId) return;
    e.preventDefault();
    let evs = e.getCoalescedEvents ? e.getCoalescedEvents() : [];
    if (!evs.length) evs = [e];
    if (erasing) { for (const ce of evs) eraseAt(ce); return; }
    if (drawing) { for (const ce of evs) drawing.push(pt(ce)); redraw(); }
  });
  const end = (e) => {
    touches.delete(e.pointerId);
    if (touches.size === 0) scroll = null;
    if (e.pointerId !== drawId) return;
    drawId = null;
    if (drawing) { undoStack.push({ type: "add", arr: getStrokes(), stroke: drawing }); drawing = null; saveSoon(); if (canvas._after) canvas._after(); }
    if (erasing) { if (erasing.items.length) { undoStack.push(erasing); saveSoon(); } erasing = null; }
  };
  canvas.addEventListener("pointerup", end);
  canvas.addEventListener("pointercancel", end);
  new ResizeObserver(resize).observe(canvas);
  canvas._redraw = redraw;
  return redraw;
}

function undoInk() {
  const act = undoStack.pop();
  if (!act) return;
  if (act.type === "add") { const i = act.arr.lastIndexOf(act.stroke); if (i >= 0) act.arr.splice(i, 1); }
  else { for (const [i, st] of act.items.slice().reverse()) act.arr.splice(i, 0, st); }
  saveSoon();
  document.querySelectorAll("canvas.ink").forEach((c) => c._redraw && c._redraw());
}

// scale the A4 sheet to the screen width
function fitSheet() {
  const sheet = $("sheet"), wrap = sheet.parentElement;
  const s = wrap.clientWidth / sheet.offsetWidth;
  sheet.style.transform = `scale(${s})`;
  wrap.style.height = sheet.offsetHeight * s + "px";
}

// ---------- palm rejection for the S Pen ----------
// While the pen is on or near the screen, finger/palm touches are ignored,
// so a resting hand can't move the cursor or tap buttons.
let lastPen = 0;
const PEN_WINDOW_MS = 1500;
const penActive = () => Date.now() - lastPen < PEN_WINDOW_MS;
function setupPalmRejection() {
  // In Stift/Radierer mode the page must not move under the pen or a resting hand.
  // One-finger/hand drags are blocked everywhere on the edit screen; two fingers still scroll.
  document.addEventListener("touchmove", (e) => {
    if (inkMode === "type" || $("editScreen").classList.contains("hidden")) return;
    if (e.touches.length < 2 && e.cancelable) e.preventDefault();
  }, { passive: false });
}

async function init() {
  setupPalmRejection();
  const sheet = $("sheet"), wrap = document.createElement("div");
  wrap.className = "sheetwrap"; sheet.parentNode.insertBefore(wrap, sheet); wrap.appendChild(sheet);
  attachInk($("sheetInk"), () => (current ? current.ink : []), SHEET_W);
  window.addEventListener("resize", () => { if (current) fitSheet(); });
  $("btnUndo").onclick = undoInk;
  document.querySelectorAll(".modebtn").forEach((x) => (x.onclick = () => setMode(x.dataset.mode)));
  setMode("pen");
  await openDb();
  // ask Android not to clear our storage when space runs low
  if (navigator.storage && navigator.storage.persist) { try { await navigator.storage.persist(); } catch (e) {} }
  loadLogo();

  $("btnNew").onclick = newBegehung;
  $("btnBack").onclick = showList;
  $("camera").onchange = (e) => { addPhoto(e.target.files[0]); e.target.value = ""; };
  $("btnSend").onclick = sendCurrent;
  $("btnSendToday").onclick = sendToday;
  $("btnSelect").onclick = () => { if (selectMode) exitSelect(); else { selectMode = true; selected.clear(); showList(); } };
  $("btnSelAll").onclick = () => { if (selected.size === listCache.length) selected.clear(); else listCache.forEach((b) => selected.add(b.id)); showList(); };
  $("btnSelDelete").onclick = deleteSelected;
  $("btnSelSend").onclick = sendSelected;
  $("btnDelete").onclick = async () => {
    if (!confirm("Sicher? Diese Begehung wird komplett gelöscht.")) return;
    if (!current.sentAt && !confirm("Diese Begehung wurde noch NICHT gesendet. Wirklich löschen?")) return;
    await dbDelete(current.id); current = null; showList();
  };
  for (const k of FIELDS) bindField(fieldId(k), k);
  // save right away if the app is closed or put in the background
  document.addEventListener("visibilitychange", () => { if (document.hidden) saveNow(); });
  window.addEventListener("pagehide", saveNow);

  if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(() => {});
  showList();
}
init();
