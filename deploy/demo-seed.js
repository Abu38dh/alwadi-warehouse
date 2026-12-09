/**
 * بيانات عرض على المنصة الحقيقية (للعرض على الإدارة). كل شي عليه علامة العرض، وينحذف بعدين من
 * صفحة "بيانات المنصة" ← "حذف بيانات العرض" (src/services/demo.js — نفس الأسماء والعلامات هنا).
 *
 *  - فسوحات بشكل "قائمة الفسوحات" الحقيقي (PDF) لأربع فروع، تنرفع بنفس طريق البرنامج (مفتاح الربط)
 *  - حسابات عرض (demo.*)، موظفين وموصلين، ثم تحريك الفسوحات بحسابات الفروع: تجهيز، جاهز، تسليم بسند
 *  - أرقام العملاء مو لعملاء حقيقيين (تتأكد من قائمة العملاء)، ما عدا 1001 = قروب التجربة
 *
 * التشغيل:  set E2E_ADMIN_USER=admin & set E2E_ADMIN_PASS=... & set DEMO_PASS=...  ثم  .tools\node24\node.exe deploy\demo-seed.js
 */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');

const ROOT = path.join(__dirname, '..');
const SITE = process.env.E2E_SITE || 'https://alwadi-warehouse.vercel.app';
const ADMIN_USER = process.env.E2E_ADMIN_USER;
const ADMIN_PASS = process.env.E2E_ADMIN_PASS;
const DEMO_PASS = process.env.DEMO_PASS; // كلمة مرور حسابات العرض: تنعطى وقت التشغيل (ما تنحفظ في الملف)
const MAIN_ENV = path.join(process.env.LOCALAPPDATA || '', 'AlwadyWhatsApp', 'main.env');
const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const puppeteer = require(path.join(ROOT, 'inovces', 'node_modules', 'puppeteer-core'));
const { DEMO_FILE_PREFIX, DEMO_WORKERS, DEMO_COURIERS } = require(path.join(ROOT, 'warehouse-site-vercel', 'src', 'services', 'demo'));
// رسائل العميل في العرض: بس لعميل قروب التجربة (الباقين ما لهم قروبات، فرسائلهم بتطلع "ما انرسلت")
const MESSAGE_CUSTOMER = '1001';
let restoreMessages = null;
let restoreTestPhone = null; // رقم التجربة لازم يرجع مثل ما كان مهما صار (وإلا الفواتير الحقيقية تروح له) // لو صار خطأ وسط الرفع: إعدادات الرسائل ترجع مثل ما كانت
if (process.env.DEMO_PREVIEW) {
  // معاينة ورقة فسح عرض بدون أي رفع: DEMO_PREVIEW=مسار.pdf
  setImmediate(async () => {
    const chrome = await puppeteer.launch({ executablePath: CHROME, headless: true });
    const page = await chrome.newPage();
    // DEMO_PREVIEW_ORDER / DEMO_PREVIEW_NAME: ورقة فسح بأمر شراء واسم عميل محددين (للطباعة اليدوية على طابعة البرنامج)
    const c = { ...CLEARANCES[0], name: process.env.DEMO_PREVIEW_NAME || CLEARANCES[0].name };
    const items = PARTS.slice(0, 5).map((p, i) => [...p, i + 1]);
    const t = new Date(); const p2 = (n) => String(n).padStart(2, '0');
    const when = `${t.getFullYear()}/${p2(t.getMonth() + 1)}/${p2(t.getDate())} ${p2(t.getHours())}:${p2(t.getMinutes())}:${p2(t.getSeconds())}`;
    await page.setContent(clearanceHtml(c, Number(process.env.DEMO_PREVIEW_ORDER) || 1912101, when, items, SELLERS[0], '0559298411', { contact: 'سلطان', district: 'حي النزهة', serial: '159852', phone2: '0126594011', note: c.name.replace(/^(مؤسسة|شركة|ورشة|مركز)\s+/, '') }), { waitUntil: 'load' });
    fs.writeFileSync(process.env.DEMO_PREVIEW, Buffer.from(await page.pdf({ format: 'A4', printBackground: true, preferCSSPageSize: true })));
    await chrome.close();
    console.log('preview:', process.env.DEMO_PREVIEW);
  });
} else if (!ADMIN_USER || !ADMIN_PASS || !DEMO_PASS) { console.error('E2E_ADMIN_USER / E2E_ADMIN_PASS / DEMO_PASS مطلوبة'); process.exit(2); }

