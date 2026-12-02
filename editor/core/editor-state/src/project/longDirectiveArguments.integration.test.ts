import { EventEmitter } from 'node:events';
import { parseProjectSource } from '@8f4e/project-preparser';
import { expect, it, onTestFinished } from 'vitest';
import initializeEditorState, {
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
	expect(firstLabel).toMatch(/^\[long:\d+\]$/);
	expect(secondLabel).toMatch(/^\[long:\d+\]$/);
	expect(voice.code).toContain(`; - ${firstLabel}`);
	expect(voice.displayModel.lines.map(line => line.text)).toContain(`; - ${firstLabel}`);
	expect(state.project.longDirectiveArguments.get(firstLabel)).toBe(first);
	expect(state.project.longDirectiveArguments.get(secondLabel)).toBe(second);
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
		{ codeBlockId: block('settings').creationIndex, lineNumber: 1, message: 'Unknown directive argument [long:999]' },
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
