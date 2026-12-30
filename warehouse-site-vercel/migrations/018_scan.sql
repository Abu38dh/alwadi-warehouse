-- باركود ورقة الفسح: رمز سري لكل فسح ينطبع على الورقة. مسؤول المستودع يصوّره بجواله
-- (وهو داخل بحسابه) ويسجّل الخطوة الجاية. الرمز ما يفتح إلا هالفسح.
ALTER TABLE documents ADD COLUMN scan_token TEXT;
CREATE UNIQUE INDEX idx_documents_scan_token ON documents (scan_token);
-- الخطوة انسجّلت من الباركود (via = 'scan') بدل صفحة الفسح
ALTER TABLE document_events ADD COLUMN via TEXT;
