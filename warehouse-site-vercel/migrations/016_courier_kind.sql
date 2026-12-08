-- نوع اللي يستلم الطلب: outgoing = مخرج، driver = سواق. كل اسم في قائمة وحدة بس (ما يتكرر في الاثنين).
-- الأسماء الموجودة من قبل كانت "موصلين" يرفعون سند = مخرج (الإدارة تقدر تغيّرها من صفحة الموظفين والموصلين)
ALTER TABLE couriers ADD COLUMN kind TEXT;
UPDATE couriers SET kind = 'outgoing' WHERE kind IS NULL;
