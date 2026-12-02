import type { ProjectLevel } from '@8f4e/editor-state-types';
import type { ProjectBlock, ProjectObjectModel } from '@8f4e/language-spec';
import { createProjectObjectModel } from '@8f4e/language-spec';
import { expandLongDirectiveArguments } from '../../directives/longDirectiveArguments';
import compareCodeBlocksByPosition from '../blocks/compareCodeBlocksByPosition';

/** Projects settled levels into detached compiler data; supply the argument bucket for portable file data instead. */
export default function serializeProjectLevel(
	level: ProjectLevel,
	longArguments?: ReadonlyMap<string, string>
): ProjectObjectModel {
	const project = createProjectObjectModel();
	project.entries = [...level.entries];
	const sortedBlocks = [...level.blocks].sort(compareCodeBlocksByPosition);

	for (const codeBlock of sortedBlocks) {
		const code = longArguments ? expandLongDirectiveArguments(codeBlock.code, longArguments) : [...codeBlock.code];
		if (codeBlock.childLevel !== undefined) {
			project.execution.push({
				...serializeProjectLevel(codeBlock.childLevel, longArguments),
				type: 'group',
				id: codeBlock.creationIndex,
				name: codeBlock.name,
				entry: codeBlock.entry!,

				code,
				exposures: codeBlock.projectMemoryExposures?.map(exposure => ({ ...exposure })) ?? [],
			});
			continue;
		}

		const block: ProjectBlock = {
			id: codeBlock.creationIndex,
			code,
		};

		if (codeBlock.blockType === 'module') {
			project.execution.push({ ...block, type: 'module', entry: codeBlock.entry! });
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
