import { parseProjectSource } from '@8f4e/compiler';
import { createPluginTestHarness } from '@8f4e/editor-plugin-testing';
import { compileCurrentProject } from '@8f4e/editor-plugin-testing/compile';
import { compileTestProgram } from '@8f4e/editor-plugin-testing/program';
import { applyCodeBlockSourceEdits, deleteCodeBlocks, isProjectGroupCodeBlock, setGridSize } from '@8f4e/editor-state';
import { TEST_GRID_SIZE } from '@8f4e/editor-state-testing';
import type { EditorCodeBlock } from '@8f4e/editor-state-types';
import { ALLOCATION_UNIT_BYTE_SIZE } from '@8f4e/language-spec';
import type { FrameContext } from '@8f4e/web-ui';
import { afterEach, describe, expect, it } from 'vitest';
import { createFrameBlockPositionsFixture } from './__tests__/blockPositionsFixture';
import { createWireConnections, type WireConnectionVisitor } from './connections';

const source = `8f4e/v1
entry main
module source
; @pos 50 1
float output 1
moduleEnd
module sink
; @pos 2 1
float* input &source:output
moduleEnd
entryEnd`;

const cleanups: Array<() => void> = [];

afterEach(() => {
	while (cleanups.length) cleanups.pop()!();
});

async function setup(text = source, gridReady = true) {
	const { project, compiled, memoryViews } = await compileTestProgram(text);
	const { store, state, events, publishCompileResult, dispose } = createPluginTestHarness(
		{ getWordFromMemory: address => memoryViews.int32[address] },
		{ gridSize: gridReady ? undefined : null }
	);
	cleanups.push(dispose);
	const connections = createWireConnections(store, events);
	cleanups.push(connections.dispose);
	events.dispatch('loadProject', { project });
	publishCompileResult(compiled, state.compilerInputRevision);
	const readConnections = ({
		viewport = state.viewport,
		blockPositions = createFrameBlockPositionsFixture(state, viewport),
	}: Partial<Pick<FrameContext, 'viewport' | 'blockPositions'>> = {}) => {
		const endpoints: Array<Parameters<WireConnectionVisitor>> = [];
		connections.visit({ state, viewport, memoryViews, blockPositions }, (...endpoint) => endpoints.push(endpoint));
		return endpoints;
	};
	return { store, state, events, memoryViews, readConnections, publishCompileResult };
}

