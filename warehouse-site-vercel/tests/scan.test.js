/**
 * باركود ورقة الفسح: /s/<الرمز> — لمسؤول المستودع بس: يسجّل الخطوات من جواله.
 * التشغيل: npm test
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { fakePdf, startSite, browser, setupAdmin, loginAs, newKey, upload, clearanceMeta, TEST_RECEIPT } = require('./helpers');

async function world() {
  const site = await startSite();
  const admin = await setupAdmin(site);
  const key = await newKey(admin);
  for (let i = 1; i <= 2; i++) {
    const pdf = fakePdf(`scan-${i}`);
    assert.equal((await upload(site, key, pdf, clearanceMeta(pdf, { customer_number: String(2000 + i), customer_name: `عميل ${i}` }))).status, 201);
  }
  const store = await loginAs(site, { username: 'store', fullName: 'مسؤول المستودع' });
  const doc = (id) => site.db.prepare('SELECT * FROM documents WHERE id = ?').get(id);
  const events = (id) => site.db.prepare('SELECT * FROM document_events WHERE document_id = ? ORDER BY id').all(id);
  /** رمز الباركود: ينشأ أول ما المستودع يطبع الفسح */
  const tokenFor = async (id) => {
    const r = await store.get(`/documents/${id}/pdf-data?print=1`, { headers: { accept: 'application/json' } });
    assert.equal(r.status, 200);
    const data = await r.json();
    assert.ok(data.qr && data.qr.size > 20 && data.qr.bits.length === data.qr.size * data.qr.size, 'الباركود مع بيانات الطباعة');
    return doc(id).scan_token;
  };
  /** جوال المسؤول يرسل خطوة (مع صورة لو فيه) */
  const phonePost = async (phone, token, path, fields, { photo = false } = {}) => {
    const html = await phone.html(`/s/${token}`);
    const csrf = /name="_csrf" value="([^"]+)"/.exec(html)[1];
    if (!photo) return phone.postRaw(`/s/${token}/${path}`, { ...fields, _csrf: csrf });
    const fd = new FormData();
    for (const [k, v] of Object.entries(fields)) fd.append(k, String(v));
    fd.append('_csrf', csrf);
    fd.append('receipt', new Blob([TEST_RECEIPT], { type: 'image/jpeg' }), 'r.jpg');
    return fetch(site.base + `/s/${token}/${path}`, { method: 'POST', redirect: 'manual', headers: { cookie: phone.cookie() }, body: fd });
  };
  return { site, admin, store, doc, events, tokenFor, phonePost };
}

