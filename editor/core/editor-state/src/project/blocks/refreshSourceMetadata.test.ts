import { EventEmitter } from 'node:events';
import { parseProjectSource } from '@8f4e/compiler';
import { TEST_GRID_SIZE } from '@8f4e/editor-state-testing';
import type { EditorCodeBlock } from '@8f4e/editor-state-types';
import { getProjectGroups } from '@8f4e/language-spec';
import { afterEach, describe, expect, it } from 'vitest';
import initState from '~/__tests__/helpers/configState';
import { setSourceCaret } from '~/index';
import {
	applyCodeBlockSourceEdits,
	insertCodeBlocks,
	matchRuntimeDirectives,
	resolveConfigValue,
	serializeCodeBlocks,
	serializeProjectLevel,
	setGridSize,
} from '../../index';
import { createEditorCodeBlock } from './createEditorCodeBlock';
import { refreshBlockSourceMetadata } from './refreshSourceMetadata';

const cleanups: Array<() => void> = [];
afterEach(() => {
	while (cleanups.length) cleanups.pop()!();
});

const source = '8f4e/v1\nentry main\nmodule audio\nint gate 0 ; @future first\nmoduleEnd\nentryEnd';

function setup(projectSource = source) {
	const emitter = new EventEmitter();
	const events = { on: emitter.on.bind(emitter), off: emitter.off.bind(emitter), dispatch: emitter.emit.bind(emitter) };
	const store = initState(events, { callbacks: {} });
	setGridSize(store.getState(), events, TEST_GRID_SIZE);
	events.dispatch('enterEditMode');
	cleanups.push(store.dispose);
	const load = (text: string) => events.dispatch('loadProject', { project: parseProjectSource(text) });
	load(projectSource);
	events.dispatch('enterEditMode');
	const state = store.getState();
	const audio = () => state.project.activeLevel.blocks.find(block => block.name === 'audio')!;
	return { store, state, events, load, audio };
}

function matched(block: EditorCodeBlock) {
	return matchRuntimeDirectives(block.parsedDirectives, [{ name: 'future' }]);
}

