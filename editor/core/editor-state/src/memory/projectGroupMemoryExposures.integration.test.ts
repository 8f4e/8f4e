import { EventEmitter } from 'node:events';
import { compileProject, parseProjectSource } from '@8f4e/compiler';
import { TEST_GRID_SIZE } from '@8f4e/editor-state-testing';
import { ErrorCode, getProjectGroups } from '@8f4e/language-spec';
import { expect, it } from 'vitest';
import initState, {
	applyCodeBlockSourceEdits,
	createEditorCommandApi,
	getEditorBlockId,
	serializeToProject,
	setGridSize,
} from '~/index';
import { isProjectGroupCodeBlock } from '../project/blocks/isProjectGroupCodeBlock';
import { insertCodeBlocks } from '../project/insertCodeBlocks';
import getCodeBlockMemoryScope from './getCodeBlockMemoryScope';
import { getProjectGroupMemoryExposures } from './projectGroupMemoryExposures';
import { resolveMemoryAddress } from './resolveMemoryIdentifier';
import resolveMemoryTarget from './resolveMemoryTarget';

const source = `8f4e/v1
entry main
group patch
expose output &source:first
note inspector
; @hex &output
noteEnd
entry main
module source
float first 1
float second 2
moduleEnd
entryEnd
groupEnd
group sibling
expose output &source:value
entry main
module source
float value 4
moduleEnd
entryEnd
groupEnd
module consumer
float& input &patch:output
float& otherInput &sibling:output
moduleEnd
entryEnd
note description
Original
noteEnd`;

function setup() {
	const emitter = new EventEmitter();
	const events = { on: emitter.on.bind(emitter), off: emitter.off.bind(emitter), dispatch: emitter.emit.bind(emitter) };
	const store = initState(events, { callbacks: {} });
	events.dispatch('loadProject', { project: parseProjectSource(source) });
	const state = store.getState();
	const group = () =>
		state.project.rootLevel.blocks.filter(isProjectGroupCodeBlock).find(block => block.name === 'patch')!;
	const serialize = () => serializeToProject(state);
	return { store, state, events, group, serialize };
}

it('requires qualified memory addresses on notes at the root and inside a group', async () => {
	const test = setup();
	try {
		const compiled = await compileProject(test.serialize());
		test.state.compiler.result = { ...test.state.compiler.result, ...compiled };
		const group = test.group();
		const accepted = compiled.projectMemoryExposuresByGroupPath.patch[0];
		const nestedNote = group.childLevel!.blocks.find(block => block.name === 'inspector')!;
		const rootNote = test.state.project.rootLevel.blocks.find(block => block.name === 'description')!;
		for (const [note, address] of [
			[nestedNote, '&source:first'],
			[rootNote, '&patch:output'],
		] as const) {
			const scope = getCodeBlockMemoryScope(note);
			expect(resolveMemoryAddress(test.state, scope, '&output')).toBeUndefined();
			expect(resolveMemoryAddress(test.state, scope, address)?.memory).toBe(accepted.targetMemory);
			expect(getProjectGroupMemoryExposures(note, test.state)).toEqual([]);
		}
		expect(resolveMemoryAddress(test.state, getCodeBlockMemoryScope(group), '&output')?.memory).toBe(
			accepted.targetMemory
		);
		expect(getProjectGroupMemoryExposures(group, test.state)).toEqual([accepted]);
	} finally {
		test.store.dispose();
	}
});

