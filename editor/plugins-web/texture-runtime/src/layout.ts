import { matchRuntimeDirectives } from '@8f4e/editor-state';
import type { EditorCodeBlock, EditorLayoutRegistry } from '@8f4e/editor-state-types';
import { parseTextureDirective, type TextureDirective } from './directive';

interface BlockTexture extends TextureDirective {
	x: number;
	y: number;
}

export function createTextureLayout(layout: EditorLayoutRegistry) {
	const viewsByBlock = new WeakMap<EditorCodeBlock, BlockTexture[]>();
	const contribution = layout.createContribution();
	const readItems = (codeBlock: EditorCodeBlock) =>
		matchRuntimeDirectives(codeBlock.parsedDirectives, [{ name: 'texture' }]).flatMap(directive => {
			const data = parseTextureDirective(directive.args);
			const displayRow = codeBlock.displayModel.sourceLineIndexToDisplayRow[directive.sourceLineIndex];
			return data && displayRow !== undefined ? [{ data, line: directive.sourceLineIndex }] : [];
		});
	const requestedByBlock = new WeakMap<EditorCodeBlock, ReturnType<typeof readItems>>();
	const unsubscribe = layout.subscribe({
		request: ({ codeBlock, state }) => {
			const items = readItems(codeBlock);
			requestedByBlock.set(codeBlock, items);
			const leftColumns = codeBlock.lineNumberColumnWidth + 2;
			contribution.update(codeBlock, {
				gaps: items.map(({ data, line }) => ({
					sourceLineIndex: line,
					heightInRows: Math.ceil((data.crop.height * data.magnification.y) / state.viewport.hGrid),
				})),
				minGridWidth: items.length
					? leftColumns +
						Math.ceil(
							Math.max(...items.map(({ data }) => data.crop.width * data.magnification.x)) / state.viewport.vGrid
						) +
						1
					: undefined,
			});
		},
		settled: ({ codeBlock, state }) => {
			const leftColumns = codeBlock.lineNumberColumnWidth + 2;
			const items = requestedByBlock.get(codeBlock) ?? [];
			viewsByBlock.set(
				codeBlock,
				items.flatMap(({ data }, index) => {
					const gap = contribution.getGap(codeBlock, index);
					return gap
						? [{ ...data, x: leftColumns * state.viewport.vGrid, y: gap.startGridRow * state.viewport.hGrid }]
						: [];
				})
			);
		},
	});
	return {
		viewsByBlock,
		dispose: () => {
			unsubscribe();
			contribution.dispose();
		},
	};
}
