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
  showSaved("ok");
  renderPhotos();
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
      const ta = document.createElement("textarea");
      ta.placeholder = `Notiz zu Foto ${i + 1}`; ta.value = p.note || "";
      ta.oninput = () => { p.note = ta.value; saveSoon(); };
      slot.appendChild(ta);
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

  // ---- page 1 ----
  let y = 22;
  if (logoData) doc.addImage(logoData, logoData.startsWith("data:image/jpeg") ? "JPEG" : "PNG", W - M - 22, 14, 22, 22);
  doc.setTextColor(50); doc.setFont("helvetica", "bold"); doc.setFontSize(20);
  doc.text("BEGEHUNG", M, y);
  doc.setFont("helvetica", "normal"); doc.setFontSize(9); doc.setTextColor(80);
  doc.text("JP Hausverwaltung GmbH", M, y + 5);
  y += 18;

  const rows = [["Datum:", deDate(b.datum)], ["Objekt (Nr. + Adresse):", b.objekt], ["Wohnung / Bereich:", b.bereich], ["Anwesend:", b.anwesend], ["Anlass:", b.anlass]];
  const VX = M + 55;
  for (const [k, v] of rows) {
    doc.setFont("helvetica", "bold"); doc.setFontSize(10); doc.setTextColor(40);
    doc.text(k, M, y);
    doc.setFont("helvetica", "normal"); doc.setFontSize(11); doc.setTextColor(0);
    const lines = doc.splitTextToSize(v || "", W - M - VX);
    lines.forEach((ln, i) => {
      doc.text(ln, VX + 1, y - 1 + i * 6);
      doc.setDrawColor(...LINE); doc.setLineWidth(0.2); doc.line(VX, y + 1 + i * 6, W - M, y + 1 + i * 6);
    });
    if (!lines.length) { doc.setDrawColor(...LINE); doc.line(VX, y + 1, W - M, y + 1); }
    y += Math.max(1, lines.length) * 6 + 4;
  }

  function section(title, text, minLines) {
    y = newPageIfNeeded(y + 4, 20);
    doc.setFont("helvetica", "bold"); doc.setFontSize(11); doc.setTextColor(40);
    doc.text(title, M, y); y += 3;
    doc.setFont("helvetica", "normal"); doc.setFontSize(11); doc.setTextColor(0);
    const lines = doc.splitTextToSize(text || "", CW);
    const n = Math.max(minLines, lines.length);
    for (let i = 0; i < n; i++) {
      y = newPageIfNeeded(y, 9);
      y += 8;
      if (lines[i]) doc.text(lines[i], M + 1, y - 1.5);
      doc.setDrawColor(...LINE); doc.setLineWidth(0.2); doc.line(M, y, W - M, y);
    }
    y += 6;
  }
  section("FESTSTELLUNGEN", b.feststellungen, 5);
  section("NÄCHSTE SCHRITTE (Was / Wer / Bis wann)", b.schritte, 3);
  section("NOTIZEN", b.notizen, 4);

  // ---- photo pages: 2 per page, gray box, number, yellow note ----
  const BOX_H = 95;
  for (let i = 0; i < b.photos.length; i++) {
    const p = b.photos[i];
    if (i % 2 === 0) { doc.addPage(); y = 18; }
    doc.setFillColor(229, 231, 235); doc.setDrawColor(209, 213, 219);
    doc.roundedRect(M, y, CW, BOX_H, 3, 3, "FD");
    const ratio = Math.min((CW - 4) / p.w, (BOX_H - 4) / p.h);
    const iw = p.w * ratio, ih = p.h * ratio;
    doc.addImage(await blobToDataUrl(p.blob), "JPEG", M + (CW - iw) / 2, y + (BOX_H - ih) / 2, iw, ih);
    y += BOX_H + 6;
    doc.setFont("helvetica", "bold"); doc.setFontSize(12); doc.setTextColor(30);
    doc.text(`${i + 1}.`, W / 2, y, { align: "center" });
    y += 3;
    const note = (p.note || "").trim();
    if (note) {
      doc.setFont("helvetica", "normal"); doc.setFontSize(10);
      const lines = doc.splitTextToSize(note, CW - 6).slice(0, 3);
      const nh = lines.length * 4.6 + 4;
      doc.setFillColor(255, 243, 163); doc.rect(M, y, CW, nh, "F");
      doc.setTextColor(0); doc.text(lines, M + 3, y + 5);
      y += nh;
    }
    y += 12;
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

async function init() {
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
