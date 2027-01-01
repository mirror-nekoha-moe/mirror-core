import { createPool } from '@Core/Database/Connection';
import { Collection } from '@Domain/Collection/Model/CollectionModel';
import { Environment } from '@Bootstrap/Environment';

const pool = createPool();

export class CollectionRepository {
    static async insertCollection(collection: Collection): Promise<void> {
        await pool.query(`
            INSERT INTO public.${Environment.env.TABLE_COLLECTION} (
                year,
                beatmap_count,
                beatmapset_count,
                updated_at
            ) VALUES (
                $1,$2,$3,$4
            )
            ON CONFLICT (year) DO UPDATE SET
                beatmap_count = EXCLUDED.beatmap_count,
                beatmapset_count = EXCLUDED.beatmapset_count,
                updated_at = EXCLUDED.updated_at
        `, [
            collection.year,
            collection.beatmap_count,
            collection.beatmapset_count,
            collection.updated_at
        ]);
    }
}