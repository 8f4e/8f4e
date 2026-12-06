import type { State } from '@8f4e/editor-state-types';
import type { ProjectObjectModel } from '@8f4e/language-spec';
import serializeProjectLevel from './serializeProjectLevel';

/**
 * Returns immutable portable project data for session persistence and project export.
 * @param state Current editor state
 * @returns Project object model with original directive arguments for session persistence or `.8f4e` conversion
 */
export default function serializeToProject(state: State): ProjectObjectModel {
	const { project } = state;
	return serializeProjectLevel(project.rootLevel, project.longDirectiveArguments);
}
