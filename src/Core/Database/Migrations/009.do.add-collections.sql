CREATE TABLE IF NOT EXISTS public.collection (
    "year" INTEGER NOT NULL,
    "beatmap_count" INTEGER NOT NULL,
    "beatmapset_count" INTEGER NOT NULL,
    "updated_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT collection_pkey PRIMARY KEY ("year")
);