// ---------------------------------------------------------------- البيانات
const BRANCHES = {
  'جدة': { line: 'جده - كيلو 2', account: 'demo.jeddah', label: 'مستودع جدة', workers: ['أحمد', 'خالد'], couriers: ['ناصر', 'تركي'], drivers: ['تركي'] },
  'الرياض': { line: 'الرياض - السلي', account: 'demo.riyadh', label: 'مستودع الرياض', workers: ['فهد', 'سعد'], couriers: ['بندر'], drivers: ['بندر'] },
  'القصيم': { line: 'بريدة - الصناعية', account: 'demo.qassim', label: 'مستودع القصيم', workers: ['عبدالله', 'سلمان'], couriers: [] },
  'خميس مشيط': { line: 'خميس مشيط - الصناعية', account: 'demo.khamis', label: 'مستودع خميس مشيط', workers: ['محمد', 'علي'], couriers: ['سالم'], drivers: ['سالم'] }
};
const SHARED_COURIER = 'يوسف'; // لكل الفروع (مخرج)
// نوع كل اسم: drivers = سواقين، والباقي مخرجين
const kindOf = (b, name) => ((b.drivers || []).includes(name) ? 'driver' : 'outgoing');
// أسماء الأشخاص في العرض: الاسم الأول بس (بدون أسماء عوائل)
const SELLERS = ['117 أحمد', '112 ماجد', '133 سامي', '141 حسن'];
const CONTACTS = ['سلطان', 'فيصل', 'عادل', 'ماجد', 'حمد', 'راشد']; // اسم المندوب عند العميل (اسم أول بس)
const DISTRICTS = ['حي النزهة', 'حي الروابي', 'حي الصناعية', 'حي العزيزية', 'حي الفيصلية'];

const PARTS = [
  ['90915-YZZD4', 'TY-OF-114', 'فلتر زيت تويوتا كامري 2018'], ['04465-33450', 'TY-BP-220', 'فحمات فرامل أمامية تويوتا كامري'],
  ['58101-F2A00', 'HY-BP-310', 'فحمات فرامل أمامية هيونداي النترا'], ['K20R-U11', 'DN-SP-020', 'بواجي دينسو (طقم 4)'],
  ['17801-0H050', 'TY-AF-512', 'فلتر هواء تويوتا كامري'], ['28113-F2000', 'HY-AF-118', 'فلتر هواء هيونداي النترا'],
  ['90916-02586', 'TY-BT-076', 'سير مكينة تويوتا هايلكس'], ['16400-0T040', 'TY-RD-901', 'رديتر ماء تويوتا كورولا'],
  ['48510-80767', 'TY-SH-344', 'مساعد أمامي يمين تويوتا كورولا'], ['54830-2H000', 'HY-SL-122', 'جلدة مقص أمامي هيونداي'],
  ['87139-02090', 'TY-CF-015', 'فلتر مكيف تويوتا'], ['31922-2E900', 'HY-FF-207', 'فلتر ديزل هيونداي'],
  ['26300-35505', 'HY-OF-133', 'فلتر زيت هيونداي سوناتا'], ['04152-YZZA6', 'TY-OF-118', 'فلتر زيت تويوتا لاندكروزر'],
  ['43512-60180', 'TY-BD-450', 'هوب فرامل أمامي تويوتا لاندكروزر'], ['13568-09130', 'TY-TB-232', 'سير توقيت تويوتا'],
  ['98850-2H000', 'HY-WB-061', 'مساحات زجاج هيونداي (زوج)'], ['90080-91180', 'TY-BL-008', 'لمبة إشارة تويوتا']
];

