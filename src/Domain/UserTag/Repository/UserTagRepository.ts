import { createPool } from '@Core/Database/Connection';
import { UserTag } from '@Domain/UserTag/Model/UserTagModel';

const pool = createPool();

export class UserTagRepository {
    static async insertUserTag(userTag: UserTag): Promise<void> {
        await pool.query(`
            INSERT INTO public.user_tags (
                id,
                name,
                ruleset_id,
                description
            ) VALUES (
                $1,$2,$3,$4
            )
            ON CONFLICT (id) DO UPDATE SET
                name = EXCLUDED.name,
                ruleset_id = EXCLUDED.ruleset_id,
                description = EXCLUDED.description
        `, [
            userTag.id,
            userTag.name,
            userTag.ruleset_id,
            userTag.description
        ]);
    }
}