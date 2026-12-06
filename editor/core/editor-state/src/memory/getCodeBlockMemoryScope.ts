import type { EditorCodeBlock } from '@8f4e/editor-state-types';
import getCodeBlockModuleId from '../compiler-metadata/getCodeBlockModuleId';
import { getDirectiveGroupPath } from '../project/tree';
import type { MemoryScope } from './resolveMemoryTarget';

/** Evaluates memory references in the module or the project group that owns the directive. */
export default function getCodeBlockMemoryScope(
	codeBlock: Pick<EditorCodeBlock, 'blockType' | 'name' | 'projectPath' | 'childLevel'>
): MemoryScope {
	return codeBlock.blockType === 'module'
		? { kind: 'module', moduleId: getCodeBlockModuleId(codeBlock) }
		: { kind: 'project', groupPath: getDirectiveGroupPath(codeBlock) };
}
