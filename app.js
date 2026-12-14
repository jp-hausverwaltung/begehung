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
async function showList() {
  await saveNow();
  current = null;
  $("editScreen").classList.add("hidden");
  $("listScreen").classList.remove("hidden");
  const all = (await dbGetAll()).sort((a, b) => b.updated - a.updated);
  const list = $("list");
  list.innerHTML = "";
  if (!all.length) list.innerHTML = '<div class="empty"><b>Noch keine Begehungen</b>Oben auf „+ Neue Begehung" tippen.</div>';
  for (const b of all) {
    const div = document.createElement("div");
    div.className = "item";
    div.innerHTML = `<div class="txt"><div class="t1"></div><div class="t2"></div></div>
      <span class="tag ${b.sentAt ? "sent" : ""}">${b.sentAt ? "gesendet" : "offen"}</span>`;
    div.querySelector(".t1").textContent = b.objekt || "(ohne Objekt)";
    div.querySelector(".t2").textContent = `${deDate(b.datum)}${b.bereich ? " · " + b.bereich : ""} · ${b.photos.length} Fotos`;
    div.onclick = () => openEdit(b.id);
    list.appendChild(div);
  }
  const todays = all.filter((b) => b.datum === todayIso());
  $("btnSendToday").classList.toggle("hidden", todays.length < 2);
}

async function newBegehung() {
  const b = { id: uid(), created: Date.now(), updated: Date.now(), datum: todayIso(), photos: [], sentAt: null };
  for (const k of FIELDS) if (!(k in b)) b[k] = "";
  await dbPut(b);
  openEdit(b.id);
}

