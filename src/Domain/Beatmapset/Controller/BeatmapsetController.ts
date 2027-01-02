import chalk from 'chalk';
import fs from 'fs';
import fsp from 'fs/promises';
import path from 'path';
import { Environment } from '@Bootstrap/Environment';
import { OsuApiService } from "@Service/OsuApiService";
import { DownloadService } from "@Service/DownloadService";
import { BeatmapsetRepository } from "@Domain/Beatmapset/Repository/BeatmapsetRepository";
import { StatsRepository } from "@Domain/Stats/Repository/StatsRepository";
import { BeatmapController } from '@Domain/Beatmap/Controller/BeatmapController';
import { BeatmapRepository } from '@Domain/Beatmap/Repository/BeatmapRepository';
import { Beatmapset } from '@Domain/Beatmapset/Model/BeatmapsetModel';
import { Beatmap } from '@Domain/Beatmap/Model/BeatmapModel';
import { ArchiveService } from '@Service/ArchiveService';
import { OszService, OsuFile } from '@Service/OszService';
import { BeatmapHelper } from '@Core/Beatmap/BeatmapHelper';
import { EventPublishService } from '@Service/EventPublishService';

const basePath = path.resolve(__dirname, Environment.env.STORAGE_DIR!);

export class BeatmapsetController {

    /**
    * Map Scanner
    * Used for initial scrape by incrementing set id
    */
    static async findNextHighestBeatmapset(currentHighestId: number, lastId: number): Promise<number> {
        let newHighest = currentHighestId;
        let foundAny = false;

        console.log(chalk.cyan(`Searching for new beatmapsets ${currentHighestId + 1}-${lastId}...`));

        // Check IDs sequentially with delay between requests
        for (let id = currentHighestId + 1; id <= lastId; id++) {
            try {
                // Add delay between requests (500ms)
                if (id > currentHighestId + 1) {
                    // !!!!! MOVE TO ENV
                    await new Promise(resolve => setTimeout(resolve, 750));
                }

                const beatmapset = await this.fetchBeatmapsetFromOsu(id, false);
                if (beatmapset) {
                    newHighest = id;
                    foundAny = true;
                }
            } catch (err) {
                if (err instanceof Error && err.message.includes('rate limit')) {
                    console.log(chalk.yellow('Rate limit hit, waiting 60 seconds...'));
                    await new Promise(resolve => setTimeout(resolve, 60000));
                    // Retry the same ID
                    id--;
                    continue;
                }
                throw err;
            }
        }

        if (!foundAny) {
            console.log(chalk.gray(`No new beatmapsets found in range ${currentHighestId + 1}-${lastId}`));
        } else {
            console.log(chalk.cyan(`Updated highest known beatmapset ID to ${newHighest}`));
        }

        return newHighest;
    }
  
    static async fetchBeatmapsetFromOsu(id: number, allowDownload: boolean, forceRedownload: boolean = false, throwOnError: boolean = false, downloadUnranked: boolean = false, alwaysDownload: boolean = false): Promise<any> {
        let osuApiInstance = await OsuApiService.v2.getApiInstance();
  
        let notFoundOnOsu = false;

        try {
            // Wrap the API call to handle errors
            const getBeatmapset = async () => {
                try {
                    return await osuApiInstance.getBeatmapset(id);
                } catch (err: any) {
                    if (err?.status_code === 404 || err?.message === 'Not Found' || (err instanceof Error && err.message.includes('Not Found'))) {
                        notFoundOnOsu = err?.status_code === 404;
                        return null;
                    }
                    // Handle rate limits
                    if (err?.status_code === 429 || (err instanceof Error && err.message.includes('rate limit'))) {
                        console.log(chalk.yellow(`Rate limit hit when fetching beatmapset ${id}, waiting 60 seconds...`));
                        await new Promise(resolve => setTimeout(resolve, 60000));
                        // Retry after waiting
                        return await osuApiInstance.getBeatmapset(id);
                    }
                    throw err;
                }
            };

            // Use any to match Node.js behavior since types don't match actual API response
            const rawBeatmapset = await getBeatmapset() as any;

            // If API returns null, treat as deleted
            if (!rawBeatmapset) {
                const exists = await BeatmapsetRepository.beatmapsetExists(id);
                if (exists && notFoundOnOsu) {
                    // surely this will not backfire when osu api is silly
                    console.warn(chalk.yellow(`Beatmapset ${id} not found, but in DB, marking deleted`));
                    await BeatmapsetRepository.markDeleted(id, new Date());
                } else if (exists) {
                    console.warn(chalk.yellow(`Beatmapset ${id} not found, but in DB`));
                } else {
                    if (Environment.env.DEBUG_LOGGING) {
                        console.log(chalk.gray(`Beatmapset ${id} not found and not in DB`));
                    }
                }
                return null;
            }

            // Only process ranked, loved, or approved maps
            const status = String(rawBeatmapset.status);
            if (!Environment.env.TRACK_ALL_MAPS && status !== 'ranked' && status !== 'loved' && status !== 'approved') {
                if (Environment.env.DEBUG_LOGGING) {
                    console.log(chalk.gray(`Skipping beatmapset ${id} (status: ${status})`));
                }
                return null;
            }

            return await this.processBeatmapset(rawBeatmapset, allowDownload, forceRedownload, downloadUnranked, alwaysDownload);
        } catch (err: any) {
            const details = err instanceof Error
                ? err.message
                : `status_code: ${err?.status_code ?? '?'} | message: ${err?.message ?? '?'} | endpoint: ${Array.isArray(err?.endpoint) ? err.endpoint.join('/') : err?.endpoint ?? '?'}`;
            console.error(chalk.red(`Failed to fetch beatmapset ${id}:`), details);
            if (throwOnError) {
                throw err;
            }
            return null;
        }
    }

