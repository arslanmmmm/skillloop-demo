-- 009_feed_indexes.sql — Indexes for the paged lists (pilot test, 22 Nov, item 4)
-- Run this in the Supabase SQL Editor after 008. Safe to re-run; it only adds
-- indexes and never changes or deletes data.
--
-- Every list loads explanations newest first, 20 at a time
-- (order by created_at desc, id desc), filtered by one of:
--   Feed     subject       = ...
--   Review   review_status = ...
--   Profile  author_id     = ...
-- Without these, Postgres reads every post and sorts them for each page. With
-- 5 testers that is instant either way; with a whole school it is not.

create index if not exists explanations_subject_recent_idx
  on public.explanations (subject, created_at desc, id desc);

create index if not exists explanations_review_recent_idx
  on public.explanations (review_status, created_at desc, id desc);

create index if not exists explanations_author_recent_idx
  on public.explanations (author_id, created_at desc, id desc);

-- "All subjects" uses created_at alone; add id so ties sort from the index too.
create index if not exists explanations_recent_idx
  on public.explanations (created_at desc, id desc);

-- Comments are loaded per post, oldest first.
create index if not exists feedback_explanation_created_idx
  on public.feedback (explanation_id, created_at);

-- Help requests are listed newest first for the student who asked.
create index if not exists help_requests_requester_recent_idx
  on public.help_requests (requester_id, created_at desc);

-- The older single-column indexes are covered by the ones above. They are left
-- in place (dropping is not needed and keeps this migration add-only).

analyze public.explanations;
analyze public.feedback;
analyze public.help_requests;
