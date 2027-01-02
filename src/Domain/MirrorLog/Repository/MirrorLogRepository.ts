import { createPool } from '@Core/Database/Connection';
import { MirrorLog } from '@Domain/MirrorLog/Model/MirrorLogModel';

const pool = createPool();

export class MirrorLogRepository {
    static async insertMirrorLog(mirrorLog: Omit<MirrorLog, 'id' | 'created_at'>): Promise<void> {
        await pool.query(
            `INSERT INTO public.mirror_log (type, message) VALUES ($1, $2)`,
            [mirrorLog.type, mirrorLog.message]
        );
    }

    static async cleanup(): Promise<void> {
        await pool.query(`DELETE FROM public.mirror_log WHERE created_at < NOW() - INTERVAL '7 days'`);
    }
}