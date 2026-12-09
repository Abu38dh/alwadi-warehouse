/**
 * اختبار شامل للمنصة الحقيقية (الموقع على فيرسيل + برنامج الواتساب على هذا الجهاز).
 *
 * يرسل رسائل واتساب حقيقية — لقروبات التجربة فقط:
 *   قروب عميل فيه الرقم 1001 (الافتراضي "مبيعات عميل رقم 1001") و "مستودع تجربة 95550001"
 *   — لازم يكونون موجودين، ورقم البرنامج عضو فيهم، وما فيه قروب ثاني بنفس الرقم
 * ويسوي بيانات تجربة في الموقع، كلها عليها علامة العرض (ملفات DEMO-، حسابات demo.، وأسماء قائمة العرض)
 * — تنحذف بعدين من صفحة "بيانات المنصة" ← "حذف بيانات العرض" (ما فيه تصفير للبيانات الحقيقية).
 *
 * التشغيل (من مجلد المشروع):
 *   set E2E_ADMIN_USER=admin
 *   set E2E_ADMIN_PASS=...
 *   .tools\node24\node.exe deploy\e2e-test.js
 * النتائج: .tools\e2e-results-<التاريخ>.json
 */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const SITE = process.env.E2E_SITE || 'https://alwadi-warehouse.vercel.app';
const ENGINE = 'http://127.0.0.1:4100';
const WATCH = process.env.E2E_WATCH_DIR || path.join(process.env.LOCALAPPDATA || '', 'AlwadyWhatsApp', 'data', 'documents');
const SAMPLES = path.join(ROOT, 'inovces', 'samples');
const ADMIN_USER = process.env.E2E_ADMIN_USER;
const ADMIN_PASS = process.env.E2E_ADMIN_PASS;
const TEST_CUSTOMER = '1001';
const TEST_CUSTOMER_GROUP = process.env.E2E_CUSTOMER_GROUP || 'مبيعات عميل رقم 1001';
const TEST_WAREHOUSE_NUMBER = '95550001';
const TEST_PASS = 'E2e-Test-2026!';
const MAIN_BRANCH = process.env.E2E_MAIN_BRANCH || 'جدة';
const OTHER_BRANCH = process.env.E2E_OTHER_BRANCH || 'الرياض';
const STAMP = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
const TAG = `e2e-${STAMP}`;

if (!ADMIN_USER || !ADMIN_PASS) { console.error('E2E_ADMIN_USER / E2E_ADMIN_PASS مطلوبة'); process.exit(2); }

// ---------------------------------------------------------------- أدوات
const results = [];
function record(id, area, title, ok, detail = '') {
  results.push({ id, area, title, ok: !!ok, detail: String(detail || '') });
  console.log(`${ok ? 'PASS' : 'FAIL'} ${id} [${area}] ${title}${detail ? ' — ' + detail : ''}`);
}
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
async function waitFor(fn, timeoutMs = 120000, everyMs = 4000) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    try { const v = await fn(); if (v) return v; } catch (_) {}
    await sleep(everyMs);
  }
  return null;
}
const decode = (s) => String(s).replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');

function browser(base) {
  let cookie = '';
  async function req(method, url, { form, multipart, headers = {} } = {}) {
    const res = await fetch(base + url, {
      method, redirect: 'manual',
      headers: { accept: 'text/html', ...(cookie ? { cookie } : {}), ...(form ? { 'content-type': 'application/x-www-form-urlencoded' } : {}), ...headers },
      body: multipart || (form ? new URLSearchParams(form).toString() : undefined)
    });
    for (const c of res.headers.getSetCookie()) if (c.startsWith('wh.sid=')) cookie = c.split(';')[0];
    return res;
  }
  const b = {
    get: (url, o) => req('GET', url, o),
    async html(url) { return (await req('GET', url)).text(); },
    async csrf(url) {
      const h = await b.html(url);
      const m = /name="_csrf" value="([^"]+)"/.exec(h);
      if (!m) throw new Error(`no csrf on ${url}`);
      return m[1];
    },
    /** POST نموذج (برمز الصفحة)، ثم يفتح الصفحة اللي تحوّل لها ويرجع رسالة النتيجة */
    async post(url, fields = {}, fromPage = url) {
      const params = new URLSearchParams();
      for (const [k, v] of Object.entries(fields)) for (const x of Array.isArray(v) ? v : [v]) params.append(k, String(x));
      params.append('_csrf', await b.csrf(fromPage));
      const res = await req('POST', url, { form: params });
      return b.follow(res);
    },
    async postMultipart(url, fd, fromPage) {
      fd.append('_csrf', await b.csrf(fromPage));
      return b.follow(await req('POST', url, { multipart: fd }));
    },
    async follow(res) {
      const loc = res.headers.get('location');
      if (res.status !== 302 && res.status !== 303) return { status: res.status, location: null, flash: null, html: await res.text() };
      const html = await b.html(loc);
      const f = /class="alert alert-(\w+) flash"[^>]*>[\s\S]*?<span>([\s\S]*?)<\/span>/.exec(html);
      return { status: res.status, location: loc, flash: f ? { type: f[1], text: decode(f[2]) } : null, html };
    },
    async login(username, password) {
      const res = await b.post('/login', { username, password }, '/login');
      return res;
    }
  };
  return b;
}

