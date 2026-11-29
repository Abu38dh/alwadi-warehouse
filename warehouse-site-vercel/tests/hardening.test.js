/**
 * تشديد: محاولات الدخول المتزامنة، الجهاز الموقوف، والأمر المكرر لبرنامج الواتساب.  التشغيل: npm test
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { startSite, setupAdmin, browser } = require('./helpers');
const auth = require('../src/auth');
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
    assert.ok(await auth.lockRemainingMs(site.db, auth.userKey('victim')) > 0, 'الحساب مقفل');

    // الدخول الصحيح من نفس المكان ما ينحسب على العنوان (موظفين كثير ورا نفس النت)
    site.db.prepare("DELETE FROM login_throttle").run();
    for (let i = 0; i < 25; i++) {
      const b = browser(site.base);
      const csrf = await b.csrf('/login');
      assert.equal((await b.postRaw('/login', { username: 'victim', password: 'right-password-1', _csrf: csrf })).status, 302, `دخول ${i + 1}`);
    }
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
