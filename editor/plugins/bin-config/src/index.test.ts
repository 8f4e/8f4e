import { createPluginTestHarness } from '@8f4e/editor-plugin-testing';
import { expect, it, onTestFinished } from 'vitest';
import { binConfigPlugin } from './index';

it('resolves group-local binary values without installing a viewer or changing their source', () => {
	const harness = createPluginTestHarness();
	onTestFinished(harness.dispose);
	const { store, state } = harness;
	const { insertedBlocks } = store.projectTransactions.apply({
		inserts: [
			{
				targetLevel: state.project.rootLevel,
				source: { code: ['note assets', '; @config bin.kick SGVsbG8h', 'noteEnd'] },
			},
		],
	});
	const remove = harness.install(binConfigPlugin);
	expect(state.editorConfigSources.byGroupPath['']?.['bin.kick']?.value).toEqual(
		Uint8Array.of(72, 101, 108, 108, 111, 33)
	);
	expect(state.editorConfig.bin).toBeUndefined();
	expect(insertedBlocks[0].gaps).toEqual([]);
	remove();
	expect(state.editorConfigSources.byGroupPath['']?.['bin.kick']).toBeUndefined();
	expect(insertedBlocks[0].code[1]).toBe('; @config bin.kick SGVsbG8h');
});
