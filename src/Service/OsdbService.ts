import zlib from 'zlib';
import { CollectionHelper } from '@Core/Collection/CollectionHelper';
import { CollectionBeatmap } from '@Domain/Beatmap/Repository/BeatmapRepository';

////////////////////////////////////////////////////
// THIS IS THE MOST DOGSHIT FORMAT I'VE EVER SEEN //
////////////////////////////////////////////////////

const OA_DATE_UNIX_DAYS = 25569;
const MS_PER_DAY = 24 * 60 * 60 * 1000;

export class OsdbService {
    // .osdb
    //   ULEB128+bytes outer version string (e.g. "o!dm8")
    //   GZip blob {
    //     ULEB128+bytes  inner version string (same)
    //     double         OA date (days since 1899-12-30)
    //     ULEB128+bytes  editor username
    //     int32          collection count
    //     per collection:
    //       ULEB128+bytes  name
    //       int32          onlineId        (v>=7)
    //       int32          beatmap count
    //       per beatmap:
    //         int32         mapId
    //         int32         mapSetId        (v>=2)
    //         ULEB128+bytes artist          (full only)
    //         ULEB128+bytes title           (full only)
    //         ULEB128+bytes diffName        (full only)
    //         ULEB128+bytes md5
    //         ULEB128+bytes userComment     (v>=4)
    //         byte          playMode        (v>=5 full, or v>=8)
    //         double        starRating      (v>=6 full, or v>=8)
    //       int32           hash-only count (v>=3)
    //       per hash: ULEB128+bytes md5
    //     "By Piotrekol" footer
    //   }

    // Write osdb (CollectionManager format o!dm8, compressed)
    static async writeOsdb(fileName: string, name: string, beatmaps: CollectionBeatmap[]): Promise<void> {
        const oaDate = OA_DATE_UNIX_DAYS + Date.now() / MS_PER_DAY;

        const parts = [
            CollectionHelper.dotnetString('o!dm8'),
            CollectionHelper.double(oaDate), // OA date
            CollectionHelper.dotnetString(''), // editor username
            CollectionHelper.int32(1),
            CollectionHelper.dotnetString(name),
            CollectionHelper.int32(0), // onlineId
            CollectionHelper.int32(beatmaps.length),
        ];
        for (const beatmap of beatmaps) {
            parts.push(CollectionHelper.int32(Number(beatmap.id)));
            parts.push(CollectionHelper.int32(Number(beatmap.beatmapset_id)));
            parts.push(CollectionHelper.dotnetString(beatmap.artist));
            parts.push(CollectionHelper.dotnetString(beatmap.title));
            parts.push(CollectionHelper.dotnetString(beatmap.version));
            parts.push(CollectionHelper.dotnetString(beatmap.checksum));
            parts.push(CollectionHelper.dotnetString('')); // userComment
            parts.push(Buffer.from([beatmap.mode_int])); // playMode
            parts.push(CollectionHelper.double(beatmap.difficulty_rating));
        }
        parts.push(CollectionHelper.int32(0)); // hash-only count
        parts.push(CollectionHelper.dotnetString('By Piotrekol'));

        const compressed = zlib.gzipSync(Buffer.concat(parts));
        const file = Buffer.concat([CollectionHelper.dotnetString('o!dm8'), compressed]);
        await CollectionHelper.writeFile(fileName, file);
    }
}