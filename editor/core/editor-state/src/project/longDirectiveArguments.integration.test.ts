import { EventEmitter } from 'node:events';
import { parseProjectSource } from '@8f4e/project-preparser';
import { expect, it, onTestFinished } from 'vitest';
import initializeEditorState from '~/__tests__/helpers/configState';
import {
	matchRuntimeDirectives,
	serializeCodeBlocks,
	serializeProjectLevel,
	serializeToProject,
	setGridSize,
} from '../index';

const first = 'a'.repeat(100);
const second = 'b'.repeat(150);

function setup() {
	const emitter = new EventEmitter();
	const events = { on: emitter.on.bind(emitter), off: emitter.off.bind(emitter), dispatch: emitter.emit.bind(emitter) };
	const store = initializeEditorState(events, { callbacks: {} });
	onTestFinished(store.dispose);
	const state = store.getState();
	setGridSize(state, events, { vGrid: 8, hGrid: 16 });
	const load = (source: string) => store.projectTransactions.load(parseProjectSource(source));
	const block = (name: string) => state.project.rootLevel.blocks.find(block => block.name === name)!;
	return { store, state, load, block };
}

it('keeps long arguments compact in every project level and compiler input, but expands portable project and clipboard data', () => {
	const { store, state, load, block } = setup();
	store.registerConfigSchemas({ test: { root: 'test', schema: { type: 'string' } } });
	load(`8f4e/v1
note settings
; @config test ${first}
noteEnd
entry main
group audio
; @future ${second}
entry main
module voice
; @future
; - ${first}
moduleEnd
entryEnd
groupEnd
entryEnd`);
	const settings = block('settings');
	const group = block('audio');
	const voice = group.childLevel!.blocks.find(block => block.name === 'voice')!;
	const firstLabel = settings.code[1].split(' ')[3];
	const secondLabel = group.code[1].split(' ')[2];
	const voiceLabel = voice.code[2].split(' ')[2];
	expect(firstLabel).toMatch(/^\[long:\d+\]$/);
	expect(secondLabel).toMatch(/^\[long:\d+\]$/);
	expect(voiceLabel).toMatch(/^\[long:\d+\]$/);
	expect(voiceLabel).not.toBe(firstLabel);
	expect(voice.code).toContain(`; - ${voiceLabel}`);
	expect(voice.displayModel.lines.map(line => line.text)).toContain(`; - ${voiceLabel}`);
	expect(state.project.longDirectiveArguments.get(firstLabel)).toBe(first);
	expect(state.project.longDirectiveArguments.get(secondLabel)).toBe(second);
	expect(state.project.longDirectiveArguments.get(voiceLabel)).toBe(first);
	expect(state.project.longDirectiveArguments.size).toBe(3);
	expect(state.editorConfig).toEqual({ test: first });
	expect(voice.parsedDirectives[0].args).toEqual([first]);
	expect(JSON.stringify(serializeProjectLevel(state.project.rootLevel))).not.toContain(first);
	expect(JSON.stringify(serializeProjectLevel(state.project.rootLevel))).not.toContain(second);
	expect(JSON.stringify(serializeProjectLevel(state.project.rootLevel))).toContain(firstLabel);
	const portable = serializeToProject(state);
	expect(JSON.stringify(portable)).toContain(first);
	expect(JSON.stringify(portable)).toContain(second);
	expect(JSON.stringify(portable)).not.toContain('[long:');
	const [copied] = serializeCodeBlocks([group], group, state.project.longDirectiveArguments);
	expect(copied.code).toContain(`; @future ${second}`);
	expect(copied.childLevel!.blocks.find(block => block.code[0] === 'module voice')!.code).toContain(`; - ${first}`);
	const previousBucket = state.project.longDirectiveArguments;
	store.projectTransactions.load(portable);
	expect(state.project.longDirectiveArguments).not.toBe(previousBucket);
	expect(serializeToProject(state)).toEqual(portable);
});

