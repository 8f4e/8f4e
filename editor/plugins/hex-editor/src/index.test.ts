import { PALETTE_INDICES } from '@8f4e/editor-palette';
import { createPluginTestHarness } from '@8f4e/editor-plugin-testing';
import { createDrawContextMock, createTestMemoryViews } from '@8f4e/editor-plugin-testing/drawing';
import * as editorState from '@8f4e/editor-state';
import { claimGapFocus, dispatchFocusedGapKeyDown, serializeToProject } from '@8f4e/editor-state';
import type { EditorConfigProvider } from '@8f4e/editor-state-types';
import { textToGlyphIds } from '@8f4e/web-ui';
import { expect, it, onTestFinished, vi } from 'vitest';
import { createHexEditorPlugin } from './index';

const encodeBytes = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes));
const decodeBytes = (value: string) => Uint8Array.from(atob(value), character => character.charCodeAt(0));

const sample = Uint8Array.from({ length: 64 }, (_, index) => index + 32);
const original = encodeBytes(sample);
const glyphText = (glyphs: readonly number[]) => String.fromCharCode(...glyphs);

it.each([
	[true, false],
	[false, false],
	[true, true],
	[false, true],
])('uses a non-@config provider without knowing its syntax (writable: %s, binary: %s)', (writable, binary) => {
	const harness = createPluginTestHarness({}, { configDirective: false });
	onTestFinished(harness.dispose);
	const { store, state, events, renderRegistry } = harness;
	store.registerConfigSchemas({ data: { root: 'data', schema: { type: 'binary' } } });
	let value: string | Uint8Array = binary ? Uint8Array.of(1, 2, 3, 4) : 'AQIDBA==';
	const initial = value;
	const write = vi.fn<NonNullable<EditorConfigProvider['write']>>((_block, _source, updated) => {
		value = updated as string | Uint8Array;
		provider.refresh();
		return true;
	});
	const provider = store.registerConfigProvider('test-provider', {
		diagnosticLabel: '@test',
		collect: ({ directives }) => ({
			entries: directives
				.filter(d => d.name === 'test')
				.map(d => ({ path: 'data', value, sourceLineIndex: d.sourceLineIndex })),
		}),
		...(writable ? { write } : {}),
	});
	const {
		insertedBlocks: [block],
	} = store.projectTransactions.apply({
		inserts: [
			{ targetLevel: state.project.rootLevel, source: { code: ['note data', '; @test', '; @hex data', 'noteEnd'] } },
		],
	});
	harness.install(createHexEditorPlugin());
	store.set('editorMode', 'edit');
	claimGapFocus(store, block, block.gaps[0].focusTarget!);
	const sourceCode = [...block.code];
	for (const key of ['F', 'F'])
		dispatchFocusedGapKeyDown(store, events, { key, ctrlKey: false, altKey: false, metaKey: false, shiftKey: false });
	const draw = createDrawContextMock();
	renderRegistry.drawCodeBlock({ draw, state, codeBlock: block, memoryViews: createTestMemoryViews() });
	expect(draw.drawGlyphs.mock.calls.some(([, , glyphs]) => glyphText(glyphs) === (writable ? 'FF' : '01'))).toBe(true);
	expect(write).toHaveBeenCalledTimes(writable ? 1 : 0);
	if (writable) expect(value).toEqual(Uint8Array.of(255, 2, 3, 4));
	expect((typeof value === 'string' ? decodeBytes(value) : value)?.[0]).toBe(writable ? 255 : 1);
	if (binary) {
		expect(initial).toEqual(Uint8Array.of(1, 2, 3, 4));
		if (writable) expect(value).not.toBe(initial);
		else expect(value).toBe(initial);
	}
	expect(block.code).toEqual(sourceCode);
});

