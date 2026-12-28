import test from 'node:test';
import assert from 'node:assert/strict';
import { lz4Decompress } from '../src/unity/lz4.js';
import { unpackUnityFS, packUnityFSUncompressed } from '../src/unity/unityfs.js';
import { parseSerializedFileV22, rebuildSerializedFileV22 } from '../src/unity/serialized-file.js';
import { buildSyntheticSfV22Bundle } from './helpers.mjs';

test('lz4Decompress handles literals and overlapping RLE matches', () => {
    // 1 literal 'A' (0x41), then match offset=1, len=4+6=10 => 'AAAAAAAAAAA' (11 bytes)
    const compressed = new Uint8Array([0x16, 0x41, 0x01, 0x00]);
    const out = lz4Decompress(compressed, 11);
    assert.equal(new TextDecoder().decode(out), 'AAAAAAAAAAA');
});

test('UnityFS pack and unpack round-trips multi-node payload', () => {
    const p1 = new Uint8Array([1, 2, 3, 4, 5]);
    const p2 = new Uint8Array([9, 8, 7]);
    const combined = new Uint8Array([...p1, ...p2]);
    const nodes = [
        { offset: 0, size: p1.length, flags: 4, name: 'CAB-test' },
        { offset: p1.length, size: p2.length, flags: 0, name: 'CAB-test.resS' }
    ];
    const packed = packUnityFSUncompressed({ sig: 'UnityFS', ver: 7, uVer: '5.x.x', uRev: '2021.3.0f1' }, combined, nodes);
    const unpacked = unpackUnityFS(packed);
    assert.equal(unpacked.nodes.length, 2);
    assert.equal(unpacked.nodes[0].name, 'CAB-test');
    assert.equal(unpacked.nodes[1].offset, 5);
    assert.deepEqual(Array.from(unpacked.payload), Array.from(combined));
});

test('parseSerializedFileV22 + rebuildSerializedFileV22 shifts offsets, .resS node, and mutates CAB suffix', () => {
    const resS = new Uint8Array([0xde, 0xad, 0xbe, 0xef]);
    const bundle = buildSyntheticSfV22Bundle([
        { classId: 49, bytes: new Uint8Array([1, 2, 3]) },
        { classId: 28, bytes: new Uint8Array([4, 5, 6, 7]) }
    ], 'CAB-0123456789abcdef0123456789abcdef', resS);

    const ctx = parseSerializedFileV22(bundle, true);
    assert.equal(ctx.objs.length, 2);
    assert.equal(ctx.objs[0].classId, 49);

    const expanded = new Uint8Array(20).fill(0xaa);
    const rebuilt = rebuildSerializedFileV22(
        ctx,
        (o, bytes) => (o.classId === 49 ? expanded : bytes),
        { cabMutateSuffix: 'd' }
    );

    const ctx2 = parseSerializedFileV22(rebuilt, false);
    assert.equal(ctx2.nodes[0].name, 'CAB-0123456789abcdef0123456789abcded');
    assert.equal(ctx2.nodes[1].name, 'CAB-0123456789abcdef0123456789abcded.resS');
    assert.equal(ctx2.objs[0].byteSize, 20);
    assert.equal(ctx2.objs[1].byteStart % 8, 0);
    assert.deepEqual(Array.from(ctx2.restPayload), Array.from(resS));
});
