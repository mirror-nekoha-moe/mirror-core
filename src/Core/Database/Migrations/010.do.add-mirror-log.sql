CREATE TABLE IF NOT EXISTS public.mirror_log (
    "id" SERIAL NOT NULL,
    "type" VARCHAR(10) NOT NULL,
    "message" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT mirror_log_pkey PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS mirror_log_type_idx ON public.mirror_log ("type", "id");