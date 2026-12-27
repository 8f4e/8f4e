import { compileCurrentProject } from '@8f4e/editor-plugin-testing/compile';
import { type CompiledBlockTest, setupCompiledBlockTest } from '@8f4e/editor-plugin-testing/program';
import { claimGapFocus, dispatchFocusedGapKeyDown } from '@8f4e/editor-state';
import type { MemoryWriter } from '@8f4e/editor-state-types';
import { expect, it, vi } from 'vitest';
import { createHexEditorPlugin } from './index';

const source = [
	'module player',
	'int16[] buffer 3 16961 17475 17989',
	'int neighbor 90',
	'; @hex &buffer 4 4',
	'moduleEnd',
];

async function setup(code = source, blockName = 'player') {
	const writeMemory = vi.fn<MemoryWriter>();
	const test = await setupCompiledBlockTest(code, {
		blockName,
		plugin: ({ memoryViews }) => {
			writeMemory.mockImplementation(({ byteAddress }, value) => {
				memoryViews.uint8[byteAddress] = value;
			});
			return createHexEditorPlugin({ writeMemory });
		},
	});
	return { ...test, writeMemory };
}

function press({ store, events }: CompiledBlockTest, ...keys: string[]) {
	for (const key of keys)
		dispatchFocusedGapKeyDown(store, events, { key, ctrlKey: false, altKey: false, shiftKey: false, metaKey: false });
}

it('renders and edits the live bytes of a declared buffer up to its logical end', async () => {
	const test = await setup();
	const { block, store, state, draw, memoryViews, writeMemory } = test;
	const { buffer, neighbor } = test.compiled.memoryPlan.modules.player.memory;
	const bytes = memoryViews.uint8;
	const padding = buffer.endByteAddress;
	bytes[padding] = 0xff;

	expect(block.gaps.map(gap => gap.heightInRows)).toEqual([4]);
	claimGapFocus(store, block, block.gaps[0].focusTarget!);
	const render = () => {
		test.render();
		return draw.drawGlyphs.mock.calls.map(([, , glyphs]) => String.fromCharCode(...glyphs));
	};
	expect(render()).toEqual(['0000', '41', '42', '43', '44', '0004', '45', '46']);
	bytes[buffer.byteAddress + 1] = 0x7a;
	expect(render()).toEqual(['0000', '41', '7A', '43', '44', '0004', '45', '46']);
	expect(draw.drawSprite.mock.calls.map(([, , character]) => character)).toContain(0x7a);

	const revision = state.projectChange.revision;
	press(test, 'PageDown');
	store.set('editorMode', 'view');
	press(test, '1', '2');
	expect(writeMemory).not.toHaveBeenCalled();
	store.set('editorMode', 'edit');
	press(test, 'A', 'B', 'ArrowRight', '3', '4');
	expect(writeMemory.mock.calls).toEqual([
		[{ byteAddress: buffer.endByteAddress - 1, valueType: 'uint8' }, 0xab],
		[{ byteAddress: buffer.endByteAddress - 1, valueType: 'uint8' }, 0x34],
	]);
	expect([...bytes.slice(buffer.byteAddress, buffer.endByteAddress)]).toEqual([0x41, 0x7a, 0x43, 0x44, 0x45, 0x34]);
	expect(bytes[padding]).toBe(0xff);
	expect(bytes[neighbor.byteAddress]).toBe(90);
	expect(block.code).toEqual(source);
	expect(state.projectChange.revision).toBe(revision);
});

it('shares live bytes between a group alias and a qualified note reference', async () => {
	const test = await setup(
		[
			'8f4e/v1',
			'note preview',
			'; @hex &samples',
			'; @hex &audio:samples',
			'noteEnd',
			'entry main',
			'group audio',
			'expose samples &player:buffer',
			'; @hex &samples',
			'note details',
			'; @hex &samples',
			'; @hex &player:buffer',
			'noteEnd',
			'entry main',
			'module player',
			'int8[] buffer 2 65 66',
			'moduleEnd',
			'entryEnd',
			'groupEnd',
			'entryEnd',
		],
		'audio'
	);
	const { store, block, state, renderRegistry, draw, memoryViews } = test;
	const { byteAddress } = test.compiled.memoryPlan.modules['audio/player'].memory.buffer;
	claimGapFocus(store, block, block.gaps[0].focusTarget!);
	press(test, '4', '3');
	expect(memoryViews.uint8[byteAddress]).toBe(0x43);

	const preview = state.project.activeLevel.blocks.find(block => block.name === 'preview')!;
	const details = block.childLevel!.blocks.find(block => block.name === 'details')!;
	expect(state.codeErrors['hex-editor']).toEqual([
		{
			codeBlockId: preview.creationIndex,
			projectPath: preview.projectPath,
			lineNumber: 1,
			message: "@hex: unknown memory address '&samples'.",
		},
		{
			codeBlockId: details.creationIndex,
			projectPath: details.projectPath,
			lineNumber: 1,
			message: "@hex: unknown memory address '&samples'.",
		},
	]);
	expect(preview.gaps).toHaveLength(1);
	renderRegistry.drawCodeBlock({ draw, state, codeBlock: preview, memoryViews });
	expect(draw.drawGlyphs.mock.calls.map(([, , glyphs]) => String.fromCharCode(...glyphs))).toEqual([
		'0000',
		'43',
		'42',
	]);
});

it('pauses access during recompilation and rebinds the focused widget to the accepted address', async () => {
	const test = await setup();
	const { block, store, state, draw, writeMemory, publishCompileResult } = test;
	const originalAddress = test.compiled.memoryPlan.modules.player.memory.buffer.byteAddress;
	const focusTarget = block.gaps[0].focusTarget!;
	claimGapFocus(store, block, focusTarget);
	press(test, 'F');
	test.update([...source.slice(0, -1), 'push 1', 'drop', 'moduleEnd']);
	press(test, 'F');
	expect(writeMemory).not.toHaveBeenCalled();
	test.render();
	expect(draw.drawGlyphs).not.toHaveBeenCalled();

	const { compiled, inputRevision } = await compileCurrentProject(state, { startingMemoryAllocationUnitAddress: 16 });
	const { byteAddress } = compiled.memoryPlan.modules.player.memory.buffer;
	expect(byteAddress).not.toBe(originalAddress);
	publishCompileResult(compiled, inputRevision, { memoryGeneration: 2 });
	expect(block.focus).toMatchObject({ kind: 'gap', focusTarget });
	press(test, '1', '2');
	expect(writeMemory).toHaveBeenCalledExactlyOnceWith({ byteAddress, valueType: 'uint8' }, 0x12);

	test.update(source.map(line => line.replace('&buffer', '&missing')));
	const replacement = await compileCurrentProject(state);
	publishCompileResult(replacement.compiled, replacement.inputRevision);
	expect(block.gaps).toEqual([]);
	expect(state.codeErrors['hex-editor']).toEqual([
		{
			codeBlockId: block.creationIndex,
			projectPath: block.projectPath,
			lineNumber: 3,
			message: "@hex: unknown memory address '&missing'.",
		},
	]);
});
