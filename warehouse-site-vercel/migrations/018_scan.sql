-- باركود ورقة الفسح: رمز سري لكل فسح ينطبع على الورقة. اللي ماسك الورقة يصوّره بجواله
-- ويسجّل خطوته (التجهيز، المراجعة، التسليم، التوصيل) بدون تسجيل دخول. الرمز ما يفتح إلا هالفسح.
ALTER TABLE documents ADD COLUMN scan_token TEXT;
CREATE UNIQUE INDEX idx_documents_scan_token ON documents (scan_token);
-- الخطوة انسجّلت من الباركود (via = 'scan') بدل حساب مسجّل
ALTER TABLE document_events ADD COLUMN via TEXT;