it('retains loaded values for history, leaves edited arguments inline and clears the bucket on replacement', () => {
	const { store, state, load, block } = setup();
	load(`8f4e/v1\nnote settings\n; @future ${first}\nnoteEnd\nnote other\n; @future ${second}\nnoteEnd`);
	const before = store.projectTransactions.capture();
	const firstLabel = block('settings').code[1].split(' ')[2];
	const secondLabel = block('other').code[1].split(' ')[2];
	const edited = 'c'.repeat(200);
	const bucket = state.project.longDirectiveArguments;
	const update = (value: string) =>
		store.projectTransactions.apply({
			updates: [{ codeBlock: block('settings'), code: ['note settings', `; @future ${value}`, 'noteEnd'] }],
		});
	expect(update(firstLabel).changed).toBe(false);
	expect(update(edited).changed).toBe(true);
	expect(block('settings').code[1]).toBe(`; @future ${edited}`);
	const after = store.projectTransactions.capture();
	expect(firstLabel).not.toBe(secondLabel);
	expect(state.project.longDirectiveArguments.get(firstLabel)).toBe(first);
	expect(state.project.longDirectiveArguments.size).toBe(2);
	store.projectTransactions.restore(before);
	expect(block('settings').code[1]).toBe(`; @future ${firstLabel}`);
	expect(block('settings').parsedDirectives[0].args).toEqual([first]);
	store.projectTransactions.restore(after);
	expect(block('settings').code[1]).toBe(`; @future ${edited}`);
	expect(block('settings').parsedDirectives[0].args).toEqual([edited]);
	expect(state.project.longDirectiveArguments).toBe(bucket);
	update(firstLabel);
	expect(block('settings').parsedDirectives[0].args).toEqual([first]);
	update('[long:999]');
	expect(state.codeErrors['runtime-directives']).toEqual([
		{
			codeBlockId: block('settings').creationIndex,
			projectPath: block('settings').projectPath,
			lineNumber: 1,
			message: 'Unknown directive argument [long:999]',
		},
	]);
	expect(serializeToProject(state).notes[0].code[1]).toBe('; @future [long:999]');
	update(secondLabel);
	expect(state.codeErrors['runtime-directives']).toEqual([]);
	update(edited);
	store.projectTransactions.load(serializeToProject(state));
	expect(block('settings').code[1]).toMatch(/^; @future \[long:\d+\]$/);
	expect(block('settings').parsedDirectives[0].args).toEqual([edited]);
	load(`8f4e/v1\nnote replacement\n; @future ${firstLabel} ${second}\nnoteEnd`);
	expect(state.project.longDirectiveArguments.has(firstLabel)).toBe(false);
	expect(state.project.longDirectiveArguments.size).toBe(1);
	expect(state.codeErrors['runtime-directives']).toHaveLength(1);
});

it('replaces values in place and settles every referring directive without changing compiler input or source history', () => {
	const { store, state, load, block } = setup();
	store.registerConfigSchemas({ test: { root: 'test', schema: { type: 'string' } } });
	load(`8f4e/v1
note settings
; @config test ${first}
noteEnd
note other
; @future ${first}
noteEnd
entry main
group audio
entry main
module voice
; @future
; - short
moduleEnd
entryEnd
groupEnd
entryEnd`);
	const settings = block('settings');
	const other = block('other');
	const voice = block('audio').childLevel!.blocks.find(block => block.name === 'voice')!;
	const reference = settings.parsedDirectives[0].longArgumentReferences![1]!;
	const otherReference = other.parsedDirectives[0].longArgumentReferences![0]!;
	store.projectTransactions.apply({
		updates: [{ codeBlock: voice, code: ['module voice', '; @future', `; - ${reference}`, 'moduleEnd'] }],
	});
	const before = store.projectTransactions.capture();
	const revision = state.projectChange.revision;
	const compilerRevision = state.compilerInputRevision;
	const bucket = state.project.longDirectiveArguments;
	const changes: string[] = [];
	store.subscribe('projectChange', () => changes.push(voice.parsedDirectives[0].args[0]));
	const edit = () =>
		store.projectTransactions.setDirectiveArguments([
			{ codeBlock: settings, directive: settings.parsedDirectives[0], argumentIndex: 1, value: second },
		]);
	const changed = edit();
	expect(changed).toBe(true);
	expect(state.projectChange).toEqual({ revision: revision + 1, kind: 'longArgument' });
	expect(state.compilerInputRevision).toBe(compilerRevision);
	expect(changes).toEqual([second]);
	expect(state.project.longDirectiveArguments).toBe(bucket);
	expect(bucket.size).toBe(2);
	expect(bucket.get(reference)).toBe(second);
	expect(bucket.get(otherReference)).toBe(first);
	expect(settings.parsedDirectives[0].args).toEqual(['test', second]);
	expect(other.parsedDirectives[0].args).toEqual([first]);
	expect(state.editorConfig).toEqual({ test: second });
	expect(store.projectTransactions.capture()).toEqual(before);
	expect(serializeToProject(state).notes.find(note => note.code[0] === 'note settings')!.code[1]).toBe(
		`; @config test ${second}`
	);
	expect(edit()).toBe(false);
	expect(state.projectChange.revision).toBe(revision + 1);
	store.projectTransactions.restore(before);
	expect(block('settings').parsedDirectives[0].args).toEqual(['test', second]);
});