it('shares current source exposure metadata while leaving accepted targets in place until recompilation', async () => {
	const test = setup();
	try {
		const compiled = await compileProject(test.serialize());
		test.state.compiler.result = { ...test.state.compiler.result, ...compiled };
		const accepted = compiled.projectMemoryExposuresByGroupPath.patch[0];
		expect(getProjectGroupMemoryExposures(test.group(), test.state)[0]).toBe(accepted);
		const resolveOutput = () => resolveMemoryTarget(test.state, { kind: 'project', groupPath: '' }, 'patch:output');
		expect(resolveOutput()?.memory).toBe(accepted.targetMemory);

		const code = ['group patch', '; changed position and target', 'expose output &source:second', 'groupEnd'];
		applyCodeBlockSourceEdits(test.store, [{ codeBlock: test.group(), code }]);
		expect(getProjectGroupMemoryExposures(test.group(), test.state)[0]).toMatchObject({
			lineNumber: 2,
			targetMemory: accepted.targetMemory,
		});
		expect(resolveOutput()?.memory).toBe(accepted.targetMemory);
		const serialized = test.serialize();
		const exposures = getProjectGroups(serialized)[0].exposures;
		expect(exposures).toBe(test.group().projectMemoryExposures);
		expect(exposures).toEqual([
			{ name: 'output', targetModuleName: 'source', targetMemoryName: 'second', lineNumber: 2 },
		]);
		const recompiled = await compileProject(serialized);
		test.state.compiler.result = { ...test.state.compiler.result, ...recompiled };
		const recompiledTarget = recompiled.projectMemoryExposuresByGroupPath.patch[0].targetMemory;
		expect(recompiledTarget.name).toBe('second');
		expect(resolveOutput()?.memory).toBe(recompiledTarget);

		applyCodeBlockSourceEdits(test.store, [
			{ codeBlock: test.group(), code: ['group patch', 'expose output', 'groupEnd'] },
		]);
		expect(getProjectGroups(test.serialize())[0]).toMatchObject({
			code: ['group patch', 'expose output', 'groupEnd'],
			entryExposures: [],
			exposures: [],
		});
		expect(getProjectGroupMemoryExposures(test.group(), test.state)).toEqual([]);
		expect(exposures[0].targetMemoryName).toBe('second');
	} finally {
		test.store.dispose();
	}
});

it('serializes initialized exposure lists directly and preserves earlier snapshots across source edits', () => {
	const test = setup();
	try {
		const group = test.group();
		const firstProject = test.serialize();
		const [firstSerializedGroup] = getProjectGroups(firstProject);
		const firstMemoryExposures = group.projectMemoryExposures;
		const firstEntryExposures = group.projectEntryExposures;

		expect(firstSerializedGroup.exposures).toBe(firstMemoryExposures);
		expect(firstSerializedGroup.entryExposures).toBe(firstEntryExposures);
		expect(firstEntryExposures).toEqual([]);

		applyCodeBlockSourceEdits(test.store, [
			{
				codeBlock: group,
				code: ['group patch', 'expose output &source:second', 'expose tick entry main', 'groupEnd'],
			},
		]);

		const secondProject = test.serialize();
		const [secondSerializedGroup] = getProjectGroups(secondProject);
		expect(secondSerializedGroup.exposures).toBe(group.projectMemoryExposures);
		expect(secondSerializedGroup.entryExposures).toBe(group.projectEntryExposures);
		expect(group.projectEntryExposures).toHaveLength(1);
		expect(firstSerializedGroup.exposures).toBe(firstMemoryExposures);
		expect(firstSerializedGroup.entryExposures).toBe(firstEntryExposures);
		expect(firstSerializedGroup.exposures[0].targetMemoryName).toBe('first');
		expect(firstSerializedGroup.entryExposures).toEqual([]);
	} finally {
		test.store.dispose();
	}
});

it('prepares exposure declarations for inserted and restored groups before publication', () => {
	const test = setup();
	try {
		setGridSize(test.state, test.events, TEST_GRID_SIZE);
		test.events.dispatch('enterEditMode');
		const [inserted] = insertCodeBlocks(test.store, {
			x: 0,
			y: 0,
			blocks: [
				{
					code: ['group pasted', 'expose output &source:first', 'expose tick entry main', 'groupEnd'],
					gridCoordinates: { x: 0, y: 0 },
					childLevel: { entries: [], blocks: [] },
				},
			],
		});
		if (!inserted) throw new Error('Expected inserted project group');
		if (!isProjectGroupCodeBlock(inserted)) throw new Error('Expected inserted project group');
		expect(inserted.projectMemoryExposures.map(exposure => exposure.name)).toEqual(['output']);
		expect(inserted.projectEntryExposures.map(exposure => exposure.name)).toEqual(['tick']);

		const original = test.store.projectTransactions.capture();
		applyCodeBlockSourceEdits(test.store, [{ codeBlock: inserted, code: ['group pasted', 'groupEnd'] }]);
		test.store.projectTransactions.restore(original);

		const restored = test.state.project.rootLevel.blocks
			.filter(isProjectGroupCodeBlock)
			.find(block => block.name === 'pasted');
		if (!restored) throw new Error('Expected restored project group');
		expect(restored.projectMemoryExposures.map(exposure => exposure.name)).toEqual(['output']);
		expect(restored.projectEntryExposures.map(exposure => exposure.name)).toEqual(['tick']);
	} finally {
		test.store.dispose();
	}
});

