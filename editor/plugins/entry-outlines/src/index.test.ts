import type { EditorPluginContext } from '@8f4e/editor-core';
import { PALETTE_INDICES } from '@8f4e/editor-palette';
import { createMockCodeBlock, createMockState } from '@8f4e/editor-state-testing';
import createStateManager from '@8f4e/state-manager';
import { createEditorRenderRegistry, type DrawContext, type MemoryViews, textToGlyphIds } from '@8f4e/web-ui';
import { expect, it, vi } from 'vitest';
import { entryOutlinesPlugin } from './index';

function setup() {
	const state = createMockState({
		project: { entryBounds: [{ entryName: 'audio', x: 16, y: 64, width: 224, height: 192 }] },
	});
	const renderRegistry = createEditorRenderRegistry();
	const store = createStateManager(state);
	const dispose = entryOutlinesPlugin.setup({ renderRegistry, store } as unknown as EditorPluginContext);
	const draw = { startGroup: vi.fn(), endGroup: vi.fn(), drawFill: vi.fn(), drawGlyphs: vi.fn() };
	const render = (viewport = state.viewport) => {
		for (const method of Object.values(draw)) method.mockClear();
		renderRegistry.drawCanvasBackground({
			draw: draw as unknown as DrawContext,
			state,
			viewport,
			frameTime: 0,
			prefersReducedMotion: false,
			blockPositions: { ordered: [], byCodeBlock: new Map() },
			memoryViews: {} as MemoryViews,
		});
	};
	return {
		state,
		store,
		draw,
		render,
		dispose: () => {
			dispose();
			store.dispose();
		},
	};
}

it('projects world bounds into the presented viewport', () => {
	const test = setup();
	test.render({ ...test.state.viewport, x: 24, y: 32 });
	expect(test.draw.startGroup).toHaveBeenCalledExactlyOnceWith(-24, -32);
	expect(test.draw.drawFill.mock.calls).toEqual([
		[16, 64, PALETTE_INDICES.strokeBase, 224, 1],
		[16, 255, PALETTE_INDICES.strokeBase, 224, 1],
		[16, 64, PALETTE_INDICES.strokeBase, 1, 192],
		[239, 64, PALETTE_INDICES.strokeBase, 1, 192],
	]);
	expect(test.draw.drawGlyphs).toHaveBeenCalledExactlyOnceWith(
		24,
		64,
		textToGlyphIds('audio'),
		PALETTE_INDICES.inkStrong
	);
	test.dispose();
});

it('reads current bounds and grid dimensions when drawing', () => {
	const test = setup();
	test.render();
	test.store.set('project.entryBounds', [{ entryName: 'changed', x: 400, y: 128, width: 100, height: 64 }]);
	test.state.viewport.vGrid = 4;
	test.render();
	expect(test.draw.drawFill).toHaveBeenCalledWith(400, 128, PALETTE_INDICES.strokeBase, 100, 1);
	expect(test.draw.drawGlyphs).toHaveBeenCalledExactlyOnceWith(
		404,
		128,
		textToGlyphIds('changed'),
		PALETTE_INDICES.inkStrong
	);
	test.dispose();
});

it('reserves space before the title when the compiler accepts a local callable binding', () => {
	const test = setup();
	const caller = createMockCodeBlock({ name: 'caller', blockType: 'module' });
	test.store.set('project.activeLevel.blocks', [caller]);
	const previousResult = test.state.compiler.result;
	const { result } = createMockState({
		compiler: {
			result: {
				compiledModules: {
					caller: {
						ast: { projectBlockId: caller.creationIndex },
						callableBindings: [{ connectionId: 'audio__void' }],
					},
				},
			},
		},
	}).compiler;
	test.store.set('compiler.result', result);
	test.render();
	expect(test.draw.drawFill).toHaveBeenCalledWith(24, 64, PALETTE_INDICES.surfaceOverlay, 24, 16);
	expect(test.draw.drawGlyphs.mock.calls).toEqual([
		[24, 64, textToGlyphIds('[>]'), PALETTE_INDICES.secondaryBase],
		[56, 64, textToGlyphIds('audio'), PALETTE_INDICES.inkStrong],
	]);

	test.store.set('compiler.result', previousResult);
	test.render();
	expect(test.draw.drawGlyphs).toHaveBeenCalledExactlyOnceWith(
		24,
		64,
		textToGlyphIds('audio'),
		PALETTE_INDICES.inkStrong
	);
	test.dispose();
});