test('الباركود: الفسح ينطبع أول ما يوصل، والمسؤول يسجّل كل خطوة من جواله لين يقفل', async () => {
  const w = await world();
  try {
    // الطباعة متاحة من أول ما يوصل (قبل بدء التجهيز)
    const page = await w.store.html('/documents/1');
    assert.match(page, /data-print-pdf="\/documents\/1\/pdf-data"/);
    assert.doesNotMatch(page, /الطباعة بعد ما تعطيه لموظف/);
    assert.equal((await w.store.get('/documents/1/pdf')).status, 200, 'المستودع ينزّل الفسح قبل التجهيز');

    // صفحة عرض الفسح تطلب الباركود، وبدون print=1 (المقارنة) ما فيه
    assert.match(await w.store.html('/documents/1/view'), /data-src="[^"]*print=1"/);
    assert.match(await w.store.html('/documents/1/view'), /data-download-pdf="\/documents\/1\/pdf-data\?v=1"/, 'التنزيل نفس الورقة المطبوعة');
    const view = await (await w.store.get('/documents/1/pdf-data', { headers: { accept: 'application/json' } })).json();
    assert.equal(view.qr, null);

    const token = await w.tokenFor(1);
    assert.match(token, /^[A-Za-z0-9_-]{22}$/);
    assert.equal(await w.tokenFor(1), token, 'نفس الرمز كل مرة');

    const phone = w.store;
    let html = await phone.html(`/s/${token}`);
    const csrf0 = /name="_csrf" value="([^"]+)"/.exec(html)[1];
    assert.match(html, /مين يجهّز هذا الفسح؟/);
    assert.match(html, /عميل 1/);
    assert.doesNotMatch(html, /pdf-data|سجل الفسح|2002/, 'ما يفتح الملف ولا السجل ولا فسح ثاني');

    // 1) العامل يسجّل إنه بدأ يجهّز
    let r = await w.phonePost(phone, token, 'advance', { expected_status: 'received', worker_name_new: 'عسكر' });
    assert.equal(r.status, 302);
    assert.equal(r.headers.get('location'), `/s/${token}?open=1`);
    assert.equal(w.doc(1).status, 'preparing');
    html = await phone.html(`/s/${token}`);
    assert.match(html, /عسكر بدأ يجهّز الطلب/);
    assert.match(html, /مين شيّك على الطلب؟/);
    const ev = w.events(1).find(e => e.to_status === 'preparing');
    assert.equal(ev.via, 'scan');
    assert.ok(ev.user_id, 'باسم حساب المسؤول');

    // 2) المشيك + عدد الطرود
    r = await w.phonePost(phone, token, 'advance', { expected_status: 'preparing', checker_name_new: 'وليد', parcels_count: '3' });
    assert.equal(w.doc(1).status, 'prepared');
    assert.equal(w.doc(1).parcels_count, 3);

    // 3) التسليم لسواق (بدون سند)
    r = await w.phonePost(phone, token, 'handover', { delivery_type: 'driver', courier_name: 'خالد' }, { photo: false });
    // نموذج التسليم multipart في الصفحة، بس السواق ما يحتاج صورة: نرسله multipart بدون ملف
    if (w.doc(1).status !== 'handed_to_courier') {
      const html2 = await phone.html(`/s/${token}`);
      const csrf = /name="_csrf" value="([^"]+)"/.exec(html2)[1];
      const fd = new FormData();
      fd.append('delivery_type', 'driver'); fd.append('courier_name', 'خالد'); fd.append('_csrf', csrf);
      r = await fetch(w.site.base + `/s/${token}/handover`, { method: 'POST', redirect: 'manual', headers: { cookie: phone.cookie() }, body: fd });
    }
    assert.equal(r.status, 302);
    assert.equal(w.doc(1).status, 'handed_to_courier');
    assert.equal(w.doc(1).delivery_type, 'driver');
    html = await phone.html(`/s/${token}`);
    assert.match(html, /صورة الاستلام من العميل/);

    // 4) السواق يصوّر الاستلام: الفسح يقفل
    r = await w.phonePost(phone, token, 'delivered', {}, { photo: true });
    assert.equal(r.status, 302);
    assert.ok(w.doc(1).delivered_at);
    html = await phone.html(`/s/${token}`);
    assert.match(html, /الفسح مقفول/);
    assert.doesNotMatch(html, /action-card/, 'ما فيه أي خطوة بعد القفل');

    // بعد القفل: أي إرسال ما يغيّر شي
    const before = w.events(1).length;
    r = await phone.postRaw(`/s/${token}/advance`, { expected_status: 'received', worker_name_new: 'أحد', _csrf: csrf0 });
    assert.equal(r.status, 302);
    assert.equal(w.events(1).length, before);
    assert.match(await phone.html(`/s/${token}`), /الفسح مقفول: ما فيه خطوة/);

    // صفحة الفسح للإدارة: الخطوات بالباركود في السجل
    const adminPage = await w.admin.html('/documents/1');
    assert.match(adminPage, /بالباركود/);
  } finally {
    await w.site.close();
  }
});

test('الباركود: رمز غلط ما يفتح شي، والمخرج لازم يصوّر السند', async () => {
  const w = await world();
  try {
    const phone = w.store;
    assert.equal((await phone.get('/s/notarealtokenxxxxxxxxx')).status, 404);
    assert.equal((await phone.get('/s/abc')).status, 404);
    assert.equal((await phone.postRaw('/s/notarealtokenxxxxxxxxx/advance', { expected_status: 'received', worker_name_new: 'س' })).status, 403, 'بدون رمز الصفحة مرفوض');

    const token = await w.tokenFor(2);
    // بدون CSRF: مرفوض
    const bad = await phone.postRaw(`/s/${token}/advance`, { expected_status: 'received', worker_name_new: 'س' });
    assert.equal(bad.status, 403);
    assert.equal(w.doc(2).status, 'received');

    await w.phonePost(phone, token, 'advance', { expected_status: 'received', worker_name_new: 'عسكر' });
    await w.phonePost(phone, token, 'advance', { expected_status: 'preparing', checker_name_new: 'وليد', parcels_count: '1' });
    // مخرج بدون سند: ما ينسلّم
    const html = await phone.html(`/s/${token}`);
    const csrf = /name="_csrf" value="([^"]+)"/.exec(html)[1];
    const fd = new FormData();
    fd.append('delivery_type', 'outgoing'); fd.append('courier_name', 'ناصر'); fd.append('_csrf', csrf);
    await fetch(w.site.base + `/s/${token}/handover`, { method: 'POST', redirect: 'manual', headers: { cookie: phone.cookie() }, body: fd });
    assert.equal(w.doc(2).status, 'prepared');
    // مع السند: ينسلّم ويقفل
    const r = await w.phonePost(phone, token, 'handover', { delivery_type: 'outgoing', courier_name: 'ناصر' }, { photo: true });
    assert.equal(r.status, 302);
    assert.equal(w.doc(2).status, 'handed_to_courier');
    assert.ok(w.doc(2).delivered_at, 'المخرج يقفل وقت التسليم');
    assert.match(await phone.html(`/s/${token}`), /الفسح مقفول/);
  } finally {
    await w.site.close();
  }
});