it('keeps settled exposure records current and preserves compiler diagnostics for unresolved targets', async () => {
	const test = setup();
	test.events.dispatch('enterEditMode');
	const { handle, dispose } = createEditorCommandApi(test.store, test.events);
	try {
		const note = test.state.project.rootLevel.blocks.find(block => block.name === 'description')!;
		handle.applyEdits({
			expectedRevision: handle.getRevision(),
			edits: [{ type: 'update', blockId: getEditorBlockId(note), code: ['note description', 'Edited', 'noteEnd'] }],
		});
		expect(getProjectGroups(test.serialize())[0].exposures[0].targetMemoryName).toBe('first');

		const code = ['group patch', '', 'expose output &source:missing', 'groupEnd'];
		handle.applyEdits({
			expectedRevision: handle.getRevision(),
			edits: [{ type: 'update', blockId: getEditorBlockId(test.group()), code }],
		});
		const project = test.serialize();
		expect(getProjectGroups(project)[0].exposures).toEqual([
			{ name: 'output', targetModuleName: 'source', targetMemoryName: 'missing', lineNumber: 2 },
		]);
		await expect(compileProject(project)).rejects.toMatchObject({
			diagnostic: {
				code: ErrorCode.INVALID_PROJECT_MEMORY_EXPOSURE_TARGET,
				location: { kind: 'block', projectBlockId: test.group().creationIndex, projectGroupPath: '', lineNumber: 2 },
			},
		});
	} finally {
		dispose();
		test.store.dispose();
	}
});

it('preserves root references to a group through API edits and snapshot restoration while it is open', async () => {
	const test = setup();
	test.events.dispatch('enterEditMode');
	const { handle, navigation, dispose } = createEditorCommandApi(test.store, test.events);
	try {
		const readExposures = (project: ReturnType<typeof test.serialize>) =>
			getProjectGroups(project).map(({ name, exposures }) => ({ name, exposures }));
		const expectedExposures = readExposures(test.serialize());
		expect(expectedExposures.map(({ name, exposures }) => [name, exposures.length])).toEqual([
			['patch', 1],
			['sibling', 1],
		]);
		navigation.openGroup(getEditorBlockId(test.group()));
		const activeLevel = () => test.state.project.activeLevel;
		const expectRestoredGroup = async (defaultValue: number) => {
			expect(activeLevel().path).toBe('patch');
			const project = test.serialize();
			expect(readExposures(project)).toEqual(expectedExposures);
			const compiled = await compileProject(project);
			const { targetMemory } = compiled.compiledModules.consumer.referenceSlots.input;
			expect(compiled.memoryDefaultsByModuleId['patch/source'][targetMemory.id].value).toBe(defaultValue);
		};

		const original = test.store.projectTransactions.capture();
		const block = activeLevel().blocks.find(block => block.name === 'source')!;
		handle.applyEdits({
			expectedRevision: handle.getRevision(),
			edits: [
				{ type: 'update', blockId: getEditorBlockId(block), code: ['module source', 'float first 3', 'moduleEnd'] },
			],
		});
		await expectRestoredGroup(3);

		const edited = test.store.projectTransactions.capture();
		test.store.projectTransactions.restore(original);
		await expectRestoredGroup(1);

		test.store.projectTransactions.restore(edited);
		await expectRestoredGroup(3);
	} finally {
		dispose();
		test.store.dispose();
	}
});