describe('source-owned block directive facts', () => {
	it('derives @hide from a trailing directive, not a directive-like argument', () => {
		const block = createEditorCodeBlock({
			code: ['module audio', 'int value 0 ; @hide', '; hidden', 'moduleEnd'],
		});
		refreshBlockSourceMetadata(block);
		expect(block.hideAfterSourceLineIndex).toBe(1);

		block.code = ['module audio', 'int value 0 ; @watch @hide', 'moduleEnd'];
		refreshBlockSourceMetadata(block);
		expect(block.hideAfterSourceLineIndex).toBeUndefined();
	});

	it('uses the first argument-free @hide', () => {
		const block = createEditorCodeBlock({
			code: ['module audio', '; @hide invalid', '; @hide', '; - invalid', '; @hide', '; @hide', 'moduleEnd'],
		});
		refreshBlockSourceMetadata(block);
		expect(block.hideAfterSourceLineIndex).toBe(4);
	});

	it('does not fold past a memory connector declaration', () => {
		const block = createEditorCodeBlock({
			code: ['module source', '; @hide', 'float level 1', 'moduleEnd'],
		});

		refreshBlockSourceMetadata(block);

		expect(block.hideAfterSourceLineIndex).toBeUndefined();
	});

	it('does not treat continuation rows as separate memory connector declarations', () => {
		const block = createEditorCodeBlock({
			code: ['module source', 'int[] values', '; @hide', '- 2', 'moduleEnd'],
		});

		refreshBlockSourceMetadata(block);

		expect(block.sourcePreparation.instructionLineBySourceLine[3]).toBe(1);
		expect(block.hideAfterSourceLineIndex).toBe(2);
	});

	it('keeps a block foldable when @hide follows the last connector declaration', () => {
		const block = createEditorCodeBlock({
			code: ['module source', 'float level 1', '; @hide', '; hidden', 'moduleEnd'],
		});

		refreshBlockSourceMetadata(block);

		expect(block.hideAfterSourceLineIndex).toBe(2);
	});

	it('allows folding before private memory declarations that do not create connectors', () => {
		const block = createEditorCodeBlock({
			code: ['module source', '; @hide', 'float _local 1', 'moduleEnd'],
		});

		refreshBlockSourceMetadata(block);

		expect(block.hideAfterSourceLineIndex).toBe(1);
	});

	it('does not fold past a callable binding', () => {
		const block = createEditorCodeBlock({
			code: ['module caller', '; @hide', 'fn& tick advanceFirst first:tick', 'moduleEnd'],
		});

		refreshBlockSourceMetadata(block);

		expect(block.hideAfterSourceLineIndex).toBeUndefined();
	});

	it('prepares callable declaration facts without reparsing them during validation', () => {
		const block = createEditorCodeBlock({
			code: ['module caller', '; @hide', 'fn& tick advanceFirst first:tick', 'moduleEnd'],
		});

		refreshBlockSourceMetadata(block);

		expect(block.sourcePreparation.parsedCallableLineBySourceLine[2]?.instruction).toBe('fn&');
		expect(block.hideAfterSourceLineIndex).toBeUndefined();
	});

	it('does not treat memory declarations in notes as connectors', () => {
		const block = createEditorCodeBlock({
			code: ['note source', '; @hide', 'float level 1', 'noteEnd'],
		});

		refreshBlockSourceMetadata(block);

		expect(block.hideAfterSourceLineIndex).toBe(1);
	});

	it('keeps group memory and entry exposures visible before allowing the fold', () => {
		const { state } = setup(`8f4e/v1
entry main
group sink
; @hide
expose level &source:level
expose tick entry advance
entry main
module source
float level 1
moduleEnd
entryEnd
groupEnd
entryEnd`);
		const sink = state.project.rootLevel.blocks.find(candidate => candidate.name === 'sink')!;

		expect(sink.hideAfterSourceLineIndex).toBeUndefined();
		expect(sink.projectMemoryExposures.map(exposure => exposure.lineNumber)).toEqual([2]);
		expect(sink.projectEntryExposures.map(exposure => exposure.lineNumber)).toEqual([3]);
	});

	it('initializes group exposure records during block construction', () => {
		const group = createEditorCodeBlock({
			code: ['group sink', 'expose level &source:level', 'expose tick entry advance', 'groupEnd'],
			childLevel: { path: 'sink', entries: ['advance'], blocks: [] },
		});

		expect(group.projectMemoryExposures.map(exposure => exposure.lineNumber)).toEqual([1]);
		expect(group.projectEntryExposures.map(exposure => exposure.lineNumber)).toEqual([2]);
	});
});

it('keeps the template header when renaming an expanded group and updating child paths', () => {
	const { store, state } = setup(
		'8f4e/v1\ntemplate voice\nentry main\nmodule audio\nint gate 0\nmoduleEnd\nentryEnd\ntemplateEnd\nentry main\ngroup left use voice\ngroupEnd\nentryEnd'
	);
	const group = state.project.activeLevel.blocks.find(block => block.name === 'left')!;
	applyCodeBlockSourceEdits(store, [{ codeBlock: group, code: ['group renamed use voice', ...group.code.slice(1)] }]);
	expect(group.name).toBe('renamed');
	expect(group.code[0]).toBe('group renamed use voice');
	expect(group.childLevel?.blocks.find(block => block.name === 'audio')?.projectPath).toBe('renamed');
	expect(getProjectGroups(serializeProjectLevel(state.project.rootLevel))[0]).toMatchObject({
		name: 'renamed',
		code: ['group renamed use voice', 'groupEnd'],
	});
});

it('preserves edited group wrapper source and child scope in the serialized project', () => {
	const { store, events, state } = setup(
		'8f4e/v1\nentry main\ngroup parent\nentry main\ngroup voice\nentry main\nmodule oscillator\nint value 1\nmoduleEnd\nentryEnd\ngroupEnd\nentryEnd\ngroupEnd\nentryEnd'
	);
	const parent = state.project.activeLevel.blocks.find(block => block.name === 'parent')!;
	events.dispatch('openProjectGroup', { codeBlock: parent });
	const voice = state.project.activeLevel.blocks.find(block => block.name === 'voice')!;
	for (const code of [
		['group voice'],
		['module voice', 'moduleEnd'],
		['group voice', '; keep this row', 'group ghost', 'groupEnd'],
		['', 'group voice use authored; comment', 'groupEnd', ''],
	]) {
		applyCodeBlockSourceEdits(store, [{ codeBlock: voice, code }]);
		const [serializedParent] = getProjectGroups(serializeProjectLevel(state.project.rootLevel));
		expect(getProjectGroups(serializedParent)[0]).toMatchObject({
			name: 'voice',
			id: voice.creationIndex,
			code,
			execution: [{ type: 'module', code: ['module oscillator', 'int value 1', 'moduleEnd'] }],
		});
		expect(voice.projectPath).toBe('parent');
		expect(voice.blockType).toBe('group');
		expect(voice.entry).toBe('main');
		expect(voice.childLevel?.blocks.find(block => block.name === 'oscillator')?.projectPath).toBe('parent/voice');
	}
});

