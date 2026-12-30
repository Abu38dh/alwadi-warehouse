/**
 * صفحات المستندات: القائمة، التفاصيل، تغيير الحالة، الملاحظات والنواقص، التصحيح، وملف الـ PDF.
 * كلها لمستخدم مسجّل فقط — ملفات الـ PDF ليس لها رابط عام.
 * مسؤول المستودع يشوف المستندات المفتوحة فقط؛ المسلّمة للموصل والتصحيح للإدارة.
 * (نسخة فيرسيل: الملفات من القاعدة، وكل الاستعلامات async)
 */
const express = require('express');
const { requireLogin, requireRole, flash } = require('../auth');
const { audit } = require('../db');
const docs = require('../services/documents');
const workflow = require('../services/workflow');
const attachments = require('../services/attachments');
const people = require('../services/people');
const notifications = require('../services/notifications');
const { formatWhen } = require('../services/time');
const scan = require('../services/scan');
const QRCode = require('qrcode');

function documentsRouter({ config, db }) {
  const router = express.Router();
  router.use(requireLogin);

  const parseId = (value) => {
    const id = Number(value);
    return Number.isInteger(id) && id > 0 ? id : null;
  };

  /**
   * الفرع المعروض: مسؤول المستودع المربوط بفرع = فرعه دائماً (ما يقدر يغيّره)،
   * الإدارة = الفرع المختار من الفلتر (أو كل الفروع).
   */
  function viewBranch(req, known) {
    const own = docs.userBranch(req.user);
    if (own) return own;
    const wanted = String(req.query.branch || '').trim();
    return wanted && known.includes(wanted) ? wanted : null;
  }

  async function listData(req) {
    const search = String(req.query.q || '').trim().slice(0, 60);
    // قائمة وحدة لكل المراحل (بدون تبويبات): التايم لاين في كل سطر يبيّن وين وصل الفسح
    const status = search ? '' : 'all';
    const known = await docs.knownBranches(db);
    const branch = viewBranch(req, known);
    const [counts, documents, handedMatches, latestId] = await Promise.all([
      docs.countsByStatus(db, branch),
      search
        ? docs.search(db, search, { includeHanded: true, branch })
        : docs.listAll(db, branch, { includeHanded: true }),
      // المقفولة تبقى ظاهرة للمستودع بعد (للعرض بس، بدون تعديل)
      [],
      docs.latestDocumentId(db, branch)
    ]);
    return {
      status,
      search,
      branch,
      branchFilter: docs.userBranch(req.user) ? [] : known,
      tabs: docs.tabsFor(req.user),
      counts,
      documents,
      handedMatches,
      latestId
    };
  }

  /** المستند إذا كان موجوداً ومسموحاً لهذا المستخدم، وإلا null (يُعامل كغير موجود) */
  async function visibleDoc(req) {
    const id = parseId(req.params.id);
    const doc = id ? await docs.getDocument(db, id) : null;
    return docs.canView(req.user, doc) ? doc : null;
  }

  /** الخانة اللي يطلع تحتها الخطأ */
  function fieldFor(err, req) {
    if (err.code === 'worker_required') return 'worker_name_new';
    if (err.code !== 'text_required') return undefined;
    if (req.path.endsWith('/notes')) return 'note-text';
    if (req.path.endsWith('/correct')) return 'reason';
    const m = req.path.match(/\/shortages\/(\d+)\/close$/);
    return m ? `resolution-${m[1]}` : undefined;
  }

  /** تنفيذ إجراء على مستند ثم الرجوع لصفحته برسالة نجاح أو سبب الرفض */
  function action(handler) {
    return async (req, res, next) => {
      const doc = await visibleDoc(req);
      if (!doc) return next();
      // المقفول للعرض بس عند المستودع: أي تعديل يحتاج الإدارة تفتحه
      if (req.user.role !== 'admin' && doc.closed && !doc.unlocked_at) {
        flash(req, 'danger', 'الفسح مقفول: للتعديل اطلب من الإدارة تفتحه لك.');
        return res.redirect(`/documents/${doc.id}`);
      }
      try {
        const message = await handler(req, doc);
        if (message) flash(req, 'success', message);
      } catch (err) {
        if (!(err instanceof workflow.WorkflowError)) throw err;
        flash(req, err.code === 'status_changed' ? 'warn' : 'danger', err.message, fieldFor(err, req));
      }
      // بعد الإجراء قد لا يبقى المستند ظاهراً لهذا المستخدم (مثلاً سُلّم للموصل)
      const after = await docs.getDocument(db, doc.id);
      res.redirect(docs.canView(req.user, after) ? `/documents/${doc.id}` : '/documents');
    };
  }

  router.get('/', async (req, res) => {
    res.render('documents', { title: 'الفسوحات', wide: true, ...await listData(req) });
  });

  // تحديث القائمة تلقائياً من الصفحة (كل 15 ثانية): نفس الكروت + الأعداد + آخر رقم مستند (لتنبيه الصوت)
  router.get('/cards', async (req, res, next) => {
    const data = await listData(req);
    res.render('partials/doc-cards', data, (err, html) => {
      if (err) return next(err);
      res.set('Cache-Control', 'no-store');
      res.json({ ok: true, html, counts: data.counts, latestId: data.latestId });
    });
  });

  router.get('/:id', async (req, res, next) => {
    const doc = await visibleDoc(req);
    if (!doc) {
      // مسؤول المستودع: الفسح اللي انسلّم من فرعه ما يختفي بدون سبب — نقول له وش صار
      const id = parseId(req.params.id);
      const any = id ? await docs.getDocument(db, id) : null;
      if (any && any.status === 'handed_to_courier' && docs.inUserBranch(req.user, any)) {
        const who = any.courier_name ? ` (${any.delivery_type === 'driver' ? 'السواق' : any.delivery_type === 'outgoing' ? 'المخرج' : 'الموصل'}: ${any.courier_name})` : '';
        const what = any.delivery_type === 'driver' && any.delivered_at ? `وصل للعميل ${formatWhen(any.delivered_at)}` : `انسلّم ${formatWhen(any.handed_over_at)}`;
        return res.render('error', { title: 'الفسح مقفول', message: `${any.title} ${what}${who}. الفسح مقفول: للتعديل اطلب من الإدارة تفتحه لك.` });
      }
      return next();
    }
    // المستودع من الجوال: دايم الصفحة المختصرة نفسها (صفحة الباركود)، من القائمة أو من التصوير.
    // الكاملة من رابط "التفاصيل" (full=1)، وللفسح اللي فتحته الإدارة (يحتاج نموذج التصحيح)
    if (req.user.role !== 'admin' && !req.query.full && !doc.unlocked_at && /Mobi|Android/i.test(req.get('user-agent') || '')) {
      if (res.locals.flash) req.session.flash = res.locals.flash;
      return res.redirect(`/s/${await scan.ensureToken(db, doc.id)}?open=1`);
    }
    const [events, files, atts, shortages, workers, couriers, customerMessages] = await Promise.all([
      docs.getEvents(db, doc.id),
      docs.getFiles(db, doc.id),
      attachments.listForDocument(db, doc.id),
      workflow.listShortages(db, doc.id),
      // أسماء فرع المستند فقط (والأسماء العامة لكل الفروع)
      doc.status === 'received' || doc.status === 'preparing' ? people.listWorkers(db, { activeOnly: true, branch: doc.branch }) : [],
      doc.status === 'prepared' ? people.listCouriers(db, { activeOnly: true, branch: doc.branch }) : [],
      // رسائل العميل لهذا الفسح (للإدارة)
      req.user.role === 'admin' ? notifications.listForDocument(db, doc.id) : []
    ]);
    res.render('document', {
      title: doc.title,
      doc,
      canPrint: canPrint(doc),
      events,
      files,
      attachments: atts,
      shortages,
      workers,
      couriers,
      customerMessages,
      messageEventLabels: notifications.EVENT_LABELS,
      messageStateLabels: notifications.STATE_LABELS,
      nextStep: workflow.NEXT_STEP[doc.status] || null,
      // التصحيح: الإدارة دايماً، والمستودع بس لو الإدارة فتحت له الفسح
      correctionFrom: workflow.correctionStep(doc),
      previousStatus: workflow.PREVIOUS_STATUS[workflow.correctionStep(doc)] || null,
      canCorrect: req.user.role === 'admin' || !!doc.unlocked_at,
      statusLabels: docs.STATUS_LABELS
    });
  });

  // مرفق الفسح (سند التسليم): لمن يقدر يشوف الفسح بس
  router.get('/:id/attachments/:aid', async (req, res, next) => {
    const doc = await visibleDoc(req);
    const att = doc ? await attachments.getAttachment(db, req.params.aid) : null;
    if (!att || att.document_id !== doc.id) return next();
    if (!await attachments.sendFile(res, db, att, { download: req.query.download === '1' })) return next();
  });

  // الخطوة التالية: بدء التجهيز / تمت المراجعة. الحالة التي رآها المستخدم تُرسل مع الطلب (حماية الضغطتين)
  router.post('/:id/advance', action(async (req, doc) => {
    // اسم جديد مكتوب يتقدم على الاسم المختار من القائمة
    const workerName = String(req.body.worker_name_new || '').trim() || String(req.body.worker_name || '').trim();
    const checkerName = String(req.body.checker_name_new || '').trim() || String(req.body.checker_name || '').trim();
    const result = await workflow.advance(db, { docId: doc.id, expectedStatus: String(req.body.expected_status || ''), user: req.user, workerName, checkerName, parcels: req.body.parcels_count });
    if (!result.worker) return null;
    return result.to === 'preparing' ? `بدأ التجهيز — يجهّزه ${result.worker.name}.` : `تمت المراجعة — المشيك ${result.worker.name}.`;
  }));

  // الإدارة تصحح رقم العميل (فسح بياناته ناقصة أو رقم عميله غلط)
  router.post('/:id/customer', requireRole('admin'), async (req, res, next) => {
    const doc = await visibleDoc(req);
    if (!doc) return next();
    try {
      const r = await docs.setCustomer(db, { docId: doc.id, number: req.body.customer_number, name: req.body.customer_name, user: req.user });
      await audit(db, { userId: req.user.id, action: 'customer_corrected', details: `#${doc.id} → ${r.number}`, ip: req.ip });
      flash(req, 'success', `تم تصحيح العميل: ${r.name ? `${r.name} — ` : ''}${r.number}.`);
    } catch (err) {
      if (!(err instanceof docs.CustomerError)) throw err;
      flash(req, 'danger', err.message);
    }
    res.redirect(`/documents/${doc.id}`);
  });

  // ملاحظة أو نقص (لا يغيّران الحالة)
  router.post('/:id/notes', action(async (req, doc) => {
    if (req.body.kind === 'shortage') {
      await workflow.addShortage(db, { docId: doc.id, text: req.body.text, user: req.user });
      return 'تم تسجيل النقص. يبقى مفتوحاً لين ينقفل.';
    }
    await workflow.addNote(db, { docId: doc.id, text: req.body.text, user: req.user });
    return 'تمت إضافة الملاحظة.';
  }));

  router.post('/:id/shortages/:eventId/close', action(async (req, doc) => {
    await workflow.closeShortage(db, { docId: doc.id, shortageEventId: parseId(req.params.eventId), resolution: req.body.resolution, user: req.user });
    return 'تم إقفال النقص.';
  }));

  // تصحيح الحالة: الإدارة، أو المستودع لو الإدارة فتحت له الفسح
  router.post('/:id/correct', action(async (req, doc) => {
    if (req.user.role !== 'admin' && !doc.unlocked_at) throw new workflow.WorkflowError('locked', 'الفسح مقفول: ما تقدر ترجّعه إلا إذا فتحته لك الإدارة.');
    const expected = String(req.body.expected_status || '');
    const result = await workflow.correctBack(db, { docId: doc.id, expectedStatus: expected, reason: req.body.reason, user: req.user });
    await audit(db, { userId: req.user.id, action: 'document_corrected', details: `#${doc.id}: ${expected} -> ${result.to}`, ip: req.ip });
    return `تم التصحيح: رجعت الحالة إلى "${expected === 'delivered' ? 'مع السواق' : docs.STATUS_LABELS[result.to]}".`;
  }));

  // الإدارة تفتح الفسح المقفول للمستودع (يرجّعه خطوة ويعدّل) أو تقفله
  router.post('/:id/unlock', requireRole('admin'), action(async (req, doc) => {
    const open = req.body.open === '1';
    await workflow.setUnlocked(db, { docId: doc.id, user: req.user, unlocked: open });
    await audit(db, { userId: req.user.id, action: open ? 'document_unlocked' : 'document_locked', details: `#${doc.id}`, ip: req.ip });
    return open ? 'انفتح الفسح للمستودع: يقدر يرجّعه خطوة ويعدّل، وأول ما يكمّله يقفل من جديد.' : 'انقفل الفسح: المستودع ما يقدر يعدّل فيه.';
  }));

  /** ملف المستند: آخر نسخة، أو نسخة محددة (?v=2). null إذا لم يوجد أو غير مسموح */
  /**
   * بعد ما يكتمل الفسح (سُلّم): الأسماء وعدد الطرود تنكتب على الورقة نفسها في العرض والطباعة
   * (جنب "قام بالتجهيز" و"قام بالمراجعة" و"قام بالارسال"). قبل الاكتمال: ما ينكتب شي.
   */
  // الكتابة على الورقة تنضاف خطوة بخطوة: بدء التجهيز = اسم المجهّز، تمت المراجعة = المشيك وعدد الطرود،
  // التسليم = المخرج/السواق. والتصحيح لورا يمسح بيانات الخطوة الملغاة، فتختفي من الورقة
  const STAGE_ORDER = { received: 0, preparing: 1, prepared: 2, handed_to_courier: 3 };
  // الفسح ينطبع أول ما يوصل (عليه باركود: المسؤول يسجّل الخطوات من جواله)
  const canPrint = (doc) => !!doc;

  /** باركود الورقة: رابط /s/<الرمز> كمربعات (الجوال يرسمها على الورقة وقت الطباعة) */
  async function paperQr(req, doc) {
    if (!doc || doc.closed) return null;
    const token = await scan.ensureToken(db, doc.id);
    if (!token) return null;
    const host = req.get('host');
    const url = `${config.production ? 'https' : req.protocol}://${host}/s/${token}`;
    const m = QRCode.create(url, { errorCorrectionLevel: 'M' }).modules;
    let bits = '';
    for (let i = 0; i < m.size * m.size; i++) bits += m.data[i] ? '1' : '0';
    return { size: m.size, bits };
  }
  function paperStamp(doc) {
    const stage = doc ? STAGE_ORDER[doc.status] || 0 : 0;
    if (!stage) return null;
    const kind = doc.delivery_type === 'driver' ? 'سواق' : doc.delivery_type === 'outgoing' ? 'مخرج' : '';
    const stamp = {
      preparer: doc.preparer_name || '',
      checker: stage >= 2 ? doc.checker_name || '' : '',
      sender: stage >= 3 && doc.courier_name ? (kind ? `${doc.courier_name} (${kind})` : doc.courier_name) : '',
      parcels: stage >= 2 ? doc.parcels_count || null : null
    };
    return stamp.preparer || stamp.checker || stamp.sender || stamp.parcels ? stamp : null;
  }

  async function findFile(req, { withData = true } = {}) {
    const doc = await visibleDoc(req);
    if (!doc) return null;
    const files = await docs.getFiles(db, doc.id);
    const file = req.query.v ? files.find(f => f.version === Number(req.query.v)) : files[0];
    if (!file) return null;
    const data = withData ? await docs.readFile(db, file) : null;
    if (withData && !data) return null;
    return { id: doc.id, doc, file, data, latestVersion: files[0].version };
  }

  // مقارنة نسختين من نفس الفسح جنب بعض (الافتراضي: آخر نسخة مع اللي قبلها)
  router.get('/:id/compare', async (req, res, next) => {
    const doc = await visibleDoc(req);
    if (!doc) return next();
    const files = await docs.getFiles(db, doc.id);
    if (files.length < 2) return res.redirect('/documents/' + doc.id);
    const pick = (v, fallback) => files.find(f => f.version === Number(v)) || fallback;
    let newer = pick(req.query.b, files[0]);
    let older = pick(req.query.a, files.find(f => f.version < newer.version) || files[1]);
    if (older.version > newer.version) [older, newer] = [newer, older];
    res.render('compare', { title: 'مقارنة ' + doc.title, doc, versions: files, older, newer, latestVersion: files[0].version });
  });

  // عارض الـ PDF داخل الموقع (يعمل على الجوال، ولا تخطفه برامج التنزيل مثل IDM)
  router.get('/:id/view', async (req, res, next) => {
    const found = await findFile(req, { withData: false });
    if (!found) return next();
    res.render('viewer', { title: found.doc.title, doc: found.doc, version: found.file.version, isLatest: found.file.version === found.latestVersion, canPrint: canPrint(found.doc), canDownload: canPrint(found.doc) || req.user.role === 'admin' });
  });

  // محتوى الملف للعارض (JSON)
  router.get('/:id/pdf-data', async (req, res, next) => {
    const found = await findFile(req);
    if (!found) return next();
    res.set('Cache-Control', 'private, no-store');
    // الباركود للطباعة وصفحة عرض الفسح (?print=1). مقارنة النسخ بدونه
    const qr = req.query.print === '1' ? await paperQr(req, found.doc) : null;
    res.json({ ok: true, version: found.file.version, size: found.file.size, base64: found.data.toString('base64'), stamp: paperStamp(found.doc), qr });
  });

  // الملف نفسه (للتنزيل أو للفتح المباشر)
  router.get('/:id/pdf', async (req, res, next) => {
    const found = await findFile(req);
    if (!found) return next();
    res.set({
      'Content-Type': 'application/pdf',
      'Content-Disposition': `${req.query.download ? 'attachment' : 'inline'}; filename="document-${found.id}-v${found.file.version}.pdf"`,
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff'
    });
    res.end(found.data);
  });

  return router;
}

module.exports = { documentsRouter };
