/**
 * مؤقت للعرض على الإدارة: ورقة مطبوعة وحدة تكفي لكل العرض.
 * الفسوحات المختارة (برقمها من صفحة "بيانات المنصة"): كل ما ينصوّر باركود ورقتها، يدخل فسح جديد مثلها
 * من أول خطوة وينفتح. الفسح الأصلي ما ينلمس، والجديد عليه علامة العرض (ينحذف مع "حذف بيانات العرض").
 */
const crypto = require('crypto');
const { getSetting, setSetting } = require('../db');
const docs = require('./documents');
const { DEMO_FILE_PREFIX, DEMO_DOC_WHERE, demoDocArgs } = require('./demo');

const KEY = 'demo_scan';

/** @returns {{number: string, ids: number[]} | null} */
async function current(db) {
  const v = await getSetting(db, KEY, null);
  return v && Array.isArray(v.ids) && v.ids.length ? v : null;
}

/** تشغيل العرض لكل الفسوحات الموجودة بهذا الرقم (بدون نسخ العرض نفسها). @returns عددها */
async function enable(db, number) {
  const n = String(number == null ? '' : number).trim().replace(/[٠-٩]/g, d => String(d.charCodeAt(0) - 0x0660));
  if (!n) return 0;
  const ids = (await db.prepare(`SELECT id FROM documents WHERE (sales_order_no = ? OR doc_no = ?) AND NOT IFNULL(${DEMO_DOC_WHERE}, 0)`)
    .all(n, n, ...demoDocArgs())).map(r => r.id);
  if (ids.length) await setSetting(db, KEY, { number: n, ids });
  return ids.length;
}

async function disable(db) { await setSetting(db, KEY, null); }

/** الفسح اللي ينفتح لما تنصوّر الورقة: فسح جديد لو الورقة ورقة عرض، وإلا null (الوضع العادي) */
async function freshCopy(db, config, doc) {
  const cfg = await current(db);
  if (!cfg || !cfg.ids.includes(doc.id)) return null;
  const mark = `${DEMO_FILE_PREFIX}scan-${doc.id}-`;
  // فسح العرض السابق ما بدأ فيه أحد: هو نفسه الجديد (تحديث الصفحة ما يعبّي القائمة)
  const idle = await db.prepare("SELECT id FROM documents WHERE source_file_name LIKE ? AND status = 'received' ORDER BY id DESC LIMIT 1").get(`${mark}%`);
  if (idle) return idle.id;
  const file = (await docs.getFiles(db, doc.id))[0];
  const data = file && await docs.readFile(db, file);
  if (!data) return null;
  // سطر تعليق في آخر الملف: ملف مستقل ببصمته، فحذف نسخة العرض ما يلمس ملف الفسح الأصلي
  const id = crypto.randomUUID();
  const pdfBuffer = Buffer.concat([data, Buffer.from(`\n% ${id}\n`)]);
  const r = await docs.ingestDocument(db, config, {
    pdfBuffer,
    forceNew: true,
    meta: {
      doc_type: doc.doc_type, doc_no: docs.displayDocNo(doc.doc_no), sales_order_no: doc.sales_order_no,
      customer_number: doc.customer_number, customer_name: doc.customer_name, doc_date: doc.doc_date, branch: doc.branch,
      source_device: doc.source_device, file_name: `${mark}${id}.pdf`, meta_problems: doc.problems,
      items_count: doc.items_count, items_qty: doc.items_qty
    }
  });
  return r.body.id;
}

module.exports = { current, enable, disable, freshCopy };
