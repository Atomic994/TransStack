ALTER TABLE translation_requests ADD COLUMN task_type TEXT NOT NULL DEFAULT 'selection'
  CHECK(task_type IN ('selection','paragraph','article','social_post','custom_region','caption_batch'));
CREATE INDEX requests_user_day_task ON translation_requests(user_id,day,task_type);
