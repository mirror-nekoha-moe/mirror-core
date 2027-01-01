import { CollectionHelper } from '@Core/Collection/CollectionHelper';
import { CollectionBeatmap } from '@Domain/Beatmap/Repository/BeatmapRepository';

export class CollectionDbService {
    static async writeCollectionDb(fileName: string, collections: { name: string; beatmaps: CollectionBeatmap[] }[]): Promise<void> {
        const parts = [
            CollectionHelper.int32(20230803), // version
            CollectionHelper.int32(collections.length),
        ];
        for (const collection of collections) {
            parts.push(CollectionHelper.osuString(collection.name));
            parts.push(CollectionHelper.int32(collection.beatmaps.length));
            for (const beatmap of collection.beatmaps) {
                parts.push(CollectionHelper.osuString(beatmap.checksum));
            }
        }

        await CollectionHelper.writeFile(fileName, Buffer.concat(parts));
    }
}