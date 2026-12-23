-- السواق: الفسح يبقى مفتوح "مع السواق" لين يوصّله ويرفعون صورة الاستلام (delivered_at).
-- المخرج: يقفل وقت التسليم (delivered_at = وقت التسليم). الفسح المقفول = سُلّم و delivered_at موجود.
-- الفسح المقفول ما يتعدّل من المستودع إلا إذا فتحته الإدارة (unlocked_at)، ويرجع يقفل أول ما يكتمل.
ALTER TABLE documents ADD COLUMN delivered_at TEXT;
ALTER TABLE documents ADD COLUMN unlocked_at TEXT;
ALTER TABLE documents ADD COLUMN unlocked_by_user_id INTEGER REFERENCES users(id);
UPDATE documents SET delivered_at = handed_over_at WHERE status = 'handed_to_courier';
