import { compileProject, parseProjectSource } from '@8f4e/compiler';
import { PALETTE_INDICES } from '@8f4e/editor-palette';
import { createPluginTestHarness } from '@8f4e/editor-plugin-testing';
import { compileCurrentProject } from '@8f4e/editor-plugin-testing/compile';
import { applyCodeBlockSourceEdits, claimGapFocus, releaseGapFocus, setGridSize } from '@8f4e/editor-state';
import {
	createMockCodeBlock,
	createMockEventDispatcher,
	createMockMemoryDeclarationSource,
	createMockState,
} from '@8f4e/editor-state-testing';
import { type CompiledStackAnalysisLine, createFunctionId, createProjectModuleId } from '@8f4e/language-spec';
import createStateManager from '@8f4e/state-manager';
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as sourceLine from '../helpers/sourceLine';
import createTooltip from './effect';

const cleanups: Array<() => void> = [];
afterEach(() => {
	while (cleanups.length) cleanups.pop()!();
	vi.restoreAllMocks();
});

function setupTooltip() {
	const fixture = createPluginTestHarness();
	const tooltip = createTooltip(fixture.store, fixture.events);
	cleanups.push(fixture.dispose, tooltip.dispose);
	return { ...fixture, tooltip };
}

function toCharacters(text: string): number[] {
	return [...text].map(char => char.charCodeAt(0));
}

describe.each(['module', 'function'] as const)('inline operand tooltips in a %s', blockType => {
	it.each([
		{ name: 'continued operand', lines: ['sub', '- 3'], signature: 'sub (T -- T)', before: 'before [-int=8]' },
		{
			name: 'continued operand with comments',
			lines: ['sub ; subtract the continued operand', '; operand comment', '- 3 ; right operand'],
			signature: 'sub (T -- T)',
			before: 'before [-int=8]',
		},
		{ name: 'inline operand', lines: ['sub 3 ; right operand'], signature: 'sub (T -- T)', before: 'before [-int=8]' },
		{
			name: 'stack operands',
			lines: ['push 3', 'sub ; use the stack'],
			signature: 'sub (T T -- T)',
			before: 'before [-int=8, -int=3]',
		},
	])('matches the parsed stack effect for $name', async ({ lines, signature, before }) => {
		const body = ['push 8', ...lines, 'drop'].join('\n');
		const project = parseProjectSource(
			blockType === 'module'
				? `8f4e/v1\nentry main\nmodule sample\n${body}\nmoduleEnd\nentryEnd`
				: `8f4e/v1\nentry main\nmodule caller\ncall sample\nmoduleEnd\nentryEnd\nfunction sample\n${body}\nfunctionEnd`
		);
		const compiled = await compileProject(project, { includeStackAnalysis: true });
		const { events, store, tooltip, publishCompileResult } = setupTooltip();
		events.dispatch('loadProject', { project });
		events.dispatch('enterEditMode');
		publishCompileResult(compiled, store.getState().compilerInputRevision);
		const block = store.getState().project.activeLevel.blocks.find(block => block.name === 'sample')!;
		store.set('project.activeLevel.selectedBlock', block);
		store.set(
			'project.activeLevel.selectedBlock.focus.row',
			block.code.findIndex(line => line.startsWith('sub'))
		);

		expect(tooltip.getState().text[0]).toBe(signature);
		expect(tooltip.getState().text).toContain(before);
		expect(tooltip.getState().text).toContain('after: [+int=5]');
		const selectedRow = block.code.findIndex(line => line.startsWith('sub'));
		const changed = [...block.code];
		changed[selectedRow] = 'mul';
		applyCodeBlockSourceEdits(store, [{ codeBlock: block, code: changed }]);
		expect(tooltip.getState().text[0]).toBe('mul (T T -- T)');
		expect(tooltip.getState().text.some(line => line.startsWith('before'))).toBe(false);
	});
});