function setup(encoded = original) {
	const harness = createPluginTestHarness();
	const { store, state, events, renderRegistry } = harness;
	onTestFinished(harness.dispose);
	store.registerConfigSchemas({
		testData: {
			root: 'testData',
			scope: 'group',
			schema: { type: 'object', additionalProperties: { type: 'binary' } },
		},
	});
	const { insertedBlocks } = store.projectTransactions.apply({
		inserts: [
			{
				targetLevel: state.project.rootLevel,
				source: {
					code: ['note data', '; @config testData.kick ' + encoded, '; @config testData.other AQIDBA==', 'noteEnd'],
				},
			},
			{
				targetLevel: state.project.rootLevel,
				source: { code: ['note assets', '; @hex testData.kick', '; @hex testData.other', 'noteEnd'] },
			},
			{
				targetLevel: state.project.rootLevel,
				source: { code: ['note mirror', '; @hex testData.kick', 'noteEnd'] },
			},
		],
	});
	const [sourceBlock, block, mirror] = insertedBlocks;
	store.projectTransactions.setDirectiveArguments([
		{
			codeBlock: sourceBlock,
			directive: sourceBlock.parsedDirectives[0],
			argumentIndex: 1,
			value: encoded,
		},
	]);
	const label = sourceBlock.parsedDirectives[0].longArgumentReferences?.[1] ?? encoded;
	store.set('editorMode', 'edit');
	const uninstall = harness.install(createHexEditorPlugin());
	const draw = createDrawContextMock();
	const render = (codeBlock = block) => {
		draw.clear();
		renderRegistry.drawCodeBlock({ draw, state, codeBlock, memoryViews: createTestMemoryViews() });
		return draw.drawGlyphs.mock.calls.filter(([x]) => x === 0).map(([, , glyphs]) => glyphText(glyphs));
	};
	const hasGlyphText = (text: string) => draw.drawGlyphs.mock.calls.some(([, , glyphs]) => glyphText(glyphs) === text);
	const focus = (index = 0, target = block) => claimGapFocus(store, target, target.gaps[index].focusTarget!);
	const key = (key: string) =>
		dispatchFocusedGapKeyDown(store, events, {
			key,
			ctrlKey: false,
			altKey: false,
			metaKey: false,
			shiftKey: false,
		});
	const bytes = (index = 0) => decodeBytes(sourceBlock.parsedDirectives[index].args[1]);
	return { ...harness, block, sourceBlock, mirror, label, uninstall, draw, render, hasGlyphText, focus, key, bytes };
}

it('draws a fixed eight-row widget with four hex bytes, offsets, ASCII and a scrollbar', () => {
	const test = setup();
	expect(test.block.gaps.map(gap => gap.heightInRows)).toEqual([8, 8]);
	expect(test.render().slice(0, 8)).toEqual(['0000', '0004', '0008', '000C', '0010', '0014', '0018', '001C']);
	expect(test.hasGlyphText('20')).toBe(true);
	expect(test.draw.drawSprite.mock.calls.some(([, , glyph]) => glyph === 33)).toBe(true);
	expect(test.draw.drawSprite.mock.calls.some(([, , glyph]) => glyph === 46)).toBe(true);
	expect(test.draw.drawFill.mock.calls.length).toBeGreaterThanOrEqual(6);
	test.uninstall();
	expect(test.block.gaps).toEqual([]);
});

it('applies custom dimensions to layout, rendering and keyboard navigation', () => {
	const test = setup();
	test.store.projectTransactions.apply({
		updates: [
			{
				codeBlock: test.block,
				code: ['note assets', '; @hex testData.kick 6 4', '; @hex testData.other 64 64', 'noteEnd'],
			},
		],
	});
	expect(test.block.gaps.map(gap => gap.heightInRows)).toEqual([4, 64]);
	expect(test.render().slice(0, 2)).toEqual(['0000', '0006']);
	test.focus();
	test.key('PageDown');
	expect(test.render().slice(0, 2)).toEqual(['0018', '001E']);
	test.key('ArrowDown');
	test.key('F');
	test.key('F');
	expect(test.bytes()[30]).toBe(255);
});

it.each(['65 4', '1 65', '0 4', '1 0', '1 1', '1 3', '1.5 4', '1 4.5'])(
	'rejects invalid @hex dimensions %s',
	dimensions => {
		const test = setup();
		test.store.projectTransactions.apply({
			updates: [{ codeBlock: test.block, code: ['note assets', `; @hex testData.kick ${dimensions}`, 'noteEnd'] }],
		});
		expect(test.block.gaps).toEqual([]);
	}
);