test('الباركود لمسؤول المستودع بس: غيره ينطلب منه الدخول، ومسؤول فرع ثاني ما يفتح له', async () => {
  const w = await world();
  try {
    const token = await w.tokenFor(1);
    const guest = browser(w.site.base);
    const r = await guest.get(`/s/${token}`);
    assert.equal(r.status, 302);
    assert.equal(r.headers.get('location'), '/login');
    // بدون دخول ما تنسجّل أي خطوة، حتى برمز صفحة صحيح
    const csrf = await guest.csrf('/login');
    const p = await guest.postRaw(`/s/${token}/advance`, { expected_status: 'received', worker_name_new: 'س', _csrf: csrf });
    assert.equal(p.headers.get('location'), '/login');
    const fd = new FormData();
    fd.append('_csrf', csrf); fd.append('delivery_type', 'driver'); fd.append('courier_name', 'س');
    const h = await fetch(w.site.base + `/s/${token}/handover`, { method: 'POST', redirect: 'manual', headers: { cookie: guest.cookie() }, body: fd });
    assert.equal(h.headers.get('location'), '/login');
    assert.equal(w.doc(1).status, 'received');

    // بعد الدخول يرجع لنفس الفسح
    const login = await guest.post('/login', { username: 'store', password: 'test-password-1' });
    assert.equal(login.headers.get('location'), `/s/${token}`);
    assert.match(await guest.html(`/s/${token}`), /مين يجهّز هذا الفسح؟/);

    // مسؤول فرع ثاني
    const other = await loginAs(w.site, { username: 'riyadh', branch: 'الرياض' });
    assert.equal((await other.get(`/s/${token}`)).status, 404);
  } finally {
    await w.site.close();
  }
});

