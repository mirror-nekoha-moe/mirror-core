export class BeatmapHelper {
    static modeName(mode: number): string {
        return ['osu', 'taiko', 'fruits', 'mania'][mode];
    }

    static roundOneDecimal(value: number): number {
        return Number(value.toFixed(1));
    }

    static msToSeconds(ms: number): bigint {
        return BigInt(Math.round(ms / 1000));
    }
}