it('scans diagnostics once when config and a widget directive change in one edit', () => {
	const test = setup('AQIDBA==');
	const walk = vi.spyOn(editorState, 'walkProjectBlocks');
	onTestFinished(() => walk.mockRestore());
	test.store.projectTransactions.apply({
		updates: [
			{
				codeBlock: test.sourceBlock,
				code: test.sourceBlock.code.map(line => line.replace('testData.kick AQIDBA==', 'testData.kick BwgJCg==')),
			},
			{
				codeBlock: test.block,
				code: test.block.code.map(line => line.replace('@hex testData.other', '@hex testData.missing')),
			},
		],
	});
	expect(test.block.gaps).toHaveLength(1);
	expect(test.state.codeErrors['hex-editor']).toEqual([
		expect.objectContaining({
			codeBlockId: test.block.creationIndex,
			projectPath: test.block.projectPath,
			message: "@hex: unknown config path 'testData.missing'.",
		}),
	]);
	test.render(test.mirror);
	expect(test.hasGlyphText('07')).toBe(true);
	expect(walk).toHaveBeenCalledOnce();
});

it('leaves unresolved argument diagnostics to core without displaying a widget', () => {
	const test = setup('AQIDBA==');
	test.store.projectTransactions.apply({
		updates: [
			{
				codeBlock: test.block,
				code: test.block.code.map(line => line.replace('@hex testData.other', '@hex [long:91]')),
			},
		],
	});
	expect(test.block.gaps).toHaveLength(1);
	expect(test.state.codeErrors['hex-editor'] ?? []).toEqual([]);
	expect(test.state.codeErrors['runtime-directives'].map(error => error.message)).toEqual([
		'Unknown directive argument [long:91]',
	]);
});

it('reuses prepared glyphs between frames and refreshes them on input', () => {
	const test = setup();
	test.focus();
	test.render();
	const offset = test.draw.drawGlyphs.mock.calls[0][2];
	test.render();
	expect(test.draw.drawGlyphs.mock.calls[0][2]).toBe(offset);
	test.key('F');
	test.render();
	expect(test.hasGlyphText('F0')).toBe(true);
	test.focus(0, test.mirror);
	test.render();
	expect(test.hasGlyphText('F0')).toBe(false);
	expect(test.hasGlyphText('20')).toBe(true);
	test.focus();
	test.key('PageDown');
	expect(test.render()[0]).toBe('0020');
	expect(test.draw.drawGlyphs.mock.calls[0][2]).not.toBe(offset);
});

it.each(['', ' 4'])('draws the scrollbar at the edge of a wider block (@hex path%s)', width => {
	const test = setup();
	const { block, state, events, draw } = test;
	const { vGrid, hGrid, x, y } = state.viewport;
	test.store.projectTransactions.apply({
		updates: [
			{
				codeBlock: block,
				code: [
					'note assets',
					`; @hex testData.kick${width}`,
					'; a wide block with extra space after the ASCII column',
					'noteEnd',
				],
			},
		],
	});
	const viewerWidth = block.width - (block.lineNumberColumnWidth + 2) * vGrid;
	const barX = viewerWidth - 2 * vGrid;
	expect(viewerWidth).toBeGreaterThan(26 * vGrid);
	test.render();
	expect(draw.drawGlyphs).toHaveBeenCalledWith(6 * vGrid, 0, [50, 48], PALETTE_INDICES.inkBase);
	expect(draw.drawSprite).toHaveBeenCalledWith(20 * vGrid, 0, 33, PALETTE_INDICES.inkBase);
	expect(draw.drawFill).toHaveBeenCalledWith(0, 0, PALETTE_INDICES.surfaceRaised1, viewerWidth, 8 * hGrid);
	expect(draw.drawFill).toHaveBeenCalledWith(barX, hGrid, PALETTE_INDICES.surfaceRaised3, 2 * vGrid, 6 * hGrid);
	expect(draw.drawFill).toHaveBeenCalledWith(barX, hGrid, PALETTE_INDICES.mutedSoft, 2 * vGrid, 3 * hGrid);
	test.focus();
	test.render();
	expect(draw.drawFill).toHaveBeenCalledWith(barX, hGrid, PALETTE_INDICES.selectionSurface, 2 * vGrid, 3 * hGrid);

	const clickOutside = {
		codeBlock: block,
		buttons: 1,
		x: block.x - x + (block.lineNumberColumnWidth + 2) * vGrid + viewerWidth,
		y: block.y - y + block.gaps[0].startGridRow * hGrid,
		stopPropagation: false,
	};
	events.dispatch('codeBlockPointerDown', clickOutside);
	expect(clickOutside.stopPropagation).toBe(false);
});