describe('wire connections', () => {
	it('positions wire endpoints after another plugin adds rows', async () => {
		const { state, store, readConnections } = await setup();
		const sink = state.project.activeLevel.blocks.find(block => block.name === 'sink')!;
		const { hGrid, y } = state.viewport;
		const contribution = store.layout.createContribution();
		cleanups.push(contribution.dispose);
		contribution.update(sink, { gaps: [{ sourceLineIndex: 1, heightInRows: 2 }] });
		expect(readConnections()).toHaveLength(1);
		expect(readConnections()[0][1]).toBe(sink.y + Math.round(4.5 * hGrid) - y);
	});

	it('rounds wire anchors to whole pixels for odd font dimensions', async () => {
		const { state, events, readConnections } = await setup();
		state.viewport.vGrid = 9;
		state.viewport.hGrid = 17;
		events.dispatch('gridSizeChanged');
		const blocks = state.project.activeLevel.blocks;
		const sourceBlock = blocks.find(block => block.name === 'source')!;
		const sink = blocks.find(block => block.name === 'sink')!;
		const { x, y } = state.viewport;
		expect(readConnections()).toEqual([
			[
				sink.x + 14 - x,
				sink.y + 43 - y,
				sourceBlock.x + sourceBlock.width - 13 - x,
				sourceBlock.y + 43 - y,
				false,
				false,
			],
		]);
	});

	it.each([0, 80])('resolves offscreen pointer and fixed reference wires to byte address %i', async byteAddress => {
		const { state, memoryViews, publishCompileResult, readConnections } = await setup(`8f4e/v1
entry main
module producer
; @pos -1000 1
float output 1
moduleEnd
module sink
; @pos 1000 1
float* input &producer:output
float& fixed &producer:output
moduleEnd
entryEnd`);
		const { compiled, inputRevision } = await compileCurrentProject(state, {
			startingMemoryAllocationUnitAddress: byteAddress / ALLOCATION_UNIT_BYTE_SIZE,
		});
		publishCompileResult(compiled, inputRevision);
		const { producer, sink } = compiled.memoryPlan.modules;
		expect(producer.memory.output.byteAddress).toBe(byteAddress);
		const { allocationUnitAddress } = sink.memory.input;
		memoryViews.int32[allocationUnitAddress] = byteAddress;
		const wires = readConnections();
		expect(wires).toHaveLength(2);
		expect(wires[0].slice(2, 4)).toEqual(wires[1].slice(2, 4));

		memoryViews.int32[allocationUnitAddress] = 123456;
		expect(readConnections()).toEqual([wires[1]]);
		memoryViews.int32[allocationUnitAddress] = byteAddress;
		expect(readConnections()).toEqual(wires);
	});

	it('wires a function slot to the declared output when two declarations share an address', async () => {
		const { store, state, memoryViews, readConnections, publishCompileResult } = await setup(`8f4e/v1
function consume
; @pos 2 12
#impure
int& input &source:0
functionEnd
entry main
module source
; @pos 40 2
int[] empty 0
int value 7
moduleEnd
entryEnd`);
		const { activeLevel } = state.project;
		const fn = activeLevel.blocks.find(block => block.name === 'consume')!;
		const sourceBlock = activeLevel.blocks.find(block => block.name === 'source')!;
		const { empty, value } = state.compiler.result.memoryPlan.modules.source.memory;
		expect(empty.byteAddress).toBe(value.byteAddress);
		const { x, y, vGrid, hGrid } = state.viewport;
		const expected = [
			fn.x + Math.round(1.5 * vGrid) - x,
			fn.y + Math.round(3.5 * hGrid) - y,
			sourceBlock.x + Math.round(sourceBlock.width - 1.5 * vGrid) - x,
			sourceBlock.y + Math.round(2.5 * hGrid) - y,
			false,
			false,
		];
		expect(readConnections()).toEqual([expected]);

		memoryViews.int32.fill(-1);
		activeLevel.selectedBlock = fn;
		expect(readConnections()).toEqual([[...expected.slice(0, 4), true, false]]);

		applyCodeBlockSourceEdits(store, [
			{ codeBlock: fn, code: fn.code.map(line => line.replace('&source:0', '&source:1')) },
		]);
		const { compiled, inputRevision } = await compileCurrentProject(state);
		publishCompileResult(structuredClone(compiled), inputRevision);
		expect(state.compiler.result.memoryPlan.modules.source.memory.value.byteAddress).toBe(empty.byteAddress);
		expect(readConnections()).toEqual([
			[...expected.slice(0, 3), sourceBlock.y + Math.round(3.5 * hGrid) - y, true, false],
		]);
	});

	it('updates a function wire when an edit rebinds or removes the slot', async () => {
		const { store, state, readConnections, publishCompileResult } = await setup(`8f4e/v1
function consume
#impure
float& input &bank:first
functionEnd
entry main
group bank
expose first &source:a
expose second &source:b
entry main
module source
float a 1
float b 2
moduleEnd
entryEnd
groupEnd
entryEnd`);
		const fn = state.project.activeLevel.blocks.find(block => block.name === 'consume')!;
		const group = state.project.activeLevel.blocks.find(block => block.name === 'bank')!;
		const { hGrid, y } = state.viewport;
		const outputRows = () => readConnections().map(connection => connection[3] - group.y + y);
		expect(outputRows()).toEqual([Math.round(1.5 * hGrid)]);

		applyCodeBlockSourceEdits(store, [
			{ codeBlock: fn, code: fn.code.map(line => line.replace('&bank:first', '&bank:second')) },
		]);
		const rebound = await compileCurrentProject(state);
		publishCompileResult(rebound.compiled, rebound.inputRevision);
		expect(outputRows()).toEqual([Math.round(2.5 * hGrid)]);

		applyCodeBlockSourceEdits(store, [{ codeBlock: fn, code: fn.code.filter(line => !line.startsWith('float& ')) }]);
		const removed = await compileCurrentProject(state);
		publishCompileResult(removed.compiled, removed.inputRevision);
		expect(readConnections()).toEqual([]);
	});

	it('wires fixed references to the bound exposure when aliases share storage', async () => {
		const { store, state, readConnections, publishCompileResult } = await setup(`8f4e/v1
function read
; @pos 2 4
#impure
int& value &bank:first
push *value
functionEnd int
entry main
group bank
; @pos 50 4
expose first &source:value
expose second &source:value
entry main
module source
int value 4
moduleEnd
entryEnd
groupEnd
module sink
; @pos 2 14
int& value &bank:second
moduleEnd
entryEnd`);
		const { blocks } = state.project.activeLevel;
		const fn = blocks.find(block => block.name === 'read')!;
		const sink = blocks.find(block => block.name === 'sink')!;
		const group = blocks.find(block => block.name === 'bank')!;
		const { hGrid, y } = state.viewport;
		const firstRow = Math.round(2.5 * hGrid);
		const secondRow = Math.round(3.5 * hGrid);
		const outputRow = (block: EditorCodeBlock, inputRow: number) =>
			readConnections()
				.filter(connection => connection[1] === block.y + Math.round((inputRow + 0.5) * hGrid) - y)
				.map(connection => connection[3] - group.y + y);
		expect(readConnections()).toHaveLength(2);
		expect(outputRow(fn, 3)).toEqual([firstRow]);
		expect(outputRow(sink, 2)).toEqual([secondRow]);

		applyCodeBlockSourceEdits(store, [
			{ codeBlock: fn, code: fn.code.map(line => line.replace('&bank:first', '&bank:second')) },
			{ codeBlock: sink, code: sink.code.map(line => line.replace('&bank:second', '&bank:first')) },
		]);
		const rebound = await compileCurrentProject(state);
		publishCompileResult(rebound.compiled, rebound.inputRevision);
		expect(outputRow(fn, 3)).toEqual([secondRow]);
		expect(outputRow(sink, 2)).toEqual([firstRow]);

		applyCodeBlockSourceEdits(store, [
			{ codeBlock: group, code: group.code.filter(line => !line.startsWith('expose first ')) },
		]);
		expect(outputRow(fn, 3)).toEqual([firstRow]);
		expect(outputRow(sink, 2)).toEqual([]);
	});

	it('uses the rendered origins for both endpoints, including offscreen blocks', async () => {
		const { state, readConnections } = await setup();
		const sourceBlock = state.project.activeLevel.blocks.find(block => block.name === 'source')!;
		const sink = state.project.activeLevel.blocks.find(block => block.name === 'sink')!;
		sourceBlock.x = -10000;
		const [original] = readConnections();
		const blockPositions = createFrameBlockPositionsFixture(state);
		const blocks = blockPositions.ordered.map(block =>
			block.codeBlock === sink
				? { ...block, x: block.x + 12, y: block.y + 20 }
				: { ...block, x: block.x - 35, y: block.y - 70 }
		);
		expect(
			readConnections({
				blockPositions: { ordered: blocks, byCodeBlock: new Map(blocks.map(block => [block.codeBlock, block])) },
			})
		).toEqual([[original[0] + 12, original[1] + 20, original[2] - 35, original[3] - 70, original[4], original[5]]]);
		expect(sourceBlock.x).toBe(-10000);
		expect(readConnections()).toEqual([original]);
		state.viewport.x += 20;
		state.viewport.y -= 8;
		sink.x += 5;
		expect(readConnections()).toEqual([
			[original[0] - 15, original[1] + 8, original[2] - 20, original[3] + 8, original[4], original[5]],
		]);
	});

	it('connects a double pointer to a pointer slot without a fixed reference', async () => {
		const { state, readConnections } = await setup(`8f4e/v1
entry main
module source
; @pos 30 2
int value 42
int* slot &value
moduleEnd
module sink
; @pos 2 12
int** input &source:slot
moduleEnd
entryEnd`);
		const sourceBlock = state.project.activeLevel.blocks.find(block => block.name === 'source')!;
		const sink = state.project.activeLevel.blocks.find(block => block.name === 'sink')!;
		const { vGrid, hGrid, x, y } = state.viewport;
		const endpoints = readConnections();
		expect(endpoints).toHaveLength(2);
		expect(endpoints[1].slice(0, 4)).toEqual([
			sink.x + Math.round(vGrid * 1.5) - x,
			sink.y + Math.round(hGrid * 2.5) - y,
			sourceBlock.x + Math.round(sourceBlock.width - vGrid * 1.5) - x,
			sourceBlock.y + Math.round(hGrid * 3.5) - y,
		]);
	});

	it.each(['root', 'group'])(
		'keeps wires on the active same-named output after selection changes in a %s',
		async scope => {
			const body = `module source
; @pos 20 2
float output 1
moduleEnd
module source
; @pos 60 2
float output 2
moduleEnd
module sink
; @pos 2 20
float* input &source:output
moduleEnd`;
			const text =
				scope === 'group'
					? `8f4e/v1\nentry main\ngroup voice\nentry main\n${body}\nentryEnd\ngroupEnd\nentryEnd`
					: `8f4e/v1\nentry main\n${body}\nentryEnd`;
			const { state, events, readConnections } = await setup(text);
			if (scope === 'group') {
				events.dispatch('openProjectGroup', {
					codeBlock: state.project.rootLevel.blocks.find(block => block.childLevel),
				});
			}
			events.dispatch('enterEditMode');
			const sources = state.project.activeLevel.blocks.filter(block => block.name === 'source');
			const [inactive, active] = sources;
			const sink = state.project.activeLevel.blocks.find(block => block.name === 'sink')!;
			const expectActiveWire = (highlighted: boolean) => {
				const endpoints = readConnections();
				expect(endpoints).toHaveLength(1);
				expect(endpoints[0][2]).toBe(
					active.x + Math.round(active.width - state.viewport.vGrid * 1.5) - state.viewport.x
				);
				expect(endpoints[0][4]).toBe(highlighted);
			};
			expectActiveWire(false);
			for (const block of [inactive, active, sink, inactive, active]) {
				events.dispatch('pointerdown', {
					x: block.x - state.viewport.x + 1,
					y: block.y - state.viewport.y + 1,
					movementX: 0,
					movementY: 0,
					buttons: 1,
					stopPropagation: false,
					canvasWidth: 800,
					canvasHeight: 600,
					altKey: false,
				});
				events.dispatch('pointerup');
				expectActiveWire(block !== inactive);
			}
		}
	);

	it('resolves inputs only for the active same-named module', async () => {
		const { state, readConnections } = await setup(`8f4e/v1
entry main
module source
; @pos 60 2
float output 2
moduleEnd
module sink
; @pos 2 2
float* input &source:output
moduleEnd
module sink
; @pos 2 20
float* input &source:output
moduleEnd
entryEnd`);
		const active = state.project.activeLevel.blocks.find(
			block => block.creationIndex === state.compiler.result.compiledModules.sink.ast.projectBlockId
		)!;
		const endpoints = readConnections();
		expect(endpoints).toHaveLength(1);
		expect(endpoints[0][0]).toBe(active.x + Math.round(state.viewport.vGrid * 1.5) - state.viewport.x);
	});

	it('removes obsolete outputs when blocks are deleted or the project is replaced', async () => {
		const { state, store, events, readConnections } = await setup();
		expect(readConnections()).toHaveLength(1);
		deleteCodeBlocks(store, [state.project.activeLevel.blocks.find(block => block.name === 'source')!]);
		expect(readConnections()).toHaveLength(0);
		events.dispatch('loadProject', { project: parseProjectSource(source) });
		expect(readConnections()).toHaveLength(1);
		events.dispatch('loadProject', { project: parseProjectSource('8f4e/v1\nentry main\nentryEnd') });
		expect(readConnections()).toHaveLength(0);
	});

	it('rebinds geometry and the output index when compilation changes memory addresses', async () => {
		const { state, store, memoryViews, readConnections, publishCompileResult } = await setup();
		const previousAddress = state.compiler.result.memoryPlan.modules.source.memory.output.byteAddress;
		const block = state.project.activeLevel.blocks.find(item => item.name === 'source')!;
		applyCodeBlockSourceEdits(store, [
			{ codeBlock: block, code: [...block.code.slice(0, 2), 'float _padding 0', ...block.code.slice(2)] },
		]);
		const { compiled, inputRevision } = await compileCurrentProject(state);
		publishCompileResult(compiled, inputRevision);
		const { source: compiledSource, sink } = compiled.memoryPlan.modules;
		const outputAddress = compiledSource.memory.output.byteAddress;
		expect(outputAddress).not.toBe(previousAddress);
		memoryViews.int32[sink.memory.input.allocationUnitAddress] = previousAddress;
		expect(readConnections()).toHaveLength(0);
		memoryViews.int32[sink.memory.input.allocationUnitAddress] = outputAddress;
		expect(readConnections()).toHaveLength(1);
		expect(readConnections()[0][3]).toBe(block.y + Math.round(3.5 * state.viewport.hGrid) - state.viewport.y);
	});

	it('uses compiler metadata accepted before the grid is available once layout settles', async () => {
		const { state, events, memoryViews, readConnections, publishCompileResult } = await setup(source, false);
		const { compiled, inputRevision } = await compileCurrentProject(state, {
			startingMemoryAllocationUnitAddress: 16,
		});
		publishCompileResult(compiled, inputRevision);
		const { source: compiledSource, sink } = compiled.memoryPlan.modules;
		memoryViews.int32[sink.memory.input.allocationUnitAddress] = compiledSource.memory.output.byteAddress;
		expect(readConnections()).toHaveLength(0);

		setGridSize(state, events, TEST_GRID_SIZE);
		expect(readConnections()).toHaveLength(1);
	});

	it.each(['inline', 'template'])(
		'resolves %s group exposures and rebuilds the index while navigating between project slices',
		async kind => {
			const contents = `entry main
module source
float value 1
moduleEnd
module innerSink
float* input &source:value
moduleEnd
entryEnd`;
			const definition = kind === 'template' ? `template voice\n${contents}\ntemplateEnd\n` : '';
			const { state, events, readConnections } = await setup(`8f4e/v1
${definition}entry main
group patch${kind === 'template' ? ' use voice' : ''}
expose output &source:value
${kind === 'template' ? '' : contents + '\n'}groupEnd
module outerSink
float* input &patch:output
moduleEnd
entryEnd`);
			const root = state.project.activeLevel.blocks;
			const group = root.find(block => block.name === 'patch')!;
			const outerSink = root.find(block => block.name === 'outerSink')!;
			const nested = group.childLevel!.blocks;
			const innerSink = nested.find(block => block.name === 'innerSink')!;
			const innerSource = nested.find(block => block.name === 'source')!;
			const expectConnection = (input: EditorCodeBlock, output: EditorCodeBlock) => {
				// Each fixture declaration is on its block's second source row.
				const { vGrid, hGrid, x, y } = state.viewport;
				expect(readConnections().map(call => call.slice(0, 4))).toEqual([
					[
						input.x + vGrid * 1.5 - x,
						input.y + hGrid * 1.5 - y,
						output.x + output.width - vGrid * 1.5 - x,
						output.y + hGrid * 1.5 - y,
					],
				]);
			};
			expectConnection(outerSink, group);
			events.dispatch('openProjectGroup', { codeBlock: group });
			expectConnection(innerSink, innerSource);
			events.dispatch('goToParentProjectGroup');
			expectConnection(outerSink, group);
		}
	);

	it('keeps the accepted target on its current exposure row during pending source edits', async () => {
		const test = await setup(`8f4e/v1
entry main
group patch
expose output &source:value
entry main
module source
float value 1
moduleEnd
entryEnd
groupEnd
module outerSink
float& input &patch:output
moduleEnd
entryEnd`);
		const { state, readConnections } = test;
		const group = state.project.activeLevel.blocks.find(block => block.name === 'patch')!;
		const outputY = () => readConnections().map(connection => connection[3] - group.y + state.viewport.y);
		const { hGrid } = state.viewport;
		expect(outputY()).toEqual([Math.round(1.5 * hGrid)]);

		applyCodeBlockSourceEdits(test.store, [
			{ codeBlock: group, code: [group.code[0], '', '', ...group.code.slice(1)] },
		]);
		expect(outputY()).toEqual([Math.round(3.5 * hGrid)]);

		applyCodeBlockSourceEdits(test.store, [
			{ codeBlock: group, code: group.code.filter(line => !line.startsWith('expose ')) },
		]);
		expect(outputY()).toEqual([]);
	});
});

