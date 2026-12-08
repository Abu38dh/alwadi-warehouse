-- المشيك: الموظف اللي شيّك على الطلب بعد التجهيز (ينكتب وقت "تم التجهيز")
ALTER TABLE documents ADD COLUMN checker_worker_id INTEGER REFERENCES workers(id);
-- نوع التوصيل وقت التسليم: outgoing = مخرج (اسمه + سند)، driver = سواق (اسمه بس)
ALTER TABLE documents ADD COLUMN delivery_type TEXT;
