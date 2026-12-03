import { createMockEventDispatcher } from '@8f4e/editor-state-testing';
import { parseProjectSource } from '@8f4e/project-preparser';
import { afterEach, describe, expect, it, vi } from 'vitest';
import initState from '~/__tests__/helpers/configState';
import { createConfigSchemaRegistry } from './registerConfigSchemas';

const createSchema = (root: string) => ({ root, schema: { type: 'string' } }) as const;
const stores: ReturnType<typeof initState>[] = [];
function setup() {
	const store = initState(createMockEventDispatcher(), { callbacks: {} });
	stores.push(store);
	return store;
}
afterEach(() => {
	while (stores.length) stores.pop()!.dispose();
});

describe('editor config schema registration', () => {
	it.each([
		['settings', 'settings'],
		['settings', 'settings.child'],
		['settings.child', 'settings'],
	])('keeps the first owner for %s when %s overlaps it', (root, contender) => {
		const registry = createConfigSchemaRegistry();
		const schema = createSchema(root);
		const refresh = vi.fn();
		registry.register({ first: schema }, refresh);
		refresh.mockClear();

		expect(() => registry.register({ second: createSchema(contender) }, refresh)).toThrow(
			`it overlaps '${root}', already owned by 'first'`
		);
		expect(registry.getSchemas()).toEqual({ first: schema });
		expect(refresh).not.toHaveBeenCalled();
	});

	it('rejects reused IDs and atomic batches with overlapping entries', () => {
		const registry = createConfigSchemaRegistry();
		const refresh = vi.fn();

		expect(() =>
			registry.register({ first: createSchema('settings'), next: createSchema('settings.child') }, refresh)
		).toThrow("it overlaps 'settings', already owned by 'first'");
		expect(refresh).not.toHaveBeenCalled();

		registry.register({ first: createSchema('settings'), next: createSchema('settingsChild') }, refresh);
		expect(refresh).toHaveBeenCalledOnce();
		expect(() => registry.register({ next: createSchema('unrelated') })).toThrow(
			"Editor config schema ID 'next' is already registered"
		);
		expect(registry.getSchemas().next?.root).toBe('settingsChild');
	});

	it('lets a new owner claim a released namespace without interference from the old disposer', () => {
		const registry = createConfigSchemaRegistry();
		const release = registry.register({
			first: createSchema('settings.left'),
			second: createSchema('settings.right'),
		});
		const third = createSchema('settings.center');
		registry.register({ third });
		release();
		const replacement = createSchema('settings.left');
		registry.register({ first: replacement });
		release();

		expect(registry.getSchemas()).toEqual({ first: replacement, third });
	});

	it('resolves with the registered owner even after a generic store write', () => {
		const store = setup();
		const state = store.getState();
		const project = parseProjectSource('8f4e/v1\nnote settings\n; @config settings 42\nnoteEnd');
		store.projectTransactions.load(project);
		const release = store.registerConfigSchemas({ first: { root: 'settings', schema: { type: 'integer' } } });
		expect(state.editorConfig.settings).toBe(42);

		store.set('editorConfigSchemaContributions', {});

		expect(() => store.registerConfigSchemas({ second: createSchema('settings') })).toThrow(
			"it overlaps 'settings', already owned by 'first'"
		);
		store.projectTransactions.load(project);
		expect(state.editorConfig.settings).toBe(42);

		release();
		expect(state.editorConfig.settings).toBeUndefined();
		expect(state.codeErrors['runtime-directives'][0]?.message).toContain("unknown config path 'settings'");
		store.registerConfigSchemas({ second: createSchema('settings') });
		expect(state.editorConfig.settings).toBe('42');
	});

	it('rejects a host option which overlaps a schema already registered during initialization', () => {
		expect(() =>
			initState(createMockEventDispatcher(), {
				callbacks: {},
				editorConfigSchemaContributions: { host: createSchema('export.fileName') },
			})
		).toThrow("it overlaps 'export', already owned by 'export'");
	});
});
