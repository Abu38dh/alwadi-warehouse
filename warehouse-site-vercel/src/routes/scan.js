/**
 * باركود ورقة الفسح: /s/<الرمز>
 * لمسؤول المستودع (والإدارة) بس: يصوّر الباركود بجواله وهو داخل بحسابه، تفتح له خطوة الفسح الجاية، ويسجّلها.
 * غير المسجّل ينطلب منه الدخول ثم يرجع لنفس الفسح، ومسؤول فرع ثاني ما يفتح له. ما فيه خطوة بعد ما يقفل الفسح.
 * ما فيه ملف الفسح ولا سجله ولا أي فسح ثاني. الخطوة تنسجّل في السجل "بالباركود".
 */
const express = require('express');
const multer = require('multer');
const { requireCsrf, flash } = require('../auth');
const { audit } = require('../db');
const attachments = require('../services/attachments');
const workflow = require('../services/workflow');
const people = require('../services/people');
const docs = require('../services/documents');
const scan = require('../services/scan');
const demoScan = require('../services/demo-scan');

function scanRouter({ config, db }) {
  const router = express.Router();
  // بدون دخول: صفحة الدخول، وبعدها يرجع لنفس الفسح
  router.use('/:token', (req, res, next) => {
    if (req.user) return next();
    if (req.method === 'GET' && scan.TOKEN_RE.test(req.params.token)) req.session.scanNext = `/s/${req.params.token}`;
    res.redirect('/login');
  });
  const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: attachments.MAX_BYTES, files: attachments.MAX_FILES, fields: 30, parts: 40 } });
  const receiveFiles = (req, res, next) => {
    if (!/^multipart\/form-data/i.test(req.get('content-type') || '')) return next();
    upload.array('receipt', attachments.MAX_FILES)(req, res, (err) => {
      if (!err) return next();
      req.uploadError = err.code === 'LIMIT_FILE_SIZE' ? 'حجم الصورة كبير (الحد 4 ميقا).'
        : err.code === 'LIMIT_FILE_COUNT' || err.code === 'LIMIT_UNEXPECTED_FILE' ? `أقصى شي ${attachments.MAX_FILES} صور.`
        : 'تعذر استلام الصورة، حاول مرة ثانية.';
      next();
    });
  };

  const notFound = (res) => res.status(404).render('error', { title: 'الباركود غير صالح', message: 'هذا الباركود ما يفتح فسح من فرعك. تأكد إنك صوّرت باركود ورقة الفسح.' });

  /** الفسح صاحب الرمز (أو صفحة "غير صالح") */
  async function load(req, res) {
    const doc = await scan.findByToken(db, req.params.token);
    if (!docs.canView(req.user, doc)) { notFound(res); return null; }
    return doc;
  }

  router.get('/:token', async (req, res) => {
    res.set('Cache-Control', 'private, no-store');
    // ورقة العرض: كل تصويرة تفتح فسح جديد من أول خطوة (حتى لو انحذف فسحها)
    // (open=1: مفتوح من الموقع أو بعد خطوة، مو تصويرة)
    const scanned = await scan.findByToken(db, req.params.token);
    const freshId = req.query.open === '1' || !scan.TOKEN_RE.test(req.params.token) ? null : await demoScan.freshCopy(db, config, req.user, scanned);
    if (freshId) return res.redirect(`/s/${await scan.ensureToken(db, freshId)}`);
    const doc = await load(req, res);
    if (!doc) return;
    res.set('X-Robots-Tag', 'noindex');
    const [shortages, workers, couriers] = await Promise.all([
      workflow.listShortages(db, doc.id),
      doc.status === 'received' || doc.status === 'preparing' ? people.listWorkers(db, { activeOnly: true, branch: doc.branch }) : [],
      doc.status === 'prepared' ? people.listCouriers(db, { activeOnly: true, branch: doc.branch }) : []
    ]);
    const base = `/s/${encodeURIComponent(req.params.token)}`;
    res.render('scan', {
      title: doc.title,
      doc,
      workers,
      couriers,
      // الفسح المقفول (أو المسلّم للمخرج): ما فيه خطوة، بس يقول وش صار
      locked: !!doc.closed,
      openShortages: shortages.filter(s => !s.closed_event_id),
      base,
      urls: { advance: `${base}/advance`, handover: `${base}/handover`, delivered: `${base}/delivered` }
    });
  });

  /** تنفيذ خطوة من الباركود ثم الرجوع لصفحة الباركود برسالة */
  function step(handler) {
    return async (req, res) => {
      const doc = await load(req, res);
      if (!doc) return;
      const back = `/s/${encodeURIComponent(req.params.token)}?open=1`;
      if (doc.closed) { flash(req, 'warn', 'الفسح مقفول: ما فيه خطوة تتسجّل.'); return res.redirect(back); }
      if (req.uploadError) { flash(req, 'danger', req.uploadError); return res.redirect(back); }
      try {
        const message = await handler(req, doc);
        if (message) flash(req, 'success', message);
        await audit(db, { userId: req.user.id, action: 'scan_step', details: `#${doc.id}`, ip: req.ip });
      } catch (err) {
        if (!(err instanceof workflow.WorkflowError) && !(err instanceof attachments.AttachmentError)) throw err;
        flash(req, err.code === 'status_changed' ? 'warn' : 'danger', err.message);
      }
      res.redirect(back);
    };
  }

  router.post('/:token/advance', step(async (req, doc) => {
    const workerName = String(req.body.worker_name_new || '').trim() || String(req.body.worker_name || '').trim();
    const checkerName = String(req.body.checker_name_new || '').trim() || String(req.body.checker_name || '').trim();
    const result = await workflow.advance(db, { docId: doc.id, expectedStatus: String(req.body.expected_status || ''), user: req.user, workerName, checkerName, parcels: req.body.parcels_count, via: 'scan' });
    return result.to === 'preparing' ? `تم: ${result.worker.name} بدأ يجهّز الطلب.` : `تم: ${result.worker.name} شيّك على الطلب.`;
  }));

  router.post('/:token/handover', receiveFiles, requireCsrf, step(async (req, doc) => {
    const deliveryType = String(req.body.delivery_type || '');
    const needsReceipt = !!(workflow.DELIVERY_TYPES[deliveryType] && workflow.DELIVERY_TYPES[deliveryType].needsReceipt);
    const hasFiles = (req.files || []).some(f => f && f.buffer && f.buffer.length);
    const receipts = needsReceipt || hasFiles ? await attachments.storeFiles(db, config, req.files) : [];
    const result = await workflow.handOver(db, { docIds: [doc.id], courierId: req.body.courier_id, courierName: req.body.courier_name, deliveryType, user: req.user, receipts, via: 'scan' });
    if (!result.done.length) throw new workflow.WorkflowError('status_changed', 'حالة الفسح تغيّرت (يمكن انسلّم من قبل).');
    return `تم: الطلب انسلّم لل${result.deliveryLabel} ${result.courier.name}.`;
  }));

  router.post('/:token/delivered', receiveFiles, requireCsrf, step(async (req, doc) => {
    if (!(req.files || []).some(f => f && f.buffer && f.buffer.length)) throw new workflow.WorkflowError('receipt_required', 'صوّر الاستلام من العميل عشان يقفل الفسح.');
    const receipts = await attachments.storeFiles(db, config, req.files);
    await workflow.confirmDelivery(db, { docId: doc.id, user: req.user, receipts, via: 'scan' });
    return 'تم التوصيل: الطلب وصل للعميل وانقفل الفسح.';
  }));

  // ملاحظة أو نقص (ما يغيّرون الحالة)
  router.post('/:token/notes', step(async (req, doc) => {
    if (req.body.kind === 'shortage') {
      await workflow.addShortage(db, { docId: doc.id, text: req.body.text, user: req.user });
      return 'تم تسجيل النقص. يبقى مفتوحاً لين ينقفل.';
    }
    await workflow.addNote(db, { docId: doc.id, text: req.body.text, user: req.user });
    return 'تمت إضافة الملاحظة.';
  }));

  router.post('/:token/shortages/:eventId/close', step(async (req, doc) => {
    await workflow.closeShortage(db, { docId: doc.id, shortageEventId: Number(req.params.eventId) || null, resolution: req.body.resolution, user: req.user });
    return 'تم إقفال النقص.';
  }));

  return router;
}

module.exports = { scanRouter };
