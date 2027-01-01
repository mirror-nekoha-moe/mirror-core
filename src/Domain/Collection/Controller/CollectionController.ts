import chalk from 'chalk';
import { CollectionDbService } from '@Service/CollectionDbService';
import { OsdbService } from '@Service/OsdbService';
import { BeatmapRepository } from '@Domain/Beatmap/Repository/BeatmapRepository';
import { BeatmapsetRepository } from '@Domain/Beatmapset/Repository/BeatmapsetRepository';
import { CollectionRepository } from '@Domain/Collection/Repository/CollectionRepository';
import { Collection } from '@Domain/Collection/Model/CollectionModel';

export class CollectionController {
    static async buildCollections(): Promise<void> {
        const firstRankedDate = await BeatmapsetRepository.getFirstRankedDate();
        if (!firstRankedDate) {
            console.log(chalk.gray('CollectionBuilder: no ranked beatmapsets yet'));
            return;
        }

        const lastYear = new Date().getUTCFullYear();
        const collections = [];

        for (let year = firstRankedDate.getUTCFullYear(); year <= lastYear; year++) {
            const yearStart = new Date(Date.UTC(year, 0, 1));
            const yearEnd = new Date(Date.UTC(year + 1, 0, 1));

            const beatmaps = await BeatmapRepository.getRankedByDate(yearStart, yearEnd);
            if (beatmaps.length === 0) {
                continue;
            }

            const collection = { name: String(year), beatmaps };
            await CollectionDbService.writeCollectionDb(`${collection.name}.db`, [collection]);
            await OsdbService.writeOsdb(`${collection.name}.osdb`, collection.name, beatmaps);

            const beatmapsetIds = new Set<string>();
            for (const beatmap of beatmaps) {
                beatmapsetIds.add(beatmap.beatmapset_id);
            }

            const row: Collection = {
                year,
                beatmap_count: beatmaps.length,
                beatmapset_count: beatmapsetIds.size,
                updated_at: new Date(),
            };
            await CollectionRepository.insertCollection(row);

            console.log(chalk.green(`CollectionBuilder: ${collection.name} done (${beatmaps.length} beatmaps)`));
            collections.push(collection);
        }

        await CollectionDbService.writeCollectionDb('collection.db', collections);
        console.log(chalk.green(`CollectionBuilder: finished, built ${collections.length} collections`));
    }
}