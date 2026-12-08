import { parseProjectSource } from '@8f4e/compiler';
import { createPluginTestHarness } from '@8f4e/editor-plugin-testing';
import { compileTestProgram } from '@8f4e/editor-plugin-testing/program';
import type { MemoryWriter } from '@8f4e/editor-state-types';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { createKeyboardMemoryPlugin } from './index';

async function setup(exposed = false, customSource?: string) {
	const { project, compiled, memoryViews } = await compileTestProgram(
		customSource ??
			(exposed
				? `8f4e/v1
entry main
group keyboard
expose code &keys:code
expose pressed &keys:pressed
entry main
module keys
int code
int pressed
moduleEnd
entryEnd
groupEnd
entryEnd`
				: `8f4e/v1
entry main
module keys
int code
int pressed
moduleEnd
entryEnd`)
	);
	const { store, state, install, publishCompileResult, dispose } = createPluginTestHarness({}, { gridSize: null });
	onTestFinished(dispose);
	const writeMemory = vi.fn<MemoryWriter>(({ byteAddress, valueType }, value) => {
		const view = memoryViews[valueType];
		view[byteAddress / view.BYTES_PER_ELEMENT] = value;
	});
	store.projectTransactions.load(project);
	publishCompileResult(compiled, state.compilerInputRevision);
	const inputTarget = new EventTarget();
	const uninstall = install(createKeyboardMemoryPlugin({ inputTarget: inputTarget as HTMLElement, writeMemory }));
	const prefix = exposed ? 'keyboard' : 'keys';
	store.set('editorConfig.keyboard', { keyCodeMemory: `${prefix}:code`, keyPressedMemory: `${prefix}:pressed` });
	const moduleId = Object.keys(compiled.memoryPlan.modules)[0];
	const declarations = compiled.memoryPlan.modules[moduleId].memory;
	const emit = (type: string, code = '') => {
		const event = new Event(type);
		Object.defineProperty(event, 'code', { value: code });
		inputTarget.dispatchEvent(event);
	};
	return {
		store,
		inputTarget,
		emit,
		writeMemory,
		memoryViews,
		declarations,
		code: () => memoryViews.int32[declarations.code.allocationUnitAddress],
		pressed: () => memoryViews.int32[declarations.pressed.allocationUnitAddress],
		uninstall,
		dispose,
	};
}

