import { PALETTE_INDICES } from '@8f4e/editor-palette';
import { createPluginTestHarness } from '@8f4e/editor-plugin-testing';
import { compileTestProgram } from '@8f4e/editor-plugin-testing/program';
import { setSourceCaret } from '@8f4e/editor-state';
import initView, { type GlyphIds, type SpriteEngine, textToGlyphIds } from '@8f4e/web-ui';
import { vi } from 'vitest';
import { tooltipsPlugin } from '../index';

export const referenceTooltipViewport = { width: 800, height: 400 };

export async function withReferenceTooltipFrame(
	declaration: 'float&' | 'float*',
	createRenderer: () => SpriteEngine,
	assertFrame: () => Promise<void>
): Promise<void> {
	const { project, compiled, memoryViews } = await compileTestProgram(`8f4e/v1
entry main
module source
; @pos 50 15
float[] output 2 1.5 2.5
moduleEnd
module inspect
; @pos 50 4
float& input &source:output
float* pointer &source:output
moduleEnd
entryEnd`);
	const now = vi.spyOn(performance, 'now').mockReturnValue(0);
	const { store, state, events, renderRegistry, install, publishCompileResult, dispose } = createPluginTestHarness();
	const glyphsByBlock = new WeakMap<object, GlyphIds[]>();
	const removePreparation = store.layout.subscribe({
		settled: ({ codeBlock }) => {
			glyphsByBlock.set(
				codeBlock,
				codeBlock.displayModel.lines.map(line => textToGlyphIds(line.text))
			);
		},
	});
	const disposeFixture = renderRegistry.registerCodeBlockDrawer(({ draw, state, codeBlock }) => {
		codeBlock.code.forEach((line, row) => {
			const selected =
				state.project.activeLevel.selectedBlock === codeBlock &&
				codeBlock.focus.kind === 'source' &&
				row === codeBlock.focus.row;
			if (selected) {
				draw.drawFill(
					0,
					row * state.viewport.hGrid,
					PALETTE_INDICES.selectionSurface,
					codeBlock.width,
					state.viewport.hGrid
				);
			}
			draw.drawGlyphs(
				state.viewport.vGrid,
				row * state.viewport.hGrid,
				glyphsByBlock.get(codeBlock)![row],
				selected ? PALETTE_INDICES.selectionInk : PALETTE_INDICES.inkBase
			);
		});
	});
	const disposePlugin = install(tooltipsPlugin);
	state.viewport.width = referenceTooltipViewport.width;
	state.viewport.height = referenceTooltipViewport.height;
	events.dispatch('loadProject', { project });
	store.set('editorMode', 'edit');
	publishCompileResult(compiled, state.compilerInputRevision);
	const block = state.project.activeLevel.blocks.find(block => block.name === 'inspect')!;
	store.set('project.activeLevel.selectedBlock', block);
	setSourceCaret(
		store,
		block.code.findIndex(line => line.startsWith(declaration)),
		0
	);
	state.viewport.x = 0;
	state.viewport.y = 0;
	const target = compiled.memoryPlan.modules.source.memory.output;
	memoryViews.float32[target.allocationUnitAddress] = 1.5;
	memoryViews.float32[target.allocationUnitAddress + 1] = 2.5;
	memoryViews.int32[compiled.memoryPlan.modules.inspect.memory.pointer.allocationUnitAddress] = target.byteAddress;
	try {
		const view = await initView(store, events, createRenderer(), memoryViews, {
			loading: store.loading,
			renderRegistry,
		});
		try {
			now.mockReturnValue(1000);
			view.renderFrame();
			await assertFrame();
		} finally {
			view.destroy();
		}
	} finally {
		disposePlugin();
		removePreparation();
		disposeFixture();
		dispose();
		now.mockRestore();
	}
}
