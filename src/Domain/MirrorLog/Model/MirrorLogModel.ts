/*
    DOMAIN MODELS
    These represent database rows.
*/

/* ===========================
   MirrorLog
   =========================== */
export interface MirrorLog {
    id: number;
    type: 'log' | 'alert';
    message: string;
    created_at: Date;
}