describe('callable connections', () => {
	it('anchors a nested local entry wire to its title in the presented viewport', async () => {
		const { state, events, readConnections } = await setup(`8f4e/v1
signature pulse
signatureEnd
entry main
group voice
pass pulse
entry main
module scheduler
; @pos 2 12
fn& pulse emit pulseEntry
call emit
moduleEnd
entryEnd
entry pulseEntry
module counter
; @pos 60 2
int count
moduleEnd
entryEnd
groupEnd
entryEnd`);
		const group = state.project.activeLevel.blocks.find(block => block.name === 'voice')!;
		expect(readConnections()).toEqual([]);
		events.dispatch('openProjectGroup', { codeBlock: group });
		const level = state.project.activeLevel;
		const scheduler = level.blocks.find(block => block.name === 'scheduler')!;
		const target = level.blocks.find(block => block.name === 'counter')!;
		const title = state.project.entryBounds.find(bounds => bounds.entryName === 'pulseEntry')!;
		const viewport = { ...state.viewport, x: state.viewport.x + 17, y: state.viewport.y - 9 };
		const { x, y, vGrid, hGrid } = viewport;
		const coordinates = [
			scheduler.x + Math.round(1.5 * vGrid) - x,
			scheduler.y + Math.round(2.5 * hGrid) - y,
			title.x + Math.round(2.5 * vGrid) - x,
			title.y + Math.round(0.5 * hGrid) - y,
		];
		level.selectedBlock = undefined;
		expect(readConnections({ viewport })).toEqual([[...coordinates, false, true]]);
		level.selectedBlock = target;
		expect(readConnections({ viewport })).toEqual([[...coordinates, true, true]]);
		events.dispatch('goToParentProjectGroup');
		expect(readConnections()).toEqual([]);
	});

	it('connects each public alias to its declared entry port without reading memory', async () => {
		const { state, memoryViews, readConnections } = await setup(`8f4e/v1
signature tick
signatureEnd
entry main
group voice
; @pos 60 2
expose first entry advance
expose second entry advance
entry advance
module counter
int count
push count
add 1
store &count
moduleEnd
entryEnd
groupEnd
module scheduler
; @pos 2 2
fn& tick first voice:first
fn& tick second voice:second
call first
call second
moduleEnd
entryEnd`);
		const edges = readConnections();
		expect(edges).toHaveLength(2);
		expect(edges.map(edge => edge[5])).toEqual([true, true]);
		expect(edges[0][3]).not.toBe(edges[1][3]);
		memoryViews.int32.fill(-1);
		expect(readConnections()).toEqual(edges);
		const voice = state.project.activeLevel.blocks
			.filter(isProjectGroupCodeBlock)
			.find(block => block.name === 'voice')!;
		expect(voice.projectEntryExposures.map(exposure => exposure.name)).toEqual(['first', 'second']);
	});

	it('connects a fixed function binding to the selected overload', async () => {
		const { state, readConnections } = await setup(`8f4e/v1
signature transform
; @pos 2 18
param float value
signatureEnd float
function double
; @pos 60 12
param int value
push value
mul 2
functionEnd int
function double
; @pos 60 2
param float value
push value
mul 2.0
functionEnd float
entry main
module processor
; @pos 2 2
fn& transform shape double
call shape 0.5
drop
moduleEnd
entryEnd`);
		expect(readConnections()).toHaveLength(1);
		expect(readConnections()[0][5]).toBe(true);
		const target = state.project.activeLevel.blocks.find(
			block => block.blockType === 'function' && block.code.includes('param float value')
		)!;
		expect(readConnections()[0].slice(2, 4)).toEqual([
			target.x + Math.round(target.width - state.viewport.vGrid * 1.5) - state.viewport.x,
			target.y + Math.round(state.viewport.hGrid / 2) - state.viewport.y,
		]);
	});
});

