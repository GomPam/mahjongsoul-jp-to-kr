export const TAG = '[MajSoul_KR]';
export const textDecoder = new TextDecoder('utf-8');
export const textEncoder = new TextEncoder();

export function readCStr(u8, pos) {
    let end = pos;
    while (end < u8.length && u8[end] !== 0) end++;
    return [textDecoder.decode(u8.subarray(pos, end)), end + 1];
}

export function findBytes(haystack, needle, startPos = 0) {
    outer: for (let i = startPos; i <= haystack.length - needle.length; i++) {
        for (let j = 0; j < needle.length; j++) {
            if (haystack[i + j] !== needle[j]) continue outer;
        }
        return i;
    }
    return -1;
}