// ---------- edit screen ----------
async function openEdit(id) {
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
      const img = document.createElement("img"); img.src = photoUrl(p); gray.appendChild(img);
      const del = document.createElement("button"); del.className = "del"; del.textContent = "✕"; del.title = "Foto löschen";
      del.onclick = async () => {
        if (!confirm(`Foto ${i + 1} wirklich löschen?`)) return;
        current.photos.splice(i, 1); await saveNow(); renderPhotos();
      };
      gray.appendChild(del);
      const wrap = document.createElement("div"); wrap.className = "notewrap";
      const ta = document.createElement("textarea");
      ta.placeholder = `Notiz zu Foto ${i + 1} (Stift oder tippen)`; ta.value = p.note || "";
      ta.oninput = () => { p.note = ta.value; saveSoon(); };
      const cv = document.createElement("canvas"); cv.className = "ink";
      if (!p.ink) p.ink = [];
      wrap.appendChild(ta); wrap.appendChild(cv); slot.appendChild(wrap);
      attachInk(cv, () => p.ink, NOTE_W);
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
  function drawInk(strokes, x0, y0, w, h, lw) {
    doc.setDrawColor(11, 42, 111); doc.setLineWidth(lw); doc.setLineCap("round"); doc.setLineJoin("round");
    for (const st of strokes || []) {
      if (!st.length) continue;
      if (st.length === 1) { doc.setFillColor(11, 42, 111); doc.circle(x0 + st[0][0] * w, y0 + st[0][1] * h, lw / 2, "F"); continue; }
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

  // ---- photo pages: 2 per page, gray box, number, yellow note (typed + handwriting) ----
  const BOX_H = 88;
  for (let i = 0; i < b.photos.length; i++) {
    const p = b.photos[i];
    if (i % 2 === 0) { doc.addPage(); y = 18; }
    doc.setFillColor(229, 231, 235); doc.setDrawColor(209, 213, 219); doc.setLineWidth(0.2);
    doc.roundedRect(M, y, CW, BOX_H, 3, 3, "FD");
    const ratio = Math.min((CW - 4) / p.w, (BOX_H - 4) / p.h);
    const iw = p.w * ratio, ih = p.h * ratio;
    doc.addImage(await blobToDataUrl(p.blob), "JPEG", M + (CW - iw) / 2, y + (BOX_H - ih) / 2, iw, ih);
    y += BOX_H + 6;
    doc.setFont("helvetica", "bold"); doc.setFontSize(12); doc.setTextColor(30);
    doc.text(`${i + 1}.`, W / 2, y, { align: "center" });
    y += 3;
    const note = (p.note || "").trim();
    if (note || (p.ink && p.ink.length)) {
      doc.setFillColor(255, 246, 191); doc.rect(M, y, NOTE_W, NOTE_H, "F");
      if (note) {
        doc.setFont("helvetica", "normal"); doc.setFontSize(10); doc.setTextColor(0);
        doc.text(doc.splitTextToSize(note, NOTE_W - 6).slice(0, 4), M + 3, y + 5);
      }
      drawInk(p.ink, M, y, NOTE_W, NOTE_H, 0.4);
    }
    y += NOTE_H + 12;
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
// Strokes are stored as points normalized to 0..1 of their area, so they can be
// redrawn at any screen size and placed exactly in the PDF. Only the pen draws;
// fingers scroll, and a short finger tap focuses the field underneath.
const SHEET_W = 210, SHEET_H = 232;   // mm, page-1 sheet
const NOTE_W = 170, NOTE_H = 24;      // mm, yellow note under each photo
let undoStack = [];                    // [{strokes}] arrays that got a stroke last

function attachInk(canvas, getStrokes, widthMm) {
  let drawing = null;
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
    ctx.lineCap = "round"; ctx.lineJoin = "round"; ctx.strokeStyle = "#0b2a6f";
    ctx.lineWidth = Math.max(1.5, canvas.width / widthMm * 0.45);
    for (const st of getStrokes()) {
      if (st.length < 2) { if (st.length === 1) { ctx.beginPath(); ctx.arc(st[0][0]*canvas.width, st[0][1]*canvas.height, ctx.lineWidth/2, 0, 7); ctx.fillStyle = ctx.strokeStyle; ctx.fill(); } continue; }
      ctx.beginPath();
      ctx.moveTo(st[0][0] * canvas.width, st[0][1] * canvas.height);
      for (let i = 1; i < st.length; i++) ctx.lineTo(st[i][0] * canvas.width, st[i][1] * canvas.height);
      ctx.stroke();
    }
  }
  function pt(e) {
    const r = canvas.getBoundingClientRect();
    return [Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)), Math.min(1, Math.max(0, (e.clientY - r.top) / r.height))];
  }
  let tap = null;
  canvas.addEventListener("pointerdown", (e) => {
    if (e.pointerType === "pen") {
      e.preventDefault();
      try { canvas.setPointerCapture(e.pointerId); } catch (er) {}
      if (document.activeElement && document.activeElement.blur) document.activeElement.blur(); // no keyboard while writing
      drawing = [pt(e)];
      getStrokes().push(drawing);
      redraw();
    } else if (!penActive()) {
      tap = { x: e.clientX, y: e.clientY, t: Date.now() };
    }
  });
  canvas.addEventListener("pointermove", (e) => {
    if (!drawing || e.pointerType !== "pen") return;
    e.preventDefault();
    let evs = e.getCoalescedEvents ? e.getCoalescedEvents() : [];
    if (!evs.length) evs = [e];
    for (const ce of evs) drawing.push(pt(ce));
    redraw();
  });
  const end = (e) => {
    if (drawing) {
      drawing = null;
      undoStack.push(getStrokes());
      saveSoon();
      return;
    }
    // finger tap (not a scroll) on the sheet: focus the text field under the finger
    if (tap && e.pointerType !== "pen" && !penActive() && Math.hypot(e.clientX - tap.x, e.clientY - tap.y) < 10 && Date.now() - tap.t < 500) {
      const el = document.elementsFromPoint(e.clientX, e.clientY).find((x) => x.matches && x.matches("input, textarea"));
      if (el) { el.focus(); if (el.type === "date" && el.showPicker) { try { el.showPicker(); } catch (er) {} } }
    }
    tap = null;
  };
  canvas.addEventListener("pointerup", end);
  canvas.addEventListener("pointercancel", () => { drawing = null; tap = null; });
  new ResizeObserver(resize).observe(canvas);
  canvas._redraw = redraw;
  return redraw;
}

function undoInk() {
  const arr = undoStack.pop();
  if (!arr || !arr.length) return;
  arr.pop();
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
  const markPen = (e) => { if (e.pointerType === "pen") lastPen = Date.now(); };
  for (const t of ["pointerdown", "pointermove", "pointerup", "pointerover"]) document.addEventListener(t, markPen, true);
  const blockTouch = (e) => {
    if (!penActive()) return;
    const isTouch = e.pointerType ? e.pointerType === "touch" : (e.type.startsWith("touch"));
    if (isTouch && e.cancelable) { e.preventDefault(); e.stopPropagation(); }
  };
  document.addEventListener("touchend", blockTouch, { capture: true, passive: false });
  document.addEventListener("click", blockTouch, true);
  document.addEventListener("pointerdown", (e) => { if (e.pointerType === "touch" && penActive()) e.preventDefault(); }, true);
}

async function init() {
  setupPalmRejection();
  const sheet = $("sheet"), wrap = document.createElement("div");
  wrap.className = "sheetwrap"; sheet.parentNode.insertBefore(wrap, sheet); wrap.appendChild(sheet);
  attachInk($("sheetInk"), () => (current ? current.ink : []), SHEET_W);
  window.addEventListener("resize", () => { if (current) fitSheet(); });
  $("btnUndo").onclick = undoInk;
  await openDb();
  // ask Android not to clear our storage when space runs low
  if (navigator.storage && navigator.storage.persist) { try { await navigator.storage.persist(); } catch (e) {} }
  loadLogo();

  $("btnNew").onclick = newBegehung;
  $("btnBack").onclick = showList;
  $("camera").onchange = (e) => { addPhoto(e.target.files[0]); e.target.value = ""; };
  $("btnSend").onclick = sendCurrent;
  $("btnSendToday").onclick = sendToday;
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
