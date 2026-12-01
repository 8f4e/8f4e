import { expect, it, onTestFinished, vi } from 'vitest';
import { createPluginTestHarness } from './index';

vi.mock('@8f4e/compiler', () => {
	throw new Error('The service-only entry point must not load the compiler');
});

it('provides editor services without loading the compiler', () => {
	const harness = createPluginTestHarness();
	onTestFinished(harness.dispose);

	harness.events.dispatch('enterEditMode');
	expect(harness.state.editorMode).toBe('edit');
});
