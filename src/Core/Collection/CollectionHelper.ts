import fsp from 'fs/promises';
import path from 'path';
import { Environment } from '@Bootstrap/Environment';

export class CollectionHelper {
    // ULEB128 used for both osu! string lengths and .NET BinaryWriter string lengths
    static uleb128(value: number): Buffer {
        const bytes = [];
        do {
            let byte = value & 0x7f;
            value >>>= 7;
            if (value !== 0) {
                byte |= 0x80;
            }
            bytes.push(byte);
        } while (value !== 0);
        return Buffer.from(bytes);
    }

    // .NET BinaryWriter string: ULEB128 length + UTF-8 bytes (no indicator byte)
    static dotnetString(value: string): Buffer {
        const bytes = Buffer.from(value, 'utf8');
        return Buffer.concat([CollectionHelper.uleb128(bytes.length), bytes]);
    }

    // osu! DB string: 0x00 = null/empty, 0x0b = ULEB128 length + UTF-8 bytes
    static osuString(value: string): Buffer {
        if (value === '') {
            return Buffer.from([0x00]);
        }
        return Buffer.concat([Buffer.from([0x0b]), CollectionHelper.dotnetString(value)]);
    }

    static int32(value: number): Buffer {
        const buffer = Buffer.alloc(4);
        buffer.writeInt32LE(value);
        return buffer;
    }

    static double(value: number): Buffer {
        const buffer = Buffer.alloc(8);
        buffer.writeDoubleLE(value);
        return buffer;
    }

    static async writeFile(fileName: string, data: Buffer): Promise<void> {
        await fsp.mkdir(Environment.env.COLLECTION_DIR, { recursive: true });

        const filePath = path.join(Environment.env.COLLECTION_DIR, fileName);
        const tempPath = `${filePath}.tmp`;
        await fsp.writeFile(tempPath, data);
        await fsp.rename(tempPath, filePath);
    }
}