import type { EditorCodeBlock, ProjectGroupCodeBlock, State } from '@8f4e/editor-state-types';
import type { ProjectMemoryExposure, ResolvedProjectMemoryExposure } from '@8f4e/language-spec';
import { tryParseProjectEntryExposureLine, tryParseProjectMemoryExposureLine } from '@8f4e/project-preparser';
import { isProjectGroupCodeBlock } from '../project/blocks/isProjectGroupCodeBlock';

/** Collect complete exposure declarations during source preparation for layout and serialization. */
export function updateProjectGroupMemoryExposureDeclarations(block: ProjectGroupCodeBlock): void {
	block.projectEntryExposures = block.code.flatMap((line, lineNumber) => {
		const exposure = tryParseProjectEntryExposureLine(line);
		return exposure ? [{ ...exposure, lineNumber }] : [];
	});
	block.projectMemoryExposures = block.code.flatMap((line, lineNumber): ProjectMemoryExposure[] => {
		const exposure = tryParseProjectMemoryExposureLine(line);
		return exposure ? [{ ...exposure, lineNumber }] : [];
	});
}

/** Use compiler-resolved targets and rows, following edits to the rows while recompilation is pending. */
export function getProjectGroupMemoryExposures(
	block: EditorCodeBlock,
	state: Pick<State, 'compiler'>
): readonly ResolvedProjectMemoryExposure[] {
	if (!isProjectGroupCodeBlock(block)) return [];
	const byGroupPath = state.compiler.result.projectMemoryExposuresByGroupPath;
	const accepted = Object.hasOwn(byGroupPath, block.childLevel.path) ? byGroupPath[block.childLevel.path] : undefined;
	if (!accepted?.length) return [];
	const currentRows = block.projectMemoryExposures;
	if (
		currentRows.length === accepted.length &&
		currentRows.every(
			({ name, lineNumber }, index) => name === accepted[index].name && lineNumber === accepted[index].lineNumber
		)
	) {
		return accepted;
	}

	const acceptedByName = new Map(accepted.map(exposure => [exposure.name, exposure]));
	return currentRows.flatMap(({ name, lineNumber }) => {
		const exposure = acceptedByName.get(name);
		return exposure ? [{ ...exposure, lineNumber }] : [];
	});
}