// الفسوحات: الفرع، العميل (رقم واسم)، وش نسوي فيه بعد ما يوصل
const CLEARANCES = [
  { branch: 'جدة', cust: '1001', name: 'مؤسسة النخبة لقطع الغيار', plan: 'handed', note: 'العميل طلب التغليف بكرتون' },
  { branch: 'جدة', cust: '4521', name: 'مركز الفهد لقطع الغيار', plan: 'ready' },
  { branch: 'جدة', cust: '3870', name: 'ورشة الصقر للسيارات', plan: 'preparing' },
  { branch: 'جدة', cust: '5104', name: 'مؤسسة الأمل التجارية', plan: 'preparing' },
  { branch: 'جدة', cust: '2786', name: 'ورشة النجم الذهبي', plan: 'new' },
  { branch: 'الرياض', cust: '4095', name: 'شركة المسار للتجارة', plan: 'handed', delivery: 'driver' },
  { branch: 'الرياض', cust: '7208', name: 'مؤسسة الريان لقطع الغيار', plan: 'ready' },
  { branch: 'الرياض', cust: '3549', name: 'مركز الوفاء للصيانة', plan: 'preparing', note: 'التسليم بعد العصر حسب طلب العميل' },
  { branch: 'الرياض', cust: '5867', name: 'ورشة الإتقان', plan: 'new' },
  { branch: 'القصيم', cust: '6640', name: 'مؤسسة القمة لقطع الغيار', plan: 'handed' },
  { branch: 'القصيم', cust: '2913', name: 'ورشة الخليج', plan: 'preparing' },
  { branch: 'القصيم', cust: '8132', name: 'مركز السلام للسيارات', plan: 'new' },
  { branch: 'خميس مشيط', cust: '2158', name: 'مؤسسة الجنوب لقطع الغيار', plan: 'handed', delivery: 'driver' },
  { branch: 'خميس مشيط', cust: '3664', name: 'ورشة السراة', plan: 'ready' },
  { branch: 'خميس مشيط', cust: '7425', name: 'مركز عسير للصيانة', plan: 'new' },
  // فسح لقروب التجربة يبقى "وصل للمستودع": يتحرّك قدام الإدارة وقت العرض والرسائل توصل القروب لحظتها
  { branch: 'جدة', cust: '1001', name: 'مؤسسة النخبة لقطع الغيار', plan: 'new', live: true }
];

