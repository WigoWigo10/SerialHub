import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFile } from 'node:fs/promises';
import ts from 'typescript';

const source = await readFile(new URL('../src/lib/checksum.ts', import.meta.url), 'utf8');
const { outputText } = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020 } });
const checksum = await import(`data:text/javascript;base64,${Buffer.from(outputText).toString('base64')}`);
const { CHECKSUM_IDS, CHECKSUMS, checksumValue, checksumBytes, withChecksum, checkFrame, readChecksumChoice, formatHex } = checksum;
const ascii = text => new TextEncoder().encode(text);
const hex = text => Uint8Array.from(text.split(' ').map(byte => parseInt(byte, 16)));

test('every algorithm matches its reference value over "123456789"', () => {
  // CRC values from the CRC RevEng catalogue "check" field; sums computed by hand.
  const expected = {
    'sum8': 0xdd, 'xor8': 0x31, 'lrc': 0x23, 'crc8': 0xf4, 'crc8-maxim': 0xa1,
    'crc16-modbus': 0x4b37, 'crc16-ccitt-false': 0x29b1, 'crc16-xmodem': 0x31c3, 'crc32': 0xcbf43926,
  };
  assert.deepEqual([...CHECKSUM_IDS].sort(), Object.keys(expected).sort());
  for (const id of CHECKSUM_IDS) assert.equal(checksumValue(id, ascii('123456789')), expected[id], id);
  assert.equal(checksumValue('crc16-modbus', new Uint8Array()), 0xffff, 'empty input returns the initial value');
  assert.equal(checksumValue('crc32', new Uint8Array()), 0);
});

test('frame byte order follows the protocol default and can be swapped', () => {
  // Modbus RTU "read 10 holding registers from address 0 of slave 1".
  assert.equal(formatHex(withChecksum(hex('01 03 00 00 00 0A'), { algorithm: 'crc16-modbus', swap: false })), '01 03 00 00 00 0A C5 CD');
  assert.equal(formatHex(checksumBytes({ algorithm: 'crc16-modbus', swap: true }, hex('01 03 00 00 00 0A'))), 'CD C5');
  assert.equal(formatHex(checksumBytes({ algorithm: 'crc16-xmodem', swap: false }, ascii('123456789'))), '31 C3');
  assert.equal(formatHex(checksumBytes({ algorithm: 'crc32', swap: false }, ascii('123456789'))), 'CB F4 39 26');
  assert.equal(formatHex(checksumBytes({ algorithm: 'crc32', swap: true }, ascii('123456789'))), '26 39 F4 CB');
  assert.equal(formatHex(checksumBytes({ algorithm: 'sum8', swap: true }, ascii('123456789'))), 'DD', 'one byte has no order');
  assert.equal(withChecksum(hex('01 02'), null).length, 2);
  for (const id of CHECKSUM_IDS) assert.equal(checksumBytes({ algorithm: id, swap: false }, ascii('x')).length, CHECKSUMS[id].width);
});

test('frame check compares the trailing bytes and reports what was expected', () => {
  const good = hex('01 03 00 00 00 0A C5 CD');
  assert.deepEqual(checkFrame(good, { algorithm: 'crc16-modbus', swap: false }).ok, true);
  const bad = checkFrame(hex('01 03 00 00 00 0A C5 CE'), { algorithm: 'crc16-modbus', swap: false });
  assert.equal(bad.ok, false);
  assert.equal(formatHex(bad.expected), 'C5 CD');
  assert.equal(formatHex(bad.received), 'C5 CE');
  assert.equal(checkFrame(hex('C5 CD'), { algorithm: 'crc16-modbus', swap: false }).reason, 'short');
  assert.equal(checkFrame(hex('01 03 00 00 00 0A C5 CD'), { algorithm: 'crc16-modbus', swap: true }).ok, false);
});

test('saved choices are validated', () => {
  assert.deepEqual(readChecksumChoice({ algorithm: 'crc32', swap: true }), { algorithm: 'crc32', swap: true });
  assert.equal(readChecksumChoice(null), null);
  assert.equal(readChecksumChoice(undefined), null);
  assert.equal(readChecksumChoice({ algorithm: 'md5', swap: false }), undefined);
  assert.equal(readChecksumChoice({ algorithm: 'crc32' }), undefined);
  assert.equal(readChecksumChoice('crc32'), undefined);
  assert.equal(readChecksumChoice({ algorithm: '__proto__', swap: false }), undefined);
});
