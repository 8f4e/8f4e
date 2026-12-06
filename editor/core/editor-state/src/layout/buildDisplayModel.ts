import type { BuildDisplayModelOptions, CodeBlockDisplayModel, DisplayLine } from '@8f4e/editor-state-types';

function getVisibleSourceLineIndices(
	code: readonly string[],
	hideAfterSourceLineIndex: number | undefined,
	isExpandedForEditing: boolean
): number[] {
	if (hideAfterSourceLineIndex === undefined || isExpandedForEditing) {
		return code.map((_, sourceLineIndex) => sourceLineIndex);
	}

	return code.flatMap((_, sourceLineIndex) => {
		if (sourceLineIndex <= hideAfterSourceLineIndex) {
			return [sourceLineIndex];
		}

		return [];
	});
}

function shouldShowCollapsedPlaceholder(
	code: readonly string[],
	hideAfterSourceLineIndex: number | undefined,
	isExpandedForEditing: boolean
): hideAfterSourceLineIndex is number {
	return hideAfterSourceLineIndex !== undefined && !isExpandedForEditing && hideAfterSourceLineIndex < code.length - 1;
}

export default function buildDisplayModel(
	code: readonly string[],
	{ hideAfterSourceLineIndex, isExpandedForEditing = false }: BuildDisplayModelOptions = {}
): CodeBlockDisplayModel {
	const visibleSourceLineIndices = getVisibleSourceLineIndices(code, hideAfterSourceLineIndex, isExpandedForEditing);
	const lines: DisplayLine[] = visibleSourceLineIndices.map(sourceLineIndex => ({
		sourceLineIndex,
		text: code[sourceLineIndex] || '',
	}));

	if (shouldShowCollapsedPlaceholder(code, hideAfterSourceLineIndex, isExpandedForEditing)) {
		lines.push({
			sourceLineIndex: hideAfterSourceLineIndex,
			text: '...',
			isPlaceholder: true,
		});
	}

	const sourceLineIndexToDisplayRow = code.map(() => undefined as number | undefined);
	lines.forEach((line, displayRow) => {
		sourceLineIndexToDisplayRow[line.sourceLineIndex] = displayRow;
	});

	return {
		lines,
		sourceLineIndexToDisplayRow,
	};
}
