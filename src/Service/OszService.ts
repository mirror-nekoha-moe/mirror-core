import crypto from 'crypto';
import yauzl, { Entry, ZipFile } from 'yauzl';
import { BeatmapDecoder } from 'osu-parsers';
import { Beatmap } from 'osu-classes';

export interface OsuFile {
    checksum: string;
    beatmap: Beatmap;
}

export class OszService {
    static async readOsuFiles(oszPath: string): Promise<OsuFile[]> {
        const zipfile = await OszService.open(oszPath);
        const decoder = new BeatmapDecoder();
        const osuFiles: OsuFile[] = [];

        await new Promise<void>((resolve, reject) => {
            zipfile.on('entry', (entry: Entry) => {
                if (!entry.fileName.endsWith('.osu')) {
                    zipfile.readEntry();
                    return;
                }
                OszService.readEntry(zipfile, entry)
                    .then((buffer) => {
                        const checksum = crypto.createHash('md5').update(buffer).digest('hex');
                        const beatmap = decoder.decodeFromBuffer(buffer, { parseStoryboard: false });
                        osuFiles.push({ checksum, beatmap });
                        zipfile.readEntry();
                    })
                    .catch(reject);
            });
            zipfile.on('end', () => resolve());
            zipfile.on('error', reject);
            zipfile.readEntry();
        });

        return osuFiles;
    }

    private static open(oszPath: string): Promise<ZipFile> {
        return new Promise((resolve, reject) => {
            yauzl.open(oszPath, { lazyEntries: true }, (err, zipfile) => {
                if (err || !zipfile) {
                    reject(err ?? new Error('Failed to open zip'));
                    return;
                }
                resolve(zipfile);
            });
        });
    }

    private static readEntry(zipfile: ZipFile, entry: Entry): Promise<Buffer> {
        return new Promise((resolve, reject) => {
            zipfile.openReadStream(entry, (err, stream) => {
                if (err || !stream) {
                    reject(err ?? new Error('Failed to open zip entry'));
                    return;
                }
                const chunks: Buffer[] = [];
                stream.on('data', (chunk: Buffer) => chunks.push(chunk));
                stream.on('end', () => resolve(Buffer.concat(chunks)));
                stream.on('error', reject);
            });
        });
    }
}