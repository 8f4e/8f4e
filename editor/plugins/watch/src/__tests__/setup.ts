import type { EditorPlugin } from '@8f4e/editor-core';
import { setupCompiledBlockTest } from '@8f4e/editor-plugin-testing';

export async function setup(
	plugin: EditorPlugin,
	source: readonly string[],
	{
		installed = true,
		mode = 'edit',
		name = 'audio',
	}: { installed?: boolean; mode?: 'edit' | 'view'; name?: string } = {}
) {
	const fixture = await setupCompiledBlockTest(source, {
		blockName: name,
		plugin: installed ? plugin : undefined,
		mode,
	});
	return { ...fixture, run: () => (fixture.instance.exports.main as CallableFunction)() };
}
