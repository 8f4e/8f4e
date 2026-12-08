import { beforeAll, describe, expect, test } from 'vitest';

import { getExportedFunction, instantiateFixtureProgramSource } from './testUtils';

let exports: WebAssembly.Exports;
let bytes: Uint8Array;
let view: DataView;

beforeAll(async () => {
	const program = await instantiateFixtureProgramSource(`8f4e/v1
includes
include std/time/advanceClock
include std/audio/dbToGain
include std/memory/readAndAdvance
include std/memory/ringPush
include std/memory/ringPop
includesEnd

function clockStep
#export
param int phase
param int tickRate
param int sampleRate
call advanceClock phase tickRate sampleRate
functionEnd int int

function gain
#export
param float decibels
call dbToGain decibels
functionEnd float

function readByte
#export
#impure
param int8u* buffer
param int* cursor
call readAndAdvance buffer cursor
functionEnd int

function enqueue
#export
#impure
param int* buffer
param int count
param int* writeIndex
param int value
call ringPush buffer count writeIndex value
functionEnd

function dequeue
#export
#impure
param int* buffer
param int count
param int* readIndex
call ringPop buffer count readIndex
functionEnd int
`);
	exports = program.instance.exports;
	const memory = program.host.memory as WebAssembly.Memory;
	bytes = new Uint8Array(memory.buffer);
	view = new DataView(memory.buffer);
});

const clockStep = (phase: number, tickRate: number, sampleRate: number) =>
	getExportedFunction(exports, 'clockStep')(phase, tickRate, sampleRate) as [number, number];

describe('player stdlib building blocks', () => {
	test('preserves exact tick totals and remainder across different clock ratios', () => {
		for (const [tickRate, sampleRate] of [
			[44100, 48000],
			[48000, 44100],
			[60, 48000],
			[96000, 32000],
			[0, 48000],
		]) {
			let phase = 0;
			let totalTicks = 0;
			for (let sample = 1; sample <= sampleRate; sample++) {
				const [ticks, nextPhase] = clockStep(phase, tickRate, sampleRate);
				phase = nextPhase;
				totalTicks += ticks;
				expect(totalTicks).toBe(Math.floor((sample * tickRate) / sampleRate));
			}
			expect(totalTicks).toBe(tickRate);
			expect(phase).toBe(0);
		}
	});

	test('takes all clock history from the supplied phase', () => {
		expect(clockStep(24000, 44100, 48000)).toEqual([1, 20100]);
		clockStep(31, 123, 32);
		expect(clockStep(24000, 44100, 48000)).toEqual([1, 20100]);
	});

	test('converts attenuation and gain with the existing exp2 approximation', () => {
		const gain = getExportedFunction(exports, 'gain');
		for (const decibels of [-144, -120, -96, -60, -20, -6.0206, 0, 6.0206, 24, 36]) {
			const expected = 10 ** (Math.fround(decibels) / 20);
			expect(Math.abs((gain(decibels) as number) / expected - 1)).toBeLessThan(3e-6);
		}
		expect(gain(0)).toBe(1);
		expect(gain(-180)).toBe(2 ** -24);
		expect(gain(60)).toBe(64);
	});

	test('reads unsigned bytes including zero and keeps cursors independent', () => {
		const buffer = 4096;
		const first = 4120;
		const second = 4124;
		bytes.fill(0xa5, buffer - 1, second + 8);
		bytes.set([0, 128, 255, 17], buffer);
		view.setInt32(first, 0, true);
		view.setInt32(second, 2, true);
		const read = getExportedFunction(exports, 'readByte');
		expect(read(buffer, first)).toBe(0);
		expect(view.getInt32(first, true)).toBe(1);
		expect(read(buffer, second)).toBe(255);
		expect(read(buffer, first)).toBe(128);
		expect(read(buffer, second)).toBe(17);
		expect(view.getInt32(first, true)).toBe(2);
		expect(view.getInt32(second, true)).toBe(4);
		expect(Array.from(bytes.slice(buffer - 1, buffer + 5))).toEqual([0xa5, 0, 128, 255, 17, 0xa5]);
		expect(view.getUint32(first - 4, true)).toBe(0xa5a5a5a5);
		expect(view.getUint32(second + 4, true)).toBe(0xa5a5a5a5);
	});

	test('preserves every word and FIFO order when a non-power-of-two ring wraps', () => {
		const buffer = 4200;
		const readIndex = 4240;
		const writeIndex = 4244;
		view.setInt32(readIndex, 0, true);
		view.setInt32(writeIndex, 0, true);
		const enqueue = getExportedFunction(exports, 'enqueue');
		const dequeue = getExportedFunction(exports, 'dequeue');
		for (const word of [0, -1, 0x7fffffff, -2147483648]) enqueue(buffer, 5, writeIndex, word);
		expect(view.getInt32(readIndex, true)).toBe(0);
		expect(view.getInt32(writeIndex, true)).toBe(4);
		expect([dequeue(buffer, 5, readIndex), dequeue(buffer, 5, readIndex), dequeue(buffer, 5, readIndex)]).toEqual([
			0, -1, 0x7fffffff,
		]);
		expect(view.getInt32(writeIndex, true)).toBe(4);
		expect(view.getInt32(buffer + 4, true)).toBe(-1);
		enqueue(buffer, 5, writeIndex, 0x12345678);
		enqueue(buffer, 5, writeIndex, 0);
		expect(view.getInt32(readIndex, true)).toBe(3);
		expect(view.getInt32(writeIndex, true)).toBe(1);
		expect([dequeue(buffer, 5, readIndex), dequeue(buffer, 5, readIndex), dequeue(buffer, 5, readIndex)]).toEqual([
			-2147483648, 0x12345678, 0,
		]);
		expect(view.getInt32(readIndex, true)).toBe(1);
		expect(view.getInt32(writeIndex, true)).toBe(1);
	});
});