it('commits complete bytes to the bucket without changing source or compiler input, then advances the selection', () => {
	const test = setup();
	const source = [...test.sourceBlock.code];
	const revision = test.state.compilerInputRevision;
	const projectRevision = test.state.projectChange.revision;
	test.focus();
	test.key('ArrowRight');
	test.key('a');
	expect(test.state.projectChange.revision).toBe(projectRevision);
	test.key('F');
	test.key('1');
	test.key('2');
	expect(test.bytes()?.slice(0, 4)).toEqual(Uint8Array.of(32, 0xaf, 0x12, 35));
	expect(test.sourceBlock.code).toEqual(source);
	expect(test.state.compilerInputRevision).toBe(revision);
	expect(test.state.projectChange.kind).toBe('longArgument');
	expect(test.state.projectChange.revision).toBe(projectRevision + 2);
	expect(test.state.project.longDirectiveArguments.get(test.label)).toBe(encodeBytes(test.bytes()!));
	expect(serializeToProject(test.state).notes.find(note => note.code[0] === 'note data')!.code[1]).toBe(
		'; @config testData.kick ' + encodeBytes(test.bytes()!)
	);
	test.key('Escape');
	expect(test.block.focus.kind).toBe('source');
});

it('keeps short edited config values inline as ordinary source edits', () => {
	const test = setup('AQIDBA==');
	const revision = test.state.projectChange.revision;
	const compilerRevision = test.state.compilerInputRevision;
	test.focus(1);
	test.key('F');
	test.key('F');
	expect(test.sourceBlock.code[1]).toBe('; @config testData.kick AQIDBA==');
	expect(test.sourceBlock.code[2]).toBe('; @config testData.other /wIDBA==');
	expect(test.block.code[2]).toBe('; @hex testData.other');
	expect(test.bytes(1)).toEqual(Uint8Array.of(255, 2, 3, 4));
	expect(test.state.projectChange).toEqual({ revision: revision + 1, kind: 'edit', history: 'debounced' });
	test.key('a');
	test.key('a');
	expect(test.sourceBlock.code[2]).toBe('; @config testData.other /6oDBA==');
	expect(test.bytes(1)).toEqual(Uint8Array.of(255, 170, 3, 4));
	expect(test.state.projectChange).toEqual({ revision: revision + 2, kind: 'edit', history: 'debounced' });
	expect(test.state.project.longDirectiveArguments.size).toBe(0);
	expect(test.state.compilerInputRevision).toBe(compilerRevision + 2);
});

it('keeps multiple editors of a config value synchronized with independent navigation', () => {
	const test = setup();
	test.focus();
	test.key('A');
	test.key('B');
	test.render(test.mirror);
	expect(test.hasGlyphText('AB')).toBe(true);
	test.focus(0, test.mirror);
	test.key('PageDown');
	expect(test.render(test.mirror)[0]).toBe('0020');
	expect(test.render()[0]).toBe('0000');
	test.key('C');
	test.key('D');
	expect(test.bytes()?.[32]).toBe(0xcd);
	test.focus();
	test.key('PageDown');
	test.render();
	expect(test.hasGlyphText('CD')).toBe(true);
});

it('refreshes a widget when its config is registered later or the winning source changes', () => {
	const harness = createPluginTestHarness();
	onTestFinished(harness.dispose);
	const { store, state, events } = harness;
	const { insertedBlocks } = store.projectTransactions.apply({
		inserts: [
			{
				targetLevel: state.project.rootLevel,
				source: { code: ['note first', '; @pos 0 0', '; @config data.value AQIDBA==', 'noteEnd'] },
			},
			{
				targetLevel: state.project.rootLevel,
				source: { code: ['note second', '; @pos 10 0', '; @config data.value AQIDBA==', 'noteEnd'] },
			},
			{ targetLevel: state.project.rootLevel, source: { code: ['note viewer', '; @hex data.value', 'noteEnd'] } },
		],
	});
	const [first, second, viewer] = insertedBlocks;
	harness.install(createHexEditorPlugin());
	expect(viewer.gaps).toEqual([]);
	store.registerConfigSchemas({
		data: { root: 'data', schema: { type: 'object', additionalProperties: { type: 'binary' } } },
	});
	expect(viewer.gaps).toHaveLength(1);
	store.set('editorMode', 'edit');
	store.projectTransactions.apply({
		updates: [{ codeBlock: first, code: ['note first', '; @pos 20 0', '; @config data.value AQIDBA==', 'noteEnd'] }],
	});
	claimGapFocus(store, viewer, viewer.gaps[0].focusTarget!);
	for (const key of ['F', 'F'])
		dispatchFocusedGapKeyDown(store, events, { key, ctrlKey: false, altKey: false, metaKey: false, shiftKey: false });
	expect(decodeBytes(first.parsedDirectives.find(directive => directive.name === 'config')!.args[1])?.[0]).toBe(255);
	expect(second.code).toContain('; @config data.value AQIDBA==');
});