it('keeps function and entry wires on their corresponding binding rows', async () => {
	const { state, readConnections } = await setup(`8f4e/v1
signature tick
signatureEnd
signature transform
param float value
signatureEnd float
function double
; @pos 60 2
param float value
push value
mul 2.0
functionEnd float
entry main
group counter
; @pos 60 14
expose tick entry advance
entry advance
module value
int count
moduleEnd
entryEnd
groupEnd
module scheduler
; @pos 3 9
fn& tick advance counter:tick
fn& transform shape double
call advance
call shape 0.5
drop
moduleEnd
entryEnd`);
	const scheduler = state.project.activeLevel.blocks.find(block => block.name === 'scheduler')!;
	const counter = state.project.activeLevel.blocks.find(block => block.name === 'counter')!;
	const fn = state.project.activeLevel.blocks.find(block => block.name === 'double')!;
	const edges = readConnections();
	expect(edges).toHaveLength(2);
	const halfRow = state.viewport.hGrid / 2;
	expect(edges[0][1]).toBe(scheduler.y + 2 * state.viewport.hGrid + halfRow - state.viewport.y);
	expect(edges[0][3]).toBe(counter.y + 2 * state.viewport.hGrid + halfRow - state.viewport.y);
	expect(edges[1][3]).toBe(fn.y + halfRow - state.viewport.y);
});