it('highlights the selected block entry with the wire highlight color and a one-pixel border', () => {
	const test = setup();
	test.store.set('project.activeLevel.selectedBlock', createMockCodeBlock({ entry: 'audio' }));
	test.render();
	expect(test.draw.drawFill.mock.calls).toEqual([
		[16, 64, PALETTE_INDICES.strokeStrong, 224, 1],
		[16, 255, PALETTE_INDICES.strokeStrong, 224, 1],
		[16, 64, PALETTE_INDICES.strokeStrong, 1, 192],
		[239, 64, PALETTE_INDICES.strokeStrong, 1, 192],
	]);
	test.dispose();
});

it('moves the highlight with selection and clears it for blocks without an entry or no selection', () => {
	const test = setup();
	test.store.set('project.entryBounds', [
		...test.state.project.entryBounds,
		{ entryName: 'control', x: 320, y: 64, width: 128, height: 96 },
	]);
	for (const entry of ['audio', 'audio', 'control', undefined]) {
		test.store.set('project.activeLevel.selectedBlock', createMockCodeBlock({ entry }));
		test.render();
		expect(test.draw.drawFill).toHaveBeenCalledWith(
			16,
			64,
			entry === 'audio' ? PALETTE_INDICES.strokeStrong : PALETTE_INDICES.strokeBase,
			224,
			1
		);
		expect(test.draw.drawFill).toHaveBeenCalledWith(
			320,
			64,
			entry === 'control' ? PALETTE_INDICES.strokeStrong : PALETTE_INDICES.strokeBase,
			128,
			1
		);
	}
	test.store.set('project.activeLevel.selectedBlock', createMockCodeBlock({ entry: 'audio' }));
	test.render();
	test.store.set('project.activeLevel.selectedBlock', undefined);
	test.render();
	expect(test.draw.drawFill.mock.calls.every(([, , color]) => color === PALETTE_INDICES.strokeBase)).toBe(true);
	test.dispose();
});

it('draws no outlines for an empty bounds list', () => {
	const test = setup();
	test.store.set('project.entryBounds', []);
	test.render();
	expect(test.draw.drawFill).not.toHaveBeenCalled();
	expect(test.draw.drawGlyphs).not.toHaveBeenCalled();
	test.dispose();
});

it('reuses prepared glyphs between frames and prepares updated Unicode labels', () => {
	const test = setup();
	test.render();
	const glyphs = test.draw.drawGlyphs.mock.calls[0][2];
	test.render();
	expect(test.draw.drawGlyphs.mock.calls[0][2]).toBe(glyphs);
	test.store.set('project.entryBounds', [{ entryName: 'éΩ', x: 16, y: 64, width: 224, height: 192 }]);
	test.render();
	expect(test.draw.drawGlyphs.mock.calls[0][2]).toEqual([130, 234]);
	test.dispose();
});

it('reuses glyphs when entry bounds change and entries are reordered during viewport movement', () => {
	const test = setup();
	test.store.set('project.entryBounds', [
		{ entryName: 'audio', x: 16, y: 64, width: 224, height: 192 },
		{ entryName: 'control', x: 320, y: 64, width: 128, height: 96 },
	]);
	test.render();
	const [audioGlyphs, controlGlyphs] = test.draw.drawGlyphs.mock.calls.map(call => call[2]);
	for (const offset of [8, 16, 24]) {
		test.store.set('viewport.x', offset);
		test.store.set('project.entryBounds', [
			{ entryName: 'control', x: 320 + offset, y: 128, width: 256, height: 96 },
			{ entryName: 'audio', x: 16 + offset, y: 128, width: 448, height: 192 },
		]);
		test.render();
		expect(test.draw.startGroup).toHaveBeenCalledWith(-offset, -test.state.viewport.y);
		expect(test.draw.drawGlyphs.mock.calls[0][2]).toBe(controlGlyphs);
		expect(test.draw.drawGlyphs.mock.calls[1][2]).toBe(audioGlyphs);
		expect(test.draw.drawFill).toHaveBeenCalledWith(16 + offset, 128, PALETTE_INDICES.strokeBase, 448, 1);
	}
	test.dispose();
});

it('isolates installations and removes only its drawing on disposal', () => {
	const first = setup();
	const second = setup();
	first.dispose();
	first.render();
	second.render();
	expect(first.draw.drawFill).not.toHaveBeenCalled();
	expect(second.draw.drawFill).toHaveBeenCalledTimes(4);
	expect(first.state.project.entryBounds).toHaveLength(1);
	second.dispose();
});