    // ########################
    // # Beatmapset processer #
    // ########################
    static async processBeatmapset(rawBeatmapset: any, allowDownload: boolean, forceRedownload: boolean = false, downloadUnranked: boolean = false, alwaysDownload: boolean = false): Promise<any> {
        // Check if we need to re-download and get current state
        const dbRow = await BeatmapsetRepository.getBeatmapsetById(rawBeatmapset.id);

        let needDownload = false;        
        const isUnavailable =
            rawBeatmapset.deleted_at != null ||
            rawBeatmapset.availability?.download_disabled === true ||
            rawBeatmapset.availability?.more_information?.startsWith("http") === true;

        // Check if file actually exists on disk (async to avoid blocking event loop on network mounts)
        const folderPath = path.join(basePath, String(rawBeatmapset.id));
        const fileExistsOnDisk = await fsp.readdir(folderPath)
            .then(files => files.some(file => file.endsWith('.osz')))
            .catch(() => false);

        // Determine the correct downloaded state
        let downloadedState = dbRow?.downloaded ?? false;

        if (!dbRow) {
            // New beatmapset, needs download (unless missing audio from API)
            needDownload = !isUnavailable;
        } else {
            if (isUnavailable) {
                // Became DMCA or deleted later
                // NEVER:
                // - re-download
                // - flip downloaded=false
                needDownload = false;
            } else if (alwaysDownload || forceRedownload) {
                // map could exist before it is ranked
                needDownload = true;
            } else if (dbRow.downloaded && fileExistsOnDisk) {
                // Already downloaded and file exists, check if there are updates
                const apiUpdated = new Date(rawBeatmapset.last_updated || "");

                // old rows have no downloaded_last_updated yet
                let fileUpdated = null;
                if (dbRow.downloaded_last_updated) {
                    fileUpdated = new Date(dbRow.downloaded_last_updated);
                } else if (dbRow.last_updated) {
                    fileUpdated = new Date(dbRow.last_updated);
                }

                // Only re-download if there are updates
                if (fileUpdated && apiUpdated > fileUpdated) {
                    needDownload = true;
                }
            } else if (!dbRow.downloaded && fileExistsOnDisk) {
                const apiUpdated = new Date(rawBeatmapset.last_updated || "");

                let fileIsOld = false;
                if (dbRow.downloaded_last_updated) {
                    fileIsOld = apiUpdated > new Date(dbRow.downloaded_last_updated);
                }

                if (fileIsOld) {
                    // keep serving the old file until the new one is there
                    downloadedState = true;
                    needDownload = true;
                } else {
                    // File exists on disk but DB says not downloaded - fix the DB state
                    downloadedState = true;
                    needDownload = false;
                    console.log(chalk.blue(`Fixed DB state for beatmapset ${rawBeatmapset.id} (file exists, marked as downloaded)`));
                }
            } else if (!fileExistsOnDisk) {
                // Not downloaded yet or file missing, download it (unless missing audio)
                needDownload = true;
            }
        }

        // Create flatten out beatmapset object
        const beatmapset = {
            ...rawBeatmapset,
            card:           rawBeatmapset?.covers?.card ?? null,
            card_2x:        rawBeatmapset?.covers?.["card@2x"] ?? null,
            cover:          rawBeatmapset?.covers?.cover ?? null,
            cover_2x:       rawBeatmapset?.covers?.["cover@2x"] ?? null,
            list:           rawBeatmapset?.covers?.list ?? null,
            list_2x:        rawBeatmapset?.covers?.["list@2x"] ?? null,
            slimcover:      rawBeatmapset?.covers?.slimcover ?? null,
            slimcover_2x:   rawBeatmapset?.covers?.["slimcover@2x"] ?? null,

            description: rawBeatmapset.description?.description ?? null,
            download_disabled: rawBeatmapset.availability.download_disabled ?? null,
            more_information: rawBeatmapset.availability.more_information ?? null,
            playcount: rawBeatmapset.play_count ?? null,

            beatmap_count:  rawBeatmapset.beatmaps?.length ?? 0,

            mode_osu_count: rawBeatmapset.beatmaps?.filter((bm: any) => bm.mode === 'osu').length ?? 0,
            mode_taiko_count: rawBeatmapset.beatmaps?.filter((bm: any) => bm.mode === 'taiko').length ?? 0,
            mode_fruits_count: rawBeatmapset.beatmaps?.filter((bm: any) => bm.mode === 'fruits').length ?? 0,
            mode_mania_count: rawBeatmapset.beatmaps?.filter((bm: any) => bm.mode === 'mania').length ?? 0,

            downloaded: downloadedState,
            file_size: dbRow?.file_size ?? null,
            last_sync: new Date()
        };
        
        // Insert or update beatmapset
        await BeatmapsetRepository.insertBeatmapset(beatmapset);

        // Insert or update each beatmap individually
        if (rawBeatmapset.beatmaps && Array.isArray(rawBeatmapset.beatmaps)) {
            await BeatmapController.processBeatmap(rawBeatmapset);
        }

        // Download if needed and not missing audio
        if (needDownload) {
            try {
                let setDownloadDatabase = false;
                if (allowDownload === true) {
                    const isUnranked = rawBeatmapset.status == "graveyard" || rawBeatmapset.status == "wip" || rawBeatmapset.status == "pending";
                    if (isUnranked && !downloadUnranked) {
                        setDownloadDatabase = false;
                    } else if (rawBeatmapset.status == "qualified") {
                        // Qualified maps will become ranked (or not) - skip downloading
                        setDownloadDatabase = false;
                    } else {
                        const { filePath, fileSize } = await DownloadService.downloadBeatmapset(rawBeatmapset.id);
                        // Update beatmapset with file size
                        beatmapset.file_size = fileSize;
                        setDownloadDatabase = true;
                    }
                }
                
                await BeatmapsetRepository.insertBeatmapset(beatmapset);
                if (setDownloadDatabase) {
                    await BeatmapsetRepository.markBeatmapsetDownloaded(rawBeatmapset.id, true);
                    await BeatmapsetRepository.markDownloadedVersion(rawBeatmapset.id);
                } else if (!fileExistsOnDisk) {
                    await BeatmapsetRepository.markBeatmapsetDownloaded(rawBeatmapset.id, false);
                }
            } catch (dlErr) {
                console.warn(
                    chalk.yellow(`Download failed for beatmapset ${rawBeatmapset.id}:`),
                    dlErr instanceof Error ? dlErr.message : dlErr
                );
                beatmapset.download_failed = true;

                // Re-check if the file exists
                const fileStillExists = await fsp.readdir(folderPath)
                    .then(files => files.some(f => f.endsWith('.osz')))
                    .catch(() => false);

                // If the file does not exist, mark as not downloaded
                if (!fileStillExists) {
                    downloadedState = false;
                    beatmapset.downloaded = false;
                    await BeatmapsetRepository.markBeatmapsetDownloaded(rawBeatmapset.id, false);
                }
            }        
        } else if (fileExistsOnDisk && (!dbRow?.file_size || dbRow.file_size === null)) {
            // File exists but we don't have size recorded - get it from disk
            try {
                const files = (await fsp.readdir(folderPath)).filter(file => file.endsWith('.osz'));
                if (files.length > 0) {
                    const filePath = path.join(folderPath, files[0]);
                    const stats = await fsp.stat(filePath);
                    beatmapset.file_size = stats.size;
                    await BeatmapsetRepository.insertBeatmapset(beatmapset);
                    console.log(chalk.blue(`Updated file size for beatmapset ${rawBeatmapset.id}: ${(stats.size / (1024 * 1024)).toFixed(2)} MB`));
                }
            } catch (err) {
                // Ignore errors reading file size
            }
        }

        console.log(chalk.green(`Processed beatmapset ${chalk.white(rawBeatmapset.id)} (${chalk.white(beatmapset.title)} - ${chalk.white(beatmapset.artist)})`));
        return beatmapset;
    }

