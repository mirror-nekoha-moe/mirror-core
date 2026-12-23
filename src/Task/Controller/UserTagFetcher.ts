import chalk from 'chalk';
import { BaseTask } from '@Task/BaseTask';
import { OsuApiService } from '@Service/OsuApiService';
import { UserTagRepository } from '@Domain/UserTag/Repository/UserTagRepository';

export class UserTagFetcher {
    static async run(interval: number, errorDelay: number): Promise<void> {
        await BaseTask.runTask(interval * 60 * 1000, errorDelay * 60 * 1000, this.name, async () => {
            const api = await OsuApiService.v2.getApiInstance();
            const userTags = await api.getBeatmapUserTags();

            for (const userTag of userTags) {
                await UserTagRepository.insertUserTag(userTag);
            }

            console.log(chalk.green(`UserTagFetcher: saved ${userTags.length} tags`));
        });
    }
}