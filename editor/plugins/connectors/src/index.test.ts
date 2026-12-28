import { PALETTE_INDICES } from '@8f4e/editor-palette';
import { createPluginTestHarness } from '@8f4e/editor-plugin-testing';
import { compileCurrentProject } from '@8f4e/editor-plugin-testing/compile';
import { createDrawContextMock } from '@8f4e/editor-plugin-testing/drawing';
import { compileTestProgram } from '@8f4e/editor-plugin-testing/program';
import { applyCodeBlockSourceEdits } from '@8f4e/editor-state';
import { setTestViewportSizeAtOrigin } from '@8f4e/editor-state-testing';
import type { EditorCodeBlock } from '@8f4e/editor-state-types';
import initWebUi from '@8f4e/web-ui';
import { AsciiRenderer } from '@8f4e/web-ui-testing';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { connectorsPlugin } from './index';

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
	vi.restoreAllMocks();
});

async function setup(text = source) {
	const { project, compiled, memoryViews } = await compileTestProgram(text);
	const fixture = createPluginTestHarness({ getWordFromMemory: address => memoryViews.int32[address] });
	const { state, events, renderRegistry } = fixture;
	cleanups.push(fixture.dispose);
	const registerRenderLayer = vi.spyOn(renderRegistry, 'registerRenderLayer');
	fixture.install(connectorsPlugin);
	events.dispatch('loadProject', { project });
	fixture.publishCompileResult(compiled, state.compilerInputRevision);

	const connectorPositions = (codeBlock: EditorCodeBlock) => {
		const draw = createDrawContextMock();
		renderRegistry.drawCodeBlock({ draw, state, codeBlock, memoryViews });
		return draw.drawFill.mock.calls.map(([x, y]) => ({ x, y }));
	};
	return { ...fixture, memoryViews, registerRenderLayer, connectorPositions };
}

describe('connectors plugin', () => {
	it('renders connector sprites without registering a GPU wire pass', async () => {
		const { state, store, events, renderRegistry, memoryViews, registerRenderLayer } = await setup();
		const width = 800;
		const height = 320;
		setTestViewportSizeAtOrigin(state.viewport, width, height);
		const ascii = new AsciiRenderer(width, height);
		const view = await initWebUi(store, events, ascii, memoryViews, { renderRegistry, loading: store.loading });
		cleanups.push(view.destroy);
		view.renderFrame();
		const frame = ascii.toText();
		expect(frame).toContain('[ ]');
		expect(frame).toContain('[*]');
		expect(registerRenderLayer).not.toHaveBeenCalled();
	});

	it('positions connector sprites after another plugin adds rows', async () => {
		const { state, store, connectorPositions } = await setup();
		const sink = state.project.activeLevel.blocks.find(block => block.name === 'sink')!;
		const contribution = store.layout.createContribution();
		cleanups.push(contribution.dispose);
		contribution.update(sink, { gaps: [{ sourceLineIndex: 1, heightInRows: 2 }] });
		expect(connectorPositions(sink)).toContainEqual({ x: 0, y: 4 * state.viewport.hGrid });
	});

	it('draws a fixed input and callable output on the selected function after layout gaps', async () => {
		const { state, store, connectorPositions } = await setup(`8f4e/v1
entry main
module source
float output 1
moduleEnd
entryEnd

function read
#impure
float& oldInput &source:output
push *oldInput
functionEnd float

function read
; @pos 5 1
#impure
float& input &source:output
push *input
functionEnd float`);
		const functions = state.project.activeLevel.blocks.filter(block => block.name === 'read');
		const selected = functions.find(block => block.code.includes('float& input &source:output'))!;
		const overridden = functions.find(block => block.code.includes('float& oldInput &source:output'))!;
		const { hGrid, vGrid } = state.viewport;
		const callablePosition = { x: selected.width - 3 * vGrid, y: 0 };
		expect(connectorPositions(overridden)).toEqual([]);
		expect(connectorPositions(selected)).toEqual([callablePosition, { x: 0, y: 3 * hGrid }]);

		const contribution = store.layout.createContribution();
		cleanups.push(contribution.dispose);
		contribution.update(selected, { gaps: [{ sourceLineIndex: 2, heightInRows: 2 }] });
		expect(connectorPositions(selected)).toEqual([callablePosition, { x: 0, y: 5 * hGrid }]);
	});

	it('reads the relocated memory declaration after accepting compiler metadata', async () => {
		const { state, renderRegistry, memoryViews, publishCompileResult } = await setup();
		const block = state.project.activeLevel.blocks.find(block => block.name === 'source')!;
		const original = state.compiler.result.memoryPlan.modules.source.memory.output;
		const { compiled, inputRevision } = await compileCurrentProject(state, { startingMemoryAllocationUnitAddress: 16 });
		const relocated = compiled.memoryPlan.modules.source.memory.output;
		expect(relocated.allocationUnitAddress).not.toBe(original.allocationUnitAddress);
		memoryViews.float32[original.allocationUnitAddress] = -1;
		memoryViews.float32[relocated.allocationUnitAddress] = 1;

		const markerColor = () => {
			const draw = createDrawContextMock();
			renderRegistry.drawCodeBlock({ draw, state, codeBlock: block, memoryViews });
			return draw.drawSprite.mock.calls.find(([, , glyph]) => glyph === 42)?.[3];
		};

		expect(markerColor()).toBe(PALETTE_INDICES.primaryDark3);
		publishCompileResult(compiled, inputRevision);
		expect(markerColor()).toBe(PALETTE_INDICES.negativeBase);
	});

	it('follows moved and removed exposures before a new compiler result is accepted', async () => {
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
entryEnd`);
		const group = test.state.project.activeLevel.blocks.find(block => block.name === 'patch')!;
		const { hGrid } = test.state.viewport;
		const rows = () => test.connectorPositions(group).map(position => position.y);
		expect(rows()).toEqual([hGrid]);

		applyCodeBlockSourceEdits(test.store, [
			{ codeBlock: group, code: [group.code[0], '', '', ...group.code.slice(1)] },
		]);
		expect(rows()).toEqual([3 * hGrid]);

		applyCodeBlockSourceEdits(test.store, [
			{ codeBlock: group, code: group.code.filter(line => !line.startsWith('expose ')) },
		]);
		expect(rows()).toEqual([]);
	});
});
