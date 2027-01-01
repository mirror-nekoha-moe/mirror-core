/*
    DOMAIN MODELS
    These represent database rows.
*/

/* ===========================
   Collection
   =========================== */
export interface Collection {
    year: number;
    beatmap_count: number;
    beatmapset_count: number;
    updated_at: Date;
}