describe('tooltip effect', () => {
	it('shows documentation for the selected overload and declarations and refreshes after a documentation edit', async () => {
		const project = parseProjectSource(`8f4e/v1
entry main
module caller
call transform 1
drop
call transform 1.0
drop
moduleEnd
entryEnd
function transform
; @doc Integer transformation.
; @param value An integer input.
param int value
push value
functionEnd int
function transform
; @doc Float transformation.
; @returns The float result.
; @param amount A float input.
param float
- amount
push amount
functionEnd float`);
		const compiled = await compileProject(project, { includeStackAnalysis: true });
		const { events, store, tooltip, publishCompileResult } = setupTooltip();
		events.dispatch('loadProject', { project });
		events.dispatch('enterEditMode');
		const state = store.getState();
		publishCompileResult(compiled, state.compilerInputRevision);
		const blocks = state.project.activeLevel.blocks;
		const caller = blocks.find(block => block.name === 'caller')!;
		const floatFunction = blocks.find(block => block.name === 'transform' && block.code.includes('param float'))!;
		const select = (block: typeof caller, row: number) => {
			store.set('project.activeLevel.selectedBlock', block);
			store.set('project.activeLevel.selectedBlock.focus.row', row);
		};
		select(caller, 1);
		expect(tooltip.getState().text).toContain('Integer transformation.');
		expect(tooltip.getState().text).toContain('• value: An integer input.');
		expect(tooltip.getState().text).not.toContain('Float transformation.');
		select(caller, 3);
		expect(tooltip.getState().text).toContain('Float transformation.');
		expect(tooltip.getState().text).toContain('• amount: A float input.');
		expect(tooltip.getState().text).toContain('returns: The float result.');
		select(floatFunction, 0);
		expect(tooltip.getState().text).toContain('Float transformation.');
		select(floatFunction, 4);
		expect(tooltip.getState().text).toContain('amount: A float input.');
		select(floatFunction, 7);
		expect(tooltip.getState().text).toContain('returns: The float result.');
		select(caller, 3);
		applyCodeBlockSourceEdits(store, [
			{
				codeBlock: floatFunction,
				code: floatFunction.code.map(line => line.replace('Float transformation.', 'Updated float docs.')),
			},
		]);
		expect(tooltip.getState().text).not.toContain('Float transformation.');
		expect(tooltip.getState().text[0]).toBe('call (args... -- returns...)');
		const { compiled: recompiled, inputRevision } = await compileCurrentProject(state, {
			includeStackAnalysis: true,
		});
		publishCompileResult(recompiled, inputRevision);
		expect(tooltip.getState().text).toContain('Updated float docs.');
	});

	it('uses current source classification while accepted compiler metadata lags incomplete edits', async () => {
		const project = parseProjectSource(`8f4e/v1
entry main
module sample
push 8
sub 3
drop
moduleEnd
entryEnd`);
		const compiled = await compileProject(project, { includeStackAnalysis: true });
		const { events, store, tooltip, publishCompileResult } = setupTooltip();
		events.dispatch('loadProject', { project });
		events.dispatch('enterEditMode');
		publishCompileResult(compiled, store.getState().compilerInputRevision);
		const block = store.getState().project.activeLevel.blocks.find(block => block.name === 'sample')!;
		store.set('project.activeLevel.selectedBlock', block);
		store.set('project.activeLevel.selectedBlock.focus.row', 2);
		expect(tooltip.getState().text[0]).toBe('sub (T -- T)');
		const editLine = (line: string) => {
			const code = [...block.code];
			code[2] = line;
			applyCodeBlockSourceEdits(store, [{ codeBlock: block, code }]);
		};
		editLine('mul');
		expect(tooltip.getState().text[0]).toBe('mul (T T -- T)');
		for (const line of ['float& input &', 'float&']) {
			editLine(line);
			expect(tooltip.getState().text.join(' ')).toContain('Binds a typed, fixed memory reference');
			expect(tooltip.getState().liveValues).toEqual([]);
		}
	});
	it('adds selected line stack analysis when compiler data is available', () => {
		const project = parseProjectSource(`8f4e/v1
entry main
module test
push 1
push 2
add
moduleEnd
entryEnd`);
		const { events, store, tooltip } = setupTooltip();
		events.dispatch('loadProject', { project });
		events.dispatch('enterEditMode');
		const state = store.getState();
		const selectedBlock = state.project.activeLevel.blocks.find(block => block.name === 'test')!;
		const addRow = selectedBlock.code.indexOf('add');
		expect(addRow).toBeGreaterThanOrEqual(0);
		store.set('compiler.result', {
			...state.compiler.result,
			inputRevision: state.compilerInputRevision,
			compiledModules: {
				test: {
					ast: { projectBlockId: selectedBlock.creationIndex, lines: [] },
					stackAnalysis: [
						{
							lineNumber: addRow,
							instruction: 'add',
							stackAnalysis: {
								stackBefore: [
									{ kind: 'value', valueType: 'int', knownValue: 1 },
									{ kind: 'value', valueType: 'int', knownValue: 2 },
								],
								consumedOperands: [
									{ kind: 'value', valueType: 'int', knownValue: 1 },
									{ kind: 'value', valueType: 'int', knownValue: 2 },
								],
								producedStackItems: [{ kind: 'value', valueType: 'int' }],
								stackAfter: [{ kind: 'value', valueType: 'int' }],
							},
						},
					],
				} as never,
			},
		});
		store.set('project.activeLevel.selectedBlock', selectedBlock);
		store.set('project.activeLevel.selectedBlock.focus.row', addRow);

		expect(tooltip.getState().text).toEqual([
			'add (T T -- T)',
			'Adds two numbers of the same',
			'type and pushes the result.',
			'before [-int=1, -int=2]',
			'after: [+int]',
		]);
		expect(tooltip.getState().highlights).toEqual([
			{
				x: tooltip.getState().layout.lineX + 8 * 8,
				y: tooltip.getState().layout.y + 3 * 16,
				width: 6 * 8,
				height: 16,
				fillColor: 'negativeSoft',
			},
			{
				x: tooltip.getState().layout.lineX + 16 * 8,
				y: tooltip.getState().layout.y + 3 * 16,
				width: 6 * 8,
				height: 16,
				fillColor: 'negativeSoft',
			},
			{
				x: tooltip.getState().layout.lineX + 8 * 8,
				y: tooltip.getState().layout.y + 4 * 16,
				width: 4 * 8,
				height: 16,
				fillColor: 'positiveSoft',
			},
		]);
	});

	it('refreshes selected function analysis across recompilation, deletion, and reset', () => {
		const project = parseProjectSource(`8f4e/v1
entry main
module caller
call helper 1 2
drop
moduleEnd
entryEnd
function helper
param int
param int
add
return
functionEnd int`);
		const { events, store, tooltip } = setupTooltip();
		events.dispatch('loadProject', { project });
		events.dispatch('enterEditMode');
		const state = store.getState();
		const selectedBlock = state.project.activeLevel.blocks.find(
			block => block.name === 'helper' && block.blockType === 'function'
		)!;
		const functionId = createFunctionId('helper', ['int', 'int']);
		const floatFunctionId = createFunctionId('helper', ['float']);
		store.set('compiler.result', {
			...state.compiler.result,
			inputRevision: state.compilerInputRevision,
			compiledFunctions: {
				[floatFunctionId]: {
					id: floatFunctionId,
					name: 'helper',
					ast: { projectBlockId: selectedBlock.creationIndex + 1, lines: [] },
					stackAnalysis: [],
				} as never,
				[functionId]: {
					id: functionId,
					name: 'helper',
					ast: { projectBlockId: selectedBlock.creationIndex, lines: [] },
					stackAnalysis: [
						{
							lineNumber: 3,
							instruction: 'add',
							stackAnalysis: {
								stackBefore: [
									{ kind: 'value', valueType: 'int', knownValue: 1 },
									{ kind: 'value', valueType: 'int', knownValue: 2 },
								],
								consumedOperands: [
									{ kind: 'value', valueType: 'int', knownValue: 1 },
									{ kind: 'value', valueType: 'int', knownValue: 2 },
								],
								producedStackItems: [{ kind: 'value', valueType: 'int' }],
								stackAfter: [{ kind: 'value', valueType: 'int' }],
							},
						},
					],
				} as never,
			},
		});
		store.set('project.activeLevel.selectedBlock', selectedBlock);
		store.set('project.activeLevel.selectedBlock.focus.row', 3);

		expect(tooltip.getState().text).toEqual([
			'add (T T -- T)',
			'Adds two numbers of the same',
			'type and pushes the result.',
			'before [-int=1, -int=2]',
			'after: [+int]',
		]);
		expect(tooltip.getState().highlights.map(highlight => highlight.fillColor)).toEqual([
			'negativeSoft',
			'negativeSoft',
			'positiveSoft',
		]);

		const initialFunction = state.compiler.result.compiledFunctions![functionId];
		store.set('compiler.result', {
			...state.compiler.result,
			inputRevision: state.compilerInputRevision,
			compiledFunctions: {
				[functionId]: {
					...initialFunction,
					stackAnalysis: initialFunction.stackAnalysis!.map<CompiledStackAnalysisLine>(line => ({
						...line,
						stackAnalysis: {
							...line.stackAnalysis,
							stackAfter: [{ kind: 'value', valueType: 'int', knownValue: 9 }],
						},
					})),
				},
			},
		});
		expect(tooltip.getState().text).toContain('after: [+int=9]');

		store.set('compiler.result', {
			...state.compiler.result,
			inputRevision: state.compilerInputRevision,
			compiledFunctions: {},
		});
		expect(tooltip.getState().text.some(line => line.startsWith('after:'))).toBe(false);

		store.set('compiler.result', {
			...state.compiler.result,
			inputRevision: state.compilerInputRevision,
			compiledFunctions: undefined,
		});
		expect(tooltip.getState().text.some(line => line.startsWith('after:'))).toBe(false);
	});

	it.each(['', 'group'])('writes live value metadata in project path %s', projectPath => {
		const moduleId = createProjectModuleId(projectPath, 'test');

		const fontInverseAccent = PALETTE_INDICES.inverseAccent;
		const selectedBlock = createMockCodeBlock({
			code: ['int value', 'add'],
			name: 'test',
			projectPath,
			focus: { kind: 'source', row: 0, col: 0, y: 0 },
		});
		const state = createMockState({
			compiler: {
				result: {
					compiledModules: { [moduleId]: { id: moduleId, ast: { projectBlockId: 0, lines: [] } } },
					memoryDefaultsByModuleId: { [moduleId]: { 0: { value: 0 } } },
					memoryPlan: {
						modules: {
							[moduleId]: {
								id: 'test',
								lineNumber: 0,
								byteAddress: 0,
								allocationUnitCount: 0,
								allocatedByteLength: 0,
								endByteAddress: 0,
								memory: {
									value: {
										id: 0,
										source: createMockMemoryDeclarationSource('int', 0, 'value'),
										name: 'value',
										numberOfElements: 1,
										byteAddress: 4,
										allocationUnitAddress: 1,
										elementWordSize: 4,
										pointerDepth: 0,
										isInteger: true,
										isUnsigned: false,
									},
								},
								declarations: [],
							},
						},
						moduleList: [],
					},
				},
			},
			project: {
				activeLevel: { selectedBlock: selectedBlock },
			},
		});
		const store = createStateManager(state);

		const tooltip = createTooltip(store, createMockEventDispatcher());
		cleanups.push(() => {
			tooltip.dispose();
			store.dispose();
		});

		expect(tooltip.getState().text.slice(-2)).toEqual(['address: ', 'value: ']);
		expect(tooltip.getState().characters.slice(-2)).toEqual([toCharacters('address: '), toCharacters('value: ')]);
		expect(tooltip.getState().layout).toMatchObject({
			horizontalPadding: 8,
			height: tooltip.getState().lineCount * 16,
			y: 0,
		});
		expect(tooltip.getState().liveValues).toMatchObject([
			{
				x: tooltip.getState().layout.lineX + 'address: '.length * 8,
				y: tooltip.getState().layout.y + (tooltip.getState().text.length - 2) * 16,
				source: { kind: 'staticText', text: '4' },
				color: fontInverseAccent,
			},
			{
				x: tooltip.getState().layout.lineX + 'value: '.length * 8,
				y: tooltip.getState().layout.y + (tooltip.getState().text.length - 1) * 16,
				source: {
					kind: 'numericRead',
					read: {
						address: { kind: 'fixed', byteAddress: 4 },
						elementIndex: 1,
						spec: { valueType: 'int32', elementByteSize: 4, isInteger: true },
					},
				},
				color: fontInverseAccent,
			},
		]);
		expect(tooltip.getState().lineCount).toBe(tooltip.getState().text.length);
		expect(tooltip.getState().widthChars).toBeGreaterThanOrEqual(19);

		store.set('project.activeLevel.selectedBlock.focus.row', 1);

		expect(tooltip.getState().liveValues).toEqual([]);
	});

	it('writes documentation tooltip text when the selected line changes', () => {
		const selectedBlock = createMockCodeBlock({
			code: ['add', 'drop'],
			focus: { kind: 'source', row: 0, col: 0, y: 0 },
		});
		const state = createMockState({
			project: {
				activeLevel: { selectedBlock: selectedBlock },
			},
		});
		const store = createStateManager(state);

		const tooltip = createTooltip(store, createMockEventDispatcher());
		cleanups.push(() => {
			tooltip.dispose();
			store.dispose();
		});

		expect(tooltip.getState().text).toEqual([
			'add (T T -- T)',
			'Adds two numbers of the same',
			'type and pushes the result.',
		]);

		store.set('project.activeLevel.selectedBlock.focus.row', 1);

		expect(tooltip.getState().text).toEqual(['drop (T -- )', 'Removes the top value from the', 'stack.']);
	});

	it('writes module execution order for selected module instructions', () => {
		const selectedBlock = createMockCodeBlock({
			name: 'module-b',
			code: ['module module-b', 'push 1'],
			focus: { kind: 'source', row: 0, col: 0, y: 0 },
		});
		const state = createMockState({
			compiler: {
				result: {
					compiledModules: {
						'module-a': { id: 'module-a', index: 0, ast: { projectBlockId: 1, lines: [] } },
						'module-b': { id: 'module-b', index: 1, ast: { projectBlockId: 0, lines: [] } },
					},
				},
			},
			project: {
				activeLevel: { selectedBlock: selectedBlock },
			},
		});
		const store = createStateManager(state);

		const tooltip = createTooltip(store, createMockEventDispatcher());
		cleanups.push(() => {
			tooltip.dispose();
			store.dispose();
		});

		expect(tooltip.getState().text).toEqual(['Starts a module block.', 'execution order: 2']);

		store.set('project.activeLevel.selectedBlock.focus.row', 1);

		expect(tooltip.getState().text).not.toContain('execution order: 2');
	});

	it('updates documentation tooltip text when the selected line text changes', () => {
		const selectedBlock = createMockCodeBlock({
			code: ['add'],
			focus: { kind: 'source', row: 0, col: 0, y: 0 },
		});
		const state = createMockState({
			project: {
				activeLevel: { selectedBlock: selectedBlock },
			},
		});
		const store = createStateManager(state);

		const tooltip = createTooltip(store, createMockEventDispatcher());
		cleanups.push(() => {
			tooltip.dispose();
			store.dispose();
		});

		store.set('project.activeLevel.selectedBlock.code', ['drop']);

		expect(tooltip.getState().text).toEqual(['drop (T -- )', 'Removes the top value from the', 'stack.']);
	});

	it('clears tooltip text when the block is deselected', () => {
		const selectedBlock = createMockCodeBlock({ code: ['drop'], focus: { kind: 'source', row: 0, col: 0, y: 0 } });
		const state = createMockState({
			project: {
				activeLevel: { selectedBlock: selectedBlock },
			},
		});
		const store = createStateManager(state);

		const tooltip = createTooltip(store, createMockEventDispatcher());
		cleanups.push(() => {
			tooltip.dispose();
			store.dispose();
		});

		expect(tooltip.getState().text).not.toEqual([]);
		store.set('project.activeLevel.selectedBlock', undefined);
		expect(tooltip.getState().text).toEqual([]);
		expect(tooltip.getState().highlights).toEqual([]);
		expect(tooltip.getState().liveValues).toEqual([]);
	});
});

