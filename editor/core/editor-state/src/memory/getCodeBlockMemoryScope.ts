import type { EditorCodeBlock } from '@8f4e/editor-state-types';
import getCodeBlockModuleId from '../compiler-metadata/getCodeBlockModuleId';
import type { MemoryScope } from './resolveMemoryTarget';

/** Selects the block's own memory namespace and the project path for qualified names. */
export default function getCodeBlockMemoryScope(
	codeBlock: Pick<EditorCodeBlock, 'blockType' | 'name' | 'projectPath' | 'childLevel'>
): MemoryScope {
	if (codeBlock.blockType === 'module') return { kind: 'module', moduleId: getCodeBlockModuleId(codeBlock) };
	if (codeBlock.childLevel) return { kind: 'group', groupPath: codeBlock.childLevel.path };
	return { kind: 'project', groupPath: codeBlock.projectPath };
}
