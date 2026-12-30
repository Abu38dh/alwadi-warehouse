/* سلوك عام: تأكيد قبل الإجراءات الحساسة، منع الإرسال المكرر، تحديد الكل، وأزرار النسخ */
(function () {
  'use strict';

  // نافذة التأكيد بشكل الموقع (بدل نافذة المتصفح)
  var confirmDialog = null;
  function getConfirmDialog() {
    if (confirmDialog) return confirmDialog;
    confirmDialog = document.createElement('dialog');
    confirmDialog.className = 'site-confirm';
    confirmDialog.innerHTML =
      '<form method="dialog">' +
        '<div class="site-confirm-body">' +
          '<span class="site-confirm-icon"><svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3"/><path d="M12 9v4"/><path d="M12 17h.01"/></svg></span>' +
          '<p class="site-confirm-text"></p>' +
        '</div>' +
        '<div class="site-confirm-actions">' +
          '<button type="submit" value="yes" class="btn btn-primary">نعم، متأكد</button>' +
          '<button type="submit" value="no" class="btn btn-ghost">إلغاء</button>' +
        '</div>' +
      '</form>';
    document.body.appendChild(confirmDialog);
    // الضغط على الخلفية = إلغاء
    confirmDialog.addEventListener('click', function (e) { if (e.target === confirmDialog) confirmDialog.close('no'); });
    return confirmDialog;
  }
  // danger = إجراء خطير: التركيز يبدأ على "إلغاء" عشان ضغطة Enter بالغلط ما تنفّذه
  function askConfirm(message, onYes, danger) {
    var dlg = getConfirmDialog();
    if (typeof dlg.showModal !== 'function') { if (window.confirm(message)) onYes(); return; }
    dlg.querySelector('.site-confirm-text').textContent = message;
    dlg.returnValue = '';
    dlg.addEventListener('close', function done() {
      dlg.removeEventListener('close', done);
      if (dlg.returnValue === 'yes') onYes();
    });
    dlg.showModal();
    dlg.querySelector(danger ? 'button[value="no"]' : 'button[value="yes"]').focus();
  }

  // data-confirm-if: التأكيد يطلع بس لو خانة عليها data-confirm-trigger صارت خطرة
  // (مربع كان محدد وانشال، أو خانة نص فيها كتابة)
  function confirmNeeded(form) {
    if (!form.hasAttribute('data-confirm-if')) return true;
    var triggers = form.querySelectorAll('[data-confirm-trigger]');
    for (var i = 0; i < triggers.length; i++) {
      var el = triggers[i];
      if (el.type === 'checkbox') { if (el.defaultChecked && !el.checked) return true; }
      else if (String(el.value || '').trim()) return true;
    }
    return false;
  }

  // ---------- الخطأ يطلع تحت الخانة نفسها (مو فوق الصفحة) ----------
  var ALERT_SVG = '<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"/><path d="M12 8v4"/><path d="M12 16h.01"/></svg>';
  function errorAnchor(el) { return (el.closest && (el.closest('.receipt-pick') || (el.type === 'radio' && el.closest('.choices')) || el.closest('details[data-new-name]:not([open])'))) || el; }
  function errorBox(text) {
    var p = document.createElement('p');
    p.className = 'field-error';
    p.setAttribute('role', 'alert');
    p.innerHTML = ALERT_SVG;
    var span = document.createElement('span');
    span.textContent = text;
    p.appendChild(span);
    return p;
  }
  function clearFieldError(el) {
    var a = errorAnchor(el);
    var next = a.nextElementSibling;
    if (next && next.classList.contains('field-error')) next.parentNode.removeChild(next);
    a.classList.remove('is-invalid');
  }
  function showFieldError(el, text, focus) {
    clearFieldError(el);
    var a = errorAnchor(el);
    var box = errorBox(text);
    a.parentNode.insertBefore(box, a.nextSibling);
    a.classList.add('is-invalid');
    if (focus) {
      try { el.focus({ preventScroll: true }); } catch (_) {}
      box.scrollIntoView({ block: 'center', behavior: 'smooth' });
    }
  }
  function isMissing(el) {
    if (el.type === 'file') return !el.files || !el.files.length;
    if (String(el.value || '').trim()) return false;
    var group = el.getAttribute('data-pairs-with');
    return !(group && el.form && el.form.querySelector('input[type="radio"][name="' + group + '"]:checked'));
  }
  /** الخانات المطلوبة (data-need): لو فيه ناقص يطلع خطأه تحته ويرجع false */
  function checkNeeded(form) {
    var list = form.querySelectorAll('[data-need]');
    var ok = true;
    for (var i = 0; i < list.length; i++) {
      if (list[i].disabled || !isMissing(list[i])) continue;
      showFieldError(list[i], list[i].getAttribute('data-need'), ok);
      ok = false;
    }
    return ok;
  }
  // الخانات الإجبارية (required): بدل فقاعة المتصفح
  document.addEventListener('invalid', function (event) {
    var el = event.target;
    event.preventDefault();
    var first = el.form ? el.form.querySelector(':invalid') === el : true;
    var need = el.getAttribute('data-need');
    // مجموعة اختيارات: رسالة الخطأ على أول اختيار فيها
    if (!need && el.type === 'radio' && el.form) {
      var lead = el.form.querySelector('input[type="radio"][name="' + el.name + '"][data-need]');
      if (lead) need = lead.getAttribute('data-need');
    }
    var text = need || (el.validity && el.validity.valueMissing ? 'هذي الخانة مطلوبة.' : el.validationMessage);
    showFieldError(el, text, first);
  }, true);
  // أول ما يكتب أو يختار: الخطأ يروح
  function clearOnEdit(event) {
    var el = event.target;
    if (!el || !el.classList) return;
    if (errorAnchor(el).classList.contains('is-invalid')) clearFieldError(el);
    if (el.type === 'radio' && el.form) {
      var text = el.form.querySelector('[data-pairs-with="' + el.name + '"]');
      if (text) clearFieldError(text);
    }
  }
  document.addEventListener('input', clearOnEdit);
  document.addEventListener('change', clearOnEdit);

  // خطأ رجع من السيرفر: ينحط تحت خانته، أو فوق زر النموذج اللي انرسل
  function rememberForm(form) {
    try {
      var forms = Array.prototype.slice.call(document.forms);
      sessionStorage.setItem('wh-last-form', JSON.stringify({ path: location.pathname, i: forms.indexOf(form), action: form.getAttribute('action') || '' }));
    } catch (_) {}
  }
  (function placeServerError() {
    var last = null;
    try { last = JSON.parse(sessionStorage.getItem('wh-last-form') || 'null'); sessionStorage.removeItem('wh-last-form'); } catch (_) {}
    var flash = document.querySelector('.flash[data-field], .flash.alert-danger');
    if (!flash) return;
    var text = flash.textContent.trim();
    var field = flash.getAttribute('data-field');
    var el = field ? document.getElementById(field) : null;
    if (el) { showFieldError(el, text, true); flash.parentNode.removeChild(flash); return; }
    if (!last || last.path !== location.pathname) return;
    var form = document.forms[last.i];
    if (!form || (form.getAttribute('action') || '') !== last.action) return;
    var btn = form.querySelector('[type="submit"]');
    if (!btn) return;
    var box = errorBox(text);
    btn.parentNode.insertBefore(box, btn);
    flash.parentNode.removeChild(flash);
    box.scrollIntoView({ block: 'center' });
  })();

  document.addEventListener('submit', function (event) {
    var form = event.target;
    if (!form || !form.getAttribute) return;
    // نموذج نافذة التأكيد نفسها: المتصفح يقفلها
    if (form.getAttribute('method') === 'dialog') return;
    if (!form.noValidate && !checkNeeded(form)) { event.preventDefault(); return; }
    rememberForm(form);
    var message = form.getAttribute('data-confirm');
    if (message && form.getAttribute('data-confirmed') !== '1' && confirmNeeded(form)) {
      event.preventDefault();
      var submitter = event.submitter && event.submitter.form === form ? event.submitter : null;
      askConfirm(message, function () {
        form.setAttribute('data-confirmed', '1');
        if (form.requestSubmit) form.requestSubmit(submitter || undefined); else form.submit();
      }, form.hasAttribute('data-confirm-danger'));
      return;
    }
    form.removeAttribute('data-confirmed');
    // ضغطتان سريعتان على نفس الزر: الثانية لا تُرسل (والسيرفر يحمي نفسه أيضاً)
    if (form.hasAttribute('data-once')) {
      if (form.getAttribute('data-sent') === '1') { event.preventDefault(); return; }
      form.setAttribute('data-sent', '1');
      form.classList.add('is-sending');
    }
  });

  // اختيار اسم من القائمة أو كتابة اسم جديد: واحد بس يكون محدد (عشان ما يتلخبط المستخدم)
  document.addEventListener('input', function (event) {
    var input = event.target;
    var group = input.getAttribute && input.getAttribute('data-pairs-with');
    if (!group || !input.value.trim()) return;
    var radios = document.querySelectorAll('input[type="radio"][name="' + group + '"]');
    for (var i = 0; i < radios.length; i++) radios[i].checked = false;
  });
  document.addEventListener('change', function (event) {
    var radio = event.target;
    if (!radio || radio.type !== 'radio' || !radio.checked) return;
    var text = document.querySelector('[data-pairs-with="' + radio.name + '"]');
    if (text) text.value = '';
  });

  // زر "إضافة اسم جديد": يفتح الخانة ويجهّزها للكتابة، واختيار اسم من القائمة يقفلها
  document.addEventListener('click', function (event) {
    var btn = event.target.closest ? event.target.closest('[data-new-name] > summary') : null;
    if (!btn) return;
    var box = btn.parentNode;
    var field = box.querySelector('input');
    clearFieldError(field);
    if (box.open) field.value = '';
    else setTimeout(function () { field.focus(); }, 0);
  });
  document.addEventListener('change', function (event) {
    var el = event.target;
    if (!el || el.type !== 'radio' || !el.form || !el.checked) return;
    var text = el.form.querySelector('[data-new-name] [data-pairs-with="' + el.name + '"]');
    if (text) text.closest('[data-new-name]').open = false;
  });

  // الرجوع للصفحة من سجل المتصفح: الأزرار ترجع تشتغل
  window.addEventListener('pageshow', function () {
    var sent = document.querySelectorAll('form[data-sent]');
    for (var i = 0; i < sent.length; i++) { sent[i].removeAttribute('data-sent'); sent[i].classList.remove('is-sending'); }
  });

  document.addEventListener('click', function (event) {
    var target = event.target;
    if (!target.closest) return;

    // القوائم المنسدلة (حسابي / المزيد) تنقفل لما تضغط برا
    var menus = document.querySelectorAll('details.user-menu[open], details.more[open]');
    for (var m = 0; m < menus.length; m++) {
      if (!menus[m].contains(target)) menus[m].removeAttribute('open');
    }

    // صف الجدول كله يفتح المستند
    var row = target.closest('tr[data-href]');
    if (row && !target.closest('a, button, input, label')) {
      window.location.href = row.getAttribute('data-href');
      return;
    }

    var checkAll = target.closest('[data-check-all]');
    if (checkAll) {
      var boxes = document.querySelectorAll('input[type="checkbox"][name="' + checkAll.getAttribute('data-check-all') + '"]');
      var allChecked = true;
      for (var i = 0; i < boxes.length; i++) { if (!boxes[i].checked) allChecked = false; }
      for (var j = 0; j < boxes.length; j++) { boxes[j].checked = !allChecked; }
      checkAll.textContent = allChecked ? 'تحديد الكل' : 'إلغاء التحديد';
      return;
    }

    var button = target.closest('[data-copy]');
    if (!button) return;
    var input = document.querySelector(button.getAttribute('data-copy'));
    if (!input) return;
    var done = function () {
      var original = button.textContent;
      button.textContent = 'تم النسخ ✓';
      setTimeout(function () { button.textContent = original; }, 1600);
    };
    var fallback = function () {
      input.focus();
      input.select();
      try { if (document.execCommand('copy')) done(); } catch (e) { /* ينسخ المستخدم يدوياً */ }
    };
    if (navigator.clipboard && window.isSecureContext) navigator.clipboard.writeText(input.value).then(done, fallback);
    else fallback();
  });
  // زر "إلغاء" داخل أي نموذج ينفتح بضغطة: يرجّع الخانات زي ما كانت ويقفله
  document.addEventListener('click', function (event) {
    var btn = event.target && event.target.closest ? event.target.closest('[data-cancel]') : null;
    if (!btn) return;
    event.preventDefault();
    var form = btn.closest('form');
    if (form) {
      form.reset();
      var roles = form.querySelectorAll('select[name="role"]');
      for (var i = 0; i < roles.length; i++) syncRoleBranch(roles[i]);
    }
    var details = btn.closest('details');
    if (details) {
      details.open = false;
      var summary = details.querySelector('summary');
      if (summary) summary.focus();
    }
  });

  // زر "طباعة الفسح": صفحات الفسح تتحوّل لصور داخل الصفحة نفسها (نفس طريقة "فتح الفسح")، ثم تنطبع الصفحة.
  // ما ينفتح ملف PDF في المتصفح أبداً: برامج التنزيل (مثل IDM) ما تلقى شي تخطفه، والطباعة تشتغل على
  // الكمبيوتر والجوال بنفس الشكل. الملف يجي "بيانات" (JSON) مو تنزيل ملف.
  var PDFJS_DIR = '/static/vendor/pdfjs/';
  var pdfjsReady = null;
  function loadPdfjs() {
    if (!pdfjsReady) {
      pdfjsReady = import(PDFJS_DIR + 'legacy/build/pdf.min.mjs').then(function (lib) {
        lib.GlobalWorkerOptions.workerSrc = PDFJS_DIR + 'legacy/build/pdf.worker.min.mjs';
        return lib;
      });
      pdfjsReady.catch(function () { pdfjsReady = null; });
    }
    return pdfjsReady;
  }
  // صور الطباعة السابقة (لو انضغط الزر مرة ثانية)
  function clearPrintPages() {
    var old = document.getElementById('print-root');
    if (!old) return;
    var imgs = old.querySelectorAll('img');
    for (var i = 0; i < imgs.length; i++) { try { URL.revokeObjectURL(imgs[i].src); } catch (e) {} }
    old.parentNode.removeChild(old);
  }
  // دقة الطباعة: حوالي 200 نقطة بالبوصة لورقة A4 (واضحة بدون ما تثقل الجوال)
  var PRINT_MAX_WIDTH = 1700;
  function renderPage(pdf, n, stamp, qr, type) {
    return pdf.getPage(n).then(function (page) {
      var base = page.getViewport({ scale: 1 });
      var viewport = page.getViewport({ scale: Math.min(3, PRINT_MAX_WIDTH / base.width) });
      var canvas = document.createElement('canvas');
      canvas.width = Math.round(viewport.width);
      canvas.height = Math.round(viewport.height);
      return page.render({ canvas: canvas, viewport: viewport }).promise.then(function () {
        if (!window.ClearanceStamp) return;
        var fail = function (e) { if (window.console) console.error(e); };
        // الأسماء وعدد الطرود على آخر صفحة، وبعدها الباركود على كل صفحة (stamp.js)
        var p = stamp && n === pdf.numPages ? window.ClearanceStamp.draw(page, canvas, viewport, stamp).catch(fail) : Promise.resolve();
        return p.then(function () { if (qr) return window.ClearanceStamp.drawQr(page, canvas, viewport, qr); }).catch(fail);
      }).then(function () {
        return new Promise(function (resolve, reject) {
          canvas.toBlob(function (blob) { if (!blob) return reject(new Error('canvas'));
            // مقاس الصفحة الأصلي (نقاط PDF) ومقاس الصورة: لملف التنزيل
            blob.page = { w: base.width, h: base.height, pw: canvas.width, ph: canvas.height };
            resolve(blob); }, type || 'image/png', 0.92);
        });
      });
    });
  }
  /** ملف الفسح مع الأسماء والباركود (print=1): للطباعة والتنزيل */
  function loadPaper(dataUrl) {
    dataUrl += (dataUrl.indexOf('?') < 0 ? '?' : '&') + 'print=1';
    return Promise.all([
      fetch(dataUrl, { credentials: 'same-origin', cache: 'no-store', headers: { accept: 'application/json', 'x-requested-with': 'fetch' } })
        .then(function (r) {
          if (r.status === 401) { window.location.href = '/login'; throw new Error('login'); }
          if (!r.ok) throw new Error('http ' + r.status);
          return r.json();
        }),
      loadPdfjs()
    ]).then(function (res) {
      var bin = atob(res[0].base64 || '');
      var bytes = new Uint8Array(bin.length);
      for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      return res[1].getDocument({
        data: bytes,
        cMapUrl: PDFJS_DIR + 'cmaps/',
        cMapPacked: true,
        standardFontDataUrl: PDFJS_DIR + 'standard_fonts/',
        wasmUrl: PDFJS_DIR + 'wasm/',
        iccUrl: PDFJS_DIR + 'iccs/',
        disableWorkerRendering: true
      }).promise.then(function (pdf) { return { pdf: pdf, stamp: res[0].stamp || null, qr: res[0].qr || null }; });
    });
  }

  /** ملف PDF من صور الصفحات (JPEG): كل صفحة بمقاسها الأصلي */
  function imagesToPdf(pages) {
    var enc = new TextEncoder();
    var parts = [], offsets = [], length = 0;
    function add(x) { var b = typeof x === 'string' ? enc.encode(x) : x; parts.push(b); length += b.length; }
    function obj(n, body) { offsets[n] = length; add(n + ' 0 obj\n'); body(); add('\nendobj\n'); }
    add('%PDF-1.4\n');
    obj(1, function () { add('<< /Type /Catalog /Pages 2 0 R >>'); });
    obj(2, function () { add('<< /Type /Pages /Count ' + pages.length + ' /Kids [' + pages.map(function (p, i) { return (3 + i * 3) + ' 0 R'; }).join(' ') + '] >>'); });
    pages.forEach(function (p, i) {
      var n = 3 + i * 3;
      var draw = 'q ' + p.w.toFixed(2) + ' 0 0 ' + p.h.toFixed(2) + ' 0 0 cm /P Do Q';
      obj(n, function () { add('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ' + p.w.toFixed(2) + ' ' + p.h.toFixed(2) + '] /Resources << /XObject << /P ' + (n + 2) + ' 0 R >> >> /Contents ' + (n + 1) + ' 0 R >>'); });
      obj(n + 1, function () { add('<< /Length ' + draw.length + ' >>\nstream\n' + draw + '\nendstream'); });
      obj(n + 2, function () {
        add('<< /Type /XObject /Subtype /Image /Width ' + p.pw + ' /Height ' + p.ph + ' /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ' + p.jpeg.length + ' >>\nstream\n');
        add(p.jpeg);
        add('\nendstream');
      });
    });
    var xref = length;
    add('xref\n0 ' + offsets.length + '\n0000000000 65535 f \n');
    for (var k = 1; k < offsets.length; k++) add(('0000000000' + offsets[k]).slice(-10) + ' 00000 n \n');
    add('trailer\n<< /Size ' + offsets.length + ' /Root 1 0 R >>\nstartxref\n' + xref + '\n%%EOF');
    return new Blob(parts, { type: 'application/pdf' });
  }

  // زر "تنزيل": نفس الورقة المطبوعة (الأسماء والباركود)، مو ملف المحاسب الأصلي
  document.addEventListener('click', function (event) {
    var btn = event.target && event.target.closest ? event.target.closest('[data-download-pdf]') : null;
    if (!btn) return;
    event.preventDefault();
    if (btn.classList.contains('is-sending')) return;
    btn.classList.add('is-sending');
    var done = function () { btn.classList.remove('is-sending'); };
    loadPaper(btn.getAttribute('data-download-pdf')).then(function (paper) {
      var pages = [];
      var chain = Promise.resolve();
      for (var n = 1; n <= paper.pdf.numPages; n++) {
        (function (pageNo) {
          chain = chain.then(function () { return renderPage(paper.pdf, pageNo, paper.stamp, paper.qr, 'image/jpeg'); }).then(function (blob) {
            return blob.arrayBuffer().then(function (buf) {
              var p = blob.page;
              p.jpeg = new Uint8Array(buf);
              pages.push(p);
            });
          });
        })(n);
      }
      return chain.then(function () { return imagesToPdf(pages); });
    }).then(function (file) {
      var link = document.createElement('a');
      link.href = URL.createObjectURL(file);
      link.download = btn.getAttribute('data-download-name') || 'فسح.pdf';
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(function () { URL.revokeObjectURL(link.href); }, 60000);
      done();
    }).catch(function (err) {
      done();
      if (err && err.message === 'login') return;
      if (window.console) console.error(err);
      alert('تعذر تجهيز الفسح للتنزيل. تأكد من الإنترنت وحاول مرة ثانية.');
    });
  });

  document.addEventListener('click', function (event) {
    var btn = event.target && event.target.closest ? event.target.closest('[data-print-pdf]') : null;
    if (!btn) return;
    event.preventDefault();
    if (btn.disabled) return;
    var dataUrl = btn.getAttribute('data-print-pdf');
    var label = btn.innerHTML;
    btn.disabled = true;
    btn.classList.add('is-sending');
    var done = function () { btn.disabled = false; btn.classList.remove('is-sending'); btn.innerHTML = label; };
    clearPrintPages();
    var root = document.createElement('div');
    root.id = 'print-root';
    root.setAttribute('aria-hidden', 'true');
    loadPaper(dataUrl).then(function (paper) {
      var pdf = paper.pdf;
      // الصفحات بالترتيب، وكل صفحة تجهز قبل اللي بعدها (ذاكرة الجوال)
      var chain = Promise.resolve();
      var loaded = [];
      for (var n = 1; n <= pdf.numPages; n++) {
        (function (pageNo) {
          chain = chain.then(function () { return renderPage(pdf, pageNo, paper.stamp, paper.qr); }).then(function (blob) {
            var img = new Image();
            img.className = 'print-page';
            img.alt = '';
            img.src = URL.createObjectURL(blob);
            root.appendChild(img);
            loaded.push(img.decode ? img.decode().catch(function () {}) : Promise.resolve());
          });
        })(n);
      }
      return chain.then(function () { return Promise.all(loaded); });
    }).then(function () {
      document.body.appendChild(root);
      document.body.classList.add('printing');
      done();
      // مهلة قصيرة حتى يرسم المتصفح الصور قبل نافذة الطباعة
      setTimeout(function () { window.print(); }, 150);
    }).catch(function (err) {
      if (err && err.message === 'login') return;
      if (window.console) console.error(err);
      done();
      alert('تعذر تجهيز الفسح للطباعة. تأكد من الإنترنت وحاول مرة ثانية.');
    });
  });

  // سند التسليم: صورة الجوال الكبيرة تتصغّر قبل الرفع (فيرسيل يرفض أي طلب أكبر من 4.5 ميقا)
  var SHRINK_OVER = 700 * 1024; // 5 صور مع بعض لازم تنرفع تحت حد فيرسيل
  var MAX_SIDE = 1800;
  function shrinkImage(f) {
    if (!/^image\/(jpeg|png|webp)$/.test(f.type) || f.size <= SHRINK_OVER) return Promise.resolve(f);
    return createImageBitmap(f, { imageOrientation: 'from-image' }).then(function (bmp) {
      var scale = Math.min(1, MAX_SIDE / Math.max(bmp.width, bmp.height));
      var canvas = document.createElement('canvas');
      canvas.width = Math.round(bmp.width * scale);
      canvas.height = Math.round(bmp.height * scale);
      canvas.getContext('2d').drawImage(bmp, 0, 0, canvas.width, canvas.height);
      if (bmp.close) bmp.close();
      return new Promise(function (resolve) {
        canvas.toBlob(function (blob) {
          if (!blob || blob.size >= f.size) return resolve(f);
          resolve(new File([blob], String(f.name || 'receipt').replace(/\.[^.]+$/, '') + '.jpg', { type: 'image/jpeg' }));
        }, 'image/jpeg', 0.82);
      });
    }).catch(function () { return f; });
  }

  // أكثر من سند: كل مرة يصوّر أو يختار، الجديد ينضاف على اللي قبله (لين 5)، وكل واحد له زر حذف
  var MAX_RECEIPTS = 5;
  var MAX_TOTAL = 4 * 1024 * 1024; // فيرسيل يرفض الطلب فوق 4.5 ميقا
  var canKeep = (function () { try { return !!new DataTransfer(); } catch (_) { return false; } })();
  function setFiles(input, list) {
    input._kept = list;
    if (!canKeep) return;
    try { var dt = new DataTransfer(); list.forEach(function (f) { dt.items.add(f); }); input.files = dt.files; } catch (_) {}
    input._list = input.files;
  }
  function receiptFiles(input) {
    return canKeep && input._kept ? input._kept.slice() : Array.prototype.slice.call(input.files || []);
  }

  document.addEventListener('change', function (event) {
    var input = event.target;
    if (!input || !input.hasAttribute || !input.hasAttribute('data-receipt') || input._shrinking) return;
    // نفس القائمة اللي حطيناها (ما اختار شي جديد): لا تتكرر
    if (canKeep && input._list && input.files === input._list) return;
    var picked = Array.prototype.slice.call(input.files || []);
    var files = (canKeep && input._kept ? input._kept : []).concat(picked).slice(0, MAX_RECEIPTS);
    var needs = window.createImageBitmap && files.some(function (f) { return /^image\//.test(f.type) && f.size > SHRINK_OVER; });
    if (!needs) { setFiles(input, files); return showReceipt(input); }
    // أثناء التصغير: زر التسليم ينتظر (عشان ما ينرفع الملف الكبير)
    input._shrinking = true;
    var buttons = input.form ? input.form.querySelectorAll('button[type="submit"]') : [];
    for (var k = 0; k < buttons.length; k++) buttons[k].disabled = true;
    var label = input.parentNode.querySelector('[data-receipt-label]');
    if (label) label.textContent = 'جاري تجهيز الصورة…';
    Promise.all(files.map(shrinkImage)).then(function (list) {
      setFiles(input, list);
    }).then(function () {
      input._shrinking = false;
      for (var k2 = 0; k2 < buttons.length; k2++) buttons[k2].disabled = false;
      showReceipt(input);
    });
  });

  // حذف سند من القائمة قبل التسليم
  document.addEventListener('click', function (event) {
    var btn = event.target.closest && event.target.closest('[data-receipt-remove]');
    if (!btn) return;
    event.preventDefault();
    var form = btn.closest('form');
    var input = form && form.querySelector('[data-receipt]');
    if (!input) return;
    var list = receiptFiles(input);
    list.splice(Number(btn.getAttribute('data-receipt-remove')), 1);
    setFiles(input, list);
    showReceipt(input);
  });

  // نوع التوصيل: المخرج لازم سند التسليم، والسواق اسمه بس (خانة السند تختفي وما تنرسل)
  function applyDelivery(form) {
    var checked = form.querySelector('[data-delivery]:checked');
    var box = form.querySelector('[data-receipt-box]');
    var input = box && box.querySelector('[data-receipt]');
    if (!input) return;
    var driver = !!(checked && checked.value === 'driver');
    box.hidden = driver;
    input.disabled = driver;
    if (driver) { input.removeAttribute('required'); clearFieldError(input); } else input.setAttribute('required', '');
    var label = form.querySelector('[data-delivery-name]');
    if (label) label.textContent = checked ? (driver ? 'مين السواق؟' : 'مين المخرج؟') : 'مين استلم الطلب؟';
    // الأسماء تطلع بعد اختيار النوع، وكل نوع يطلع تحته أسماءه بس
    var names = form.querySelector('[data-courier-names]');
    if (names) names.hidden = !checked;
    var shown = 0;
    Array.prototype.forEach.call(form.querySelectorAll('[data-courier-group]'), function (g) {
      var on = !!(checked && g.getAttribute('data-courier-group') === checked.value);
      g.hidden = !on;
      if (on) shown += g.querySelectorAll('input[data-courier-kind]').length;
    });
    var picked = form.querySelector('input[data-courier-kind]:checked');
    if (picked && (!checked || picked.getAttribute('data-courier-kind') !== checked.value)) picked.checked = false;
    // ما فيه أسماء محفوظة لهالنوع: خانة الاسم تنفتح لحالها
    var adder = form.querySelector('[data-new-name]');
    if (adder && checked && adder.getAttribute('data-for') !== checked.value) {
      adder.setAttribute('data-for', checked.value);
      adder.open = !shown || !!String(adder.querySelector('input').value).trim();
    }
  }
  // اختيار اسم من القائمة يختار نوعه (مخرج/سواق) تلقائياً
  document.addEventListener('change', function (event) {
    var el = event.target;
    if (!el || !el.hasAttribute || !el.hasAttribute('data-courier-kind') || !el.form) return;
    var type = el.form.querySelector('[data-delivery][value="' + el.getAttribute('data-courier-kind') + '"]');
    if (type && !type.checked) { type.checked = true; clearFieldError(type); applyDelivery(el.form); }
  });
  document.addEventListener('change', function (event) {
    var el = event.target;
    if (el && el.hasAttribute && el.hasAttribute('data-delivery') && el.form) applyDelivery(el.form);
  });
  Array.prototype.forEach.call(document.querySelectorAll('form'), function (form) { if (form.querySelector('[data-delivery]')) applyDelivery(form); });

  // قبل التسليم: الصور كلها مع بعض لازم تكون أقل من حد فيرسيل
  document.addEventListener('submit', function (event) {
    var input = event.target.querySelector && event.target.querySelector('[data-receipt]');
    if (!input) return;
    var total = receiptFiles(input).reduce(function (s, f) { return s + f.size; }, 0);
    if (total > MAX_TOTAL) {
      event.preventDefault();
      event.stopImmediatePropagation();
      showFieldError(input, 'الملفات كبيرة مع بعض. احذف واحد منها.', true);
    }
  }, true);

  // بعد الاختيار يطلع عدد الملفات بدل "صوّر السند"، ومعاينة السند تحت الزر
  function showReceipt(input) {
    var label = input.parentNode.querySelector('[data-receipt-label]');
    if (!label) return;
    var files = receiptFiles(input);
    var n = files.length;
    label.textContent = n === 0 ? 'صوّر السند أو اختر ملف' : (!canKeep ? 'تم إرفاق ' + n + ' ✓' : (n >= MAX_RECEIPTS ? 'تم إرفاق ' + n + ' ✓' : '+ إضافة صورة ثانية'));
    input.parentNode.classList.toggle('has-file', n > 0 && !canKeep);
    input.parentNode.classList.toggle('is-full', canKeep && n >= MAX_RECEIPTS);
    if (n > 0) clearFieldError(input);

    // معاينة السند قبل التسليم: الصورة نفسها، والـ PDF باسمه
    var preview = input.parentNode.parentNode.querySelector('[data-receipt-preview]');
    if (!preview) return;
    var old = preview.querySelectorAll('img');
    for (var o = 0; o < old.length; o++) URL.revokeObjectURL(old[o].src);
    preview.textContent = '';
    for (var i = 0; i < n; i++) {
      var f = files[i];
      var item;
      if (/^image\//.test(f.type)) {
        item = document.createElement('img');
        item.className = 'receipt-preview-img';
        item.alt = 'سند التسليم';
        item.src = URL.createObjectURL(f);
      } else {
        item = document.createElement('div');
        item.className = 'receipt-preview-file';
        item.textContent = 'PDF · ' + f.name;
        renderPdfPreview(f, item);
      }
      if (canKeep) {
        var wrap = document.createElement('div');
        wrap.className = 'receipt-preview-item';
        wrap.appendChild(item);
        var del = document.createElement('button');
        del.type = 'button';
        del.className = 'receipt-remove';
        del.setAttribute('data-receipt-remove', String(i));
        del.setAttribute('aria-label', 'حذف');
        del.innerHTML = '<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" aria-hidden="true"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg> حذف';
        wrap.appendChild(del);
        item = wrap;
      }
      preview.appendChild(item);
    }
    preview.hidden = n === 0;
    preview.classList.toggle('is-multi', n > 1);
  }

  // صفحات ملف الـ PDF كصور (نفس مكتبة عارض الفسوحات) — يشتغل حتى في الجوال. لو فشل يبقى اسم الملف
  var PDFJS = '/static/vendor/pdfjs/';
  function renderPdfPreview(file, box) {
    if (!file.arrayBuffer) return;
    Promise.all([import(PDFJS + 'legacy/build/pdf.min.mjs'), file.arrayBuffer()]).then(function (r) {
      var lib = r[0];
      lib.GlobalWorkerOptions.workerSrc = PDFJS + 'legacy/build/pdf.worker.min.mjs';
      return lib.getDocument({
        data: new Uint8Array(r[1]),
        cMapUrl: PDFJS + 'cmaps/', cMapPacked: true,
        standardFontDataUrl: PDFJS + 'standard_fonts/', wasmUrl: PDFJS + 'wasm/', iccUrl: PDFJS + 'iccs/',
        disableWorkerRendering: true
      }).promise;
    }).then(function (pdf) {
      var pages = Math.min(pdf.numPages, 3);
      var shown = false;
      var chain = Promise.resolve();
      for (var p = 1; p <= pages; p++) {
        (function (num) {
          chain = chain.then(function () { return pdf.getPage(num); }).then(function (page) {
            var base = page.getViewport({ scale: 1 });
            // الصفحة كاملة بدون ما تطول كثير
            var cssW = Math.min(box.clientWidth || 600, 460 * base.width / base.height);
            var ratio = Math.min(window.devicePixelRatio || 1, 2) * 1.5;
            var viewport = page.getViewport({ scale: (cssW * ratio) / base.width });
            var canvas = document.createElement('canvas');
            canvas.className = 'receipt-preview-page';
            canvas.width = Math.round(viewport.width);
            canvas.height = Math.round(viewport.height);
            canvas.style.width = Math.round(cssW) + 'px';
            canvas.setAttribute('role', 'img');
            canvas.setAttribute('aria-label', 'سند التسليم');
            return page.render({ canvas: canvas, viewport: viewport }).promise.then(function () {
              if (!shown) { box.textContent = ''; box.className = 'receipt-preview-pdf'; shown = true; }
              box.appendChild(canvas);
            });
          });
        })(p);
      }
      return chain;
    }).catch(function () { /* يبقى اسم الملف */ });
  }

  // حساب الإدارة يشوف كل الفروع: خانة الفرع تختفي لما الدور "الإدارة"
  function syncRoleBranch(role) {
    var form = role.form;
    if (!form) return;
    var parts = form.querySelectorAll('[data-warehouse-only]');
    for (var i = 0; i < parts.length; i++) parts[i].hidden = role.value === 'admin';
  }
  document.addEventListener('change', function (event) {
    var t = event.target;
    if (t && t.tagName === 'SELECT' && t.name === 'role') syncRoleBranch(t);
  });
  var roles = document.querySelectorAll('select[name="role"]');
  for (var r = 0; r < roles.length; r++) syncRoleBranch(roles[r]);

  // زر رفع ملف واحد: أول ما يختار الملف ينرفع (بدون زر ثاني)
  document.addEventListener('change', function (event) {
    var t = event.target;
    if (!t || !t.hasAttribute || !t.hasAttribute('data-autosubmit') || !t.form || !t.files || !t.files.length) return;
    var label = t.closest('label');
    if (label) label.classList.add('is-busy');
    if (t.form.requestSubmit) t.form.requestSubmit(); else t.form.submit();
  });

  // صفحة تنتظر برنامج الواتساب (يقرأ ملف قائمة العملاء): تتحدث لحالها لين تخلص
  if (document.querySelector('[data-refresh-soon]')) setTimeout(function () { window.location.reload(); }, 8000);
})();

/* الفلاتر (data-swap="id1 id2 ..."): الضغط يحدّث القائمة بس بدل الصفحة كاملة، والصفحة ما ترجع لفوق */
(function () {
  'use strict';
  if (!window.fetch || !window.DOMParser || !window.history || !history.pushState) return;
  function swap(url, ids, push) {
    var parts = ids.map(function (id) { return document.getElementById(id); }).filter(Boolean);
    parts.forEach(function (el) { el.classList.add('is-swapping'); });
    return fetch(url, { credentials: 'same-origin', headers: { 'x-requested-with': 'fetch', accept: 'text/html' } })
      .then(function (r) { if (!r.ok || r.redirected) throw new Error('reload'); return r.text(); })
      .then(function (html) {
        var doc = new DOMParser().parseFromString(html, 'text/html');
        var missing = ids.some(function (id) { return document.getElementById(id) && !doc.getElementById(id); });
        if (missing) throw new Error('reload');
        ids.forEach(function (id) {
          var now = document.getElementById(id);
          var next = doc.getElementById(id);
          if (now && next) now.parentNode.replaceChild(document.importNode(next, true), now);
        });
        if (push) history.pushState({ swap: ids }, '', url);
      })
      .catch(function () { location.href = url; });
  }
  document.addEventListener('click', function (event) {
    if (event.defaultPrevented || event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey) return;
    var a = event.target.closest && event.target.closest('[data-swap] a[href]');
    if (!a || a.target || a.hasAttribute('download') || /export|\.xlsx/.test(a.getAttribute('href'))) return;
    var box = a.closest('[data-swap]');
    event.preventDefault();
    swap(a.href, box.getAttribute('data-swap').split(/\s+/).filter(Boolean), true);
  });
  document.addEventListener('submit', function (event) {
    var form = event.target;
    if (event.defaultPrevented || !form.hasAttribute || !form.hasAttribute('data-swap') || (form.method || 'get').toLowerCase() !== 'get') return;
    event.preventDefault();
    var params = new URLSearchParams(new FormData(form));
    var url = (form.getAttribute('action') || location.pathname) + (params.toString() ? '?' + params.toString() : '');
    swap(url, form.getAttribute('data-swap').split(/\s+/).filter(Boolean), true);
  });
  window.addEventListener('popstate', function (event) {
    if (event.state && event.state.swap) swap(location.href, event.state.swap, false);
  });
  // أول صفحة: الرجوع لها بالسهم يحدّث نفس الأجزاء
  var first = document.querySelector('[data-swap]');
  if (first && !history.state) {
    try { history.replaceState({ swap: first.getAttribute('data-swap').split(/\s+/).filter(Boolean) }, '', location.href); } catch (_) {}
  }
})();
