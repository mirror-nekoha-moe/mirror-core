import { createPool } from '@Core/Database/Connection';

const pool = createPool();

export class TaskStatusRepository {
    static async clear(): Promise<void> {
        await pool.query(`DELETE FROM public.task_status`);
    }

    static async markScheduled(name: string, nextRunAt: Date): Promise<void> {
        await pool.query(`
            INSERT INTO public.task_status (name, next_run_at) VALUES ($1, $2)
            ON CONFLICT (name) DO UPDATE SET next_run_at = EXCLUDED.next_run_at
        `, [name, nextRunAt]);
    }

    static async markStarted(name: string): Promise<void> {
        await pool.query(`
            INSERT INTO public.task_status (name, running, started_at) VALUES ($1, true, NOW())
            ON CONFLICT (name) DO UPDATE SET running = true, started_at = NOW(), progress = NULL
        `, [name]);
    }

    static async markFinished(name: string, error: string | null, nextRunAt: Date): Promise<void> {
        await pool.query(`
            UPDATE public.task_status
            SET running = false, finished_at = NOW(), error = $2, next_run_at = $3
            WHERE name = $1
        `, [name, error, nextRunAt]);
    }

    static async updateProgress(name: string, done: number, total: number): Promise<void> {
        await pool.query(
            `UPDATE public.task_status SET progress = $2 WHERE name = $1`,
            [name, JSON.stringify({ done, total })]
        );
    }
}