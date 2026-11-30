import { createMockEventDispatcher } from '@8f4e/editor-state-testing';
import { afterEach, describe, expect, it, vi } from 'vitest';
import initState from '../initializeEditorState';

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
		const store = setup();
		const schema = createSchema(root);
		store.registerConfigSchemas({ first: schema });
		const refresh = vi.fn();
		store.subscribe('editorConfigSchemaContributions', refresh);

		expect(() => store.registerConfigSchemas({ second: createSchema(contender) })).toThrow(
			`it overlaps '${root}', already owned by 'first'`
		);
		expect(store.getState().editorConfigSchemaContributions.first).toBe(schema);
		expect(refresh).not.toHaveBeenCalled();
	});

	it('rejects reused IDs and atomic batches with overlapping entries', () => {
		const store = setup();
		const refresh = vi.fn();
		store.subscribe('editorConfigSchemaContributions', refresh);

		expect(() =>
			store.registerConfigSchemas({ first: createSchema('settings'), next: createSchema('settings.child') })
		).toThrow("it overlaps 'settings', already owned by 'first'");
		expect(refresh).not.toHaveBeenCalled();

		store.registerConfigSchemas({ first: createSchema('settings'), next: createSchema('settingsChild') });
		expect(refresh).toHaveBeenCalledOnce();
		expect(() => store.registerConfigSchemas({ next: createSchema('unrelated') })).toThrow(
			"Editor config schema ID 'next' is already registered"
		);
		expect(store.getState().editorConfigSchemaContributions.next?.root).toBe('settingsChild');
	});

	it('lets a new owner claim a released namespace without interference from the old disposer', () => {
		const store = setup();
		const release = store.registerConfigSchemas({
			first: createSchema('settings.left'),
			second: createSchema('settings.right'),
		});
		const third = createSchema('settings.center');
		store.registerConfigSchemas({ third });
		release();
		const replacement = createSchema('settings.left');
		store.registerConfigSchemas({ first: replacement });
		release();

		expect(store.getState().editorConfigSchemaContributions.first).toBe(replacement);
		expect(store.getState().editorConfigSchemaContributions.third).toBe(third);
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
