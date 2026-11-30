import { createMockCodeBlock, createMockMemoryDeclarationSource, createMockState } from '@8f4e/editor-state-testing';
import type { EditorCodeBlock, EventDispatcher, MemoryWriter, State } from '@8f4e/editor-state-types';
import { INPUT_LAYERS } from '@8f4e/editor-state-types';
import { textToGlyphIds } from '@8f4e/web-ui';
import { beforeEach, describe, expect, it, type Mock, vi } from 'vitest';
import type { PianoKeyboard } from '../types';
import { registerPianoInteraction } from './interaction';

describe('piano interaction', () => {
	let keyboardsByBlock: WeakMap<EditorCodeBlock, PianoKeyboard[]>;
	let mockEvents: EventDispatcher;
	let mockState: State;
	let onCallbacks: Map<string, (...args: unknown[]) => void>;
	let memoryStore: Map<number, number>;
	let writeMemory: Mock<MemoryWriter>;

	beforeEach(() => {
		keyboardsByBlock = new WeakMap();
		onCallbacks = new Map();
		memoryStore = new Map();
		writeMemory = vi.fn<MemoryWriter>(({ byteAddress }, value) => {
			memoryStore.set(byteAddress / 4, value);
		});

		mockState = createMockState({
			viewport: { vGrid: 10, hGrid: 20, x: 0, y: 0 },
			callbacks: {
				getWordFromMemory: vi.fn((allocationUnitAddress: number) => memoryStore.get(allocationUnitAddress) ?? 0),
			},
		});

		mockEvents = {
			on: vi.fn((event: string, callback: (...args: unknown[]) => void) => {
				onCallbacks.set(event, callback);
			}),
			off: vi.fn(),
		} as unknown as EventDispatcher;
	});

	function createCodeBlockWithPiano() {
		const codeBlock = createMockCodeBlock({
			x: 100,
			y: 50,
			code: ['module test-block', 'int[] notes 10', 'int noteCount 0', '; @piano &notes &noteCount 48', 'moduleEnd'],
		});
		keyboardsByBlock.set(codeBlock, [
			{
				pressedKeysListModuleId: 'test-block',
				pressedKeyCountModuleId: 'test-block',
				x: 20,
				y: 40,
				width: 240,
				height: 100,
				keyWidth: 10,
				keyY: 20,
				keyHeight: 80,
				blackKeyHeight: 40,
				blackKeySideY: 60,
				blackKeySideHeight: 40,
				blackKeyGapXOffset: 3.75,
				blackKeyGapY: 60,
				blackKeyGapWidth: 2.5,
				blackKeyGapHeight: 40,
				keys: Array.from({ length: 24 }, (_, offset) => ({
					offset,
					x: offset * 10,
					glyphs: textToGlyphIds('C'),
					kind: 'white',
					pressedOverlayRows: [],
				})),
				pressedKeysListMemory: {
					id: 'notes',
					source: createMockMemoryDeclarationSource('int[]', 1, 'notes', 10),
					allocationUnitAddress: 5,
					allocationUnitCount: 10,
					numberOfElements: 10,
					isInteger: true,
				},
				pressedKeyCountMemory: {
					id: 'noteCount',
					source: createMockMemoryDeclarationSource('int', 2, 'noteCount'),
					allocationUnitAddress: 20,
					allocationUnitCount: 1,
					numberOfElements: 1,
					isInteger: true,
				},
				startingMidiNote: 48,
			},
		] as never);

		return codeBlock;
	}

	function clickKey(codeBlock: ReturnType<typeof createCodeBlockWithPiano>, keyOffset: number) {
		onCallbacks.get('codeBlockPointerDown')?.({
			x: 100 + 20 + keyOffset * 10 + 1,
			y: 50 + 40 + 1,
			codeBlock,
		});
	}

	it('registers event listeners on initialization', () => {
		const cleanup = registerPianoInteraction(mockState, mockEvents, keyboardsByBlock, writeMemory);

		expect(mockEvents.on).toHaveBeenCalledWith('codeBlockPointerDown', expect.any(Function), {
			capture: true,
			layer: INPUT_LAYERS.codeBlock,
		});

		cleanup();
	});

	it('unregisters event listeners on cleanup', () => {
		const cleanup = registerPianoInteraction(mockState, mockEvents, keyboardsByBlock, writeMemory);
		cleanup();

		expect(mockEvents.off).toHaveBeenCalledWith('codeBlockPointerDown', expect.any(Function));
	});

	it('adds a clicked note directly to runtime memory without editing code', () => {
		const codeBlock = createCodeBlockWithPiano();
		const originalCode = [...codeBlock.code];
		const cleanup = registerPianoInteraction(mockState, mockEvents, keyboardsByBlock, writeMemory);

		clickKey(codeBlock, 2);

		expect(memoryStore.get(5)).toBe(50);
		expect(writeMemory).toHaveBeenCalledWith({ byteAddress: 20, valueType: 'int32' }, 50);
		expect(memoryStore.get(20)).toBe(1);
		expect(writeMemory).toHaveBeenLastCalledWith({ byteAddress: 80, valueType: 'int32' }, 1);
		expect(codeBlock.code).toEqual(originalCode);

		cleanup();
	});

	it('removes a clicked note and compacts the remaining runtime notes', () => {
		const codeBlock = createCodeBlockWithPiano();
		memoryStore.set(20, 3);
		memoryStore.set(5, 48);
		memoryStore.set(6, 50);
		memoryStore.set(7, 52);
		const cleanup = registerPianoInteraction(mockState, mockEvents, keyboardsByBlock, writeMemory);

		clickKey(codeBlock, 2);

		expect(memoryStore.get(5)).toBe(48);
		expect(memoryStore.get(6)).toBe(52);
		expect(memoryStore.get(20)).toBe(2);

		cleanup();
	});

	it('reads current runtime memory on each click', () => {
		const codeBlock = createCodeBlockWithPiano();
		const cleanup = registerPianoInteraction(mockState, mockEvents, keyboardsByBlock, writeMemory);

		clickKey(codeBlock, 2);
		clickKey(codeBlock, 4);
		expect(memoryStore.get(5)).toBe(50);
		expect(memoryStore.get(6)).toBe(52);
		expect(memoryStore.get(20)).toBe(2);

		clickKey(codeBlock, 2);
		clickKey(codeBlock, 4);
		expect(memoryStore.get(20)).toBe(0);
		cleanup();
	});

	it('preserves notes written by the runtime outside the visible keyboard range', () => {
		const codeBlock = createCodeBlockWithPiano();
		memoryStore.set(20, 2);
		memoryStore.set(5, 36);
		memoryStore.set(6, 84);
		const cleanup = registerPianoInteraction(mockState, mockEvents, keyboardsByBlock, writeMemory);

		clickKey(codeBlock, 2);

		expect(memoryStore.get(5)).toBe(36);
		expect(memoryStore.get(6)).toBe(84);
		expect(memoryStore.get(7)).toBe(50);
		expect(memoryStore.get(20)).toBe(3);
		cleanup();
	});

	it('does not add notes when the runtime array is full', () => {
		const codeBlock = createCodeBlockWithPiano();
		keyboardsByBlock.get(codeBlock)![0].pressedKeysListMemory.numberOfElements = 1;
		memoryStore.set(20, 1);
		memoryStore.set(5, 36);
		const cleanup = registerPianoInteraction(mockState, mockEvents, keyboardsByBlock, writeMemory);

		clickKey(codeBlock, 2);

		expect(writeMemory).not.toHaveBeenCalled();
		cleanup();
	});

	it('allows removing a note when the runtime array is full', () => {
		const codeBlock = createCodeBlockWithPiano();
		keyboardsByBlock.get(codeBlock)![0].pressedKeysListMemory.numberOfElements = 1;
		memoryStore.set(20, 1);
		memoryStore.set(5, 50);
		const cleanup = registerPianoInteraction(mockState, mockEvents, keyboardsByBlock, writeMemory);

		clickKey(codeBlock, 2);

		expect(memoryStore.get(20)).toBe(0);
		cleanup();
	});

	it('ignores clicks without a memory reader', () => {
		const codeBlock = createCodeBlockWithPiano();
		mockState.callbacks.getWordFromMemory = undefined;
		const cleanup = registerPianoInteraction(mockState, mockEvents, keyboardsByBlock, writeMemory);

		clickKey(codeBlock, 2);

		expect(memoryStore.size).toBe(0);

		cleanup();
	});
});