describe('keyboard-to-memory input', () => {
	it.each([false, true])('writes HID usages and tracks held keys through exposed targets=%s', async exposed => {
		const editor = await setup(exposed);
		editor.emit('keydown', 'KeyA');
		expect(editor.code()).toBe(4);
		expect(editor.pressed()).toBe(1);
		editor.emit('keydown', 'KeyB');
		expect(editor.code()).toBe(5);
		editor.emit('keydown', 'KeyB');
		editor.emit('keyup', 'KeyB');
		expect(editor.code()).toBe(4);
		expect(editor.pressed()).toBe(1);
		editor.emit('keyup', 'KeyA');
		expect(editor.code()).toBe(4);
		expect(editor.pressed()).toBe(0);
		editor.dispose();
	});

	it('clears held keys on blur and removes its listeners on disposal', async () => {
		const editor = await setup();
		editor.emit('keydown', 'KeyA');
		editor.emit('blur');
		expect(editor.pressed()).toBe(0);
		editor.emit('keydown', 'KeyB');
		editor.dispose();
		expect(editor.pressed()).toBe(0);
		editor.writeMemory.mockClear();
		editor.emit('keydown', 'KeyC');
		editor.emit('keyup', 'KeyC');
		editor.emit('blur');
		expect(editor.writeMemory).not.toHaveBeenCalled();
	});

	it('keeps held keys when unrelated editor configuration changes', async () => {
		const editor = await setup();
		editor.emit('keydown', 'KeyA');
		editor.store.set('editorConfig', { ...editor.store.getState().editorConfig, font: 'ibmvga8x16' });
		expect(editor.code()).toBe(4);
		expect(editor.pressed()).toBe(1);
		editor.dispose();
	});

	it('resets held keys when a target changes through a nested config update', async () => {
		const editor = await setup();
		editor.emit('keydown', 'KeyA');
		editor.store.set('editorConfig.keyboard.keyPressedMemory', 'keys:code');
		expect(editor.code()).toBe(0);
		editor.dispose();
	});

	it('uses current targets and ignores absent configuration or unresolved memory', async () => {
		const editor = await setup();
		editor.store.set('editorConfig.keyboard', { keyPressedMemory: 'missing:pressed' });
		editor.writeMemory.mockClear();
		editor.emit('keydown', 'KeyA');
		expect(editor.writeMemory).not.toHaveBeenCalled();
		editor.store.set('editorConfig.keyboard', undefined);
		editor.emit('keydown', 'KeyB');
		expect(editor.writeMemory).not.toHaveBeenCalled();
		editor.dispose();
	});

	it('recognizes keyboard config directives only while installed', async () => {
		const editor = await setup();
		editor.store.set('editorConfig.keyboard', undefined);
		const project = parseProjectSource(`8f4e/v1
note config
; @config keyboard.keyCodeMemory keys:code
; @config keyboard.keyPressedMemory keys:pressed
noteEnd
entry main
module keys
int code
int pressed
moduleEnd
entryEnd`);
		editor.store.projectTransactions.load(project);
		expect(editor.store.getState().editorConfig.keyboard).toEqual({
			keyCodeMemory: 'keys:code',
			keyPressedMemory: 'keys:pressed',
		});
		expect(editor.store.getState().codeErrors['runtime-directives']).toEqual([]);
		editor.uninstall();
		expect(editor.store.getState().editorConfig.keyboard).toBeUndefined();
		expect(editor.store.getState().codeErrors['runtime-directives']).toContainEqual(
			expect.objectContaining({ message: expect.stringContaining("unknown config path 'keyboard.keyCodeMemory'") })
		);
	});

	it.each([
		{
			codeDecl: 'int8u[] code 4 0 61 62 63',
			pressedDecl: 'int8u[] pressed 2 0 77',
			codeView: 'uint8' as const,
			pressedView: 'uint8' as const,
			neighborCode: [61, 62, 63],
			neighborPressed: [77],
		},
		{
			codeDecl: 'int16u[] code 3 0 61 62',
			pressedDecl: 'int16[] pressed 2 0 -5',
			codeView: 'uint16' as const,
			pressedView: 'int16' as const,
			neighborCode: [61, 62],
			neighborPressed: [-5],
		},
	])(
		'writes only the declared element width for narrow integer targets ($codeDecl)',
		async ({ codeDecl, pressedDecl, codeView, pressedView, neighborCode, neighborPressed }) => {
			const editor = await setup(
				false,
				`8f4e/v1
entry main
module keys
${codeDecl}
${pressedDecl}
moduleEnd
entryEnd`
			);
			const codeViewArray = editor.memoryViews[codeView];
			const pressedViewArray = editor.memoryViews[pressedView];
			const codeIndex = editor.declarations.code.byteAddress / codeViewArray.BYTES_PER_ELEMENT;
			const pressedIndex = editor.declarations.pressed.byteAddress / pressedViewArray.BYTES_PER_ELEMENT;

			editor.emit('keydown', 'KeyA');
			expect(editor.writeMemory).toHaveBeenCalledWith(
				{ byteAddress: editor.declarations.code.byteAddress, valueType: codeView },
				4
			);
			expect(editor.writeMemory).toHaveBeenCalledWith(
				{ byteAddress: editor.declarations.pressed.byteAddress, valueType: pressedView },
				1
			);
			expect(codeViewArray[codeIndex]).toBe(4);
			expect(Array.from(codeViewArray.slice(codeIndex + 1, codeIndex + 1 + neighborCode.length))).toEqual(neighborCode);
			expect(pressedViewArray[pressedIndex]).toBe(1);
			expect(Array.from(pressedViewArray.slice(pressedIndex + 1, pressedIndex + 1 + neighborPressed.length))).toEqual(
				neighborPressed
			);

			editor.emit('keyup', 'KeyA');
			expect(pressedViewArray[pressedIndex]).toBe(0);
			expect(Array.from(pressedViewArray.slice(pressedIndex + 1, pressedIndex + 1 + neighborPressed.length))).toEqual(
				neighborPressed
			);
			editor.dispose();
		}
	);

	it.each([
		'float code\nfloat pressed',
		'float64 code\nfloat64 pressed',
		'int target 0\nint* code &target\nint* pressed &target',
	])('ignores non-integer and pointer targets:\n%s', async declarations => {
		const editor = await setup(
			false,
			`8f4e/v1
entry main
module keys
${declarations}
moduleEnd
entryEnd`
		);
		editor.writeMemory.mockClear();
		editor.emit('keydown', 'KeyA');
		editor.emit('keyup', 'KeyA');
		editor.emit('blur');
		expect(editor.writeMemory).not.toHaveBeenCalled();
		editor.dispose();
	});
});