it('scrolls to the selected byte, supports pages and cancels partial input on navigation', () => {
	const test = setup();
	test.focus();
	test.key('PageDown');
	expect(test.render()[0]).toBe('0020');
	test.key('f');
	test.key('ArrowRight');
	test.key('1');
	test.key('2');
	expect(test.bytes()?.[32]).toBe(sample[32]);
	expect(test.bytes()?.[33]).toBe(0x12);
	test.key('PageUp');
	expect(test.render()[0]).toBe('0000');
	test.store.set('editorMode', 'view');
	test.key('f');
	test.key('f');
	expect(test.bytes()?.[1]).toBe(sample[1]);
});

it('discards the first hex digit when focus leaves the widget', () => {
	const test = setup();
	test.focus();
	test.key('F');
	test.focus(0, test.mirror);
	test.focus();
	test.key('1');
	expect(test.bytes()?.[0]).toBe(sample[0]);
	test.key('2');
	expect(test.bytes()?.[0]).toBe(0x12);
});

it('reports missing and invalid config values and clears diagnostics when corrected', () => {
	const test = setup();
	const { sourceBlock, block } = test;
	const originalCode = [...block.code];
	test.store.projectTransactions.setDirectiveArguments([
		{
			codeBlock: sourceBlock,
			directive: sourceBlock.parsedDirectives[1],
			argumentIndex: 1,
			value: 'not-base64!',
		},
	]);
	test.store.projectTransactions.apply({
		updates: [{ codeBlock: block, code: [...originalCode.slice(0, -1), '; @hex testData.missing', 'noteEnd'] }],
	});
	expect(test.state.codeErrors['runtime-directives'].map(error => error.message)).toContain(
		'@config testData.other: invalid base64 value'
	);
	expect(test.state.codeErrors['hex-editor']).toEqual([
		{
			codeBlockId: block.creationIndex,
			projectPath: block.projectPath,
			lineNumber: 2,
			message: "@hex: unknown config path 'testData.other'.",
		},
		{
			codeBlockId: block.creationIndex,
			projectPath: block.projectPath,
			lineNumber: 3,
			message: "@hex: unknown config path 'testData.missing'.",
		},
	]);
	test.store.projectTransactions.setDirectiveArguments([
		{
			codeBlock: sourceBlock,
			directive: sourceBlock.parsedDirectives[1],
			argumentIndex: 1,
			value: 'AQIDBA==',
		},
	]);
	test.store.projectTransactions.apply({ updates: [{ codeBlock: block, code: originalCode }] });
	expect(test.state.codeErrors['hex-editor']).toEqual([]);
	test.uninstall();
	expect(test.state.codeErrors['hex-editor']).toBeUndefined();
});

it('requires a binary config value rather than interpreting ordinary strings', () => {
	const harness = createPluginTestHarness();
	onTestFinished(harness.dispose);
	const { store, state } = harness;
	store.registerConfigSchemas({ text: { root: 'text', schema: { type: 'string' } } });
	const {
		insertedBlocks: [block],
	} = store.projectTransactions.apply({
		inserts: [
			{
				targetLevel: state.project.rootLevel,
				source: { code: ['note text', '; @config text AQID', '; @hex text', 'noteEnd'] },
			},
		],
	});
	harness.install(createHexEditorPlugin());
	expect(block.gaps).toEqual([]);
	expect(state.codeErrors['hex-editor']).toEqual([
		{
			codeBlockId: block.creationIndex,
			projectPath: block.projectPath,
			lineNumber: 2,
			message: "@hex: config 'text' must be binary data.",
		},
	]);
});

