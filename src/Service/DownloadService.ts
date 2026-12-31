import fs from 'fs';
import fsp from 'fs/promises';
import path from 'path';
import { Readable } from 'stream';
import { pipeline } from 'stream/promises';
import chalk from 'chalk';
import { Curl } from 'node-libcurl';

import { Environment } from '@Bootstrap/Environment';
import { WebhookService } from '@Service/WebhookService';

export class DownloadService {
    static basePath = path.resolve(__dirname, Environment.env.STORAGE_DIR!);

    static async getDownloadUrl(beatmapsetId: number, isLastAttempt: boolean): Promise<string> {
        const username = encodeURIComponent(Environment.env.OSU_USERNAME);
        const passwordMd5 = Environment.env.OSU_PASSWORD_MD5;
        const url = `https://osu.ppy.sh/d/${beatmapsetId}?u=${username}&h=${passwordMd5}`;

        return new Promise<string>((resolve, reject) => {
            const curl = new Curl();

            curl.setOpt("URL", url);
            curl.setOpt("FOLLOWLOCATION", true);
            curl.setOpt("USERAGENT", "osu!");
            curl.setOpt("HTTPHEADER", [
                "Accept: */*",
                "Connection: keep-alive",
            ]);
            
            // mimic curl -L
            curl.setOpt("SSL_VERIFYPEER", false);

            curl.on("end", function (this: Curl, statusCode: number) {
                const finalUrl = String(this.getInfo("EFFECTIVE_URL"));
                this.close();

                if (statusCode === 429) {
                    return reject(new Error(`Rate limited (429) when fetching download URL for beatmapset ${beatmapsetId}`));
                }
                if (!finalUrl.startsWith("https://bm") && !finalUrl.startsWith("http://bm")) {
                    const host = new URL(finalUrl).hostname;
                    if (isLastAttempt) {
                        WebhookService.sendAlert(`Invalid FQDN for beatmapset ${beatmapsetId}: ${host}`).catch(() => {});
                    }
                    return reject(new Error("Invalid download domain: " + host + "\n" + chalk.yellow("**(Probably Download disabled)**")));
                }
                resolve(finalUrl);
            });

            curl.on("error", function (this: Curl, err: Error) {
                this.close();
                reject(err);
            });

            curl.perform();
        });
    }

    static async downloadBeatmapset(beatmapsetId: number): Promise<{ filePath: string; fileSize: number }> {
        const MAX_ATTEMPTS = 3;
        let lastError: unknown;

        for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
            try {
                const url = await DownloadService.getDownloadUrl(beatmapsetId, attempt === MAX_ATTEMPTS);
                return await DownloadService.attemptDownload(url, beatmapsetId);
            } catch (err) {
                lastError = err;
                if (attempt < MAX_ATTEMPTS) {
                    console.warn(chalk.yellow(`[Download] Attempt ${attempt}/${MAX_ATTEMPTS} failed for ${beatmapsetId}: ${err instanceof Error ? err.message : err}. Retrying...`));
                    await new Promise(r => setTimeout(r, 10000 * attempt));
                }
            }
        }
        throw lastError;
    }

    private static async attemptDownload(url: string, beatmapsetId: number): Promise<{ filePath: string; fileSize: number }> {
        const folderPath = path.join(this.basePath, String(beatmapsetId));
        fs.mkdirSync(folderPath, { recursive: true });

        const response = await fetch(url);
        if (!response.ok) {
            throw new Error("Failed to download: " + response.statusText);
        }

        const filename = `${beatmapsetId}.osz`;
        const filePath = path.join(folderPath, filename);
        const tmpPath = `${filePath}.tmp`;

        try {
            await pipeline(Readable.fromWeb(response.body as any), fs.createWriteStream(tmpPath));
            await DownloadService.stripMultipartPrefix(tmpPath);
            await DownloadService.validateZip(tmpPath);
            fs.renameSync(tmpPath, filePath);
        } catch (err) {
            try {
                fs.unlinkSync(tmpPath);
            } catch {}
            throw err;
        }

        // remove .osz files with the old naming
        for (const file of fs.readdirSync(folderPath)) {
            if (file.endsWith('.osz') && file !== filename) {
                fs.unlinkSync(path.join(folderPath, file));
            }
        }

        const fileSize = fs.statSync(filePath).size;

        console.log(chalk.cyan(`Downloaded: ${chalk.whiteBright(filePath)} (${chalk.whiteBright((fileSize / (1024 * 1024)).toFixed(2))} MB) from ${chalk.whiteBright(new URL(url).hostname)}`));
        return { filePath, fileSize };
    }

    private static async validateZip(filePath: string): Promise<void> {
        const EOCD_SIG = Buffer.from([0x50, 0x4B, 0x05, 0x06]);
        const CHECK_TAIL = 65536;

        const stat = await fsp.stat(filePath);
        if (stat.size < 22) {
            throw new Error(`File too small to be a valid zip: ${filePath}`);
        }

        const readSize = Math.min(CHECK_TAIL, stat.size);
        const buf = Buffer.alloc(readSize);
        const fd = await fsp.open(filePath, 'r');
        try {
            await fd.read(buf, 0, readSize, stat.size - readSize);
        } finally {
            await fd.close();
        }

        if (buf.lastIndexOf(EOCD_SIG, buf.length - 22) === -1) {
            throw new Error(`Zip validation failed (no EOCD signature): ${path.basename(filePath)} deleted for re-download`);
        }
    }

    // some responses have multipart headers before the zip
    private static async stripMultipartPrefix(filePath: string): Promise<void> {
        const ZIP_MAGIC = Buffer.from([0x50, 0x4B, 0x03, 0x04]);
        const PEEK = 4096;
        const CHUNK = 1024 * 1024;

        const fd = await fsp.open(filePath, 'r+');
        try {
            const peek = Buffer.alloc(PEEK);
            await fd.read(peek, 0, PEEK, 0);

            const offset = peek.indexOf(ZIP_MAGIC);
            if (offset <= 0) return;

            console.log(chalk.yellow(`Stripping ${offset}-byte multipart prefix from ${path.basename(filePath)}`));

            const stat = await fd.stat();
            const totalSize = stat.size;
            const buf = Buffer.alloc(CHUNK);
            let readPos = offset;
            let writePos = 0;
            while (readPos < totalSize) {
                const { bytesRead } = await fd.read(buf, 0, CHUNK, readPos);
                if (bytesRead === 0) break;
                await fd.write(buf, 0, bytesRead, writePos);
                readPos += bytesRead;
                writePos += bytesRead;
            }
            await fd.truncate(totalSize - offset);
        } finally {
            await fd.close();
        }
    }
}