describe('tooltip lifecycle', () => {
	it('hides source tooltips while a widget owns focus', () => {
		const { events, store, tooltip, state } = setupTooltip();
		events.dispatch('loadProject', {
			project: parseProjectSource('8f4e/v1\nentry main\nmodule sample\npush 1\ndrop\nmoduleEnd\nentryEnd'),
		});
		events.dispatch('enterEditMode');
		const block = state.project.activeLevel.blocks.find(block => block.name === 'sample')!;
		store.set('project.activeLevel.selectedBlock', block);
		store.set('project.activeLevel.selectedBlock.focus', { kind: 'source', row: 2, col: 1, y: 0 });
		const contribution = store.layout.createContribution();
		cleanups.push(contribution.dispose);
		const focusTarget = Symbol();
		contribution.update(block, { gaps: [{ sourceLineIndex: 2, heightInRows: 1, focusTarget }] });
		expect(tooltip.getState().text[0]).toBe('drop (T -- )');
		claimGapFocus(store, block, focusTarget);
		expect(tooltip.getState().lineCount).toBe(0);
		releaseGapFocus(store);
		expect(tooltip.getState().text[0]).toBe('drop (T -- )');
	});

	it.each(['microtask', 'synchronous read'] as const)(
		'prepares once from the settled source and caret after a typing edit via %s',
		async prepare => {
			const now = vi.spyOn(performance, 'now').mockReturnValue(100);
			const describeLine = vi.spyOn(sourceLine, 'describeSourceLine');
			const { events, store, tooltip, state } = setupTooltip();
			events.dispatch('loadProject', {
				project: parseProjectSource('8f4e/v1\nentry main\nmodule sample\npush 1\ndrop\nmoduleEnd\nentryEnd'),
			});
			events.dispatch('enterEditMode');
			const block = state.project.activeLevel.blocks.find(block => block.name === 'sample')!;
			store.set('project.activeLevel.selectedBlock', block);
			store.set('project.activeLevel.selectedBlock.focus', { kind: 'source', row: 2, col: 0, y: 0 });
			await Promise.resolve();
			expect(tooltip.getState().text[0]).toBe('drop (T -- )');
			describeLine.mockClear();
			const projectRevision = state.projectChange.revision;
			const compilerRevision = state.compilerInputRevision;

			// Keyboard editing splits the line at Enter through the source service, then moves the caret.
			now.mockReturnValue(200);
			applyCodeBlockSourceEdits(store, [
				{ codeBlock: block, code: ['module sample', 'push 1', '', 'drop', 'moduleEnd'] },
			]);
			store.set('project.activeLevel.selectedBlock.focus', { kind: 'source', row: 3, col: 0, y: 0 });
			expect(state.projectChange.revision).toBe(projectRevision + 1);
			expect(state.compilerInputRevision).toBe(compilerRevision + 1);
			expect(describeLine).not.toHaveBeenCalled();

			now.mockReturnValue(300);
			if (prepare === 'microtask') {
				await Promise.resolve();
				expect(describeLine).toHaveBeenCalledExactlyOnceWith('drop');
			}
			const current = tooltip.getState();
			expect(current.text[0]).toBe('drop (T -- )');
			expect(current.target?.lineNumber).toBe(3);
			expect(current.layout.y).toBe(block.focus.y);
			expect(current.animation.startedAt).toBe(200);
			await Promise.resolve();
			expect(tooltip.getState()).toBe(current);
			expect(describeLine).toHaveBeenCalledExactlyOnceWith('drop');
		}
	);

	it('refreshes after independent layout changes without rebuilding on unchanged geometry', () => {
		const { events, store, state, tooltip } = setupTooltip();
		const contribution = store.layout.createContribution();
		cleanups.push(contribution.dispose);
		events.dispatch('loadProject', {
			project: parseProjectSource('8f4e/v1\nentry main\nmodule sample\npush 1\ndrop\nmoduleEnd\nentryEnd'),
		});
		const block = state.project.activeLevel.blocks.find(block => block.name === 'sample')!;
		store.set('project.activeLevel.selectedBlock', block);
		store.set('project.activeLevel.selectedBlock.focus.row', 2);
		const initial = tooltip.getState();
		const projectRevision = state.projectChange.revision;
		const compilerRevision = state.compilerInputRevision;

		contribution.update(block, { gaps: [{ sourceLineIndex: 1, heightInRows: 2 }] });
		const updated = tooltip.getState();
		expect(updated.layout.y).toBe(initial.layout.y + 2 * state.viewport.hGrid);
		expect(updated.layout.y).toBe(block.focus.y);
		expect(updated.animation.startedAt).toBe(initial.animation.startedAt);
		expect(state.projectChange.revision).toBe(projectRevision);
		expect(state.compilerInputRevision).toBe(compilerRevision);

		contribution.remove(block);
		expect(tooltip.getState().layout.y).toBe(initial.layout.y);
	});

	it('refreshes after grid size changes and stops responding after disposal', async () => {
		const { events, store, state, tooltip } = setupTooltip();
		const project = parseProjectSource('8f4e/v1\nentry main\nmodule sample\nadd\ndrop\nmoduleEnd\nentryEnd');
		events.dispatch('loadProject', { project });
		events.dispatch('enterEditMode');
		const block = state.project.activeLevel.blocks.find(block => block.name === 'sample')!;
		store.set('project.activeLevel.selectedBlock', block);
		store.set('project.activeLevel.selectedBlock.focus.row', 1);
		const initial = tooltip.getState();
		setGridSize(state, events, { vGrid: 10, hGrid: state.viewport.hGrid });
		expect(tooltip.getState().layout.width).toBe((tooltip.getState().widthChars + 2) * 10);
		expect(tooltip.getState().layout.width).not.toBe(initial.layout.width);
		expect(tooltip.getState().animation.startedAt).toBe(initial.animation.startedAt);
		const disposed = tooltip.getState();
		store.set('project.activeLevel.selectedBlock.focus.row', 1);
		tooltip.dispose();
		await Promise.resolve();
		expect(tooltip.getState()).toBe(disposed);
		store.set('project.activeLevel.selectedBlock.focus.row', 0);
		events.dispatch('gridSizeChanged');
		await Promise.resolve();
		expect(tooltip.getState()).toBe(disposed);
	});

	it('refreshes compiler-derived content without moving the cursor', () => {
		const block = createMockCodeBlock({ name: 'test', code: ['module test'] });
		const state = createMockState({ project: { activeLevel: { selectedBlock: block } } });
		const store = createStateManager(state);
		const tooltip = createTooltip(store, createMockEventDispatcher());
		cleanups.push(() => {
			tooltip.dispose();
			store.dispose();
		});
		expect(tooltip.getState().text).not.toContain('execution order: 2');
		store.set(
			'compiler.result.compiledModules',
			createMockState({
				compiler: {
					result: {
						compiledModules: {
							first: { id: 'first', index: 0, ast: { projectBlockId: 1, lines: [] } },
							test: { id: 'test', index: 1, ast: { projectBlockId: 0, lines: [] } },
						},
					},
				},
			}).compiler.result.compiledModules
		);
		expect(tooltip.getState().text).toContain('execution order: 2');
	});
});

