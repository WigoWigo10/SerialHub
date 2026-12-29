import assert from 'node:assert/strict';
import { test, after } from 'node:test';
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import ts from 'typescript';

const directory = await mkdtemp(join(process.cwd(), 'node_modules', '.serial-frames-test-'));
after(() => rm(directory, { recursive: true, force: true }));
for (const [source, name] of [['src/lib/checksum.ts', 'checksum.mjs'], ['src/lib/serialFrames.ts', 'serialFrames.mjs']]) {
  const input = await readFile(new URL(`../${source}`, import.meta.url), 'utf8');
  const code = ts.transpileModule(input, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020 } }).outputText
    .replace('"./checksum"', '"./checksum.mjs"');
  await writeFile(join(directory, name), code);
}
const frames = await import(pathToFileURL(join(directory, 'serialFrames.mjs')).href);
const { FrameDecoder, parseHexPattern, validateFrameProfile, sanitizeFrameProfiles, newFrameProfile, newFrameField, decodeFields, frameSeriesName } = frames;
const { withChecksum } = await import(pathToFileURL(join(directory, 'checksum.mjs')).href);
const hex = text => parseHexPattern(text);
const profile = extra => ({ ...newFrameProfile('sensor'), ...extra });
const feedBytewise = (decoder, bytes) => [...bytes].flatMap(byte => decoder.push(Uint8Array.of(byte)));

test('HEX patterns accept spaced, compact and 0x forms', () => {
  assert.deepEqual([...hex('AA 55')], [0xaa, 0x55]);
  assert.deepEqual([...hex('aa55')], [0xaa, 0x55]);
  assert.deepEqual([...hex('0xAA, 0x55')], [0xaa, 0x55]);
  assert.equal(hex('A'), null);
  assert.equal(hex('GG'), null);
  assert.equal(hex('').length, 0);
});

test('validation explains what is missing for each mode', () => {
  assert.equal(validateFrameProfile(profile({ name: ' ' })), 'name');
  assert.equal(validateFrameProfile(profile({ start: '' })), 'start', 'length mode needs a sync');
  assert.equal(validateFrameProfile(profile({ mode: 'delimiter', start: '', end: '' })), 'end');
  assert.equal(validateFrameProfile(profile({ mode: 'fixed', length: 300, maxLength: 256 })), 'length');
  assert.equal(validateFrameProfile(profile({ fields: [{ ...newFrameField(255), name: 'x', type: 'u16' }] })), 'field_range');
  assert.equal(validateFrameProfile(profile({ fields: [{ ...newFrameField(0), name: '' }] })), 'field_name');
  assert.equal(validateFrameProfile(profile({ mode: 'fixed', length: 3, start: 'AA', checksum: { algorithm: 'crc16-modbus', swap: false }, checksumFrom: 2 })), 'checksum');
  assert.equal(validateFrameProfile(profile()), null);
  assert.throws(() => new FrameDecoder(profile({ name: '' })));
});

test('header with length field: split reads, two frames in one read, CRC and resync', () => {
  // AA 55 | len | type | value(u16 BE) | CRC-16/MODBUS over bytes 2..5
  const p = profile({
    lengthOffset: 2, lengthSize: 1, lengthAdjust: 0, checksum: { algorithm: 'crc16-modbus', swap: false }, checksumFrom: 2,
    fields: [{ ...newFrameField(3), name: 'type' }, { ...newFrameField(4), name: 'temp', type: 'i16', scale: 0.1, unit: '°C' }],
  });
  const frame = value => {
    const body = [8, 1, (value >> 8) & 0xff, value & 0xff];
    return Uint8Array.from([0xaa, 0x55, ...withChecksum(Uint8Array.from(body), p.checksum)]);
  };
  let clock = 0;
  const decoder = new FrameDecoder(p, () => ++clock);
  const first = frame(235), second = frame(-12 & 0xffff);
  assert.equal(first.length, 8);
  assert.deepEqual(decoder.push(first.subarray(0, 3)), []);
  const out = decoder.push(Uint8Array.from([...first.subarray(3), ...second]));
  assert.equal(out.length, 2);
  assert.deepEqual(out.map(item => item.values.map(value => [value.name, value.value])), [
    [['type', 1], ['temp', 23.5]],
    [['type', 1], ['temp', -1.2000000000000002]],
  ]);
  assert.deepEqual(out.map(item => [item.index, item.at, item.ok]), [[1, 1, true], [2, 2, true]]);

  // Garbage, a fake sync with bad CRC, then a good frame: resync recovers it.
  const corrupt = frame(100); corrupt[5] ^= 0xff;
  const recovered = decoder.push(Uint8Array.from([0x00, 0xaa, ...corrupt, ...frame(7)]));
  assert.deepEqual(recovered.map(item => item.values[1].value), [0.7000000000000001]);
  assert.equal(decoder.stats.frames, 3);
  assert.ok(decoder.stats.badChecksum >= 1);
  assert.ok(decoder.stats.discarded >= 1 + 8, 'garbage and the corrupt frame are counted');
  assert.equal(decoder.pending, 0);
});

