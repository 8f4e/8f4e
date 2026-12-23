import type { ProjectLevel } from '@8f4e/editor-state-types';
import type { ProjectBlock, ProjectExecutableBlock, ProjectObjectModel } from '@8f4e/language-spec';
import { expandLongDirectiveArguments } from '../../directives/longDirectiveArguments';
import compareCodeBlocksByPosition from '../blocks/compareCodeBlocksByPosition';
import { isProjectGroupCodeBlock } from '../blocks/isProjectGroupCodeBlock';

/** Publishes a settled level's immutable source. Supply the argument bucket to expand portable source. */
export default function serializeProjectLevel(
	level: ProjectLevel,
	longArguments?: ReadonlyMap<string, string>
): ProjectObjectModel {
	const project = {
		entries: level.entries,
		execution: [] as ProjectExecutableBlock[],
		signatures: [] as ProjectBlock[],
		functions: [] as ProjectBlock[],
		constants: [] as ProjectBlock[],
		includes: [] as ProjectBlock[],
		notes: [] as ProjectBlock[],
		unknown: [] as ProjectBlock[],
	};
	const sortedBlocks = [...level.blocks].sort(compareCodeBlocksByPosition);

	for (const codeBlock of sortedBlocks) {
		const code = longArguments ? expandLongDirectiveArguments(codeBlock.code, longArguments) : codeBlock.code;
		if (isProjectGroupCodeBlock(codeBlock)) {
			project.execution.push({
				...serializeProjectLevel(codeBlock.childLevel, longArguments),
				type: 'group',
				id: codeBlock.creationIndex,
				name: codeBlock.name,
				entry: codeBlock.entry!,

				code,
				exposures: codeBlock.projectMemoryExposures,
				entryExposures: codeBlock.projectEntryExposures,
			});
			continue;
		}

		const block: ProjectBlock = {
			id: codeBlock.creationIndex,
			code,
		};

		if (codeBlock.blockType === 'module') {
			project.execution.push({ ...block, type: 'module', entry: codeBlock.entry! });
		} else if (codeBlock.blockType === 'signature') {
			project.signatures.push(block);
		} else if (codeBlock.blockType === 'function') {
			project.functions.push(block);
		} else if (codeBlock.blockType === 'constants') {
			project.constants.push(block);
		} else if (codeBlock.blockType === 'includes') {
			project.includes.push(block);
		} else if (codeBlock.blockType === 'note') {
			project.notes.push(block);
		} else {
			project.unknown.push(block);
		}
	}

	return project;
}