describe('call signature updates', () => {
	it('refreshes named signatures after compilation and clears them on reset and selection changes', async () => {
		const source = `8f4e/v1
entry main
module caller
call identity 1
drop
moduleEnd
entryEnd
function identity
param int value
push value
functionEnd int`;
		const project = parseProjectSource(source);
		const first = await compileProject(project, { includeStackAnalysis: true });
		const { events, store, tooltip, publishCompileResult } = setupTooltip();
		events.dispatch('loadProject', { project });
		events.dispatch('enterEditMode');
		const state = store.getState();
		const block = state.project.activeLevel.blocks.find(block => block.name === 'caller')!;
		publishCompileResult(first, state.compilerInputRevision);
		store.set('project.activeLevel.selectedBlock', block);
		store.set('project.activeLevel.selectedBlock.focus.row', 1);

		expect(tooltip.getState().text.slice(0, 2).join(' ')).toBe('call identity (value: int -- int)');
		const identity = state.project.activeLevel.blocks.find(block => block.name === 'identity')!;
		applyCodeBlockSourceEdits(store, [
			{ codeBlock: identity, code: identity.code.map(line => line.replace('value', 'input')) },
		]);
		const { compiled: updated, inputRevision } = await compileCurrentProject(state, {
			includeStackAnalysis: true,
		});
		publishCompileResult(updated, inputRevision);
		expect(tooltip.getState().text.slice(0, 2).join(' ')).toBe('call identity (input: int -- int)');
		store.set('project.activeLevel.selectedBlock.focus.row', 2);
		expect(tooltip.getState().text[0]).toBe('drop (T -- )');
		store.set('compiler.result', {
			...state.compiler.result,
			inputRevision: state.compilerInputRevision,
			compiledModules: {},
			compiledFunctions: {},
		});
		store.set('project.activeLevel.selectedBlock.focus.row', 1);
		expect(tooltip.getState().text[0]).toBe('call (args... -- returns...)');
	});
});

