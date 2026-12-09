/* عارض الـ PDF داخل الموقع (pdf.js): يرسم الصفحات كصور بعرض الشاشة مع تكبير وتصغير.
   يدعم أكثر من ملف في نفس الصفحة (مقارنة نسختين): كل ".viewer-pages[data-src]" ملف، والتكبير لهم كلهم.
   ملاحظة: بدون "import" في أول الملف — فيرسيل يحوّل أي ملف .js فيه import/export لصيغة require
   (ما يفهمها المتصفح، والعارض يعلق على "جاري تحميل الملف"). المكتبة تنحمّل بـ import() وقت الحاجة. */

const VENDOR = '/static/vendor/pdfjs/';
const pdfjsReady = import(VENDOR + 'legacy/build/pdf.min.mjs').then((lib) => {
  lib.GlobalWorkerOptions.workerSrc = VENDOR + 'legacy/build/pdf.worker.min.mjs';
  return lib;
});

const containers = Array.from(document.querySelectorAll('.viewer-pages[data-src]'));
const zoomLabel = document.getElementById('zoom-label');
const ZOOMS = [1, 1.5, 2, 3];
// دقة الرسم: بكسل الصورة = بكسل الشاشة بالضبط (بدون تصغير من المتصفح، اللي يخلّي النص مغبّش)،
// وعند التكبير تنرسم الصفحات من جديد بالدقة الجديدة. الحد الأعلى يحمي ذاكرة الجوال.
const MAX_BITMAP_WIDTH = 6000;
const loaded = new Map(); // container -> { pdf, stamp }
let zoomIndex = 0;

/** خانة الحالة لكل ملف: data-status-id، وإلا الخانة العامة */
function statusOf(container) {
  return document.getElementById(container.dataset.statusId || 'viewer-status');
}

function setStatus(container, text, isError) {
  const el = statusOf(container);
  if (!el) return;
  el.textContent = text;
  el.hidden = !text;
  el.classList.toggle('viewer-error', !!isError);
}

function applyZoom() {
  for (const c of containers) c.dataset.zoom = String(ZOOMS[zoomIndex]);
  if (zoomLabel) zoomLabel.textContent = Math.round(ZOOMS[zoomIndex] * 100) + '%';
  for (const [c, doc] of loaded) renderPages(c, doc).catch((e) => console.error(e));
}

const zoomIn = document.getElementById('zoom-in');
const zoomOut = document.getElementById('zoom-out');
if (zoomIn) zoomIn.addEventListener('click', () => { zoomIndex = Math.min(ZOOMS.length - 1, zoomIndex + 1); applyZoom(); });
if (zoomOut) zoomOut.addEventListener('click', () => { zoomIndex = Math.max(0, zoomIndex - 1); applyZoom(); });

function base64ToBytes(base64) {
  const bin = atob(base64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

async function load(container) {
  const res = await fetch(container.dataset.src, {
    headers: { 'x-requested-with': 'fetch', accept: 'application/json' },
    credentials: 'same-origin',
    cache: 'no-store'
  });
  if (res.status === 401) { window.location.href = '/login'; return; }
  if (!res.ok) throw new Error('HTTP ' + res.status);
  const data = await res.json();

  const pdfjsLib = await pdfjsReady;
  const pdf = await pdfjsLib.getDocument({
    data: base64ToBytes(data.base64),
    cMapUrl: VENDOR + 'cmaps/',
    cMapPacked: true,
    standardFontDataUrl: VENDOR + 'standard_fonts/',
    wasmUrl: VENDOR + 'wasm/',
    iccUrl: VENDOR + 'iccs/',
    disableWorkerRendering: true
  }).promise;

  const doc = { pdf, stamp: data.stamp, token: 0 };
  loaded.set(container, doc);
  await renderPages(container, doc);
}

/** يرسم كل صفحات الملف بعرض الحاوية × التكبير، وبدقة الشاشة بالضبط */
async function renderPages(container, doc) {
  const token = ++doc.token; // لو ضغط تكبير ثاني وهو يرسم، الرسم القديم يوقف
  const { pdf, stamp } = doc;
  const zoom = ZOOMS[zoomIndex];
  const dpr = window.devicePixelRatio || 1;
  // -2 = إطار الصفحة (1px كل جهة): عرض الرسم نفسه = بكسل الشاشة بالضبط
  const cssWidth = Math.floor((Math.max(280, container.clientWidth) - 2) * zoom);
  const canvases = [];
  for (let n = 1; n <= pdf.numPages; n++) {
    if (!container.dataset.rendered) setStatus(container, pdf.numPages > 1 ? `جاري عرض الصفحة ${n} من ${pdf.numPages}...` : 'جاري عرض الملف...');
    const page = await pdf.getPage(n);
    const base = page.getViewport({ scale: 1 });
    const bitmapWidth = Math.min(MAX_BITMAP_WIDTH, Math.round(cssWidth * dpr));
    const viewport = page.getViewport({ scale: bitmapWidth / base.width });
    const canvas = document.createElement('canvas');
    canvas.className = 'viewer-page';
    canvas.width = Math.round(viewport.width);
    canvas.height = Math.round(viewport.height);
    canvas.style.width = Math.round(cssWidth) + 'px';
    canvas.style.height = Math.round(cssWidth * viewport.height / viewport.width) + 'px';
    canvas.setAttribute('role', 'img');
    canvas.setAttribute('aria-label', `الصفحة ${n}`);
    await page.render({ canvas, viewport }).promise;
    // الفسح المكتمل: الأسماء وعدد الطرود على آخر صفحة (stamp.js)
    if (stamp && n === pdf.numPages && window.ClearanceStamp) {
      try { await window.ClearanceStamp.draw(page, canvas, viewport, stamp); } catch (e) { console.error(e); }
    }
    if (token !== doc.token) return;
    canvases.push(canvas);
  }
  container.replaceChildren(...canvases);
  container.dataset.rendered = String(pdf.numPages);
  setStatus(container, '');
}

applyZoom();
for (const container of containers) {
  load(container).catch((err) => {
    console.error(err);
    container.dataset.rendered = 'error';
    setStatus(container, 'تعذر عرض الملف هنا. اضغط "تنزيل" لفتحه من الجهاز.', true);
  });
}
