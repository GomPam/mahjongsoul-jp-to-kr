export function lz4Decompress(src, uncompressedSize) {
    const out = new Uint8Array(uncompressedSize);
    let i = 0;
    let o = 0;
    const n = src.length;
    while (i < n && o < uncompressedSize) {
        const token = src[i++];
        let litLen = token >>> 4;
        if (litLen === 15) {
            let b;
            do {
                b = src[i++];
                litLen += b;
            } while (b === 255);
        }
        out.set(src.subarray(i, i + litLen), o);
        i += litLen;
        o += litLen;
        if (i >= n || o >= uncompressedSize) break;

        const offset = src[i] | (src[i + 1] << 8);
        i += 2;
        let matchLen = (token & 0x0f) + 4;
        if (matchLen === 19) {
            let b;
            do {
                b = src[i++];
                matchLen += b;
            } while (b === 255);
        }
        const start = o - offset;
        for (let j = 0; j < matchLen; j++) {
            out[o++] = out[start + j];
        }
    }
    return out;
}