it('lets plugins allocate independent references without resolving previously authored missing labels', () => {
	const { store, state, load, block } = setup();
	load('8f4e/v1\nnote settings\n; @future [long:0]\nnoteEnd');
	store.projectTransactions.apply({
		updates: [{ codeBlock: block('settings'), code: ['note settings', '; @future [long:1]', 'noteEnd'] }],
		inserts: [
			{
				targetLevel: state.project.rootLevel,
				source: {
					code: ['group audio', 'groupEnd'],
					childLevel: {
						entries: [],
						blocks: [{ code: ['note payload', '; @future', '; - [long:2]', 'noteEnd'] }],
					},
				},
			},
		],
	});
	const revision = state.projectChange.revision;
	expect(state.codeErrors['runtime-directives']).toHaveLength(2);
	const settings = block('settings');
	const directive = settings.parsedDirectives[0];
	store.projectTransactions.setDirectiveArguments([
		{ codeBlock: settings, directive, argumentIndex: 0, value: first },
		{ codeBlock: settings, directive, argumentIndex: 1, value: first },
	]);
	const [firstReference, secondReference] = settings.parsedDirectives[0].longArgumentReferences!;
	expect(firstReference).toBe('[long:3]');
	expect(secondReference).toBe('[long:4]');
	expect(state.projectChange.revision).toBe(revision + 1);
	expect(block('settings').parsedDirectives[0].args).toEqual([first, first]);
	expect(block('settings').parsedDirectives[0].longArgumentReferences).toEqual([firstReference, secondReference]);
	expect(block('settings').code[1]).toBe(`; @future ${firstReference} ${secondReference}`);
	expect(state.codeErrors['runtime-directives']).toEqual([
		{
			codeBlockId: block('audio').childLevel!.blocks[0].creationIndex,
			projectPath: block('audio').childLevel!.blocks[0].projectPath,
			lineNumber: 1,
			message: 'Unknown directive argument [long:2]',
		},
	]);
	expect(serializeToProject(state).notes[0].code[1]).toBe(`; @future ${first} ${first}`);
});

it('applies the same 64-character threshold to programmatic argument edits as to project loading', () => {
	const { store, state, load, block } = setup();
	load('8f4e/v1\nnote settings\n; @future short\nnoteEnd');
	const settings = block('settings');
	const setValue = (value: string) =>
		store.projectTransactions.setDirectiveArguments([
			{ codeBlock: settings, directive: settings.parsedDirectives[0], argumentIndex: 0, value },
		]);
	const atLimit = 'a'.repeat(64);
	const overLimit = 'a'.repeat(65);
	const compilerRevision = state.compilerInputRevision;
	const revision = state.projectChange.revision;
	expect(setValue(atLimit)).toBe(true);
	expect(settings.code[1]).toBe(`; @future ${atLimit}`);
	expect(state.project.longDirectiveArguments.size).toBe(0);
	expect(state.projectChange).toEqual({ revision: revision + 1, kind: 'edit', history: 'debounced' });
	expect(state.compilerInputRevision).toBe(compilerRevision + 1);
	expect(setValue(overLimit)).toBe(true);
	const reference = settings.parsedDirectives[0].longArgumentReferences![0]!;
	expect(settings.code[1]).toBe(`; @future ${reference}`);
	expect(state.project.longDirectiveArguments.get(reference)).toBe(overLimit);
	expect(state.projectChange).toEqual({ revision: revision + 2, kind: 'edit', history: 'debounced' });
	expect(state.compilerInputRevision).toBe(compilerRevision + 2);
	expect(setValue('short again')).toBe(true);
	expect(settings.code[1]).toBe(`; @future ${reference}`);
	expect(state.project.longDirectiveArguments.get(reference)).toBe('short again');
	expect(state.projectChange).toEqual({ revision: revision + 3, kind: 'longArgument' });
	expect(state.compilerInputRevision).toBe(compilerRevision + 2);
});

