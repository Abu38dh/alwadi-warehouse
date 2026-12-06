/**
 * بيانات المنصة (لحساب المالك فقط): الأعداد، نسخة من السجلات، وتصفير بيانات التشغيل.
 *
 * التصفير يمسح: الفسوحات وملفاتها وسجلها ومرفقاتها، رسائل العملاء، صندوق الفروع، أوامر برنامج الواتساب،
 * سجل العمليات، ومحاولات الدخول. ويبقى: الحسابات، مفتاح الربط، الفروع وأجهزتها، الإعدادات ونصوص الرسائل.
 * الموظفون والموصلون: اختياري.
 */

// ترتيب المسح مهم (الجداول اللي تشير لغيرها أولاً)
const OPERATIONAL_TABLES = [
  'wa_notifications',
  'document_attachments',
  'document_events',
  'document_files',
  'documents',
  'relay_jobs',
  'engine_commands',
  'audit_log',
  'login_throttle'
];
const PEOPLE_TABLES = ['workers', 'couriers'];
// الترقيم يرجع من 1 (أول فسح بعد التصفير = فسح #1)
const RESEQUENCE = ['documents', 'document_events', 'document_files', 'document_attachments'];

// سجل المستند "إضافة فقط": حمايته تنشال لحظة التصفير وترجع بنفس العملية
const EVENT_TRIGGERS_DROP = 'DROP TRIGGER IF EXISTS document_events_no_update; DROP TRIGGER IF EXISTS document_events_no_delete;';
const EVENT_TRIGGERS_CREATE = `
CREATE TRIGGER document_events_no_update BEFORE UPDATE ON document_events
BEGIN SELECT RAISE(ABORT, 'document_events is append-only'); END;
CREATE TRIGGER document_events_no_delete BEFORE DELETE ON document_events
BEGIN SELECT RAISE(ABORT, 'document_events is append-only'); END;`;

// ملفات الفسوحات (YYYY/MM/...) والسندات والفروع — باقي الملفات (حالة برنامج الواتساب، تقرير العملاء) تبقى
const FILE_KEYS_SQL = "key GLOB '[0-9][0-9][0-9][0-9]/*' OR key LIKE 'attachments/%' OR key LIKE 'relay/%'";

async function count(db, table, where = '') {
  return (await db.prepare(`SELECT COUNT(*) AS n FROM ${table}${where ? ` WHERE ${where}` : ''}`).get()).n;
}

async function counts(db) {
  return {
    documents: await count(db, 'documents'),
    events: await count(db, 'document_events'),
    attachments: await count(db, 'document_attachments'),
    notifications: await count(db, 'wa_notifications'),
    relayJobs: await count(db, 'relay_jobs'),
    engineCommands: await count(db, 'engine_commands'),
    audit: await count(db, 'audit_log'),
    files: (await db.prepare(`SELECT COUNT(DISTINCT key) AS n FROM file_chunks WHERE ${FILE_KEYS_SQL}`).get()).n,
    workers: await count(db, 'workers'),
    couriers: await count(db, 'couriers'),
    users: await count(db, 'users'),
    devices: await count(db, 'relay_devices'),
    stoppedUsers: await count(db, 'users', 'active = 0'),
    stoppedDevices: await count(db, 'relay_devices', 'active = 0')
  };
}

// أي إعداد اسمه فيه مفتاح/سر/بصمة ما يطلع في النسخة
const SECRET_SETTING = /key|secret|token|hash|install/i;

/** نسخة من السجلات (بدون الملفات وبدون كلمات المرور والمفاتيح) — JSON */
async function exportRecords(db) {
  const all = (sql) => db.prepare(sql).all();
  const settings = (await all('SELECT key, value_json FROM settings')).filter(s => !SECRET_SETTING.test(s.key));
  return {
    exported_at: new Date().toISOString(),
    note: 'سجلات المنصة بدون ملفات الـ PDF والسندات، وبدون كلمات المرور والمفاتيح',
    users: await all('SELECT id, username, full_name, role, active, branch, created_at FROM users'),
    workers: await all('SELECT * FROM workers'),
    couriers: await all('SELECT * FROM couriers'),
    documents: await all('SELECT * FROM documents'),
    document_files: await all('SELECT id, document_id, path, sha256, size, version, created_at FROM document_files'),
    document_events: await all('SELECT * FROM document_events'),
    document_attachments: await all('SELECT * FROM document_attachments'),
    wa_notifications: await all('SELECT * FROM wa_notifications'),
    relay_devices: await all('SELECT id, name, branch, active, created_at, paired_at, last_seen_at FROM relay_devices'),
    relay_jobs: await all('SELECT id, device_id, sha256, file_name, size, status, taken_at, received_at, done_at, outcome_json, created_at FROM relay_jobs'),
    audit_log: await all('SELECT * FROM audit_log'),
    settings
  };
}

/**
 * تصفير بيانات التشغيل في عملية واحدة (كلها أو ولا شي).
 * @param {{includePeople?: boolean}} o
 * @returns {Promise<object>} الأعداد قبل التصفير
 */
async function resetOperational(db, { includePeople = false, removeStoppedUsers = false, removeStoppedDevices = false } = {}) {
  const before = await counts(db);
  await db.transaction(async (tx) => {
    await tx.exec(EVENT_TRIGGERS_DROP);
    // الملفات أولاً (تتحدد من الجداول قبل مسحها، ومعها أي ملف يتيم بنفس الأنماط)
    await tx.prepare(`DELETE FROM file_chunks WHERE ${FILE_KEYS_SQL} OR key IN (SELECT path FROM document_files WHERE path != '')`).run();
    for (const t of OPERATIONAL_TABLES) await tx.prepare(`DELETE FROM ${t}`).run();
    if (includePeople) {
      for (const t of PEOPLE_TABLES) await tx.prepare(`DELETE FROM ${t}`).run();
    }
    // بعد مسح السجلات ما يبقى شي مربوط بالحسابات والأجهزة الموقوفة، فتنحذف نهائياً (الشغّالة تبقى)
    if (removeStoppedUsers) {
      await tx.prepare("DELETE FROM sessions WHERE json_extract(data, '$.userId') IN (SELECT id FROM users WHERE active = 0)").run();
      await tx.prepare('DELETE FROM users WHERE active = 0').run();
    }
    if (removeStoppedDevices) await tx.prepare('DELETE FROM relay_devices WHERE active = 0').run();
    const seq = includePeople ? [...RESEQUENCE, ...PEOPLE_TABLES] : RESEQUENCE;
    await tx.prepare(`DELETE FROM sqlite_sequence WHERE name IN (${seq.map(() => '?').join(', ')})`).run(...seq);
    await tx.exec(EVENT_TRIGGERS_CREATE);
  });
  return before;
}

module.exports = { counts, exportRecords, resetOperational, OPERATIONAL_TABLES };
