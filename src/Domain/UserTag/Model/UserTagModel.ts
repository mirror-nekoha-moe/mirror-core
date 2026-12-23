/*
    DOMAIN MODELS
    These represent database rows.
*/

/* ===========================
   UserTag
   =========================== */
export interface UserTag {
    id: number;
    name: string;
    ruleset_id: number | null;
    description: string | null;
}