    /**
    * Beatmap updater
    * Fetch and process existing beatmapsets in the database
    */
    static async refreshAllBeatmapsetsFromOsu(onProgress: (done: number, total: number) => Promise<void>): Promise<void> {
        let osuApiInstance = await OsuApiService.v2.getApiInstance();

        try {
            const cursor = await StatsRepository.getRefreshCursor();
            const ids = await BeatmapsetRepository.getAllBeatmapset(cursor);
            const doneBefore = await BeatmapsetRepository.countUpTo(cursor);
            const total = doneBefore + ids.length;

            console.log(chalk.cyan(`Refreshing ${ids.length} beatmapsets from osu! API (after ID ${cursor})...`));

            // Process in batches of 50 (osu! API's maximum batch size)
            for (let i = 0; i < ids.length; i += 50) {
                const batchIds = ids.slice(i, i + 50);
                
                try {
                    const concurrencyLimit = 1;
                    const beatmapsets = [];
                    
                    // Process in chunks
                    for (let j = 0; j < batchIds.length; j += concurrencyLimit) {
                        const chunk = batchIds.slice(j, j + concurrencyLimit);
                        const promises = chunk.map(id => 
                            osuApiInstance.getBeatmapset(id)
                                .catch(async (err: any) => {
                                    // probably deleted
                                    if (err?.status_code === 404) {
                                        await new Promise(resolve => setTimeout(resolve, 10000));
                                        try {
                                            return await osuApiInstance.getBeatmapset(id);
                                        } catch (retryErr: any) {
                                            if (retryErr?.status_code === 404) {
                                                console.warn(chalk.yellow(`Beatmapset ${id} not found on osu!, marking deleted`));
                                                await BeatmapsetRepository.markDeleted(id, new Date());
                                            }
                                            return null;
                                        }
                                    }
                                    console.warn(chalk.yellow(`Failed to fetch beatmapset ${id}:`), err instanceof Error ? err.message : err);
                                    return null;
                                })
                        );

                        const results = await Promise.all(promises);
                        beatmapsets.push(...results);
                        await onProgress(doneBefore + i + j + chunk.length, total);
                        
                        await new Promise(resolve => setTimeout(resolve, 3000));
                    }
                    
                    // Create a map of successfully retrieved beatmapsets
                    const beatmapsetMap = new Map(
                        beatmapsets
                            .filter(bs => bs !== null)
                            .map(bs => [bs!.id, bs!])
                    );

                    // Process each ID in order
                    for (const id of batchIds) {
                        const beatmapset = beatmapsetMap.get(id);
                        if (beatmapset) {
                            await this.processBeatmapset(beatmapset, true);

                            // !!!!! MOVE TO ENV
                            await new Promise(resolve => setTimeout(resolve, 50));
                        }
                    }
                } catch (err) {
                    console.error(chalk.red(`Failed to process batch ${Math.floor(i / 50) + 1}:`), err instanceof Error ? err.message : err);
                }
                
                console.log(chalk.gray(`Processed batch ${Math.floor(i / 50) + 1}/${Math.ceil(ids.length / 50)} (IDs ${batchIds[0]}-${batchIds[batchIds.length - 1]})`));
                await StatsRepository.updateRefreshCursor(batchIds[batchIds.length - 1]);
            }

            await StatsRepository.updateRefreshCursor(0);
            console.log(chalk.green("Finished refreshing all beatmapsets"));
        } catch (err) {
            console.error(chalk.red("Error in refreshAllBeatmapsetsFromOsu:"), err instanceof Error ? err.message : err);
        }
    }

