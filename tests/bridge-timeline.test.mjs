import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import ts from 'typescript';

const source = await readFile(new URL('../src/lib/bridgeTimeline.ts', import.meta.url), 'utf8');
const { outputText } = ts.transpileModule(source, { compilerOptions: {
  module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020,
} });
const { timelineBars, chunkTimings, nearestActiveBar, TIMELINE_SPAN_MS } = await import(`data:text/javascript;base64,${Buffer.from(outputText).toString('base64')}`);

const count = (bytes, extra = {}) => ({ bytes, forwarded: bytes, chunks: 1, partial: 0, stalled: 0, ...extra });
const empty = count(0, { chunks: 0 });

test('bars cover the minute ending at endMs and group 100 ms intervals', () => {
  const buckets = [
    { start_ms: 1_000, sides: [count(5), empty], fault: false }, // outside the minute
    { start_ms: 61_100, sides: [count(3), count(2)], fault: false },
    { start_ms: 61_900, sides: [count(4, { partial: 1 }), empty], fault: false },
    { start_ms: 62_000, sides: [empty, count(1, { stalled: 2 })], fault: true },
  ];
  const fine = timelineBars(buckets, 62_050, 100);
  assert.equal(fine.length, TIMELINE_SPAN_MS / 100);
  assert.equal(fine.at(-1).start, 62_000);
  assert.equal(fine[0].start, 2_100);
  assert.equal(fine.reduce((sum, bar) => sum + bar.bytes[0], 0), 7, 'bucket at 1000 ms is outside');
  assert.ok(fine.at(-1).fault);

  const coarse = timelineBars(buckets, 62_050, 1000);
  assert.equal(coarse.length, 60);
  const second = coarse.find(bar => bar.start === 61_000);
  assert.deepEqual(second.bytes, [7, 2]);
  assert.deepEqual(second.chunks, [2, 1]);
  assert.equal(second.partial, 1);
  assert.equal(coarse.at(-1).stalled, 2);
});

test('timings mark replies when the side changes and stop at sequence gaps', () => {
  const timings = chunkTimings([
    { sequence: 5, side: 'A', received_at_ms: 1_000 },
    { sequence: 6, side: 'A', received_at_ms: 1_003 },
    { sequence: 7, side: 'B', received_at_ms: 1_015 },
    { sequence: 9, side: 'A', received_at_ms: 1_100 }, // 8 was overwritten
    { sequence: 10, side: 'B', received_at_ms: 1_090 }, // clock stepped back
  ]);
  assert.deepEqual(timings.get(5), { response: false });
  assert.deepEqual(timings.get(6), { sinceLast: 3, response: false });
  assert.deepEqual(timings.get(7), { sinceLast: 12, response: true });
  assert.deepEqual(timings.get(9), { response: false });
  assert.deepEqual(timings.get(10), { sinceLast: 0, response: true });
});

test('clicks pick the nearest interval with traffic within the tolerance', () => {
  const bars = timelineBars([
    { start_ms: 59_500, sides: [count(1), empty], fault: false },
    { start_ms: 59_900, sides: [empty, empty], fault: true },
  ], 59_950, 100);
  const traffic = bars.findIndex(bar => bar.start === 59_500);
  const fault = bars.findIndex(bar => bar.start === 59_900);
  assert.equal(nearestActiveBar(bars, traffic, 0), traffic);
  assert.equal(nearestActiveBar(bars, traffic - 2, 3), traffic);
  assert.equal(nearestActiveBar(bars, traffic + 1, 1), traffic, 'searches both sides');
  assert.equal(nearestActiveBar(bars, fault - 1, 1), fault, 'a fault alone is selectable');
  assert.equal(nearestActiveBar(bars, 0, 5), undefined);
  assert.equal(nearestActiveBar(bars, bars.length + 3, 1), undefined, 'out of range stays undefined');
});