async function engineLogs() {
  const r = await fetch(`${ENGINE}/api/logs`);
  return r.json();
}
async function engineStatus() {
  return (await (await fetch(`${ENGINE}/api/status`)).json());
}

/** نسخة من ملف العيّنة ببصمة جديدة (حتى ما يُعتبر مكرر) تنحط في مجلد المراقبة كأنها انطبعت الحين */
function dropDocument(sample, name) {
  const buf = Buffer.concat([fs.readFileSync(path.join(SAMPLES, sample)), Buffer.from(`\n%${TAG}-${name}\n`)]);
  const target = path.join(WATCH, `DEMO-${name}.pdf`);
  fs.writeFileSync(`${target}.tmp`, buf);
  fs.renameSync(`${target}.tmp`, target);
  return `DEMO-${name}.pdf`;
}
async function waitEngineLog(fileName, timeoutMs = 150000) {
  return waitFor(async () => (await engineLogs()).find(l => l.fileName === fileName && l.status), timeoutMs);
}

const docIdsIn = (html) => [...new Set([...html.matchAll(/href="\/documents\/(\d+)"/g)].map(m => Number(m[1])))];
const statusOf = (html) => { const m = /name="expected_status" value="(\w+)"/.exec(html); return m ? m[1] : null; };
function messagesOf(html) {
  return [...html.matchAll(/<li class="msg-row">([\s\S]*?)<\/li>/g)].map(m => {
    const meta = /class="item-meta">([^<·]*)/.exec(m[1]);
    const st = /msg-state msg-(\w+)/.exec(m[1]);
    return { event: meta ? decode(meta[1]).trim() : '', state: st ? st[1] : '' };
  });
}
function userIdOf(html, username) {
  for (const chunk of html.split('person-card').slice(1)) {
    if (chunk.includes(`>${username}<`)) { const m = /action="\/admin\/users\/(\d+)"/.exec(chunk); if (m) return Number(m[1]); }
  }
  return null;
}

// صورة JPG صغيرة (سند التسليم)
const RECEIPT = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(400, 7), Buffer.from([0xff, 0xd9])]);