it('preserves the first row when grabbing a rounded scrollbar thumb', () => {
	const test = setup(encodeBytes(new Uint8Array(1024)));
	const { block, state, events, draw } = test;
	test.store.projectTransactions.apply({
		updates: [{ codeBlock: block, code: ['note assets', '; @hex testData.kick 1 4', 'noteEnd'] }],
	});
	test.focus();
	test.key('PageDown');
	expect(test.render()[0]).toBe('0004');
	const { vGrid, hGrid, x, y } = state.viewport;
	const [barX] = draw.drawFill.mock.calls.find(([, , color]) => color === PALETTE_INDICES.surfaceRaised3)!;
	const [, thumbY] = draw.drawFill.mock.calls.find(
		([localX, , color]) => localX === barX && color === PALETTE_INDICES.selectionSurface
	)!;
	const pointerX = block.x - x + (block.lineNumberColumnWidth + 2) * vGrid + barX + 1;
	const pointerY = block.y - y + block.gaps[0].startGridRow * hGrid + thumbY + 1;
	events.dispatch('codeBlockPointerDown', { codeBlock: block, x: pointerX, y: pointerY, buttons: 1 });
	expect(test.render()[0]).toBe('0004');

	events.dispatch('codeBlockPointerMove', { x: pointerX + 1, y: pointerY, stopPropagation: false });
	expect(test.render()[0]).toBe('0004');

	events.dispatch('codeBlockPointerMove', {
		x: pointerX + 1,
		y: pointerY + Math.floor(hGrid / 2),
		stopPropagation: false,
	});
	const firstOffset = Number.parseInt(test.render()[0], 16);
	expect(firstOffset).toBeGreaterThan(4);
	expect(firstOffset).toBeLessThan(1020);
});

it('scrolls one row per arrow press and stops at both ends', () => {
	const test = setup(encodeBytes(sample.slice(0, 40)));
	const { block, state, events, draw } = test;
	const { vGrid, hGrid, x, y } = state.viewport;
	const pointerX = block.x - x + block.width - vGrid;
	const startY = block.y - y + block.gaps[0].startGridRow * hGrid;
	const arrowX = block.width - (block.lineNumberColumnWidth + 4) * vGrid + Math.floor(vGrid / 2);
	const [up] = textToGlyphIds('▲');
	const [down] = textToGlyphIds('▼');
	const upY = startY + 1;
	const downY = startY + 7 * hGrid + 1;
	const press = (pointerY: number) => {
		const event = { codeBlock: block, x: pointerX, y: pointerY, buttons: 1, stopPropagation: false };
		events.dispatch('codeBlockPointerDown', event);
		expect(event.stopPropagation).toBe(true);
	};
	const click = (pointerY: number) => {
		press(pointerY);
		events.dispatch('codeBlockPointerUp');
	};

	events.dispatch('codeBlockPointerDown', { codeBlock: block, x: pointerX, y: downY, buttons: 2 });
	expect(test.render()[0]).toBe('0000');
	click(upY);
	expect(test.render()[0]).toBe('0000');
	expect(draw.drawSprite).toHaveBeenCalledWith(arrowX, 0, up, PALETTE_INDICES.mutedSoft);
	expect(draw.drawSprite).toHaveBeenCalledWith(arrowX, 7 * hGrid, down, PALETTE_INDICES.inkBase);

	press(downY);
	events.dispatch('codeBlockPointerMove', { x: pointerX, y: upY, stopPropagation: false });
	events.dispatch('codeBlockPointerUp');
	expect(test.render()[0]).toBe('0004');
	click(downY);
	expect(test.render()[0]).toBe('0008');
	expect(draw.drawSprite).toHaveBeenCalledWith(arrowX, 0, up, PALETTE_INDICES.inkBase);
	expect(draw.drawSprite).toHaveBeenCalledWith(arrowX, 7 * hGrid, down, PALETTE_INDICES.mutedSoft);
	click(downY);
	expect(test.render()[0]).toBe('0008');
	click(upY);
	expect(test.render()[0]).toBe('0004');
});

it('uses pointer clicks to focus and select cells and to scroll through the data', () => {
	const test = setup();
	const { block, state, events } = test;
	const { vGrid, hGrid, x, y } = state.viewport;
	const startX = block.x - x + (block.lineNumberColumnWidth + 2) * vGrid;
	const rightEdge = block.x - x + block.width;
	const startY = block.y - y + block.gaps[0].startGridRow * hGrid;
	const click = (pointerX: number, row: number) =>
		events.dispatch('codeBlockPointerDown', {
			codeBlock: block,
			buttons: 1,
			x: pointerX,
			y: startY + row * hGrid + 1,
		});
	click(startX + 9 * vGrid + 1, 1);
	test.key('A');
	test.key('B');
	expect(test.bytes()?.[5]).toBe(0xab);
	click(rightEdge - 2 * vGrid + 1, 6);
	expect(test.render()[0]).toBe('0020');
	click(rightEdge - vGrid + 1, 6);
	expect(test.render()[0]).toBe('0020');
});