it('settles mixed inline and reference edits across multiple directives in one ordinary source transaction', () => {
	const { store, state, load, block } = setup();
	load(`8f4e/v1\nnote settings\n; @future name\n; - ${first}\n; @f short\n; - remove\nnoteEnd`);
	const settings = block('settings');
	const [one, two] = matchRuntimeDirectives(settings.parsedDirectives, [{ name: 'future', aliases: ['f'] }]);
	const reference = one.longArgumentReferences![1]!;
	const revision = state.projectChange.revision;
	const compilerRevision = state.compilerInputRevision;
	const changes: string[][] = [];
	store.subscribe('projectChange', () =>
		changes.push(settings.parsedDirectives.map(directive => directive.args.join(' ')))
	);
	expect(
		store.projectTransactions.setDirectiveArguments(
			[
				{ codeBlock: settings, directive: one, argumentIndex: 0, value: 'renamed' },
				{ codeBlock: settings, directive: one, argumentIndex: 1, value: second },
				{ codeBlock: settings, directive: two, argumentIndex: 1 },
				{ codeBlock: settings, directive: two, argumentIndex: 2, value: 'appended' },
			],
			{ history: 'checkpoint' }
		)
	).toBe(true);
	expect(settings.code).toEqual(['note settings', `; @future renamed ${reference}`, '; @f short appended', 'noteEnd']);
	expect(state.projectChange).toEqual({ revision: revision + 1, kind: 'edit', history: 'checkpoint' });
	expect(state.compilerInputRevision).toBe(compilerRevision + 1);
	expect(changes).toEqual([[`renamed ${second}`, 'short appended']]);
	expect(state.project.longDirectiveArguments.get(reference)).toBe(second);
	expect(
		store.projectTransactions.setDirectiveArguments([
			{ codeBlock: settings, directive: settings.parsedDirectives[0], argumentIndex: 0, value: 'renamed' },
			{ codeBlock: settings, directive: settings.parsedDirectives[0], argumentIndex: 1, value: second },
			{ codeBlock: settings, directive: settings.parsedDirectives[1], argumentIndex: 2 },
		])
	).toBe(false);
	expect(state.projectChange.revision).toBe(revision + 1);
});

it('leaves newly inserted group wrappers and nested blocks inline until the project is loaded again', () => {
	const { store, state, load, block } = setup();
	load('8f4e/v1');
	const nestedCode = ['note payload', `; @future ${second}`, 'noteEnd'];
	const groupCode = ['group audio', `; @future ${first}`, 'groupEnd'];
	const [group] = store.projectTransactions.apply({
		inserts: [
			{
				targetLevel: state.project.rootLevel,
				source: { code: groupCode, childLevel: { entries: [], blocks: [{ code: nestedCode }] } },
			},
		],
	}).insertedBlocks;
	expect(group.code).toEqual(groupCode);
	expect(group.childLevel!.blocks[0].code).toEqual(nestedCode);
	expect(state.project.longDirectiveArguments.size).toBe(0);
	store.projectTransactions.load(serializeToProject(state));
	expect(block('audio').code[1]).toMatch(/^; @future \[long:\d+\]$/);
	expect(block('audio').childLevel!.blocks[0].code[1]).toMatch(/^; @future \[long:\d+\]$/);
});