    // ##############
    // # osz import #
    // ##############
    static async importOsz(id: number): Promise<void> {
        const oszPath = await ArchiveService.findOsz(id);
        if (oszPath === null) {
            throw new Error(`No .osz found for beatmapset ${id}`);
        }

        const processed = await this.fetchBeatmapsetFromOsu(id, false, false, true);
        const exists = await BeatmapsetRepository.beatmapsetExists(id);

        // deleted from osu!, so we need to parse the .osu files
        if (!processed && !exists) {
            const osuFiles = await OszService.readOsuFiles(oszPath);
            await this.insertFromOsuFiles(id, osuFiles);
        }

        const stat = await fsp.stat(oszPath);
        await BeatmapsetRepository.updateDownloadState(BigInt(id), true, BigInt(stat.size));
        await BeatmapsetRepository.markDownloadedVersion(id);
        await EventPublishService.clearBeatmapsetCache(id);
        console.log(chalk.green(`Imported .osz for beatmapset ${id}`));
    }

    private static async insertFromOsuFiles(id: number, osuFiles: OsuFile[]): Promise<void> {
        const beatmaps: Beatmap[] = [];
        for (const osuFile of osuFiles) {
            // unsubmitted diffs have no id
            if (osuFile.beatmap.metadata.beatmapId <= 0) {
                continue;
            }
            beatmaps.push(this.beatmapFromOsuFile(id, osuFile));
        }

        if (beatmaps.length === 0) {
            throw new Error(`No submitted .osu files in beatmapset ${id}`);
        }

        await BeatmapsetRepository.insertBeatmapset(this.beatmapsetFromOsuFile(id, osuFiles[0], beatmaps));
        for (const beatmap of beatmaps) {
            await BeatmapRepository.insertBeatmap(beatmap);
        }
        console.log(chalk.blue(`Built beatmapset ${id} from ${beatmaps.length} .osu files`));
    }

