CREATE TABLE IF NOT EXISTS public.user_tags (
    "id" INTEGER NOT NULL,
    "name" TEXT NOT NULL,
    "ruleset_id" SMALLINT NULL DEFAULT NULL,
    "description" TEXT NULL DEFAULT NULL,
    CONSTRAINT user_tags_pkey PRIMARY KEY ("id")
);