test('invalid length values are skipped and counted, never buffered forever', () => {
  const decoder = new FrameDecoder(profile({ lengthOffset: 2, maxLength: 16 }));
  // 0xFF exceeds the maximum: skipped, and the next sync is a valid 4-byte frame.
  const out = decoder.push(hex('AA 55 FF AA 55 04 99'));
  assert.deepEqual(out.map(item => [...item.bytes]), [[0xaa, 0x55, 0x04, 0x99]]);
  assert.equal(decoder.stats.invalidLength, 1);
  assert.equal(decoder.stats.discarded, 3);
  // 2 is shorter than the header itself (3 bytes).
  assert.deepEqual(decoder.push(hex('AA 55 02 00 00')), []);
  assert.equal(decoder.stats.invalidLength, 2);
  assert.equal(decoder.pending, 1, 'one byte is kept in case it starts a split sync');
});

test('fixed length with sync and checksum, fed one byte at a time', () => {
  const p = profile({ mode: 'fixed', start: '7E', length: 5, checksum: { algorithm: 'xor8', swap: false }, checksumFrom: 1,
    fields: [{ ...newFrameField(1), name: 'v', type: 'u16', littleEndian: true }, { ...newFrameField(1), name: 'raw', type: 'hex', size: 2 }] });
  const frame = Uint8Array.from([0x7e, ...withChecksum(hex('34 12 00'), p.checksum)]);
  const decoder = new FrameDecoder(p);
  const out = feedBytewise(decoder, [0x01, 0x7e, 0x7e, ...frame]);
  assert.equal(out.length, 1);
  assert.deepEqual(out[0].values.map(value => value.value), [0x1234, '34 12']);
  // 01, then two misaligned 7E candidates rejected by the XOR.
  assert.equal(decoder.stats.discarded, 3);
  assert.equal(decoder.stats.badChecksum, 2);
});

test('fixed length without sync or checksum just slices the stream', () => {
  const decoder = new FrameDecoder(profile({ mode: 'fixed', start: '', length: 2, fields: [{ ...newFrameField(0), name: 'n', type: 'u16' }] }));
  assert.deepEqual(decoder.push(hex('00 01 00 02 00')).map(item => item.values[0].value), [1, 2]);
  assert.equal(decoder.pending, 1);
});

test('delimiter mode keeps bad-checksum frames marked and drops overlong ones', () => {
  const p = profile({ mode: 'delimiter', start: '', end: '0D 0A', maxLength: 10, checksum: { algorithm: 'sum8', swap: false }, checksumFrom: 0,
    fields: [{ ...newFrameField(0), name: 'txt', type: 'text', size: 2 }] });
  const decoder = new FrameDecoder(p);
  const good = Uint8Array.from([...withChecksum(new TextEncoder().encode('OK'), p.checksum), 0x0d, 0x0a]);
  const bad = Uint8Array.from([0x4e, 0x4f, 0x00, 0x0d, 0x0a]);
  const out = decoder.push(Uint8Array.from([...good.subarray(0, 4), ]));
  assert.deepEqual(out, [], 'end delimiter split across reads');
  const rest = decoder.push(Uint8Array.from([...good.subarray(4), ...bad]));
  assert.deepEqual(rest.map(item => [item.ok, item.values[0].value]), [[true, 'OK'], [false, 'NO']]);
  assert.equal(decoder.stats.badChecksum, 1);
  assert.equal(decoder.stats.frames, 1, 'only verified frames are counted as frames');
  decoder.push(new Uint8Array(30).fill(0x41));
  assert.equal(decoder.stats.overlong, 1);
  assert.ok(decoder.pending <= 10);
  const after = decoder.push(Uint8Array.from([...good]));
  assert.equal(after.length, 1, 'the bad tail before the next end makes one marked frame, then the good one');
});

test('fields beyond a short frame are undefined; names stay literal', () => {
  const values = decodeFields([{ ...newFrameField(0), name: '__proto__', type: 'u32' }, { ...newFrameField(0), name: 'b' }], hex('01 02'));
  assert.deepEqual(values.map(value => [value.name, value.value]), [['__proto__', undefined], ['b', 1]]);
  assert.equal(frameSeriesName({ name: ' sensor ' }, { name: 'temp' }), 'sensor.temp');
  const f32 = decodeFields([{ ...newFrameField(0), name: 'f', type: 'f32', littleEndian: true }], Uint8Array.from([0, 0, 0xc0, 0x3f]));
  assert.equal(f32[0].value, 1.5);
});

test('sanitizing saved or imported profiles keeps safe defaults', () => {
  const [a, b] = sanitizeFrameProfiles([
    { id: 'x', name: 'A', mode: 'nope', maxLength: 99999, checksum: { algorithm: 'md5' }, fields: [{ name: 'f', type: 'weird', offset: -1 }, 3] },
    { id: 'x', name: 'B', mode: 'fixed', lengthSize: 2, checksum: { algorithm: 'crc32', swap: true } },
  ]);
  assert.equal(a.mode, 'delimiter');
  assert.equal(a.maxLength, 256);
  assert.equal(a.checksum, null);
  assert.deepEqual(a.fields.map(field => [field.type, field.offset]), [['u8', 0]]);
  assert.notEqual(b.id, 'x', 'duplicate ids are replaced');
  assert.deepEqual(b.checksum, { algorithm: 'crc32', swap: true });
  assert.equal(sanitizeFrameProfiles('nope').length, 0);
  assert.equal(sanitizeFrameProfiles(Array.from({ length: 20 }, () => ({ name: 'x' }))).length, 10);
});