test('باركود العرض: نفس الورقة كل تصويرة تفتح فسح جديد، والأصل ما ينلمس، والحذف ينظّفها', async () => {
  const auth = require('../src/auth');
  const site = await startSite({ superadminUsername: 'owner' });
  try {
    const admin = await setupAdmin(site);
    const key = await newKey(admin);
    for (const no of ['1912311', '1912999']) { const p = fakePdf('d-' + no); await upload(site, key, p, clearanceMeta(p, { doc_no: no, sales_order_no: no, customer_number: '1001' })); }
    site.db.prepare("INSERT INTO users (username, password_hash, full_name, role, active, created_at) VALUES ('owner', ?, 'المالك', 'admin', 1, ?)").run(await auth.hashPassword(site.config, 'owner-secret-1'), new Date().toISOString());
    const owner = browser(site.base);
    await owner.post('/login', { username: 'owner', password: 'owner-secret-1' });
    const tokenOf = async (id) => { await owner.get(`/documents/${id}/pdf-data?print=1`); return site.db.prepare('SELECT scan_token FROM documents WHERE id = ?').get(id).scan_token; };
    const paper = await tokenOf(1), normal = await tokenOf(2);
    const count = () => site.db.prepare('SELECT COUNT(*) AS n FROM documents').get().n;

    assert.equal((await owner.get(`/s/${paper}`)).status, 200, 'مطفي: يفتح فسحه نفسه');
    assert.equal((await admin.post('/admin/data/demo-scan', { on: '1', number: '1912311' }, '/admin/users')).status, 404, 'للمالك بس');
    await owner.post('/admin/data/demo-scan', { on: '1', number: '1912311' }, '/admin/data');
    assert.match(await owner.html('/admin/data'), /أوقفه/);

    const scanPaper = async () => { const r = await owner.get(`/s/${paper}`); assert.equal(r.status, 302); return r.headers.get('location'); };
    const first = await scanPaper();
    assert.notEqual(first, `/s/${paper}`);
    assert.match(await owner.html(first), /فسح 1912311[\s\S]*مين يجهّز هذا الفسح؟/);
    assert.equal(await scanPaper(), first, 'ما بدأ فيه أحد: هو نفسه الجديد');
    assert.equal(count(), 3);

    // بدأ فيه: صفحته تكمل عادي، والورقة تفتح واحد جديد
    await owner.post(first + '/advance', { expected_status: 'received', worker_name_new: 'عسكر' }, first);
    assert.match(await owner.html(first), /مين شيّك على الطلب؟/);
    const second = await scanPaper();
    assert.notEqual(second, first);
    assert.match(await owner.html(second), /مين يجهّز هذا الفسح؟/);
    assert.equal(count(), 4);
    assert.equal((await owner.get('/documents/4/pdf')).status, 200);
    assert.equal(site.db.prepare('SELECT status FROM documents WHERE id = 1').get().status, 'received', 'الأصل ما ينلمس');
    assert.equal((await owner.get(`/s/${normal}`)).status, 200, 'الفسوحات الثانية عادية');

    await owner.post('/admin/data/demo/remove', {}, '/admin/data');
    assert.deepEqual(site.db.prepare('SELECT id FROM documents ORDER BY id').all().map(r => r.id), [1, 2]);
    assert.equal((await owner.get('/documents/1/pdf')).status, 200, 'ملف الأصل باقي');
    // حذف كل الفسوحات: الورقة تبقى شغّالة، والخطوات تكمل
    await owner.post('/admin/data/documents/remove', { number: '1912311' }, '/admin/data');
    assert.equal(count(), 1);
    const again = await scanPaper();
    assert.match(await owner.html(again), /فسح 1912311[\s\S]*مين يجهّز هذا الفسح؟/);
    await owner.post(again + '/advance', { expected_status: 'received', worker_name_new: 'عسكر' }, again);
    assert.match(await owner.html(again), /مين شيّك على الطلب؟/);
    const other = await loginAs(site, { username: 'riyadh2', branch: 'الرياض' });
    assert.equal((await other.get(`/s/${paper}`)).status, 404, 'فرع ثاني ما يفتح له');
    await owner.post('/admin/data/demo/remove', {}, '/admin/data');
    assert.notEqual(await scanPaper(), again, 'بعد حذف بيانات العرض بعد');
    await owner.post('/admin/data/demo/remove', {}, '/admin/data');
    await owner.post('/admin/data/demo-scan', { on: '0' }, '/admin/data');
    assert.equal((await owner.get(`/s/${paper}`)).status, 404, 'مطفي: باركود فسح محذوف');
    assert.equal(site.db.prepare("SELECT COUNT(*) AS n FROM file_chunks WHERE key LIKE 'demo-template/%'").get().n, 0);
    assert.equal(count(), 1);
  } finally { await site.close(); }
});

test('الجوال: المستودع يشوف نفس الصفحة المختصرة من القائمة ومن الباركود، وفيها الملاحظة والنقص', async () => {
  const w = await world();
  try {
    const ua = { headers: { 'user-agent': 'Mozilla/5.0 (Linux; Android 14) Chrome/130 Mobile Safari/537.36' } };
    const r = await w.store.get('/documents/1', ua);
    assert.equal(r.status, 302);
    const url = r.headers.get('location');
    const token = w.doc(1).scan_token;
    assert.equal(url, `/s/${token}?open=1`);
    const body = (h) => h.slice(h.indexOf('scan-page'));
    const strip = (h) => body(h).replace(/value="[^"]{20,}"/g, '');
    assert.equal(strip(await w.store.html(url)), strip(await w.store.html(`/s/${token}`)), 'نفس الصفحة');
    assert.equal((await w.store.get('/documents/1?full=1', ua)).status, 200, 'التفاصيل من رابطها');
    assert.equal((await w.store.get('/documents/1')).status, 200, 'الكمبيوتر: الصفحة الكاملة');
    assert.equal((await w.admin.get('/documents/1', ua)).status, 200, 'الإدارة: الصفحة الكاملة');

    let p = await w.store.postAndFollow(`/s/${token}/notes`, { kind: 'note', text: 'ملاحظة جوال' }, url);
    assert.match(p.html, /تمت إضافة الملاحظة/);
    p = await w.store.postAndFollow(`/s/${token}/notes`, { kind: 'shortage', text: 'ناقص فلتر' }, url);
    assert.match(p.html, /نواقص مفتوحة \(1\)[\s\S]*ناقص فلتر/);
    const sid = w.events(1).find(e => e.type === 'shortage').id;
    p = await w.store.postAndFollow(`/s/${token}/shortages/${sid}/close`, { resolution: 'وصل' }, url);
    assert.match(p.html, /تم إقفال النقص/);
    assert.doesNotMatch(p.html, /نواقص مفتوحة/);
  } finally { await w.site.close(); }
});
