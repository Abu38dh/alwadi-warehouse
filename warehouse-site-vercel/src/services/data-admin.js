/**
 * بيانات المنصة (لحساب المالك فقط): الأعداد، ونسخة احتياطية من السجلات.
 * (التصفير انشال بعد ما انصفّرت بيانات التجربة — زر مسح على المنصة الحقيقية خطر أكثر من فايدته.
 *  لو احتجته مرة ثانية: موجود في تاريخ GitHub.)
 */

// ملفات الفسوحات (YYYY/MM/...) والسندات والفروع
const FILE_KEYS_SQL = "key GLOB '[0-9][0-9][0-9][0-9]/*' OR key LIKE 'attachments/%' OR key LIKE 'relay/%'";

async function count(db, table) {
  return (await db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get()).n;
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
    devices: await count(db, 'relay_devices')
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

module.exports = { counts, exportRecords };
