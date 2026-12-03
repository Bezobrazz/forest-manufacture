-- Ідемпотентність submit Mini App (закупівлі + поїздка), щоб повторний запит
-- з тим самим submission_key не створював дубль поставок/рейсів.

CREATE TABLE IF NOT EXISTS public.mini_app_submission_keys (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  access_id uuid NOT NULL REFERENCES public.mini_app_accesses (id) ON DELETE CASCADE,
  submission_key text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT mini_app_submission_keys_access_key_uniq UNIQUE (access_id, submission_key)
);

CREATE INDEX IF NOT EXISTS mini_app_submission_keys_created_at_idx
  ON public.mini_app_submission_keys (created_at);

COMMENT ON TABLE public.mini_app_submission_keys IS
  'Ключі ідемпотентності submit з Telegram Mini App (анти-дубль).';

ALTER TABLE public.mini_app_submission_keys ENABLE ROW LEVEL SECURITY;
