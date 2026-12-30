/**
 * باركود ورقة الفسح: كل فسح له رمز سري (scan_token) ينطبع على الورقة كباركود.
 * الرابط /s/<الرمز> يفتح خطوة الفسح الجاية بس، لمسؤول المستودع والإدارة بس (يحتاج دخول).
 */
const crypto = require('crypto');
const docs = require('./documents');

const TOKEN_RE = /^[A-Za-z0-9_-]{20,40}$/;

/** رمز الفسح (ينشأ أول مرة ينطبع) */
async function ensureToken(db, docId) {
  const row = await db.prepare('SELECT scan_token FROM documents WHERE id = ?').get(docId);
  if (!row) return null;
  if (row.scan_token) return row.scan_token;
  const token = crypto.randomBytes(16).toString('base64url');
  await db.prepare('UPDATE documents SET scan_token = ? WHERE id = ? AND scan_token IS NULL').run(token, docId);
  const after = await db.prepare('SELECT scan_token FROM documents WHERE id = ?').get(docId);
  return after.scan_token;
}

/** الفسح صاحب الرمز، أو null */
async function findByToken(db, token) {
  const t = String(token || '');
  if (!TOKEN_RE.test(t)) return null;
  const row = await db.prepare('SELECT id FROM documents WHERE scan_token = ?').get(t);
  return row ? docs.getDocument(db, row.id) : null;
}

module.exports = { ensureToken, findByToken, TOKEN_RE };
