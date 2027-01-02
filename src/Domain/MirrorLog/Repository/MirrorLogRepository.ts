import { createPool } from '@Core/Database/Connection';
import { MirrorLog } from '@Domain/MirrorLog/Model/MirrorLogModel';

const pool = createPool();

export class MirrorLogRepository {
    static async insertMirrorLogs(mirrorLogs: Omit<MirrorLog, 'id' | 'created_at'>[]): Promise<void> {
        const types = [];
        const messages = [];
        for (const mirrorLog of mirrorLogs) {
            types.push(mirrorLog.type);
            messages.push(mirrorLog.message);
        }

        await pool.query(`
            INSERT INTO public.mirror_log (type, message)
            SELECT * FROM unnest($1::varchar[], $2::text[])
        `, [types, messages]);
    }

    static async cleanup(): Promise<void> {
        await pool.query(`DELETE FROM public.mirror_log WHERE created_at < NOW() - INTERVAL '7 days'`);
    }
}