// ---------------------------------------------------------------- أدوات
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const rnd = (seed) => { let s = seed; return () => { s = (s * 9301 + 49297) % 233280; return s / 233280; }; };
function browser(base) {
  let cookie = '';
  async function req(method, url, { form, multipart } = {}) {
    const res = await fetch(base + url, { method, redirect: 'manual', headers: { accept: 'text/html', ...(cookie ? { cookie } : {}), ...(form ? { 'content-type': 'application/x-www-form-urlencoded' } : {}) }, body: multipart || (form ? new URLSearchParams(form).toString() : undefined) });
    for (const c of res.headers.getSetCookie()) if (c.startsWith('wh.sid=')) cookie = c.split(';')[0];
    return res;
  }
  const b = {
    html: async (u) => (await req('GET', u)).text(),
    csrf: async (u) => { const m = /name="_csrf" value="([^"]+)"/.exec(await b.html(u)); if (!m) throw new Error('no csrf ' + u); return m[1]; },
    async post(url, fields, from = url) {
      const r = await req('POST', url, { form: { ...fields, _csrf: await b.csrf(from) } });
      return b.flashOf(r);
    },
    async postFiles(url, fd, from) { fd.append('_csrf', await b.csrf(from)); return b.flashOf(await req('POST', url, { multipart: fd })); },
    async flashOf(r) {
      const loc = r.headers.get('location');
      if (!loc) return { status: r.status, text: '' };
      const h = await b.html(loc);
      const f = /class="alert alert-(\w+) flash"[^>]*>[\s\S]*?<span>([\s\S]*?)<\/span>/.exec(h);
      return { status: r.status, type: f ? f[1] : '', text: f ? f[2] : '' };
    },
    login: async (u, p) => b.post('/login', { username: u, password: p }, '/login')
  };
  return b;
}
function apiKey() {
  const line = fs.readFileSync(MAIN_ENV, 'utf8').split(/\r?\n/).find(l => l.startsWith('WAREHOUSE_API_KEY='));
  if (!line) throw new Error('مفتاح الربط مو موجود في main.env');
  return line.slice('WAREHOUSE_API_KEY='.length).trim();
}
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;');
const decode = (s) => String(s).replace(/&#34;|&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
const EVENTS = ['received', 'preparing', 'prepared', 'handed_to_courier'];
async function readMsgConfig(admin) {
  const h = await admin.html('/admin/whatsapp/messages');
  const max = /name="max_age_minutes"[^>]*value="([0-9]+)"/.exec(h);
  const cfg = { max_age_minutes: max ? max[1] : '60' };
  for (const ev of EVENTS) {
    const en = new RegExp(`name="enabled_${ev}" value="1"( checked)?`).exec(h);
    const tx = new RegExp(`name="text_${ev}"[^>]*>([^<]*)</textarea>`).exec(h);
    if (!tx) throw new Error('ما قدرت أقرأ نص رسالة ' + ev);
    cfg[ev] = { enabled: !!(en && en[1]), text: decode(tx[1]) };
  }
  return cfg;
}
async function readSettingsForm(admin) {
  const h = await admin.html('/admin/whatsapp/settings');
  const field = (name) => { const m = new RegExp(`name="${name}" value="([^"]*)"`).exec(h); return m ? decode(m[1]) : ''; };
  const form = { wh_number: field('wh_number'), delay_seconds: field('delay_seconds') || '5', test_phone: field('test_phone') };
  for (const m of h.matchAll(/name="(send_[a-z_]+)" value="1"( checked)?/g)) if (m[2]) form[m[1]] = '1';
  for (const m of h.matchAll(/name="(wh_branch_[^"]+)" value="([^"]*)"/g)) form[m[1]] = decode(m[2]);
  return form;
}
/** ننتظر لين البرنامج نفسه (على هذا الجهاز) يطبّق رقم التجربة الجديد */
async function waitEngineTestPhone(expected) {
  for (let i = 0; i < 30; i++) {
    try { const j = await (await fetch('http://127.0.0.1:4100/api/settings')).json(); if (String(j.testPhone || '') === String(expected || '')) return true; } catch (_) {}
    await sleep(3000);
  }
  throw new Error(`البرنامج ما طبّق رقم التجربة (${expected || 'فاضي'}) خلال 90 ثانية`);
}
/** الإضافة لازم تكون جديدة: لو الاسم موجود من قبل بنفس الفرع (موظف حقيقي) نوقف، عشان الحذف بعدين ما يلمسه */
function mustAdd(label, r, ok) {
  if (r.text !== ok) throw new Error(`${label}: ${r.text || r.status} — يمكن الاسم موجود من قبل في نفس الفرع؛ ما كمّلت`);
  console.log(`  ${label}: ${r.text}`);
}
function writeMsgConfig(admin, cfg, allOff = false) {
  const f = { max_age_minutes: cfg.max_age_minutes };
  for (const ev of EVENTS) { if (!allOff && cfg[ev].enabled) f[`enabled_${ev}`] = '1'; f[`text_${ev}`] = cfg[ev].text; }
  return admin.post('/admin/whatsapp/messages/status', f, '/admin/whatsapp/messages');
}

/**
 * ورقة "قائمة الفسوحات" بنفس شكل ورقة طابعة المحاسبة الحقيقية (مقاسات inovces/samples/clearance_list_1054.pdf):
 * الرأس بثلاث أعمدة، الجدول (م. / م.ف / رقم القطعة / رقم صنف المورد / الوصف العربي / الكمية / موقع - 1)،
 * وأسفل الصفحة: قام بالتجهيز، قام بالمراجعة، قام بالارسال، والملاحظة.
 * الإحداثيات بالنقطة (A4 = 595×842)، y من أسفل الصفحة مثل ملف الـ PDF.
 */
function clearanceHtml(c, order, stamp, items, seller, phone, extra) {
  const b = BRANCHES[c.branch];
  const [sellerNo, ...sellerName] = String(seller).split(' ');
  const at = (y, size = 9) => `top:${(842 - y - size * 0.82).toFixed(1)}pt`;
  const R = (x) => `right:${(595 - x).toFixed(1)}pt`;
  const rows = items.map((it, i) => `<tr><td class="r">ب${i + 1}</td><td class="r">${i + 1}</td><td class="r ltr">${it[0]}</td><td></td><td class="r">${esc(it[2])}</td><td class="r">${it[3]}</td><td></td></tr>`).join('');
  return `<!doctype html><html dir="rtl"><head><meta charset="utf-8"><style>
    @page { size: A4; margin: 0 }
    html, body { margin: 0; width: 595pt; height: 842pt; }
    body { position: relative; font-family: Tahoma, Arial, sans-serif; font-size: 9pt; color: #000; }
    .t { position: absolute; white-space: nowrap; }
    b { font-weight: bold; }
    .u { text-decoration: underline; }
    table { position: absolute; top: 147pt; left: 35pt; width: 525pt; border-collapse: collapse; table-layout: fixed; }
    th, td { border: 0.8pt solid #000; padding: 0 4pt; height: 23pt; font-size: 9pt; overflow: hidden; white-space: nowrap; }
    th { height: 21pt; font-weight: bold; text-align: center; }
    td.r { text-align: right; }
    .ltr { direction: ltr; }
  </style></head><body>
    <div class="t" style="${at(797)};${R(562)}">شركة الوادي لقطع غيار السيارات</div>
    <div class="t" style="${at(780)};${R(562)}">${esc(b.line)}</div>
    <div class="t" style="${at(762)};${R(562)}">رقم أمر الشراء: <b>${order}</b></div>
    <div class="t" style="${at(746)};${R(562)}">العميل : <b>${c.cust}</b>&nbsp;&nbsp;&nbsp;<b>${esc(c.name)}</b></div>
    <div class="t" style="${at(729)};${R(562)}"><b>${esc(extra.contact)}</b></div>
    <div class="t" style="${at(711)};${R(562)}"><b>${esc(extra.district)}</b></div>

    <div class="t" style="${at(797)};${R(304)}">قائمة الفسوحات</div>
    <div class="t u" style="${at(780)};${R(304)}">${esc(b.line)}</div>
    <div class="t" style="${at(746)};${R(300)}">البائع : <b>${esc(sellerNo)}</b></div>
    <div class="t" style="${at(729)};${R(300)}"><b>${esc(sellerName.join(' '))}</b></div>
    <div class="t" style="${at(711)};${R(318)}">الهاتف <b>${phone}</b></div>

    <div class="t" style="${at(797)};${R(159)}">التاريخ : <b>${stamp}</b></div>
    <div class="t" style="${at(780)};${R(159)}">صفحة 1 من 1</div>
    <div class="t" style="${at(762)};${R(159)}">رقم التسلسل : <b>${extra.serial}</b></div>
    <div class="t" style="${at(711)};${R(159)}"><b>${extra.phone2}</b></div>

    <table>
      <colgroup><col style="width:26pt"><col style="width:31pt"><col style="width:123pt"><col style="width:80pt"><col style="width:179.5pt"><col style="width:35.5pt"><col style="width:50pt"></colgroup>
      <tr><th>م.</th><th>م.ف</th><th>رقم القطعة</th><th>رقم صنف المورد</th><th>الوصف العربي</th><th>الكمية</th><th>موقع - 1</th></tr>
      ${rows}
    </table>

    <div class="t" style="${at(64)};${R(562)}">قام بالتجهيز :</div>
    <div class="t" style="${at(64)};${R(320)}">قام بالمراجعة:</div>
    <div class="t" style="${at(64)};${R(77)}">قام بالارسال :</div>
    <div class="t" style="${at(53)};${R(562)}">ملاحظة : ${esc(extra.note)}</div>
  </body></html>`;
}

function receiptHtml(c, order, courier) {
  return `<!doctype html><html dir="rtl"><head><meta charset="utf-8"><style>
    body{font-family:Arial;background:#f4f1ea;margin:0;padding:26px}
    .r{background:#fff;border:2px solid #333;padding:22px 26px;width:560px;line-height:2.1;font-size:17px}
    h2{margin:0 0 8px;text-align:center}.sig{margin-top:18px;border-top:1px dashed #555;padding-top:6px}
    .ink{font-family:'Segoe Script','Brush Script MT',cursive;font-size:26px;color:#1d3a8a;margin-right:12px}
  </style></head><body><div class="r"><h2>سند استلام بضاعة</h2>
  رقم الطلب: ${order}<br>العميل: ${esc(c.name || '-')} (${c.cust || '-'})<br>استلمت البضاعة كاملة وبحالة سليمة.<br>
  اسم المستلم (المندوب): ${esc(courier)}<div class="sig">التوقيع: <span class="ink">${esc(courier.split(' ')[0])}</span></div></div></body></html>`;
}

// ---------------------------------------------------------------- التشغيل
if (!process.env.DEMO_PREVIEW) (async () => {
  const list = new Set(require(path.join(ROOT, 'inovces', 'customers-list.default.json')).customers.map(c => String(c.number).replace(/^0+/, '')));
  const real = CLEARANCES.filter(c => c.cust && c.cust !== '1001' && list.has(c.cust));
  if (real.length) throw new Error('أرقام عملاء حقيقيين في بيانات العرض: ' + real.map(c => c.cust).join(', '));

  // كل موظف/موصل في العرض لازم يكون في قائمة الحذف (بنفس الفرع)
  const has = (list, b, n) => list.some(([lb, ln]) => lb === b && ln === n);
  for (const [branch, b] of Object.entries(BRANCHES)) {
    for (const w of b.workers) if (!has(DEMO_WORKERS, branch, w)) throw new Error(`موظف مو في قائمة الحذف: ${w} (${branch})`);
    for (const c of b.couriers) if (!has(DEMO_COURIERS, branch, c)) throw new Error(`موصل مو في قائمة الحذف: ${c} (${branch})`);
  }
  if (!has(DEMO_COURIERS, '', SHARED_COURIER)) throw new Error('الموصل المشترك مو في قائمة الحذف');

  const admin = browser(SITE);
  const login = await admin.login(ADMIN_USER, ADMIN_PASS);
  if (login.status !== 302) throw new Error('دخول الإدارة فشل');
  console.log('✓ دخول الإدارة');

  // ---- الحسابات
  const r0 = await admin.post('/admin/users', { full_name: 'مدير العمليات (عرض)', username: 'demo.manager', role: 'admin', password: DEMO_PASS, password2: DEMO_PASS }, '/admin/users');
  console.log('حساب demo.manager:', r0.text);
  for (const [branch, b] of Object.entries(BRANCHES)) {
    const r = await admin.post('/admin/users', { full_name: b.label, username: b.account, role: 'warehouse', branch, password: DEMO_PASS, password2: DEMO_PASS }, '/admin/users');
    console.log(`حساب ${b.account}:`, r.text);
    for (const w of b.workers) mustAdd(`موظف ${w}`, await admin.post('/admin/workers', { name: w, branch }, '/admin/couriers'), 'تمت إضافة الموظف.');
    for (const c of b.couriers) mustAdd(`${kindOf(b, c) === 'driver' ? 'سواق' : 'مخرج'} ${c}`, await admin.post('/admin/couriers', { name: c, phone: '05' + String(50000000 + Math.floor(Math.random() * 9999999)).slice(0, 8), branch, kind: kindOf(b, c) }, '/admin/couriers'), 'تمت إضافة الموصل.');
  }
  mustAdd(`مخرج ${SHARED_COURIER}`, await admin.post('/admin/couriers', { name: SHARED_COURIER, phone: '0551234870', branch: '', kind: 'outgoing' }, '/admin/couriers'), 'تمت إضافة الموصل.');

  // ---- رسائل العملاء: نحفظ الإعدادات ونوقفها وقت رفع وتحريك فسوحات العرض (ترجع بعدها)
  const msgConfig = await readMsgConfig(admin);
  console.log('إعدادات الرسائل الحالية:', EVENTS.filter(ev => msgConfig[ev].enabled).join('، ') || 'كلها موقفة');
  console.log('إيقاف مؤقت للرسائل:', (await writeMsgConfig(admin, msgConfig, true)).text);
  restoreMessages = () => writeMsgConfig(admin, msgConfig);

  // ---- ملفات الفسوحات + السندات
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'alwadi-demo-'));
  const chrome = await puppeteer.launch({ executablePath: CHROME, headless: true });
  const page = await chrome.newPage();
  const key = apiKey();
  const r = rnd(20261208);
  const today = new Date();
  const created = [];
  let order = 1912101;
  for (const c of CLEARANCES) {
    const n = 2 + Math.floor(r() * 6);
    const items = [];
    const used = new Set();
    while (items.length < n) { const i = Math.floor(r() * PARTS.length); if (used.has(i)) continue; used.add(i); items.push([...PARTS[i], 1 + Math.floor(r() * 6)]); }
    const qty = items.reduce((s, it) => s + it[3], 0);
    const p2 = (n) => String(n).padStart(2, '0');
    const t = new Date(today.getTime() - Math.floor(r() * 90) * 60000);
    const date = `${t.getFullYear()}/${p2(t.getMonth() + 1)}/${p2(t.getDate())} ${p2(t.getHours())}:${p2(t.getMinutes())}:${p2(t.getSeconds())}`;
    const seller = SELLERS[Math.floor(r() * SELLERS.length)];
    const phone = '05' + String(Math.floor(10000000 + r() * 89999999));
    const extra = {
      contact: CONTACTS[Math.floor(r() * CONTACTS.length)],
      district: DISTRICTS[Math.floor(r() * DISTRICTS.length)],
      serial: String(159000 + Math.floor(r() * 900)),
      phone2: '01' + String(Math.floor(20000000 + r() * 79999999)),
      note: c.name.replace(/^(مؤسسة|شركة|ورشة|مركز)s+/, '')
    };
    await page.setContent(clearanceHtml(c, order, date, items, seller, phone, extra), { waitUntil: 'load' });
    const pdf = Buffer.from(await page.pdf({ format: 'A4', printBackground: true, preferCSSPageSize: true }));
    const meta = {
      doc_type: 'clearance', doc_no: String(order), sales_order_no: String(order),
      customer_number: c.cust || null, customer_name: c.name || null,
      doc_date: today.toISOString().slice(0, 10), sent_at: new Date().toISOString(),
      // علامة العرض في اسم الملف (ما يظهر في الموقع)، والجهاز اسم عادي
      source_device: `محاسبة ${c.branch}`, branch: c.branch, file_name: `${DEMO_FILE_PREFIX}Print_${order}.pdf`,
      sha256: crypto.createHash('sha256').update(pdf).digest('hex'),
      items_count: items.length, items_qty: qty,
      meta_problems: []
    };
    const fd = new FormData();
    fd.append('meta', JSON.stringify(meta));
    fd.append('pdf', new Blob([pdf], { type: 'application/pdf' }), `Print_${order}.pdf`);
    const up = await fetch(`${SITE}/api/integration/documents`, { method: 'POST', headers: { authorization: `Bearer ${key}` }, body: fd });
    const j = await up.json();
    if (!j.ok) throw new Error('رفع الفسح فشل: ' + JSON.stringify(j));
    created.push({ ...c, id: j.id, order, items: items.length, qty });
    console.log(`✓ فسح ${order} (#${j.id}) — ${c.branch} — ${c.cust || 'بدون رقم عميل'} — ${items.length} أصناف/${qty} قطعة`);
    order += 1 + Math.floor(r() * 7);
  }

  // ---- تحريك الفسوحات بحسابات الفروع
  const sessions = {};
  for (const [branch, b] of Object.entries(BRANCHES)) {
    sessions[branch] = browser(SITE);
    const l = await sessions[branch].login(b.account, DEMO_PASS);
    if (l.status !== 302) throw new Error('دخول ' + b.account + ' فشل');
  }
  const messagesOf = async (id) => [...(await admin.html(`/documents/${id}`)).matchAll(/<li class="msg-row">([\s\S]*?)<\/li>/g)]
    .map(m => ({ event: decode((/class="item-meta">([^<·]*)/.exec(m[1]) || [])[1] || '').trim(), state: (/msg-state msg-(\w+)/.exec(m[1]) || [])[1] || '' }));
  const waitSent = async (id, eventRe) => {
    for (let i = 0; i < 40; i++) {
      const m = (await messagesOf(id)).find(x => eventRe.test(x.event));
      if (m && m.state === 'sent') return 'انرسلت';
      if (m && m.state && m.state !== 'pending') return m.state;
      await sleep(4000);
    }
    return 'ما وصلت النتيجة خلال الوقت';
  };
  async function move(c, { waitMessages = false } = {}) {
    const s = sessions[c.branch];
    const b = BRANCHES[c.branch];
    const doc = `/documents/${c.id}`;
    if (c.plan === 'new') return;
    const worker = b.workers[c.id % b.workers.length];
    await s.post(`${doc}/advance`, { expected_status: 'received', worker_name: worker }, doc);
    if (waitMessages) console.log(`   رسالة "قيد التجهيز": ${await waitSent(c.id, /تجهيز/)}`);
    if (c.note) await s.post(`${doc}/notes`, { kind: 'note', text: c.note }, doc);
    if (c.shortage) await s.post(`${doc}/notes`, { kind: 'shortage', text: c.shortage }, doc);
    if (c.closeShortage) {
      const m = /\/documents\/\d+\/shortages\/(\d+)\/close/.exec(await s.html(doc));
      if (m) await s.post(`${doc}/shortages/${m[1]}/close`, { resolution: c.closeShortage }, doc);
    }
    if (c.plan === 'preparing') { console.log(`→ #${c.id} قيد التجهيز (${worker})`); return; }
    // المشيك: موظف ثاني من نفس الفرع (غير اللي جهّز)
    const checker = b.workers.find(x => x !== worker) || worker;
    const fin = await s.post(`${doc}/advance`, { expected_status: 'preparing', checker_name: checker, parcels_count: String(1 + (c.id % 4)) }, doc);
    if (!/تمت المراجعة/.test(fin.text)) throw new Error(`تمت المراجعة #${c.id} فشل: ${fin.text}`);
    if (c.plan === 'ready') { console.log(`→ #${c.id} جاهز (المشيك ${checker})`); return; }
    // التسليم: مخرج (اسمه + سند) أو سواق (اسمه بس)
    const delivery = c.delivery || 'outgoing';
    const courier = b.couriers.find(n => kindOf(b, n) === delivery) || SHARED_COURIER;
    const fd = new FormData();
    fd.append('doc_ids', String(c.id));
    fd.append('delivery_type', delivery);
    fd.append('courier_name', courier);
    if (delivery === 'outgoing') {
      await page.setViewport({ width: 640, height: 420 });
      await page.setContent(receiptHtml(c, c.order, courier), { waitUntil: 'load' });
      const jpg = Buffer.from(await page.screenshot({ type: 'jpeg', quality: 80, fullPage: true }));
      fd.append('receipt', new Blob([jpg], { type: 'image/jpeg' }), 'receipt.jpg');
    }
    const h = await s.postFiles('/handover', fd, doc);
    if (!/تم تسليم/.test(h.text)) throw new Error(`التسليم #${c.id} فشل: ${h.text}`);
    console.log(`→ #${c.id} ${h.text}`);
    if (waitMessages) console.log(`   رسالة "تم الشحن": ${await waitSent(c.id, /شحن|سُلّم/)}`);
  }

  try {
    // فسوحات العملاء اللي ما لهم قروبات: الرسائل موقفة، بس سند التسليم يروح للعميل دائماً (بالتصميم).
    // عشان ما يطلع "ما انرسلت": رقم التجربة = رقم البرنامج نفسه وقت تحريكها، فالسندات توصل له هو بس.
    const settingsForm = await readSettingsForm(admin);
    const live = JSON.parse(await admin.html('/admin/whatsapp/live.json'));
    if (!live.phone) throw new Error('ما عرفت رقم البرنامج');
    restoreTestPhone = async () => {
      const r = await admin.post('/admin/whatsapp/settings', settingsForm, '/admin/whatsapp/settings');
      await waitEngineTestPhone(settingsForm.test_phone);
      return r;
    };
    console.log('رقم التجربة مؤقتاً:', (await admin.post('/admin/whatsapp/settings', { ...settingsForm, test_phone: live.phone }, '/admin/whatsapp/settings')).text);
    await waitEngineTestPhone(live.phone);
    // كل فسوحات العرض تتحرّك بهدوء (ولا رسالة لقروب العميل). القروب يوصله بس اللي يتحرّك قدام الإدارة وقت العرض.
    const others = created;
    for (const c of others) await move(c);
    for (const c of others.filter(x => x.plan === 'handed' && (x.delivery || 'outgoing') === 'outgoing')) console.log(`   سند #${c.id}: ${await waitSent(c.id, /شحن|سُلّم/)}`);
  } finally {
    if (restoreTestPhone) { const r = await restoreTestPhone(); console.log('رقم التجربة رجع مثل ما كان:', r.text); restoreTestPhone = null; }
    const r = await writeMsgConfig(admin, msgConfig);
    console.log('رسائل العملاء رجعت لإعداداتها:', r.text);
    restoreMessages = null;
  }

  // صورة سند جاهزة على سطح المكتب لفسح العرض الحي (تنرفع وقت "سُلّم للموصل")
  for (const c of created.filter(x => x.live)) {
    await page.setViewport({ width: 640, height: 420 });
    await page.setContent(receiptHtml(c, c.order, BRANCHES[c.branch].couriers.find(n => kindOf(BRANCHES[c.branch], n) === 'outgoing') || SHARED_COURIER), { waitUntil: 'load' });
    const file = path.join(os.homedir(), 'Desktop', `سند عرض ${c.order}.jpg`);
    fs.writeFileSync(file, Buffer.from(await page.screenshot({ type: 'jpeg', quality: 85, fullPage: true })));
    console.log(`فسح العرض الحي: ${c.order} (#${c.id}) — السند: ${file}`);
  }
  await chrome.close();
  fs.rmSync(out, { recursive: true, force: true });
  console.log(`\nتم: ${created.length} فسح عرض. كلمة مرور حسابات العرض: ${DEMO_PASS}`);
})().catch(async (e) => {
  console.error('فشل:', e.message);
  if (restoreTestPhone) {
    try { await restoreTestPhone(); console.log('رجّعت رقم التجربة مثل ما كان'); } catch (_) { console.error('!! رجّع رقم التجربة يدوياً من إعدادات واتساب — وإلا الفواتير الحقيقية تروح له'); }
  }
  if (restoreMessages) {
    try { console.log('رجّعت إعدادات رسائل العملاء:', (await restoreMessages()).text); } catch (_) { console.error('!! رجّع إعدادات رسائل العملاء يدوياً من صفحة الرسائل'); }
  }
  process.exit(1);
});
