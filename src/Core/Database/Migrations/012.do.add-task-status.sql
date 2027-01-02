CREATE TABLE IF NOT EXISTS public.task_status (
    "name" VARCHAR(100) NOT NULL,
    "running" BOOLEAN NOT NULL DEFAULT false,
    "started_at" TIMESTAMPTZ NULL DEFAULT NULL,
    "finished_at" TIMESTAMPTZ NULL DEFAULT NULL,
    "next_run_at" TIMESTAMPTZ NULL DEFAULT NULL,
    "error" TEXT NULL DEFAULT NULL,
    "progress" JSONB NULL DEFAULT NULL,
    CONSTRAINT task_status_pkey PRIMARY KEY ("name")
);