it('retains distinct block identities and updates the child path when renaming a copied group', () => {
	const { store, state } = setup(
		'8f4e/v1\nentry main\ngroup voice\nentry main\nmodule oscillator\nmoduleEnd\nentryEnd\ngroupEnd\nentryEnd'
	);
	const original = state.project.rootLevel.blocks.find(block => block.name === 'voice')!;
	const [copy] = insertCodeBlocks(store, {
		x: 240,
		y: 128,
		blocks: serializeCodeBlocks([original], original, state.project.longDirectiveArguments),
	});
	const groups = () => getProjectGroups(serializeProjectLevel(state.project.rootLevel));
	expect(copy.creationIndex).not.toBe(original.creationIndex);
	expect(groups()).toMatchObject([
		{ id: original.creationIndex, name: 'voice' },
		{ id: copy.creationIndex, name: 'voice' },
	]);
	const renamedCode = ['group voiceCopy', ...copy.code.slice(1)];
	applyCodeBlockSourceEdits(store, [{ codeBlock: copy, code: renamedCode }]);
	const originalChild = original.childLevel!.blocks[0];
	const copiedChild = copy.childLevel!.blocks[0];
	expect(original.childLevel!.path).toBe('voice');
	expect(copy.childLevel!.path).toBe('voiceCopy');
	expect(copiedChild.projectPath).toBe('voiceCopy');
	expect(groups()).toMatchObject([
		{
			id: original.creationIndex,
			name: 'voice',
			code: original.code,
			execution: [{ id: originalChild.creationIndex, type: 'module', code: originalChild.code }],
		},
		{
			id: copy.creationIndex,
			name: 'voiceCopy',
			code: renamedCode,
			execution: [{ id: copiedChild.creationIndex, type: 'module', code: copiedChild.code }],
		},
	]);
});

