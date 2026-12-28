import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { deflateRawSync } from 'node:zlib';
import { buildAll } from './build.mjs';

const crcTable = new Uint32Array(256);
for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
        c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    }
    crcTable[i] = c >>> 0;
}

function crc32(buf) {
    let c = 0xffffffff;
    for (let i = 0; i < buf.length; i++) {
        c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
    }
    return (c ^ 0xffffffff) >>> 0;
}

function toDosTimeDate(date) {
    const year = Math.max(1980, date.getFullYear());
    const dosTime =
        ((date.getHours() & 0x1f) << 11) |
        ((date.getMinutes() & 0x3f) << 5) |
        ((date.getSeconds() >> 1) & 0x1f);
    const dosDate =
        (((year - 1980) & 0x7f) << 9) |
        (((date.getMonth() + 1) & 0x0f) << 5) |
        (date.getDate() & 0x1f);
    return { dosTime, dosDate };
}

function collectFiles(rootDir, currentDir = rootDir) {
    const entries = readdirSync(currentDir).sort();
    const files = [];
    for (const name of entries) {
        if (name === '.DS_Store' || name === 'Thumbs.db') continue;
        const fullPath = join(currentDir, name);
        const st = statSync(fullPath);
        if (st.isDirectory()) {
            files.push(...collectFiles(rootDir, fullPath));
        } else if (st.isFile()) {
            files.push({
                fullPath,
                relPath: relative(rootDir, fullPath).split('\\').join('/'),
                mtime: st.mtime
            });
        }
    }
    return files;
}

function createZipBuffer(sourceDir) {
    const files = collectFiles(sourceDir);
    const localParts = [];
    const centralParts = [];
    let offset = 0;

    for (const file of files) {
        const nameBuf = Buffer.from(file.relPath, 'utf8');
        const rawData = readFileSync(file.fullPath);
        const compressedData = deflateRawSync(rawData, { level: 9 });
        const useDeflate = compressedData.length < rawData.length;
        const method = useDeflate ? 8 : 0;
        const payload = useDeflate ? compressedData : rawData;
        const crc = crc32(rawData);
        const { dosTime, dosDate } = toDosTimeDate(file.mtime);

        // Local file header (30 bytes + filename)
        const localHeader = Buffer.alloc(30);
        localHeader.writeUInt32LE(0x04034b50, 0);
        localHeader.writeUInt16LE(20, 4); // version needed to extract (2.0)
        localHeader.writeUInt16LE(0x0800, 6); // UTF-8 flag
        localHeader.writeUInt16LE(method, 8);
        localHeader.writeUInt16LE(dosTime, 10);
        localHeader.writeUInt16LE(dosDate, 12);
        localHeader.writeUInt32LE(crc, 14);
        localHeader.writeUInt32LE(payload.length, 18);
        localHeader.writeUInt32LE(rawData.length, 22);
        localHeader.writeUInt16LE(nameBuf.length, 26);
        localHeader.writeUInt16LE(0, 28);

        localParts.push(localHeader, nameBuf, payload);

        // Central directory header (46 bytes + filename)
        const centralHeader = Buffer.alloc(46);
        centralHeader.writeUInt32LE(0x02014b50, 0);
        centralHeader.writeUInt16LE((3 << 8) | 20, 4); // UNIX + v2.0
        centralHeader.writeUInt16LE(20, 6);
        centralHeader.writeUInt16LE(0x0800, 8); // UTF-8 flag
        centralHeader.writeUInt16LE(method, 10);
        centralHeader.writeUInt16LE(dosTime, 12);
        centralHeader.writeUInt16LE(dosDate, 14);
        centralHeader.writeUInt32LE(crc, 16);
        centralHeader.writeUInt32LE(payload.length, 20);
        centralHeader.writeUInt32LE(rawData.length, 24);
        centralHeader.writeUInt16LE(nameBuf.length, 28);
        centralHeader.writeUInt16LE(0, 30);
        centralHeader.writeUInt16LE(0, 32);
        centralHeader.writeUInt16LE(0, 34);
        centralHeader.writeUInt16LE(0, 36);
        centralHeader.writeUInt32LE((0o100644 << 16) >>> 0, 38); // regular file 0644
        centralHeader.writeUInt32LE(offset, 42);

        centralParts.push(centralHeader, nameBuf);
        offset += localHeader.length + nameBuf.length + payload.length;
    }

    const centralDir = Buffer.concat(centralParts);
    const eocd = Buffer.alloc(22);
    eocd.writeUInt32LE(0x06054b50, 0);
    eocd.writeUInt16LE(0, 4);
    eocd.writeUInt16LE(0, 6);
    eocd.writeUInt16LE(files.length, 8);
    eocd.writeUInt16LE(files.length, 10);
    eocd.writeUInt32LE(centralDir.length, 12);
    eocd.writeUInt32LE(offset, 16);
    eocd.writeUInt16LE(0, 20);

    return Buffer.concat([...localParts, centralDir, eocd]);
}

const { version, distDir, chromiumDir, firefoxDir } = buildAll();

const targets = [
    { name: 'chromium', dir: chromiumDir },
    { name: 'firefox', dir: firefoxDir }
];

for (const { name, dir } of targets) {
    const zipName = `mahjongsoul-jp-to-kr-${name}-v${version}.zip`;
    const zipPath = resolve(distDir, zipName);
    const zipBuf = createZipBuffer(dir);
    writeFileSync(zipPath, zipBuf);
    console.log(`Packaged dist/${zipName} (${zipBuf.length} bytes)`);
}
