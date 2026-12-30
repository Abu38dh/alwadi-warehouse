/**
 * بيانات العرض (للعرض على الإدارة): كل شي فيها عليه علامة، وتنحذف بعد العرض بضغطة من صفحة المالك.
 * الحذف ما يلمس إلا اللي عليه علامة العرض:
 *  - الفسوحات اللي اسم ملفها يبدأ بـ "DEMO-" (أو جهازها "DEMO" — العلامة القديمة)، مع ملفاتها وسجلها وسنداتها ورسائلها
 *  - حسابات الدخول اللي اسمها يبدأ بـ "demo."
 *  - الموظفين والموصلين اللي في القوائم تحت، بنفس الفرع (اسم أول بس). ولو انستخدم واحد منهم في فسح حقيقي، ما ينحذف.
 *    سكربت العرض يرفض يكمل لو الاسم موجود من قبل في نفس الفرع، فاللي في القائمة دايماً من العرض.
 * السكربت اللي يرفع بيانات العرض: deploy/demo-seed.js (يستخدم نفس العلامات).
 */
const DEMO_DEVICE = 'DEMO';
const DEMO_FILE_PREFIX = 'DEMO-'; // اسم الملف ما يظهر في الموقع، فالعلامة ما تبان في العرض
// الملف من جهاز فرع ينحفظ باسم "الفرع~الجهاز__rN-<اسم الملف>"، فعلامة العرض تجي في نصه
const DEMO_DOC_WHERE = "(source_device = ? OR source_file_name LIKE ? OR source_file_name LIKE ?)";
const demoDocArgs = () => [DEMO_DEVICE, `${DEMO_FILE_PREFIX}%`, `%-${DEMO_FILE_PREFIX}%`];
// أجهزة الفروع اللي سجّلها الاختبار الشامل (deploy/e2e-test.js)
const DEMO_RELAY_DEVICE_PREFIX = 'E2E-';
const DEMO_USER_PREFIX = 'demo.';
// [الفرع، الاسم] — الفرع '' = لكل الفروع
const DEMO_WORKERS = [['جدة', 'أحمد'], ['جدة', 'خالد'], ['الرياض', 'فهد'], ['الرياض', 'سعد'], ['القصيم', 'عبدالله'], ['القصيم', 'سلمان'], ['خميس مشيط', 'محمد'], ['خميس مشيط', 'علي'], ['جدة', 'موظف تجربة']];
const DEMO_COURIERS = [['جدة', 'ناصر'], ['جدة', 'تركي'], ['الرياض', 'بندر'], ['خميس مشيط', 'سالم'], ['', 'يوسف'], ['جدة', 'موصل تجربة']];

const EVENT_TRIGGERS_DROP = 'DROP TRIGGER IF EXISTS document_events_no_update; DROP TRIGGER IF EXISTS document_events_no_delete;';
const EVENT_TRIGGERS_CREATE = `
CREATE TRIGGER document_events_no_update BEFORE UPDATE ON document_events
BEGIN SELECT RAISE(ABORT, 'document_events is append-only'); END;
CREATE TRIGGER document_events_no_delete BEFORE DELETE ON document_events
BEGIN SELECT RAISE(ABORT, 'document_events is append-only'); END;`;

const inList = (arr) => arr.map(() => '?').join(', ');
/** شرط "الفرع والاسم من قائمة العرض" */
const pairWhere = (pairs) => `(${pairs.map(() => "(IFNULL(branch, '') = ? AND name = ?)").join(' OR ')})`;
const pairArgs = (pairs) => pairs.flatMap(([b, n]) => [b, n]);

async function demoCounts(db) {
  const one = async (sql, ...p) => (await db.prepare(sql).get(...p)).n;
  return {
    documents: await one(`SELECT COUNT(*) AS n FROM documents WHERE ${DEMO_DOC_WHERE}`, ...demoDocArgs()),
    users: await one("SELECT COUNT(*) AS n FROM users WHERE username LIKE ?", `${DEMO_USER_PREFIX}%`),
    workers: await one(`SELECT COUNT(*) AS n FROM workers WHERE ${pairWhere(DEMO_WORKERS)}`, ...pairArgs(DEMO_WORKERS)),
    couriers: await one(`SELECT COUNT(*) AS n FROM couriers WHERE ${pairWhere(DEMO_COURIERS)}`, ...pairArgs(DEMO_COURIERS)),
    devices: await one('SELECT COUNT(*) AS n FROM relay_devices WHERE name LIKE ?', `${DEMO_RELAY_DEVICE_PREFIX}%`)
  };
}

/** حذف فسوحات (مع ملفاتها وسجلها وسنداتها ورسائلها) داخل عملية قائمة */
async function deleteDocuments(tx, docIds) {
  if (!docIds.length) return;
  const ids = inList(docIds);
  const files = (await tx.prepare(`SELECT path FROM document_files WHERE document_id IN (${ids}) AND path != ''
    UNION SELECT path FROM document_attachments WHERE document_id IN (${ids})`).all(...docIds, ...docIds)).map(r => r.path);
  if (files.length) await tx.prepare(`DELETE FROM file_chunks WHERE key IN (${inList(files)})`).run(...files);
  await tx.exec(EVENT_TRIGGERS_DROP);
  await tx.prepare(`DELETE FROM wa_notifications WHERE document_id IN (${ids})`).run(...docIds);
  await tx.prepare(`DELETE FROM document_attachments WHERE document_id IN (${ids})`).run(...docIds);
  await tx.prepare(`DELETE FROM document_events WHERE document_id IN (${ids})`).run(...docIds);
  await tx.prepare(`DELETE FROM document_files WHERE document_id IN (${ids})`).run(...docIds);
  await tx.prepare(`DELETE FROM documents WHERE id IN (${ids})`).run(...docIds);
  await tx.exec(EVENT_TRIGGERS_CREATE);
}

