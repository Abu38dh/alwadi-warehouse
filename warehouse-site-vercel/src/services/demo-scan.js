/**
 * مؤقت للعرض على الإدارة: ورقة مطبوعة وحدة تكفي لكل العرض.
 * الفسوحات المختارة (برقمها من صفحة "بيانات المنصة"): كل ما ينصوّر باركود ورقتها، يدخل فسح جديد مثلها
 * من أول خطوة وينفتح. الفسح الأصلي ما ينلمس، والجديد عليه علامة العرض (ينحذف مع "حذف بيانات العرض").
 *
 * نسخة من الفسح (بياناته وملفه) تنحفظ مع الإعداد: لو انحذفت كل الفسوحات، الورقة المطبوعة تبقى شغّالة.
 */
const crypto = require('crypto');
const { getSetting, setSetting } = require('../db');
const docs = require('./documents');
const storage = require('./storage');
const { DEMO_FILE_PREFIX, DEMO_DOC_WHERE, demoDocArgs } = require('./demo');

const KEY = 'demo_scan';

/** @returns {{number: string, ids: number[], file: string, meta: object} | null} */
async function current(db) {
  const v = await getSetting(db, KEY, null);
  return v && v.file && v.meta ? v : null;
}

/** تشغيل العرض لكل الفسوحات الموجودة بهذا الرقم (بدون نسخ العرض نفسها). @returns عددها */
async function enable(db, number) {
  const n = String(number == null ? '' : number).trim().replace(/[٠-٩]/g, d => String(d.charCodeAt(0) - 0x0660));
  if (!n) return 0;
  const ids = (await db.prepare(`SELECT id FROM documents WHERE (sales_order_no = ? OR doc_no = ?) AND NOT IFNULL(${DEMO_DOC_WHERE}, 0) ORDER BY id DESC`)
    .all(n, n, ...demoDocArgs())).map(r => r.id);
  for (const id of ids) {
    const doc = await docs.getDocument(db, id);
    const file = (await docs.getFiles(db, id))[0];
    const data = file && await docs.readFile(db, file);
    if (!data) continue;
    const key = `demo-template/${crypto.randomUUID()}.pdf`;
    await storage.putFile(db, key, data);
    const old = await current(db);
    await setSetting(db, KEY, {
      number: n, ids, file: key,
      meta: {
        doc_type: doc.doc_type, doc_no: docs.displayDocNo(doc.doc_no), sales_order_no: doc.sales_order_no,
        customer_number: doc.customer_number, customer_name: doc.customer_name, doc_date: doc.doc_date, branch: doc.branch,
        source_device: doc.source_device, meta_problems: doc.problems, items_count: doc.items_count, items_qty: doc.items_qty
      }
    });
    if (old) await storage.deleteFile(db, old.file);
    return ids.length;
  }
  return 0;
}

async function disable(db) {
  const old = await current(db);
  await setSetting(db, KEY, null);
  if (old) await storage.deleteFile(db, old.file);
}

/**
 * الفسح اللي ينفتح لما تنصوّر الورقة: فسح جديد لو الورقة ورقة عرض، وإلا null (الوضع العادي).
 * @param doc فسح الباركود، أو null لو الباركود ما له فسح (انحذف): وضع العرض شغّال = ورقة عرض
 */
async function freshCopy(db, config, user, doc) {
  const cfg = await current(db);
  if (!cfg || (doc && !cfg.ids.includes(doc.id)) || !docs.canView(user, { branch: cfg.meta.branch })) return null;
  const mark = `${DEMO_FILE_PREFIX}scan-`;
  // فسح العرض السابق ما بدأ فيه أحد: هو نفسه الجديد (تحديث الصفحة ما يعبّي القائمة)
  const idle = await db.prepare("SELECT id FROM documents WHERE source_file_name LIKE ? AND status = 'received' ORDER BY id DESC LIMIT 1").get(`${mark}%`);
  if (idle) return idle.id;
  const data = await storage.getFile(db, cfg.file);
  if (!data) return null;
  // سطر تعليق في آخر الملف: كل فسح عرض له ملفه وبصمته
  const id = crypto.randomUUID();
  const r = await docs.ingestDocument(db, config, {
    pdfBuffer: Buffer.concat([data, Buffer.from(`\n% ${id}\n`)]),
    forceNew: true,
    meta: { ...cfg.meta, file_name: `${mark}${id}.pdf` }
  });
  return r.body.id;
}

module.exports = { current, enable, disable, freshCopy };
