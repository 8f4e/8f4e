import type { EditorPlugin } from '@8f4e/editor-core';
import { setupCompiledBlockTest } from '@8f4e/editor-plugin-testing/program';

export function setup(
	plugin: EditorPlugin,
	source: readonly string[],
	{ name = 'audio', installed = true }: { name?: string; installed?: boolean } = {}
) {
	return setupCompiledBlockTest(source, { blockName: name, plugin: installed ? plugin : undefined });
}
