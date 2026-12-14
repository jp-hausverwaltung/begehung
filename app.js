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
  if (!all.length) list.innerHTML = '<div class="empty">Noch keine Begehungen.</div>';
  for (const b of all) {
    const div = document.createElement("div");
    div.className = "item";
    div.innerHTML = `<div class="txt"><div class="t1"></div><div class="t2"></div></div>
      <span class="tag ${b.sentAt ? "sent" : ""}">${b.sentAt ? "gesendet" : "offen"}</span>`;
    div.querySelector(".t1").textContent = b.objekt || "(ohne Objekt)";
    div.querySelector(".t2").textContent = `${deDate(b.datum)} · ${b.photos.length} Fotos`;
    div.onclick = () => openEdit(b.id);
    list.appendChild(div);
  }
  const todays = all.filter((b) => b.datum === todayIso());
  $("btnSendToday").classList.toggle("hidden", todays.length < 2);
}

async function newBegehung() {
  const b = { id: uid(), created: Date.now(), updated: Date.now(), datum: todayIso(), objekt: "", teilnehmer: "", notiz: "", photos: [], sentAt: null };
  await dbPut(b);
  openEdit(b.id);
}

// ---------- edit screen ----------
async function openEdit(id) {
  current = await dbGet(id);
  if (!current) return showList();
  $("listScreen").classList.add("hidden");
  $("editScreen").classList.remove("hidden");
  $("fDatum").value = current.datum;
  $("fObjekt").value = current.objekt;
  $("fTeilnehmer").value = current.teilnehmer;
  $("fNotiz").value = current.notiz;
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
  $("noPhotos").classList.toggle("hidden", current.photos.length > 0);
  current.photos.forEach((p, i) => {
    const card = document.createElement("div");
    card.className = "card";
    card.innerHTML = `<div class="head"><span class="num">Foto ${i + 1}</span><button class="small red">Löschen</button></div>
      <img alt=""><textarea placeholder="Notiz zu Foto ${i + 1}"></textarea>`;
    card.querySelector("img").src = photoUrl(p);
    const ta = card.querySelector("textarea");
    ta.value = p.note || "";
    ta.oninput = () => { p.note = ta.value; saveSoon(); };
    card.querySelector("button").onclick = async () => {
      if (!confirm(`Foto ${i + 1} wirklich löschen?`)) return;
      current.photos.splice(i, 1);
      await saveNow();
      renderPhotos();
    };
    box.appendChild(card);
  });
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
    const cards = $("photos").querySelectorAll(".card");
    cards[cards.length - 1].scrollIntoView({ behavior: "smooth" });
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
  const W = 210, M = 15, CW = W - 2 * M;

  function footer() {
    const n = doc.getNumberOfPages();
    for (let i = 1; i <= n; i++) {
      doc.setPage(i);
      doc.setFontSize(9); doc.setTextColor(120);
      doc.text(`JP Hausverwaltung GmbH · Begehung ${b.objekt || ""} · ${deDate(b.datum)}`, M, 290);
      doc.text(`Seite ${i} von ${n}`, W - M, 290, { align: "right" });
    }
  }

  // page 1: header + fields
  let y = M;
  if (logoData) { doc.addImage(logoData, logoData.startsWith("data:image/jpeg") ? "JPEG" : "PNG", W - M - 25, y, 25, 25); }
  doc.setTextColor(31, 58, 95); doc.setFontSize(20); doc.setFont("helvetica", "bold");
  doc.text("Begehungsprotokoll", M, y + 10);
  doc.setFontSize(11); doc.setFont("helvetica", "normal"); doc.setTextColor(80);
  doc.text("JP Hausverwaltung GmbH", M, y + 17);
  y += 34;

  doc.setTextColor(0); doc.setFontSize(12);
  const rows = [["Datum", deDate(b.datum)], ["Objekt / Adresse", b.objekt], ["Teilnehmer", b.teilnehmer], ["Anzahl Fotos", String(b.photos.length)]];
  for (const [k, v] of rows) {
    doc.setFont("helvetica", "bold"); doc.text(k + ":", M, y);
    doc.setFont("helvetica", "normal");
    const lines = doc.splitTextToSize(v || "-", CW - 45);
    doc.text(lines, M + 45, y);
    y += 7 * lines.length + 2;
  }
  if (b.notiz && b.notiz.trim()) {
    y += 4;
    doc.setFont("helvetica", "bold"); doc.text("Allgemeine Notiz:", M, y); y += 7;
    doc.setFont("helvetica", "normal");
    const lines = doc.splitTextToSize(b.notiz, CW);
    for (const line of lines) { if (y > 280) { doc.addPage(); y = M; } doc.text(line, M, y); y += 6; }
  }

  // photos: 2 per page, each with number and yellow note
  const slotH = 130;     // height per photo slot
  for (let i = 0; i < b.photos.length; i++) {
    const p = b.photos[i];
    if (i % 2 === 0) { doc.addPage(); y = M; }
    doc.setFont("helvetica", "bold"); doc.setFontSize(13); doc.setTextColor(31, 58, 95);
    doc.text(`Foto ${i + 1}`, M, y + 5);
    doc.setTextColor(0);
    const noteLines = p.note && p.note.trim() ? doc.splitTextToSize(p.note, CW - 6).slice(0, 5) : [];
    const noteH = noteLines.length ? noteLines.length * 5 + 5 : 0;
    const maxW = CW, maxH = slotH - 10 - noteH - 4;
    const ratio = Math.min(maxW / p.w, maxH / p.h);
    const iw = p.w * ratio, ih = p.h * ratio;
    const data = await blobToDataUrl(p.blob);
    doc.addImage(data, "JPEG", M + (CW - iw) / 2, y + 8, iw, ih);
    let ny = y + 8 + ih + 3;
    if (noteLines.length) {
      doc.setFillColor(255, 243, 163); doc.rect(M, ny, CW, noteH, "F");
      doc.setFont("helvetica", "normal"); doc.setFontSize(11);
      doc.text(noteLines, M + 3, ny + 5.5);
    }
    y += slotH + 8;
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
  $("btnPhoto").onclick = () => $("camera").click();
  $("camera").onchange = (e) => { addPhoto(e.target.files[0]); e.target.value = ""; };
  $("btnSend").onclick = sendCurrent;
  $("btnSendToday").onclick = sendToday;
  $("btnDelete").onclick = async () => {
    if (!confirm("Sicher? Diese Begehung wird komplett gelöscht.")) return;
    if (!current.sentAt && !confirm("Diese Begehung wurde noch NICHT gesendet. Wirklich löschen?")) return;
    await dbDelete(current.id); current = null; showList();
  };
  bindField("fDatum", "datum");
  bindField("fObjekt", "objekt");
  bindField("fTeilnehmer", "teilnehmer");
  bindField("fNotiz", "notiz");
  // save right away if the app is closed or put in the background
  document.addEventListener("visibilitychange", () => { if (document.hidden) saveNow(); });
  window.addEventListener("pagehide", saveNow);

  if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(() => {});
  showList();
}
init();