describe('cached directive records', () => {
	it('shares prepared tab geometry across cursor and layout changes and refreshes it before source layouts', () => {
		const { store, events, audio } = setup('8f4e/v1\nentry main\nmodule audio\n; @tab 8\n\tvalue\nmoduleEnd\nentryEnd');
		const block = audio();
		store.set('project.activeLevel.selectedBlock', block);
		const tabStops = block.tabStopsByLine;
		expect(tabStops).toEqual([[], [8], [8], [8]]);
		setSourceCaret(store, 2, 1);
		events.dispatch('gridSizeChanged');
		expect(block.tabStopsByLine).toBe(tabStops);
		const received: EditorCodeBlock['tabStopsByLine'][] = [];
		cleanups.push(
			store.layout.subscribe({
				settled: ({ codeBlock }) => {
					if (codeBlock === block) received.push(codeBlock.tabStopsByLine);
				},
			})
		);
		applyCodeBlockSourceEdits(store, [
			{
				codeBlock: block,
				code: ['module audio', '; inserted', '; @tab 40', '\tvalue', 'moduleEnd'],
			},
		]);
		expect(received.at(-1)).toEqual([[], [], [40], [40], [40]]);
		expect(tabStops).toEqual([[], [8], [8], [8]]);
		expect(block.width).toBe(51 * store.getState().viewport.vGrid);
	});

	it('updates metadata and configuration before publishing layouts, including diagnostic row changes', () => {
		const { store, state, audio } = setup(
			'8f4e/v1\nnote audio\n; @config export.fileName initial\n; @config unknown value\nnoteEnd'
		);
		const block = audio();
		const seen: unknown[] = [];
		cleanups.push(
			store.layout.subscribe({
				settled: ({ codeBlock }) => {
					if (codeBlock !== block) return;
					seen.push([
						block.gridX,
						block.gridY,
						resolveConfigValue(state, '', 'export.fileName'),
						state.codeErrors['runtime-directives'][0]?.lineNumber,
					]);
				},
			})
		);
		seen.length = 0;
		applyCodeBlockSourceEdits(store, [
			{
				codeBlock: block,
				code: ['note audio', '; @pos 20 30', '; @config export.fileName updated', '; @config unknown value', 'noteEnd'],
			},
		]);
		expect(seen.length).toBeGreaterThan(0);
		for (const value of seen) expect(value).toEqual([20, 30, 'updated', 3]);
		applyCodeBlockSourceEdits(store, [{ codeBlock: block, code: ['note audio', '; @pos 20 30', 'noteEnd'] }]);
		expect(resolveConfigValue(state, '', 'export.fileName')).toBeUndefined();
		expect(state.codeErrors['runtime-directives']).toEqual([]);
	});

	it('delivers existing unknown records to late layout subscribers and reuses them during layout changes', () => {
		const { store, events, audio } = setup();
		const block = audio();
		const records = block.parsedDirectives;
		const received: string[][] = [];
		const unsubscribe = store.layout.subscribe({
			settled: ({ codeBlock }) => {
				if (codeBlock === block) received.push(matched(codeBlock).flatMap(directive => directive.args));
			},
		});
		cleanups.push(unsubscribe);
		expect(received.at(-1)).toEqual(['first']);
		const contribution = store.layout.createContribution();
		cleanups.push(contribution.dispose);
		contribution.update(block, { gaps: [{ sourceLineIndex: 1, heightInRows: 2 }] });
		events.dispatch('gridSizeChanged');
		expect(block.parsedDirectives).toBe(records);
		expect(received.at(-1)).toEqual(['first']);
	});

	it('refreshes records before layout consumers run after source edits, restoration, and replacement', () => {
		const { store, audio, load } = setup();
		const seen: string[][] = [];
		cleanups.push(
			store.layout.subscribe({
				settled: ({ codeBlock }) => {
					if (codeBlock.name === 'audio') seen.push(matched(codeBlock).flatMap(directive => directive.args));
				},
			})
		);
		const block = audio();
		const original = store.projectTransactions.capture();
		store.set('project.activeLevel.selectedBlock', block);
		block.focus = { kind: 'source', row: 1, col: block.code[1].length, y: 0 };
		applyCodeBlockSourceEdits(store, [
			{ codeBlock: block, code: block.code.map((line, row) => (row === 1 ? `${line} changed` : line)) },
		]);
		expect(seen.at(-1)).toEqual(['first', 'changed']);
		const edited = store.projectTransactions.capture();
		store.projectTransactions.restore(original);
		expect(matched(audio())[0].args).toEqual(['first']);
		expect(seen.at(-1)).toEqual(['first']);
		store.projectTransactions.restore(edited);
		expect(seen.at(-1)).toEqual(['first', 'changed']);
		load(source.replace('@future first', '@future replacement'));
		expect(seen.at(-1)).toEqual(['replacement']);
	});

	it('refreshes programmatic edits in nested project groups', () => {
		const { store, state, events, audio } = setup(
			'8f4e/v1\nentry main\ngroup voices\nentry main\nmodule audio\nint gate 0 ; @future nested\nmoduleEnd\nentryEnd\ngroupEnd\nentryEnd'
		);
		const group = state.project.activeLevel.blocks.find(block => block.name === 'voices')!;
		events.dispatch('openProjectGroup', { codeBlock: group });
		const block = audio();
		expect(matched(block)[0].args).toEqual(['nested']);
		const seen: string[][] = [];
		cleanups.push(
			store.layout.subscribe({
				settled: ({ codeBlock }) => {
					if (codeBlock === block) seen.push(matched(codeBlock).flatMap(directive => directive.args));
				},
			})
		);
		applyCodeBlockSourceEdits(store, [{ codeBlock: block, code: ['module audio', '; @future edited', 'moduleEnd'] }]);
		expect(seen.at(-1)).toEqual(['edited']);
		events.dispatch('goToParentProjectGroup');
		events.dispatch('openProjectGroup', { codeBlock: group });
		expect(matched(audio())[0].args).toEqual(['edited']);
	});
});