describe('module overrides', () => {
	it('shows source-specific metadata only on the active definition and follows recompilation', async () => {
		const project = parseProjectSource(`8f4e/v1
entry main
module voice
int value 5
push 1
drop
; @pos 12 0
moduleEnd
module voice
int value 9
push 2
drop
; @pos 30 0
moduleEnd
entryEnd`);
		const compiled = await compileProject(project, { includeStackAnalysis: true });
		const { events, store, tooltip, publishCompileResult } = setupTooltip();
		events.dispatch('loadProject', { project });
		events.dispatch('enterEditMode');
		const state = store.getState();
		const [inactive, active] = state.project.activeLevel.blocks.filter(block => block.name === 'voice');
		const inactiveStackRow = inactive!.code.indexOf('push 1');
		const activeStackRow = active!.code.indexOf('push 2');
		expect(inactiveStackRow).toBeGreaterThanOrEqual(0);
		expect(activeStackRow).toBeGreaterThanOrEqual(0);
		publishCompileResult(compiled, state.compilerInputRevision);
		store.set('project.activeLevel.selectedBlock', inactive!);
		store.set('project.activeLevel.selectedBlock.focus.row', inactiveStackRow);

		expect(tooltip.getState().text.some(line => line.startsWith('after:'))).toBe(false);
		store.set('project.activeLevel.selectedBlock.focus.row', 1);
		expect(tooltip.getState().liveValues).toEqual([]);
		store.set('project.activeLevel.selectedBlock.focus.row', 0);
		expect(tooltip.getState().text).not.toContain('execution order: 1');

		store.set('project.activeLevel.selectedBlock', active!);
		store.set('project.activeLevel.selectedBlock.focus.row', activeStackRow);
		expect(tooltip.getState().text).toContain('after: [+int=2]');
		store.set('project.activeLevel.selectedBlock.focus.row', 1);
		expect(tooltip.getState().liveValues).toHaveLength(2);
		store.set('project.activeLevel.selectedBlock.focus.row', 0);
		expect(tooltip.getState().text).toContain('execution order: 1');

		store.set('project.activeLevel.selectedBlock', inactive!);
		store.set('project.activeLevel.selectedBlock.focus.row', inactiveStackRow);
		applyCodeBlockSourceEdits(store, [
			{ codeBlock: inactive!, code: inactive!.code.map(line => (line === '; @pos 12 0' ? '; @pos 50 0' : line)) },
		]);
		const { compiled: updated, inputRevision } = await compileCurrentProject(state, {
			includeStackAnalysis: true,
		});
		publishCompileResult(updated, inputRevision);
		expect(tooltip.getState().text).toContain('after: [+int=1]');
	});
});