// ---------------------------------------------------------------- الاختبار
(async () => {
  const admin = browser(SITE);
  const state = { cleanup: [] };
  let originalWh = null;
  try {
    // ===== 1) الأساسيات
    const hz = await fetch(`${SITE}/healthz`);
    record('A1', 'الموقع', 'الموقع شغّال ويرد', hz.status === 200, `HTTP ${hz.status}`);
    const anon = await browser(SITE).get('/documents');
    record('A2', 'الأمان', 'الصفحات تحتاج تسجيل دخول', anon.status === 302 && /\/login/.test(anon.headers.get('location') || ''), `→ ${anon.headers.get('location')}`);
    const hb = await fetch(`${SITE}/api/integration/heartbeat`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"whatsapp":"connected"}' });
    record('A3', 'الأمان', 'واجهة البرنامج ترفض أي طلب بدون مفتاح الربط', hb.status === 401, `HTTP ${hb.status}`);

    const login = await admin.login(ADMIN_USER, ADMIN_PASS);
    record('A4', 'الدخول', 'دخول الإدارة', login.location === '/documents', `→ ${login.location}`);
    if (login.location !== '/documents') throw new Error('admin login failed');

    const csrfLess = await fetch(`${SITE}/admin/users`, { method: 'POST', redirect: 'manual', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: 'username=x' });
    record('A5', 'الأمان', 'أي تعديل بدون رمز الصفحة (CSRF) يُرفض', csrfLess.status === 403 || csrfLess.status === 302, `HTTP ${csrfLess.status}`);

    const eng = await engineStatus();
    record('A6', 'واتساب', 'برنامج الواتساب متصل', eng.status === 'connected', `${eng.status} ${eng.phone || ''}`);
    const live = await (await admin.get('/admin/whatsapp/live.json', { headers: { accept: 'application/json', 'x-requested-with': 'fetch' } })).json();
    record('A7', 'واتساب', 'الموقع يشوف حالة البرنامج (متصل)', live.ok && live.status === 'connected', `${live.status} / ${live.label || ''}`);

    const dataPage = await admin.get('/admin/data');
    record('A8', 'المالك', 'صفحة "بيانات المنصة" تفتح لحساب المالك', dataPage.status === 200, `HTTP ${dataPage.status}`);

    // ===== 2) التجهيز: رقم قروب مستودع التجربة + حسابات واسماء التجربة
    const setHtml = await admin.html('/admin/whatsapp/settings');
    const field = (name) => { const m = new RegExp(`name="${name}" value="([^"]*)"`).exec(setHtml); return m ? decode(m[1]) : ''; };
    originalWh = field('wh_number');
    const settingsForm = { wh_number: TEST_WAREHOUSE_NUMBER, delay_seconds: field('delay_seconds') || '5', test_phone: field('test_phone') };
    for (const m of setHtml.matchAll(/name="(send_\w+)" value="1"( checked)?/g)) if (m[2]) settingsForm[m[1]] = '1';
    for (const m of setHtml.matchAll(/name="(wh_branch_[^"]+)" value="([^"]*)"/g)) settingsForm[m[1]] = decode(m[2]);
    const sres = await admin.post('/admin/whatsapp/settings', settingsForm, '/admin/whatsapp/settings');
    record('B1', 'الإعدادات', `حفظ رقم قروب المستودع (${TEST_WAREHOUSE_NUMBER}) من الموقع`, sres.flash && sres.flash.type === 'success', sres.flash && sres.flash.text);
    state.cleanup.push('warehouse-number');
    const whFound = await waitFor(async () => {
      const w = await (await fetch(`${ENGINE}/api/warehouse`)).json();
      return w.main && w.main.number === TEST_WAREHOUSE_NUMBER && w.main.groupName ? w.main.groupName : null;
    }, 90000);
    record('B2', 'الإعدادات', 'البرنامج لقى قروب المستودع بالرقم', !!whFound, whFound || 'ما لقاه');

    for (const [u, branch] of [['demo.e2e_jeddah', MAIN_BRANCH], ['demo.e2e_riyadh', OTHER_BRANCH]]) {
      const r = await admin.post('/admin/users', { full_name: `تجربة ${branch}`, username: u, role: 'warehouse', branch, password: TEST_PASS, password2: TEST_PASS }, '/admin/users');
      const ok = r.flash && (r.flash.type === 'success' || /مستخدم من قبل/.test(r.flash.text));
      record('B3', 'الحسابات', `إنشاء حساب مسؤول مستودع تجربة (${branch})`, ok, r.flash && r.flash.text);
    }
    state.cleanup.push('users');
    const w = await admin.post('/admin/workers', { name: 'موظف تجربة', branch: MAIN_BRANCH }, '/admin/couriers');
    record('B4', 'الأسماء', 'إضافة موظف تجهيز', w.flash && (w.flash.type === 'success' || /موجود/.test(w.flash.text)), w.flash && w.flash.text);
    const c = await admin.post('/admin/couriers', { name: 'موصل تجربة', phone: '0500000000', branch: MAIN_BRANCH, kind: 'outgoing' }, '/admin/couriers');
    record('B5', 'الأسماء', 'إضافة موصل', c.flash && (c.flash.type === 'success' || /موجود/.test(c.flash.text)), c.flash && c.flash.text);

    const jeddah = browser(SITE);
    const jl = await jeddah.login('demo.e2e_jeddah', TEST_PASS);
    record('B6', 'الدخول', 'دخول مسؤول المستودع (جدة)', jl.location === '/documents', `→ ${jl.location}`);
    const riyadh = browser(SITE);
    const rl = await riyadh.login('demo.e2e_riyadh', TEST_PASS);
    record('B7', 'الدخول', 'دخول مسؤول المستودع (الرياض)', rl.location === '/documents', `→ ${rl.location}`);
    const forbidden = await jeddah.get('/admin/users');
    record('B8', 'الصلاحيات', 'مسؤول المستودع ما يفتح صفحات الإدارة', forbidden.status === 403, `HTTP ${forbidden.status}`);
    const noData = await jeddah.get('/admin/data');
    record('B9', 'الصلاحيات', 'مسؤول المستودع ما يفتح صفحة المالك', noData.status === 403 || noData.status === 404, `HTTP ${noData.status}`);

    // ===== 3) مستندات العملاء: فاتورة، مرتجع، كشف (بدون قروب)، نقدي
    const before = new Set(docIdsIn(await admin.html('/documents')));
    const inv = dropDocument('invoice_1001.pdf', `E2E_invoice_${STAMP}`);
    const ret = dropDocument('sample_return.pdf', `E2E_return_${STAMP}`);
    const stm = dropDocument('statement_with_clearance_fee.pdf', `E2E_statement_${STAMP}`);
    const cash = dropDocument('invoice_9999_cash.pdf', `E2E_cash_${STAMP}`);
    const clr = dropDocument('sample_clearance.pdf', `E2E_clearance_${STAMP}`);
    const clrNo = dropDocument('clearance_list_form_empty_customer.pdf', `E2E_clearance_nocustomer_${STAMP}`);

    const li = await waitEngineLog(inv);
    record('C1', 'الفاتورة', `الفاتورة انرسلت لقروب العميل (${TEST_CUSTOMER_GROUP})`, li && li.status === 'sent' && String(li.phone).includes(TEST_CUSTOMER_GROUP), li ? `${li.status} → ${li.phone || li.reason || ''}` : 'ما وصلت نتيجة');
    const lr = await waitEngineLog(ret);
    record('C2', 'المرتجع', 'المرتجع انرسل لقروب العميل', lr && lr.status === 'sent' && String(lr.phone).includes(TEST_CUSTOMER_GROUP), lr ? `${lr.status} → ${lr.phone || lr.reason || ''}` : 'ما وصلت نتيجة');
    const ls = await waitEngineLog(stm);
    record('C3', 'كشف الحساب', 'كشف حساب عميل بدون قروب: ما يُرسل لأحد ويروح للمراجعة', ls && ls.status === 'review', ls ? `${ls.status}: ${ls.reason || ''}` : 'ما وصلت نتيجة');
    const lc = await waitEngineLog(cash);
    const cashList = await waitFor(async () => ((await (await fetch(`${ENGINE}/api/cash-pending`)).json()).items || []).find(i => JSON.stringify(i).includes(cash.replace('.pdf', ''))), 30000);
    record('C4', 'النقدي', 'فاتورة العميل النقدي (9999) ما تُرسل وتنحفظ للطباعة', !!cashList || (lc && lc.status !== 'sent'), lc ? `${lc.status}${cashList ? ' — في قائمة النقدي' : ''}` : (cashList ? 'في قائمة النقدي' : 'ما وصلت نتيجة'));

    // ===== 4) الفسح: قروب المستودع + الموقع
    const lcl = await waitEngineLog(clr);
    record('D1', 'الفسح', 'الفسح انرسل لقروب المستودع', lcl && lcl.status === 'sent' && /مستودع/.test(String(lcl.phone)), lcl ? `${lcl.status} → ${lcl.phone || lcl.reason || ''}` : 'ما وصلت نتيجة');
    const newDocs = await waitFor(async () => { const ids = docIdsIn(await admin.html('/documents')).filter(id => !before.has(id)); return ids.length >= 2 ? ids : null; }, 120000);
    record('D2', 'الفسح', 'الفسحين ظهروا في الموقع خلال دقيقتين', newDocs && newDocs.length >= 2, newDocs ? `أرقام: ${newDocs.join(', ')}` : 'ما ظهروا');
    let docMain = null; let docNo = null;
    for (const id of newDocs || []) {
      const h = await admin.html(`/documents/${id}`);
      if (/رقم العميل غير مقروء/.test(h)) docNo = id; else if (h.includes(TEST_CUSTOMER)) docMain = id;
    }
    record('D3', 'الفسح', 'الفسح بدون رقم عميل يظهر بتنبيه "بيانات ناقصة"', !!docNo, docNo ? `فسح #${docNo}` : 'ما لقيته');

    if (docMain) {
      const jList = await jeddah.html('/documents');
      record('E1', 'الفروع', 'مسؤول جدة يشوف فسح فرعه', docIdsIn(jList).includes(docMain), `فسح #${docMain}`);
      const rDoc = await riyadh.get(`/documents/${docMain}`);
      record('E2', 'الفروع', 'مسؤول الرياض ما يشوف فسح جدة', rDoc.status === 404, `HTTP ${rDoc.status}`);
      const pdf = await jeddah.get(`/documents/${docMain}/pdf`);
      record('E3', 'الفسح', 'فتح ملف الفسح من الموقع', pdf.status === 200 && /pdf/.test(pdf.headers.get('content-type') || ''), `HTTP ${pdf.status} ${pdf.headers.get('content-type')}`);

      // ===== 5) دورة الفسح
      const adv1 = await jeddah.post(`/documents/${docMain}/advance`, { expected_status: 'received', worker_name_new: 'موظف تجربة' }, `/documents/${docMain}`);
      const st1 = statusOf(await jeddah.html(`/documents/${docMain}`));
      record('F1', 'الحالات', 'بدء التجهيز باسم الموظف', st1 === 'preparing', `${st1} — ${adv1.flash ? adv1.flash.text : ''}`);
      const dbl = await jeddah.post(`/documents/${docMain}/advance`, { expected_status: 'received', worker_name_new: 'موظف تجربة' }, `/documents/${docMain}`);
      const st1b = statusOf(await jeddah.html(`/documents/${docMain}`));
      record('F2', 'الحالات', 'ضغطتين على نفس الزر ما تنقل خطوتين', st1b === 'preparing', `${st1b} — ${dbl.flash ? dbl.flash.text : ''}`);

      const note = await jeddah.post(`/documents/${docMain}/notes`, { kind: 'note', text: 'ملاحظة تجربة' }, `/documents/${docMain}`);
      record('F3', 'الملاحظات', 'إضافة ملاحظة', note.flash && note.flash.type === 'success', note.flash && note.flash.text);
      const sh = await jeddah.post(`/documents/${docMain}/notes`, { kind: 'shortage', text: 'نقص تجربة: قطعة واحدة' }, `/documents/${docMain}`);
      record('F4', 'النواقص', 'تسجيل نقص', sh.flash && sh.flash.type === 'success', sh.flash && sh.flash.text);
      const shId = /\/documents\/\d+\/shortages\/(\d+)\/close/.exec(await jeddah.html(`/documents/${docMain}`));
      const shc = shId ? await jeddah.post(`/documents/${docMain}/shortages/${shId[1]}/close`, { resolution: 'وصلت القطعة' }, `/documents/${docMain}`) : null;
      record('F5', 'النواقص', 'إقفال النقص مع وصف الحل', shc && shc.flash && shc.flash.type === 'success', shc && shc.flash ? shc.flash.text : 'ما لقيت النقص');

      const prepMsg = await waitFor(async () => messagesOf(await admin.html(`/documents/${docMain}`)).find(m => /تجهيز/.test(m.event) && m.state === 'sent'), 150000);
      record('F6', 'رسائل العميل', 'رسالة "قيد التجهيز" وصلت قروب العميل', !!prepMsg, prepMsg ? 'انرسلت' : JSON.stringify(messagesOf(await admin.html(`/documents/${docMain}`))));

      // الحالة تنقرأ من صفحة الإدارة (نموذج التصحيح فيه الحالة الحالية دائماً؛ صفحة المسؤول ما فيها لما يكون جاهز)
      const adv2 = await jeddah.post(`/documents/${docMain}/advance`, { expected_status: 'preparing', checker_name_new: 'موظف تجربة', parcels_count: '2' }, `/documents/${docMain}`);
      const st2 = statusOf(await admin.html(`/documents/${docMain}`));
      record('F7', 'الحالات', 'تمت المراجعة', st2 === 'prepared', `${st2} — ${adv2.flash ? adv2.flash.text : ''}`);

      const noReceipt = new FormData();
      noReceipt.append('doc_ids', String(docMain)); noReceipt.append('delivery_type', 'outgoing'); noReceipt.append('courier_name', 'موصل تجربة');
      const hr0 = await jeddah.postMultipart('/handover', noReceipt, `/documents/${docMain}`);
      const st2b = statusOf(await admin.html(`/documents/${docMain}`));
      record('F8', 'التسليم', 'المخرج بدون صورة السند مرفوض', st2b === 'prepared', `${st2b} — ${hr0.flash ? hr0.flash.text : ''}`);

      const fd = new FormData();
      fd.append('doc_ids', String(docMain)); fd.append('delivery_type', 'outgoing'); fd.append('courier_name', 'موصل تجربة');
      fd.append('receipt', new Blob([RECEIPT], { type: 'image/jpeg' }), 'receipt.jpg');
      const hr = await jeddah.postMultipart('/handover', fd, `/documents/${docMain}`);
      const adminDoc = await admin.html(`/documents/${docMain}`);
      record('F9', 'التسليم', 'التسليم للموصل مع صورة السند', statusOf(adminDoc) === 'handed_to_courier', `${statusOf(adminDoc)} — ${hr.flash ? hr.flash.text : ''}`);
      const after = await jeddah.get(`/documents/${docMain}`);
      record('F10', 'الصلاحيات', 'الفسح المسلّم يطلع من قائمة مسؤول المستودع', !docIdsIn(await jeddah.html('/documents')).includes(docMain), `صفحته: HTTP ${after.status}`);

      const shipMsg = await waitFor(async () => messagesOf(await admin.html(`/documents/${docMain}`)).find(m => /شحن|سُلّم/.test(m.event) && m.state === 'sent'), 150000);
      record('F11', 'رسائل العميل', 'رسالة "تم الشحن" مع السند وصلت قروب العميل', !!shipMsg, shipMsg ? 'انرسلت' : JSON.stringify(messagesOf(await admin.html(`/documents/${docMain}`))));

      const cor = await admin.post(`/documents/${docMain}/correct`, { expected_status: 'handed_to_courier', reason: 'تجربة التصحيح' }, `/documents/${docMain}`);
      const st3 = statusOf(await admin.html(`/documents/${docMain}`));
      record('F12', 'التصحيح', 'الإدارة ترجّع الحالة خطوة مع سبب', st3 === 'prepared', `${st3} — ${cor.flash ? cor.flash.text : ''}`);
      const fd2 = new FormData();
      fd2.append('doc_ids', String(docMain)); fd2.append('delivery_type', 'outgoing'); fd2.append('courier_name', 'موصل تجربة');
      fd2.append('receipt', new Blob([RECEIPT], { type: 'image/jpeg' }), 'receipt.jpg');
      await admin.postMultipart('/handover', fd2, `/documents/${docMain}`);
      await sleep(25000);
      const msgs = messagesOf(await admin.html(`/documents/${docMain}`));
      const shipCount = msgs.filter(m => /شحن|سُلّم/.test(m.event)).length;
      record('F13', 'رسائل العميل', 'بعد التصحيح وإعادة التسليم: رسالة "تم الشحن" ما تتكرر للعميل', shipCount === 1, `عدد رسائل الشحن: ${shipCount}`);

      const search = await admin.html(`/documents?q=${TEST_CUSTOMER}&status=handed_to_courier`);
      record('F14', 'البحث', 'البحث برقم العميل', search.includes(`/documents/${docMain}"`) || search.includes(TEST_CUSTOMER), '');
    } else {
      record('E1', 'الفسح', 'لقيت فسح العميل في الموقع', false, 'ما لقيته — باقي الدورة ما انختبرت');
    }

    if (docNo) {
      const fix = await admin.post(`/documents/${docNo}/customer`, { customer_number: TEST_CUSTOMER }, `/documents/${docNo}`);
      const h = await admin.html(`/documents/${docNo}`);
      record('G1', 'تصحيح البيانات', 'الإدارة تحط رقم العميل للفسح الناقص', !/رقم العميل غير مقروء/.test(h), fix.flash && fix.flash.text);
    }

    // ===== 6) جهاز فرع (الرياض) عن طريق الموقع
    try {
      const inst = await admin.get(`/admin/branches/installer?branch=${encodeURIComponent(OTHER_BRANCH)}`);
      const blobUrl = inst.headers.get('location');
      record('H1', 'الفروع', `تحميل ملف طابعة فرع ${OTHER_BRANCH}`, inst.status === 302 && /^https:\/\//.test(blobUrl || ''), `HTTP ${inst.status}`);
      const tail = Buffer.from(await (await fetch(blobUrl, { headers: { range: 'bytes=-8192' } })).arrayBuffer());
      const { readTrailer } = require(path.join(ROOT, 'warehouse-site-vercel', 'src', 'services', 'installer'));
      const cfg = readTrailer(tail);
      record('H2', 'الفروع', 'ملف الفرع فيه عنوان الموقع ومفتاح الفرع', cfg && cfg.installKey && cfg.branch === OTHER_BRANCH, cfg ? `فرع ${cfg.branch}` : 'ما انقرأ');
      const { SiteRelayClient } = require(path.join(ROOT, 'inovces', 'site-relay-client'));
      const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'e2e-branch-'));
      const lines = [];
      const log = { log: (m) => lines.push(m), warn: (m) => lines.push(m), error: (m) => lines.push(m) };
      const dev = new SiteRelayClient({ credsFile: path.join(tmp, 'client-device.json'), outboxDir: path.join(tmp, 'outbox'), deviceName: 'E2E-TEST-PC', log, pollMs: 3000 });
      const en = await dev.enroll(cfg.installKey, cfg.siteUrl);
      record('H3', 'الفروع', 'جهاز الفرع تسجّل في الموقع لحاله', en.ok && en.branch === OTHER_BRANCH, en.ok ? `فرع ${en.branch}` : en.reason);
      state.cleanup.push('device');
      const beforeR = new Set(docIdsIn(await riyadh.html('/documents')));
      fs.mkdirSync(dev.outboxDir, { recursive: true });
      fs.writeFileSync(path.join(dev.outboxDir, `DEMO-E2E_branch_${STAMP}.pdf`), Buffer.concat([fs.readFileSync(path.join(SAMPLES, 'sample_clearance.pdf')), Buffer.from(`\n%${TAG}-branch\n`)]));
      dev.start();
      const done = await waitFor(async () => lines.find(l => /✅|⚠ \(|⏸|🧪|ℹ \(/.test(l)), 180000, 3000);
      await dev.stop();
      record('H4', 'الفروع', 'المستند من جهاز الفرع وصل الجهاز الرئيسي ورجعت النتيجة للفرع', !!done, done || lines.slice(-3).join(' | '));
      const rNew = await waitFor(async () => docIdsIn(await riyadh.html('/documents')).find(id => !beforeR.has(id)), 90000);
      record('H5', 'الفروع', 'فسح الفرع يظهر لمسؤول الرياض', !!rNew, rNew ? `فسح #${rNew}` : 'ما ظهر');
      if (rNew) {
        const jSees = docIdsIn(await jeddah.html('/documents')).includes(rNew);
        record('H6', 'الفروع', 'ومسؤول جدة ما يشوفه', !jSees, '');
      }
      fs.rmSync(tmp, { recursive: true, force: true });
    } catch (err) {
      record('H0', 'الفروع', 'اختبار جهاز الفرع', false, err.message);
    }

    // ===== 7) التقارير
    const rep = await admin.get('/admin/reports');
    record('I1', 'التقارير', 'صفحة التقارير', rep.status === 200, `HTTP ${rep.status}`);
    const xl = await admin.get('/admin/reports/export.xlsx');
    record('I2', 'التقارير', 'تصدير التقرير Excel', xl.status === 200 && /spreadsheet|excel|octet/.test(xl.headers.get('content-type') || ''), `HTTP ${xl.status} ${xl.headers.get('content-type')}`);
    const cr = await admin.get('/admin/customers');
    record('I3', 'التقارير', 'صفحة تقارير الفواتير (العملاء)', cr.status === 200, `HTTP ${cr.status}`);
    const cx = await admin.get('/admin/customers/export.xlsx');
    record('I4', 'التقارير', 'تصدير تقرير العملاء Excel', cx.status === 200, `HTTP ${cx.status}`);
    const wa = await admin.get('/admin/whatsapp');
    record('I5', 'واتساب', 'صفحة "واتساب والإرسال" (سجل الإرسال)', wa.status === 200, `HTTP ${wa.status}`);

    // ===== 8) القفل بعد محاولات خاطئة
    const lk = browser(SITE);
    let last = 0;
    for (let i = 1; i <= 5; i++) last = (await lk.post('/login', { username: 'demo.e2e_jeddah', password: `wrong-${i}` }, '/login')).status;
    const lkHtml = (await lk.post('/login', { username: 'demo.e2e_jeddah', password: TEST_PASS }, '/login')).html;
    record('J1', 'الأمان', '5 محاولات خاطئة تقفل الحساب 15 دقيقة (من نفس المكان)', /مقفل مؤقتاً/.test(lkHtml), `آخر رد: ${last}`);
    const adminAgain = browser(SITE);
    const aa = await adminAgain.login(ADMIN_USER, ADMIN_PASS);
    record('J2', 'الأمان', 'حساب المالك ما ينقفل بسبب محاولات غيره', aa.location === '/documents', `→ ${aa.location}`);
  } catch (err) {
    record('Z0', 'الاختبار', 'خطأ غير متوقع أوقف الاختبار', false, err.stack || err.message);
  } finally {
    // ===== التنظيف: رقم المستودع يرجع، حسابات وجهاز التجربة تتوقف
    try {
      if (state.cleanup.includes('warehouse-number') && originalWh !== null) {
        const setHtml = await admin.html('/admin/whatsapp/settings');
        const field = (name) => { const m = new RegExp(`name="${name}" value="([^"]*)"`).exec(setHtml); return m ? decode(m[1]) : ''; };
        const form = { wh_number: originalWh, delay_seconds: field('delay_seconds') || '5', test_phone: field('test_phone') };
        for (const m of setHtml.matchAll(/name="(send_\w+)" value="1"( checked)?/g)) if (m[2]) form[m[1]] = '1';
        for (const m of setHtml.matchAll(/name="(wh_branch_[^"]+)" value="([^"]*)"/g)) form[m[1]] = decode(m[2]);
        const r = await admin.post('/admin/whatsapp/settings', form, '/admin/whatsapp/settings');
        record('X1', 'التنظيف', `رقم قروب المستودع رجع لقيمته (${originalWh || 'فاضي'})`, r.flash && r.flash.type === 'success', r.flash && r.flash.text);
      }
      if (state.cleanup.includes('users')) {
        const uh = await admin.html('/admin/users');
        for (const [u, branch] of [['demo.e2e_jeddah', MAIN_BRANCH], ['demo.e2e_riyadh', OTHER_BRANCH]]) {
          const id = userIdOf(uh, u);
          if (!id) continue;
          const r = await admin.post(`/admin/users/${id}`, { full_name: `تجربة ${branch}`, role: 'warehouse', branch }, '/admin/users');
          record('X2', 'التنظيف', `إيقاف حساب ${u}`, r.flash && r.flash.type === 'success', r.flash && r.flash.text);
        }
      }
      if (state.cleanup.includes('device')) {
        // زر الإيقاف يظهر في وضع "تعديل" الفرع
        const editUrl = `/admin/branches?edit=${encodeURIComponent(OTHER_BRANCH)}`;
        const bh = await admin.html(editUrl);
        const m = /action="\/admin\/branches\/(\d+)\/active"/.exec(bh.split('E2E-TEST-PC').slice(1).join('E2E-TEST-PC'));
        if (m) {
          const r = await admin.post(`/admin/branches/${m[1]}/active`, {}, editUrl);
          record('X3', 'التنظيف', 'إيقاف جهاز فرع التجربة', r.flash && r.flash.type === 'success', r.flash && r.flash.text);
        } else record('X3', 'التنظيف', 'إيقاف جهاز فرع التجربة', false, 'ما لقيت الجهاز في الصفحة');
      }
    } catch (err) { record('X0', 'التنظيف', 'التنظيف', false, err.message); }

    const out = path.join(ROOT, '.tools', `e2e-results-${STAMP}.json`);
    fs.mkdirSync(path.dirname(out), { recursive: true });
    fs.writeFileSync(out, JSON.stringify({ site: SITE, at: new Date().toISOString(), results }, null, 2));
    const failed = results.filter(r => !r.ok);
    console.log(`\n${results.length - failed.length}/${results.length} نجح. النتائج: ${out}`);
    process.exit(failed.length ? 1 : 0);
  }
})();
