import type { EditorPlugin } from '@8f4e/editor-core';
import { setupCompiledBlockTest } from '@8f4e/editor-plugin-testing/program';
import type { MemoryWriter } from '@8f4e/editor-state-types';
import { vi } from 'vitest';

export async function setup(
	createPlugin: (options: { writeMemory: MemoryWriter }) => EditorPlugin,
	source: readonly string[],
	{ installed = true, mode = 'edit' }: { installed?: boolean; mode?: 'edit' | 'view' } = {}
) {
	const writeMemory = vi.fn<MemoryWriter>();
	const fixture = await setupCompiledBlockTest(source, {
		blockName: 'audio',
		mode,
		plugin: installed
			? ({ memoryViews }) => {
					writeMemory.mockImplementation(({ byteAddress, valueType }, value) => {
						const view = memoryViews[valueType];
						view[byteAddress / view.BYTES_PER_ELEMENT] = value;
					});
					return createPlugin({ writeMemory });
				}
			: undefined,
	});
	return { ...fixture, writeMemory };
}
