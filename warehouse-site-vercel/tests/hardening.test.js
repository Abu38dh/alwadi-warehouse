/**
 * تشديد: محاولات الدخول المتزامنة، الجهاز الموقوف، والأمر المكرر لبرنامج الواتساب.  التشغيل: npm test
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { startSite, setupAdmin, browser, ADMIN, newKey, upload, fakePdf, clearanceMeta, sha256 } = require('./helpers');
const auth = require('../src/auth');
const people = require('../src/services/people');
const branches = require('../src/services/branches');
const remote = require('../src/services/remote-engine');

test('الدخول: 30 محاولة بنفس اللحظة، بس 5 تنفحص كلمتها والباقي ترجع مقفلة', async () => {
  const site = await startSite();
  try {
    await setupAdmin(site);
    const hash = await auth.hashPassword(site.config, 'right-password-1');
    site.db.prepare("INSERT INTO users (username, password_hash, full_name, role, active, created_at) VALUES ('victim', ?, 'v', 'warehouse', 1, ?)").run(hash, new Date().toISOString());
    const tries = [];
    for (let i = 0; i < 30; i++) { const b = browser(site.base); tries.push({ b, csrf: await b.csrf('/login') }); }
    const res = await Promise.all(tries.map(({ b, csrf }, i) => b.postRaw('/login', { username: 'victim', password: 'wrong' + i, _csrf: csrf })));
    const checked = res.filter(r => r.status === 401).length;
    assert.ok(checked <= 5, `انفحصت ${checked} كلمة (الحد 5)`);
    const lockedRow = await site.db.prepare("SELECT 1 AS x FROM login_throttle WHERE key LIKE 'u:victim|%' AND locked_until > ?").get(Date.now());
    assert.ok(lockedRow, 'الحساب مقفل (للاسم + عنوان المحاوِل)');

    // الدخول الصحيح من نفس المكان ما ينحسب على العنوان (موظفين كثير ورا نفس النت)
    site.db.prepare("DELETE FROM login_throttle").run();
    for (let i = 0; i < 25; i++) {
      const b = browser(site.base);
      const csrf = await b.csrf('/login');
      assert.equal((await b.postRaw('/login', { username: 'victim', password: 'right-password-1', _csrf: csrf })).status, 302, `دخول ${i + 1}`);
    }
  } finally { await site.close(); }
});

test('حساب المالك (superadmin): مخفي عن الإدارة، ما ينعدّل ولا ينقفل دخوله', async () => {
  const site = await startSite({ superadminUsername: 'owner' });
  try {
    const admin = await setupAdmin(site);
    // ننشئ حساب المالك مباشرة في القاعدة (دوره "admin" عادي، والتمييز بالاسم فقط)
    const hash = await auth.hashPassword(site.config, 'owner-secret-1');
    const info = site.db.prepare("INSERT INTO users (username, password_hash, full_name, role, active, created_at) VALUES ('owner', ?, 'المالك', 'admin', 1, ?)").run(hash, new Date().toISOString());
    const ownerId = Number(info.lastInsertRowid);

    // ما يظهر في قائمة حسابات الدخول
    const listed = await people.listUsers(site.db, { excludeUsername: site.config.superadminUsername });
    assert.ok(!listed.some(u => u.username === 'owner'), 'حساب المالك مخفي من القائمة');
    assert.ok(!(await admin.html('/admin/users')).includes('owner'), 'ما يظهر في صفحة الإدارة');

    // الإدارة ما تقدر تعدّله ولا تغيّر كلمته (كأنه غير موجود)
    await assert.rejects(people.updateUser(site.db, { id: ownerId, fullName: 'x', role: 'warehouse', active: false, actingUserId: 1, protectedUsername: 'owner' }), /غير موجود/);
    await assert.rejects(people.setPassword(site.db, site.config, { id: ownerId, password: 'hacked-123', protectedUsername: 'owner' }), /غير موجود/);

    // الدخول ما ينقفل: 8 محاولات خاطئة ثم الكلمة الصحيحة تنجح (الحد الطبيعي 5)
    const b = browser(site.base);
    for (let i = 0; i < 8; i++) assert.equal((await b.post('/login', { username: 'owner', password: 'bad' + i })).status, 401, `محاولة ${i}`);
    assert.equal((await b.post('/login', { username: 'owner', password: 'owner-secret-1' })).headers.get('location'), '/documents', 'المالك يدخل ولو بعد محاولات كثيرة');

    // لكن حد العنوان يبقى: تجربة كلمات مرور بلا حد من نفس المكان تنقفل (حماية من التخمين)
    const g = browser(site.base);
    let lockedAt = 0;
    for (let i = 0; i < 30 && !lockedAt; i++) if ((await g.post('/login', { username: 'owner', password: 'guess' + i })).status === 429) lockedAt = i + 1;
    assert.ok(lockedAt > 0 && lockedAt <= 21, `التخمين من نفس العنوان انقفل (عند المحاولة ${lockedAt})`);
  } finally { await site.close(); }
});

test('قفل الدخول مربوط بعنوان المحاوِل: محاولات من مكان ثاني ما تقفل المدير من مكانه', async () => {
  const site = await startSite();
  try {
    await setupAdmin(site);
    // محاوِل من عنوان آخر يقفل (admin, عنوانه) — نحاكيه بإدخال صف قفل مباشر لعنوان مختلف
    const attackerKey = auth.userKey('admin', '203.0.113.9');
    site.db.prepare('INSERT INTO login_throttle (key, fails, locked_until, updated_at) VALUES (?, 0, ?, ?)').run(attackerKey, Date.now() + 15 * 60000, Date.now());
    // المدير من عنوانه (127.0.0.1 في الاختبار) يدخل عادي
    const b = browser(site.base);
    assert.equal((await b.post('/login', { username: 'admin', password: ADMIN.password })).headers.get('location'), '/documents', 'المدير ما تأثر بقفل عنوان ثاني');
  } finally { await site.close(); }
});

test('فسح ملفه أكبر من حد الموقع: ينسجّل بدون الملف ويظهر للمستودع بتنبيه، وبدون تكرار', async () => {
  const site = await startSite({ maxPdfBytes: 150 });
  try {
    const admin = await setupAdmin(site);
    const key = await newKey(admin);
    const pdf = fakePdf('big-clearance');
    assert.ok(pdf.length > 150);
    // الرفع العادي: كبير
    assert.equal((await upload(site, key, pdf, clearanceMeta(pdf))).status, 413);
    // التسجيل بدون الملف
    const meta = { ...clearanceMeta(pdf), size: pdf.length, pdf_omitted: 'too_large' };
    const r = await upload(site, key, null, meta);
    assert.equal(r.status, 201);
    const body = await r.json();
    assert.equal(body.sha256, sha256(pdf), 'البصمة ترجع للبرنامج (تأكيد الاستلام)');
    // يظهر في الموقع بالتنبيه، وبدون زر فتح الملف
    const html = await admin.html(`/documents/${body.id}`);
    assert.match(html, /أكبر من حد الموقع/);
    assert.ok(!html.includes(`/documents/${body.id}/view`), 'ما فيه ملف يُفتح');
    // نفس الفسح مرة ثانية: موجود مسبقاً
    const again = await upload(site, key, null, meta);
    assert.equal(again.status, 200);
    assert.equal((await again.json()).duplicate, true);
    // بدون ملف وبدون العلامة: مرفوض
    assert.equal((await upload(site, key, null, clearanceMeta(pdf))).status, 400);
  } finally { await site.close(); }
});

test('بيانات المنصة: للمالك بس، النسخة بدون أسرار، وما فيه تصفير', async () => {
  const site = await startSite({ superadminUsername: 'owner' });
  try {
    const admin = await setupAdmin(site);
    const key = await newKey(admin);
    const pdf = fakePdf('reset-me');
    assert.equal((await upload(site, key, pdf, clearanceMeta(pdf))).status, 201);
    site.db.prepare("INSERT INTO workers (name, active, created_at) VALUES ('محمد', 1, ?)").run(new Date().toISOString());

    // الإدارة العادية: الصفحة غير موجودة، وما تطلع في القائمة
    assert.equal((await admin.get('/admin/data')).status, 404);
    assert.equal((await admin.get('/admin/data/backup.json')).status, 404);
    assert.ok(!(await admin.html('/documents')).includes('/admin/data'));

    // المالك
    const hash = await auth.hashPassword(site.config, 'owner-secret-1');
    site.db.prepare("INSERT INTO users (username, password_hash, full_name, role, active, created_at) VALUES ('owner', ?, 'المالك', 'admin', 1, ?)").run(hash, new Date().toISOString());
    const owner = browser(site.base);
    assert.equal((await owner.post('/login', { username: 'owner', password: 'owner-secret-1' })).status, 302);
    assert.ok((await owner.html('/documents')).includes('/admin/data'), 'الرابط يطلع للمالك');

    const backup = await (await owner.get('/admin/data/backup.json')).text();
    const parsed = JSON.parse(backup);
    assert.equal(parsed.documents.length, 1);
    assert.ok(!backup.includes('password_hash') && !backup.includes(key), 'ما فيها كلمات مرور ولا مفتاح الربط');
    assert.ok(parsed.settings.every(s => !/key|secret|token|hash/i.test(s.key)), 'ولا إعدادات سرية');

    // ما فيه تصفير على المنصة: العنوان غير موجود حتى للمالك، وما انمسح شي
    const page = await owner.html('/admin/data');
    assert.ok(!/تصفير/.test(page), 'الصفحة ما فيها تصفير');
    assert.equal((await owner.post('/admin/data/reset', { confirm_word: 'تصفير' }, '/admin/data')).status, 404);
    assert.equal(site.db.prepare('SELECT COUNT(*) AS n FROM documents').get().n, 1, 'البيانات باقية');
    assert.equal(site.db.prepare('SELECT COUNT(*) AS n FROM workers').get().n, 1);
  } finally { await site.close(); }
});

test('بيانات العرض: تنحذف كلها بضغطة، والبيانات الحقيقية ما تنلمس', async () => {
  const site = await startSite({ superadminUsername: 'owner' });
  try {
    const admin = await setupAdmin(site);
    const key = await newKey(admin);
    const real = fakePdf('real-clearance');
    const demoPdf = fakePdf('demo-clearance');
    const realId = (await (await upload(site, key, real, clearanceMeta(real, { doc_no: '1900001', source_device: 'ACC-PC-1' }))).json()).id;
    const demoId = (await (await upload(site, key, demoPdf, clearanceMeta(demoPdf, { doc_no: '1912001', source_device: 'DEMO', branch: 'جدة' }))).json()).id;
    const demo2 = fakePdf('demo-clearance-2');
    await upload(site, key, demo2, clearanceMeta(demo2, { doc_no: '1912002', source_device: 'محاسبة جدة', file_name: 'DEMO-Print_1912002.pdf' }));
    const now = new Date().toISOString();
    const hash = await auth.hashPassword(site.config, 'owner-secret-1');
    site.db.prepare("INSERT INTO users (username, password_hash, full_name, role, active, created_at) VALUES ('owner', ?, 'المالك', 'admin', 1, ?)").run(hash, now);
    site.db.prepare("INSERT INTO users (username, password_hash, full_name, role, active, branch, created_at) VALUES ('demo.jeddah', ?, 'مستودع جدة', 'warehouse', 1, NULL, ?)").run(hash, now);
    site.db.prepare("INSERT INTO workers (name, branch, active, created_at) VALUES ('أحمد', 'جدة', 1, ?)").run(now);
    site.db.prepare("INSERT INTO workers (name, active, created_at) VALUES ('موظف حقيقي', 1, ?)").run(now);
    // نفس الاسم الأول بس في فرع ثاني = موظف حقيقي (ما ينحذف)
    site.db.prepare("INSERT INTO workers (name, branch, active, created_at) VALUES ('أحمد', 'الرياض', 1, ?)").run(now);
    site.db.prepare("INSERT INTO couriers (name, branch, active, created_at) VALUES ('يوسف', 'جدة', 1, ?)").run(now);
    site.db.prepare("INSERT INTO couriers (name, branch, active, created_at) VALUES ('يوسف', NULL, 1, ?)").run(now);

    // حساب العرض يحرّك فسح العرض (سجل + رسالة عميل)
    const demoUser = browser(site.base);
    assert.equal((await demoUser.post('/login', { username: 'demo.jeddah', password: 'owner-secret-1' })).status, 302);
    await demoUser.post(`/documents/${demoId}/advance`, { expected_status: 'received', worker_name: 'أحمد' }, `/documents/${demoId}`);

    const owner = browser(site.base);
    await owner.post('/login', { username: 'owner', password: 'owner-secret-1' });
    assert.match(await owner.html('/admin/data'), /حذف بيانات العرض/);
    await owner.post('/admin/data/demo/remove', {}, '/admin/data');

    const ids = site.db.prepare('SELECT id FROM documents').all().map(r => r.id);
    assert.deepEqual(ids, [realId], 'فسح العرض انحذف والحقيقي باقي');
    assert.equal(site.db.prepare('SELECT COUNT(*) AS n FROM document_events WHERE document_id = ?').get(demoId).n, 0);
    assert.equal(site.db.prepare("SELECT COUNT(*) AS n FROM users WHERE username = 'demo.jeddah'").get().n, 0, 'حساب العرض انحذف');
    assert.deepEqual(site.db.prepare("SELECT name || '/' || IFNULL(branch, '') AS k FROM workers ORDER BY id").all().map(r => r.k), ['موظف حقيقي/', 'أحمد/الرياض'], 'اسم العرض انحذف والحقيقي باقي (حتى لو نفس الاسم في فرع ثاني)');
    assert.deepEqual(site.db.prepare("SELECT name || '/' || IFNULL(branch, '') AS k FROM couriers ORDER BY id").all().map(r => r.k), ['يوسف/جدة'], 'موصل العرض (لكل الفروع) انحذف، ويوسف جدة باقي');
    assert.throws(() => site.db.prepare('DELETE FROM document_events').run(), /append-only/, 'حماية السجل رجعت');
    assert.ok(!(await owner.html('/admin/data')).includes('حذف بيانات العرض'), 'القسم يختفي لما ما يبقى شي');
    // غير المالك ما يقدر
    assert.equal((await admin.post('/admin/data/demo/remove', {}, '/admin/users')).status, 404);
  } finally { await site.close(); }
});

test('جهاز فرع موقوف ما يرجع لو أعاد التركيب باسم كمبيوتر ثاني، والأجهزة الشغّالة ما تتأثر', async () => {
  const site = await startSite();
  try {
    await setupAdmin(site);
    await branches.addInstallBranch(site.db, 'الرياض');
    const oldKey = await branches.installKeyFor(site.db, 'الرياض');
    const a = await branches.enrollDevice(site.db, { installKey: oldKey, deviceName: 'PC-A' });
    const b = await branches.enrollDevice(site.db, { installKey: oldKey, deviceName: 'PC-B' });
    await branches.setActive(site.db, a.device_id, false);

    assert.deepEqual(await branches.enrollDevice(site.db, { installKey: oldKey, deviceName: 'PC-A-NEW' }), { error: 'wrong_key' }, 'الملف القديم ما يسجّل أجهزة');
    assert.deepEqual(await branches.enrollDevice(site.db, { installKey: oldKey, deviceName: 'PC-A' }), { error: 'stopped' }, 'الجهاز الموقوف يعرف إنه موقوف');
    assert.ok(await branches.verifyDevice(site.db, b.device_id, b.token), 'الجهاز الثاني يكمل شغله');
    const newKey = await branches.installKeyFor(site.db, 'الرياض');
    assert.notEqual(newKey, oldKey);
    assert.ok((await branches.enrollDevice(site.db, { installKey: newKey, deviceName: 'PC-C' })).device_id, 'الملف الجديد يشتغل');
  } finally { await site.close(); }
});

test('نفس الأمر لبرنامج الواتساب (زر انضغط مرتين) وهو للحين ما انتهى: ما يتكرر', async () => {
  const site = await startSite();
  try {
    const cmd = { method: 'POST', path: '/api/retry-document', body: { filePath: 'C:/x/a.pdf' } };
    const id1 = await remote.enqueue(site.db, cmd);
    const id2 = await remote.enqueue(site.db, cmd);
    assert.equal(id2, id1, 'نفس الأمر');
    const other = await remote.enqueue(site.db, { ...cmd, body: { filePath: 'C:/x/b.pdf' } });
    assert.notEqual(other, id1, 'مستند ثاني = أمر ثاني');
    // بعد ما انتهى: الضغطة الجديدة أمر جديد
    await remote.sync(site.db, { results: [{ id: id1, status: 200, json: { success: true } }] });
    assert.notEqual(await remote.enqueue(site.db, cmd), id1);
  } finally { await site.close(); }
});

test('ملفات الواجهة بدون import/export في أول السطر (فيرسيل يحوّلها لـ require والمتصفح ما يشغّلها)', () => {
  const fs = require('fs');
  const path = require('path');
  const dir = path.join(__dirname, '..', 'public', 'js');
  for (const f of fs.readdirSync(dir).filter(x => x.endsWith('.js'))) {
    const src = fs.readFileSync(path.join(dir, f), 'utf8');
    assert.doesNotMatch(src, /^\s*(import\s[^(]|export\s)/m, `${f}: استخدم import() بدل import في أول الملف`);
  }
});

test('الكتابة على الورقة: تلقى خانات "التجهيز/المراجعة/الارسال" في نماذج قائمة الفسوحات الحقيقية', async () => {
  const fs = require('fs');
  const path = require('path');
  const { pathToFileURL } = require('url');
  const pdfjs = await import(pathToFileURL(require.resolve('pdfjs-dist/legacy/build/pdf.mjs')).href);
  global.window = global.window || {};
  require('../public/js/stamp.js');
  const S = global.window.ClearanceStamp;
  const samples = path.join(__dirname, '..', '..', 'inovces', 'samples');
  for (const f of ['clearance_list_1054.pdf', 'clearance_list_items_15.pdf', 'clearance_list_form_0004.pdf']) {
    const file = path.join(samples, f);
    if (!fs.existsSync(file)) continue;
    const pdf = await pdfjs.getDocument({ data: new Uint8Array(fs.readFileSync(file)), verbosity: 0 }).promise;
    const page = await pdf.getPage(pdf.numPages);
    const found = S._findLabels(S._textRows((await page.getTextContent()).items));
    assert.ok(found, `${f}: لقى صف الخانات`);
    assert.deepEqual(Object.keys(found.found).sort(), ['checker', 'preparer', 'sender'], f);
  }
  const plain = await pdfjs.getDocument({ data: new Uint8Array(fs.readFileSync(path.join(samples, 'sample_clearance.pdf'))), verbosity: 0 }).promise;
  assert.equal(S._findLabels(S._textRows((await (await plain.getPage(1)).getTextContent()).items)), null, 'ورقة بدون خانات: سطر أسفل الصفحة');
});

test('المالك يحذف فسح تجربة برقمه (مع سجله)، وغيره ما يقدر، والحذف ينكتب في سجل العمليات', async () => {
  const site = await startSite({ superadminUsername: 'owner' });
  try {
    const admin = await setupAdmin(site);
    const key = await newKey(admin);
    const a = fakePdf('test-print');
    const b = fakePdf('keep');
    const idA = (await (await upload(site, key, a, clearanceMeta(a, { doc_no: '1912311', sales_order_no: '1912311' }))).json()).id;
    const idB = (await (await upload(site, key, b, clearanceMeta(b, { doc_no: '1912999', sales_order_no: '1912999' }))).json()).id;
    const hash = await auth.hashPassword(site.config, 'owner-secret-1');
    site.db.prepare("INSERT INTO users (username, password_hash, full_name, role, active, created_at) VALUES ('owner', ?, 'المالك', 'admin', 1, ?)").run(hash, new Date().toISOString());
    const owner = browser(site.base);
    await owner.post('/login', { username: 'owner', password: 'owner-secret-1' });
    assert.match(await owner.html('/admin/data'), /حذف فسح تجربة/);
    assert.equal((await admin.post('/admin/data/documents/remove', { number: '1912311' }, '/admin/users')).status, 404, 'الإدارة ما تقدر');
    const r = await owner.post('/admin/data/documents/remove', { number: '1912311' }, '/admin/data');
    assert.equal(r.status, 302);
    assert.deepEqual(site.db.prepare('SELECT id FROM documents').all().map(x => x.id), [idB], 'انحذف بس فسح 1912311');
    assert.equal(site.db.prepare('SELECT COUNT(*) AS n FROM document_events WHERE document_id = ?').get(idA).n, 0);
    assert.ok(site.db.prepare("SELECT 1 AS x FROM audit_log WHERE action = 'document_deleted' AND details LIKE '%1912311%'").get(), 'في سجل العمليات');
    assert.throws(() => site.db.prepare('DELETE FROM document_events').run(), /append-only/, 'حماية السجل رجعت');
    assert.match(await owner.html('/admin/data') + (await (await owner.post('/admin/data/documents/remove', { number: '55555' }, '/admin/data')).text()), /حذف فسح تجربة/);
  } finally { await site.close(); }
});

test('حذف بيانات العرض يشمل فسح الاختبار اللي جا من جهاز فرع وجهاز الاختبار نفسه، والحذف برقم داخلي (#id)', async () => {
  const site = await startSite({ superadminUsername: 'owner' });
  try {
    const admin = await setupAdmin(site);
    const key = await newKey(admin);
    const p = fakePdf('relayed');
    const relayed = (await (await upload(site, key, p, clearanceMeta(p, { doc_no: '', sales_order_no: '', file_name: 'الرياض~E2E-TEST-PC__r2-DEMO-E2E_branch_x.pdf' }))).json()).id;
    const q = fakePdf('no-number');
    const plain = (await (await upload(site, key, q, clearanceMeta(q, { doc_no: '', sales_order_no: '', file_name: 'Print_2026-12-09_x.pdf' }))).json()).id;
    const now = new Date().toISOString();
    site.db.prepare("INSERT INTO relay_devices (name, branch, active, created_at) VALUES ('E2E-TEST-PC', 'الرياض', 0, ?)").run(now);
    site.db.prepare("INSERT INTO relay_devices (name, branch, active, created_at) VALUES ('ACC-RIYADH', 'الرياض', 1, ?)").run(now);
    const hash = await auth.hashPassword(site.config, 'owner-secret-1');
    site.db.prepare("INSERT INTO users (username, password_hash, full_name, role, active, created_at) VALUES ('owner', ?, 'المالك', 'admin', 1, ?)").run(hash, now);
    const owner = browser(site.base);
    await owner.post('/login', { username: 'owner', password: 'owner-secret-1' });
    await owner.post('/admin/data/demo/remove', {}, '/admin/data');
    assert.deepEqual(site.db.prepare('SELECT id FROM documents').all().map(r => r.id), [plain], 'فسح الفرع حق الاختبار انحذف');
    assert.deepEqual(site.db.prepare('SELECT name FROM relay_devices').all().map(r => r.name), ['ACC-RIYADH'], 'جهاز الاختبار انحذف والحقيقي باقي');
    await owner.post('/admin/data/documents/remove', { number: `#${plain}` }, '/admin/data');
    assert.equal(site.db.prepare('SELECT COUNT(*) AS n FROM documents').get().n, 0, 'الحذف بالرقم الداخلي');
    void relayed;
  } finally { await site.close(); }
});

test('الوضع المؤقت للعرض: الفسح المطبوع من جديد بنفس الرقم يدخل كفسح جديد، ويرجع طبيعي لما ينطفي', async () => {
  const site = await startSite({ superadminUsername: 'owner' });
  try {
    const admin = await setupAdmin(site);
    const key = await newKey(admin);
    const hash = await auth.hashPassword(site.config, 'owner-secret-1');
    site.db.prepare("INSERT INTO users (username, password_hash, full_name, role, active, created_at) VALUES ('owner', ?, 'المالك', 'admin', 1, ?)").run(hash, new Date().toISOString());
    const owner = browser(site.base);
    await owner.post('/login', { username: 'owner', password: 'owner-secret-1' });
    const send = async (tag) => { const p = fakePdf(tag); return (await (await upload(site, key, p, clearanceMeta(p, { doc_no: '1912311', sales_order_no: '1912311' }))).json()); };
    const first = await send('print-1');
    assert.match(await owner.html('/admin/data'), /خلّه يدخل كفسح جديد/);
    assert.equal((await admin.post('/admin/data/reprint-mode', { on: '1' }, '/admin/users')).status, 404, 'الإدارة ما تقدر');
    assert.equal((await owner.post('/admin/data/reprint-mode', { on: '1' }, '/admin/data')).status, 302);
    assert.match(await owner.html('/admin/data'), /رجّع الوضع الطبيعي/);
    const second = await send('print-2');
    const third = await send('print-3');
    assert.equal(second.modified, false); assert.notEqual(second.id, first.id); assert.notEqual(third.id, second.id);
    const rows = site.db.prepare('SELECT doc_no, sales_order_no, status, modified_flag FROM documents ORDER BY id').all();
    assert.deepEqual(rows.map(r => r.doc_no), ['1912311', '1912311 (2)', '1912311 (3)']);
    assert.ok(rows.every(r => r.sales_order_no === '1912311' && r.status === 'received' && !r.modified_flag));
    const page2 = await owner.html('/documents/' + second.id);
    assert.match(page2, /فسح 1912311/);
    assert.doesNotMatch(page2, /1912311 \(2\)/, 'الرقم يطلع بدون (2)');
    assert.doesNotMatch(await owner.html('/documents'), /1912311 \(\d\)/);
    assert.ok(site.db.prepare("SELECT 1 AS x FROM audit_log WHERE action = 'setting_changed'").get());
    await owner.post('/admin/data/reprint-mode', { on: '0' }, '/admin/data');
    const fourth = await send('print-4');
    assert.equal(fourth.id, first.id, 'الوضع الطبيعي: نسخة لنفس الفسح');
    assert.equal(fourth.modified, true);
  } finally { await site.close(); }
});
