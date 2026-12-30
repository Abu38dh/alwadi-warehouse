/* باركود الفسح (أول صفحة) + الكتابة على ورقة الفسح خطوة بخطوة: مين جهّز، مين راجع (المشيك)، مين أرسل (المخرج/السواق)، وعدد الطرود.
   تنكتب على صورة آخر صفحة وقت العرض والطباعة (الملف الأصلي ما يتغيّر).
   ورقة "قائمة الفسوحات" فيها تحت الجدول: "قام بالتجهيز" و"قام بالمراجعة" و"قام بالارسال" — ترتيبها يختلف من نموذج
   لنموذج، فكل اسم ينكتب جنب خانته وين ما كانت. لو ما لقينا الخانات: سطر واحد أسفل الورقة.
   ملف عادي بدون import/export (فيرسيل يحوّل ملفات .js اللي فيها import). */
(function () {
  'use strict';

  var INK = '#0b2a6f';
  var FONT = 'Tahoma, Arial, sans-serif';
  var LABELS = [
    { key: 'preparer', re: /تجهيز/ },
    { key: 'checker', re: /مراجع/ },
    { key: 'sender', re: /ارسال/ }
  ];

  // الحروف العربية في ملفات الطابعة تجي بأشكال العرض (ﺍ ﻟ ...) وأحياناً ی و ھ الفارسية
  function norm(s) {
    return String(s || '').normalize('NFKC')
      .replace(/[یى]/g, 'ي')
      .replace(/[ھہ]/g, 'ه')
      .replace(/[أإآ]/g, 'ا')
      .replace(/[ً-ٟـ]/g, '')
      .replace(/\s+/g, '');
  }

  /** صفوف النص في الصفحة: كل صف كتل (كلمات متلاصقة) بإحداثيات الـ PDF */
  function textRows(items) {
    var rows = [];
    items.forEach(function (it) {
      if (!it.str || !it.transform) return;
      var y = it.transform[5];
      var row = null;
      for (var i = 0; i < rows.length; i++) if (Math.abs(rows[i].y - y) < 2.5) { row = rows[i]; break; }
      if (!row) { row = { y: y, items: [] }; rows.push(row); }
      row.items.push(it);
    });
    rows.forEach(function (row) {
      row.items.sort(function (a, b) { return b.transform[4] - a.transform[4]; });
      row.blocks = [];
      var cur = null;
      row.items.forEach(function (it) {
        var x = it.transform[4];
        var w = it.width || 0;
        var h = it.height || Math.abs(it.transform[3]) || 9;
        if (cur && cur.minX - (x + w) < 6) {
          cur.parts.push(it.str);
          cur.minX = Math.min(cur.minX, x);
          cur.h = Math.max(cur.h, h);
        } else {
          cur = { minX: x, maxX: x + w, y: row.y, h: h, parts: [it.str] };
          row.blocks.push(cur);
        }
      });
      row.blocks.forEach(function (b) { b.text = norm(b.parts.join('')); });
    });
    return rows;
  }

  /** النقطتين ":" بعد الخانة أحياناً تجي لحالها في الملف: تنحسب من الخانة (عشان الاسم ينكتب بعدها مو فوقها) */
  function withColon(row, b) {
    var out = { minX: b.minX, maxX: b.maxX, y: b.y, h: b.h, text: b.text };
    row.blocks.forEach(function (o) {
      if (o === b || !/^[:：]+$/.test(o.text)) return;
      if (o.maxX <= out.minX + 1 && out.minX - o.maxX < 15) out.minX = Math.min(out.minX, o.minX);
    });
    return out;
  }

  /** صف الخانات: أنزل صف فيه خانتين أو أكثر من (التجهيز، المراجعة، الارسال) */
  function findLabels(rows) {
    var best = null;
    rows.forEach(function (row) {
      var found = {};
      var n = 0;
      LABELS.forEach(function (l) {
        for (var i = 0; i < row.blocks.length; i++) {
          if (l.re.test(row.blocks[i].text)) { found[l.key] = withColon(row, row.blocks[i]); n++; break; }
        }
      });
      if (n >= 2 && (!best || row.y < best.row.y)) best = { row: row, found: found };
    });
    return best;
  }

  function overlaps(a, b) { return a.x1 < b.x2 && b.x1 < a.x2 && a.y1 < b.y2 && b.y1 < a.y2; }

  /**
   * @param page صفحة pdf.js (آخر صفحة)
   * @param canvas الصورة المرسومة
   * @param viewport نفس viewport الرسم
   * @param stamp { preparer, checker, sender, parcels }
   */
  function draw(page, canvas, viewport, stamp) {
    if (!stamp || !(stamp.preparer || stamp.checker || stamp.sender || stamp.parcels)) return Promise.resolve(false);
    return page.getTextContent().then(function (tc) {
      var ctx = canvas.getContext('2d');
      var scale = viewport.scale;
      var base = page.getViewport({ scale: 1 });
      var rows = textRows(tc.items);
      // أماكن النص الموجود (عشان ما نكتب فوقه)
      var taken = [];
      rows.forEach(function (r) {
        r.blocks.forEach(function (b) { taken.push({ x1: b.minX, x2: b.maxX, y1: b.y - b.h * 0.2, y2: b.y + b.h * 0.75 }); });
      });
      if (canvas._qrBox) taken.push(canvas._qrBox);
      var size = 9;
      var labels = findLabels(rows);
      if (labels) {
        var hs = Object.keys(labels.found).map(function (k) { return labels.found[k].h; });
        size = Math.max(8, Math.min(12, Math.max.apply(null, hs)));
      }
      var px = size * scale;
      ctx.save();
      ctx.fillStyle = INK;
      ctx.font = 'bold ' + px + 'px ' + FONT;
      ctx.direction = 'rtl';
      ctx.textAlign = 'right';
      ctx.textBaseline = 'alphabetic';

      // pdfWidth: عرض النص بوحدات الـ PDF
      function width(text) { return ctx.measureText(text).width / scale; }
      function put(text, rightX, y) {
        var w = width(text);
        var box = { x1: rightX - w, x2: rightX, y1: y - size * 0.2, y2: y + size * 0.75 };
        var p = viewport.convertToViewportPoint(rightX, y);
        ctx.fillText(text, p[0], p[1]);
        taken.push(box);
        return box;
      }
      function free(text, rightX, y) {
        var w = width(text);
        var box = { x1: rightX - w, x2: rightX, y1: y - size * 0.2, y2: y + size * 0.75 };
        if (box.x1 < 8 || box.x2 > base.width - 4 || box.y1 < 6 || box.y2 > base.height - 6) return false;
        for (var i = 0; i < taken.length; i++) if (overlaps(box, taken[i])) return false;
        return true;
      }

      var parcelsText = stamp.parcels ? ('عدد الطرود: ' + stamp.parcels) : '';
      if (labels) {
        var row = labels.row;
        var anchorRight = 0;
        LABELS.forEach(function (l) {
          var b = labels.found[l.key];
          var name = stamp[l.key];
          if (!b) return;
          anchorRight = Math.max(anchorRight, b.maxX);
          if (!name) return;
          // أول خيار: يسار الخانة في نفس السطر. لو ما فيه مكان: تحت الخانة
          var spots = [[b.minX - 5, row.y], [b.maxX, row.y - size * 1.35], [b.maxX, row.y - size * 2.7], [b.maxX, row.y + size * 1.35]];
          for (var i = 0; i < spots.length; i++) {
            if (free(name, spots[i][0], spots[i][1])) { put(name, spots[i][0], spots[i][1]); return; }
          }
          put(name, spots[1][0], spots[1][1]);
        });
        if (parcelsText) {
          var pSpots = [[anchorRight, row.y - size * 2.7], [anchorRight, row.y - size * 4.05], [anchorRight, row.y + size * 1.6], [anchorRight, row.y + size * 3]];
          for (var j = 0; j < pSpots.length; j++) {
            if (free(parcelsText, pSpots[j][0], pSpots[j][1])) { put(parcelsText, pSpots[j][0], pSpots[j][1]); break; }
          }
          if (j === pSpots.length) put(parcelsText, pSpots[0][0], pSpots[0][1]);
        }
      } else {
        // ورقة بدون الخانات: سطر واحد أسفل الصفحة (أو فوق آخر نص لو أسفلها مليان)
        var parts = [];
        if (stamp.preparer) parts.push('التجهيز: ' + stamp.preparer);
        if (stamp.checker) parts.push('المراجعة: ' + stamp.checker);
        if (stamp.sender) parts.push('الإرسال: ' + stamp.sender);
        if (parcelsText) parts.push(parcelsText);
        var line = parts.join('   ·   ');
        var right = base.width - 30;
        var y = 18;
        while (y < base.height - 20 && !free(line, right, y)) y += size * 1.4;
        put(line, right, y);
      }
      ctx.restore();
      return true;
    });
  }


  /**
   * باركود الفسح على أول صفحة: يدوّر على مكان فاضي في الورقة (بدون كتابة ولا خطوط)
   * من فوق أول، وبعدين تحت، وبعدين أي مكان. يرسم المربعات على صورة الصفحة.
   * @param qr { size, bits } — مربعات الباركود ('1' = أسود)
   */
  function drawQr(page, canvas, viewport, qr) {
    if (!qr || !qr.size || !qr.bits || qr.bits.length !== qr.size * qr.size) return Promise.resolve(false);
    var ctx = canvas.getContext('2d');
    var scale = viewport.scale;
    var W = canvas.width, H = canvas.height;
    var QR = 58 * scale;                 // عرض الباركود (حوالي 2 سم)
    var quiet = 3 * (QR / qr.size);      // هامش أبيض حوله (3 مربعات)
    var cap = 9 * scale;                 // سطر "صوّرني" تحته
    var gap = 4 * scale;                 // بعد عن أي كتابة أو خط
    var CAPTION = 'صوّر لتسجيل خطوتك';
    ctx.save();
    ctx.font = 'bold ' + (7 * scale) + 'px ' + FONT;
    var capW = ctx.measureText(CAPTION).width + 4 * scale;
    ctx.restore();
    // الصندوق بعرض الباركود أو السطر اللي تحته (الأعرض)، عشان ما يغطي كتابة جنبه
    var boxW = Math.max(QR + quiet * 2, capW), boxH = QR + quiet * 2 + cap;
    var qrX = (boxW - QR) / 2;

    // خريطة الحبر: خلايا 2 نقطة، الخلية فيها حبر لو أي بكسل غامق
    var cell = Math.max(2, Math.round(2 * scale));
    var cols = Math.ceil(W / cell), rows = Math.ceil(H / cell);
    var img = ctx.getImageData(0, 0, W, H).data;
    var ink = new Uint8Array(cols * rows);
    for (var y = 0; y < H; y++) {
      var rowBase = (y / cell | 0) * cols;
      for (var x = 0; x < W; x++) {
        var i = (y * W + x) * 4;
        if (img[i + 3] > 20 && img[i] * 0.3 + img[i + 1] * 0.59 + img[i + 2] * 0.11 < 225) ink[rowBase + (x / cell | 0)] = 1;
      }
    }
    var sum = new Uint32Array((cols + 1) * (rows + 1));
    for (var r = 0; r < rows; r++) {
      var acc = 0;
      for (var c = 0; c < cols; c++) {
        acc += ink[r * cols + c];
        sum[(r + 1) * (cols + 1) + c + 1] = sum[r * (cols + 1) + c + 1] + acc;
      }
    }
    function inkIn(x0, y0, x1, y1) {
      var c0 = Math.max(0, Math.floor(x0 / cell)), r0 = Math.max(0, Math.floor(y0 / cell));
      var c1 = Math.min(cols, Math.ceil(x1 / cell)), r1 = Math.min(rows, Math.ceil(y1 / cell));
      if (c1 <= c0 || r1 <= r0) return 0;
      var w = cols + 1;
      return sum[r1 * w + c1] - sum[r0 * w + c1] - sum[r1 * w + c0] + sum[r0 * w + c0];
    }
    var margin = 10 * scale;
    var step = cell;
    function fits(x, y) {
      if (x < margin || y < margin || x + boxW > W - margin || y + boxH > H - margin) return false;
      return inkIn(x - gap, y - gap, x + boxW + gap, y + boxH + gap) === 0;
    }
    function scan(yFrom, yTo, dir) {
      for (var y = yFrom; dir > 0 ? y <= yTo : y >= yTo; y += dir * step) {
        for (var x = margin; x + boxW <= W - margin; x += step) if (fits(x, y)) return [x, y];
      }
      return null;
    }
    // فوق الورقة (الربع الأول)، وبعدين تحت، وبعدين الوسط
    var spot = scan(margin, H * 0.25, 1) || scan(H - margin - boxH, H * 0.7, -1) || scan(H * 0.25, H * 0.7, 1);
    if (!spot) spot = [margin, margin];

    var x0 = spot[0], y0 = spot[1];
    ctx.save();
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(x0, y0, boxW, boxH);
    ctx.fillStyle = '#000000';
    var m = QR / qr.size;
    for (var rr = 0; rr < qr.size; rr++) {
      for (var cc = 0; cc < qr.size; cc++) {
        if (qr.bits.charCodeAt(rr * qr.size + cc) === 49) {
          // المربعات متلاصقة بدون خطوط بيضاء بينها
          ctx.fillRect(Math.floor(x0 + qrX + cc * m), Math.floor(y0 + quiet + rr * m), Math.ceil(m) + 0.5, Math.ceil(m) + 0.5);
        }
      }
    }
    ctx.fillStyle = INK;
    ctx.font = 'bold ' + (7 * scale) + 'px ' + FONT;
    ctx.direction = 'rtl';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'alphabetic';
    ctx.fillText(CAPTION, x0 + boxW / 2, y0 + quiet * 2 + QR + cap * 0.75);
    ctx.restore();
    // مكان الباركود (بإحداثيات الـ PDF) عشان الأسماء ما تنكتب فوقه
    var a = viewport.convertToPdfPoint(x0, y0 + boxH), b = viewport.convertToPdfPoint(x0 + boxW, y0);
    canvas._qrBox = { x1: Math.min(a[0], b[0]), x2: Math.max(a[0], b[0]), y1: Math.min(a[1], b[1]), y2: Math.max(a[1], b[1]) };
    return Promise.resolve(true);
  }

  window.ClearanceStamp = { draw: draw, drawQr: drawQr, _norm: norm, _textRows: textRows, _findLabels: findLabels };
})();