    private static beatmapFromOsuFile(id: number, osuFile: OsuFile): Beatmap {
        const beatmap = osuFile.beatmap;
        const difficulty = beatmap.difficulty;

        return {
            beatmapset_id: BigInt(id),
            difficulty_rating: null,
            id: BigInt(beatmap.metadata.beatmapId),
            lazer_only: false,
            mode: BeatmapHelper.modeName(beatmap.mode),
            status: 'graveyard',
            total_length: BeatmapHelper.msToSeconds(beatmap.totalLength),
            user_id: null,
            version: beatmap.metadata.version,
            accuracy: BeatmapHelper.roundOneDecimal(difficulty.overallDifficulty),
            ar: BeatmapHelper.roundOneDecimal(difficulty.approachRate),
            bpm: BeatmapHelper.roundOneDecimal(beatmap.bpm),
            convert: false,
            count_circles: BigInt(beatmap.hittable),
            count_sliders: BigInt(beatmap.slidable),
            count_spinners: BigInt(beatmap.spinnable),
            cs: BeatmapHelper.roundOneDecimal(difficulty.circleSize),
            deleted_at: new Date(),
            drain: BeatmapHelper.roundOneDecimal(difficulty.drainRate),
            failtimes: null,
            hit_length: BeatmapHelper.msToSeconds(beatmap.length),
            is_scoreable: false,
            last_updated: null,
            mode_int: beatmap.mode,
            owners: null,
            passcount: null,
            playcount: null,
            url: null,
            checksum: osuFile.checksum,
            max_combo: null,
            top_tag_ids: null,
        };
    }

    private static beatmapsetFromOsuFile(id: number, osuFile: OsuFile, beatmaps: Beatmap[]): Beatmapset {
        const metadata = osuFile.beatmap.metadata;

        return {
            anime_cover: null,
            artist: metadata.artist,
            artist_unicode: metadata.artistUnicode,
            beatmap_count: beatmaps.length,
            bpm: BeatmapHelper.roundOneDecimal(osuFile.beatmap.bpm),
            can_be_hyped: false,
            card: null,
            card_2x: null,
            converts: null,
            cover: null,
            cover_2x: null,
            creator: metadata.creator,
            current_nominations: null,
            deleted_at: new Date(),
            description: null,
            discussion_enabled: null,
            discussion_locked: null,
            download_disabled: false,
            downloaded: true,
            downloaded_last_updated: null,
            favourite_count: null,
            file_size: null,
            genre_id: null,
            hype: null,
            id: BigInt(id),
            is_scoreable: false,
            language_id: null,
            last_updated: null,
            last_sync: new Date(),
            legacy_thread_url: null,
            list: null,
            list_2x: null,
            mode_fruits_count: beatmaps.filter(bm => bm.mode === 'fruits').length,
            mode_mania_count: beatmaps.filter(bm => bm.mode === 'mania').length,
            mode_osu_count: beatmaps.filter(bm => bm.mode === 'osu').length,
            mode_taiko_count: beatmaps.filter(bm => bm.mode === 'taiko').length,
            more_information: null,
            nominations_summary: null,
            nsfw: null,
            offset: null,
            pack_tags: null,
            playcount: null,
            preview_url: null,
            ranked_date: null,
            rating: null,
            ratings: null,
            recent_favourites: null,
            related_tags: null,
            related_users: null,
            slimcover: null,
            slimcover_2x: null,
            source: metadata.source,
            spotlight: null,
            status: 'graveyard',
            storyboard: null,
            submitted_date: null,
            tags: metadata.tags.join(' '),
            title: metadata.title,
            title_unicode: metadata.titleUnicode,
            track_id: null,
            user: null,
            user_id: null,
            version_count: null,
            video: null,
        };
    }
}