/** حذف بيانات العرض كلها في عملية واحدة. @returns الأعداد قبل الحذف */
async function removeDemo(db) {
  const before = await demoCounts(db);
  await db.transaction(async (tx) => {
    await deleteDocuments(tx, (await tx.prepare(`SELECT id FROM documents WHERE ${DEMO_DOC_WHERE}`).all(...demoDocArgs())).map(r => r.id));
    // أجهزة الفروع حق الاختبار (وصندوقها المؤقت)
    const devIds = (await tx.prepare('SELECT id FROM relay_devices WHERE name LIKE ?').all(`${DEMO_RELAY_DEVICE_PREFIX}%`)).map(r => r.id);
    if (devIds.length) {
      const paths = (await tx.prepare(`SELECT path FROM relay_jobs WHERE device_id IN (${inList(devIds)}) AND path IS NOT NULL AND path != ''`).all(...devIds)).map(r => r.path);
      if (paths.length) await tx.prepare(`DELETE FROM file_chunks WHERE key IN (${inList(paths)})`).run(...paths);
      await tx.prepare(`DELETE FROM relay_jobs WHERE device_id IN (${inList(devIds)})`).run(...devIds);
      await tx.prepare(`DELETE FROM relay_devices WHERE id IN (${inList(devIds)})`).run(...devIds);
    }
    // حسابات العرض: سجل العمليات يبقى (بدون اسم الحساب)، وجلساتها تنتهي
    const userIds = (await tx.prepare('SELECT id FROM users WHERE username LIKE ?').all(`${DEMO_USER_PREFIX}%`)).map(r => r.id);
    if (userIds.length) {
      const uids = inList(userIds);
      await tx.prepare(`UPDATE audit_log SET user_id = NULL WHERE user_id IN (${uids})`).run(...userIds);
      await tx.prepare(`DELETE FROM sessions WHERE json_extract(data, '$.userId') IN (${uids})`).run(...userIds);
      await tx.prepare(`DELETE FROM users WHERE id IN (${uids})`).run(...userIds);
    }
    // أسماء العرض (بفرعها): بس اللي ما انستخدمت في أي فسح باقي
    await tx.prepare(`DELETE FROM workers WHERE ${pairWhere(DEMO_WORKERS)}
      AND id NOT IN (SELECT preparer_worker_id FROM documents WHERE preparer_worker_id IS NOT NULL)
      AND id NOT IN (SELECT worker_id FROM document_events WHERE worker_id IS NOT NULL)`).run(...pairArgs(DEMO_WORKERS));
    await tx.prepare(`DELETE FROM couriers WHERE ${pairWhere(DEMO_COURIERS)}
      AND id NOT IN (SELECT courier_id FROM documents WHERE courier_id IS NOT NULL)
      AND id NOT IN (SELECT courier_id FROM document_events WHERE courier_id IS NOT NULL)`).run(...pairArgs(DEMO_COURIERS));
  });
  return before;
}

/**
 * حذف فسح تجربة برقمه (رقم أمر الشراء أو رقم الفسح) — لحساب المالك بس.
 * للفسوحات اللي انطبعت للتجربة من طابعة البرنامج (ما عليها علامة العرض).
 * @returns {{count: number, titles: string[]}}
 */
async function removeDocumentsByNumber(db, number) {
  const n = String(number == null ? '' : number).trim().replace(/[٠-٩]/g, d => String(d.charCodeAt(0) - 0x0660));
  // "#146" = الفسح اللي ما له رقم (يطلع في القائمة برقمه الداخلي)
  const byId = /^#(\d{1,9})$/.exec(n);
  if (!byId && !/^[A-Za-z0-9\/-]{3,40}$/.test(n)) return { count: 0, titles: [], invalid: true };
  let rows = [];
  await db.transaction(async (tx) => {
    rows = byId
      ? await tx.prepare('SELECT id, doc_no, sales_order_no FROM documents WHERE id = ?').all(Number(byId[1]))
      : await tx.prepare('SELECT id, doc_no, sales_order_no FROM documents WHERE sales_order_no = ? OR doc_no = ?').all(n, n);
    await deleteDocuments(tx, rows.map(r => r.id));
  });
  return { count: rows.length, titles: rows.map(r => r.sales_order_no || r.doc_no || `#${r.id}`) };
}

module.exports = { DEMO_DOC_WHERE, demoDocArgs, removeDocumentsByNumber, DEMO_DEVICE, DEMO_FILE_PREFIX, DEMO_USER_PREFIX, DEMO_WORKERS, DEMO_COURIERS, demoCounts, removeDemo };
