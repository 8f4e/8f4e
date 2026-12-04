import { EventEmitter } from 'node:events';
import { compileProject, parseProjectSource } from '@8f4e/compiler';
import { expect, it } from 'vitest';
import initState from '~/__tests__/helpers/configState';
import { projectCompilerResult, resolveSchemaConfigRoot, serializeToProject } from '~/index';

it('reads authored dotted schema roots with the same path semantics as resolution', () => {
	const preview = {
		root: 'preview.render',
		defaults: { width: 160, height: 90 },
		schema: { type: 'object', properties: { width: { type: 'integer' }, height: { type: 'integer' } } },
	} as const;
	const emitter = new EventEmitter();
	const events = { on: emitter.on.bind(emitter), off: emitter.off.bind(emitter), dispatch: emitter.emit.bind(emitter) };
	const store = initState(events, { callbacks: {}, editorConfigSchemaContributions: { preview } });
	try {
		store.projectTransactions.load(
			parseProjectSource('8f4e/v1\nnote settings\n; @config preview.render.width 320\nnoteEnd')
		);
		const state = store.getState();
		expect(state.editorConfig).toEqual({ preview: { render: { width: 320 } } });
		expect(resolveSchemaConfigRoot(preview, state.editorConfig)).toEqual({ width: 320, height: 90 });
		expect(state.codeErrors['runtime-directives']).toEqual([]);
	} finally {
		store.dispose();
	}
});

it('resolves memory-address config values in the group that owns them', async () => {
	const settings = {
		root: 'settings',
		scope: 'group',
		schema: {
			type: 'object',
			properties: {
				addresses: {
					type: 'object',
					additionalProperties: {
						format: 'memory-address',
						anyOf: [{ type: 'integer', minimum: 0 }, { type: 'string' }],
					},
				},
			},
		},
	} as const;
	const emitter = new EventEmitter();
	const events = { on: emitter.on.bind(emitter), off: emitter.off.bind(emitter), dispatch: emitter.emit.bind(emitter) };
	const store = initState(events, { callbacks: {}, editorConfigSchemaContributions: { settings } });
	try {
		events.dispatch('loadProject', {
			project: parseProjectSource(`8f4e/v1
entry main
module player
int buffer 0
; @config settings.addresses.explicit player:buffer
moduleEnd
group patch
entry main
module player
int buffer 0
; @config settings.addresses.explicit player:buffer
; @config settings.addresses.implicit buffer
; @config settings.addresses.numeric 123
moduleEnd
entryEnd
groupEnd
entryEnd`),
		});
		const state = store.getState();
		const result = await compileProject(serializeToProject(state));
		store.set(
			'compiler.result',
			projectCompilerResult({ ...result, memoryGeneration: 1 }, state.compilerInputRevision)
		);
		const rootAddress = result.memoryPlan.modules.player.memory.buffer.allocationUnitAddress;
		const groupAddress = result.memoryPlan.modules['patch/player'].memory.buffer.allocationUnitAddress;
		expect(groupAddress).not.toBe(rootAddress);
		expect(state.codeErrors['runtime-directives']).toEqual([]);
		expect(resolveSchemaConfigRoot(settings, state.editorConfigByGroupPath[''], state)).toEqual({
			addresses: { explicit: rootAddress },
		});
		expect(resolveSchemaConfigRoot(settings, state.editorConfigByGroupPath.patch, state, 'patch')).toEqual({
			addresses: { explicit: groupAddress, implicit: groupAddress, numeric: 123 },
		});
	} finally {
		store.dispose();
	}
});

it('uses schema defaults for groups without authored configuration', () => {
	const settings = {
		root: 'settings',
		scope: 'group',
		defaults: { value: 42 },
		schema: { type: 'object', properties: { value: { type: 'integer' } } },
	} as const;
	const emitter = new EventEmitter();
	const events = { on: emitter.on.bind(emitter), off: emitter.off.bind(emitter), dispatch: emitter.emit.bind(emitter) };
	const store = initState(events, { callbacks: {}, editorConfigSchemaContributions: { settings } });
	try {
		events.dispatch('loadProject', {
			project: parseProjectSource(`8f4e/v1
note settings
; @config settings.value 99
noteEnd
entry main
group patch
entry main
module player
int buffer 0
moduleEnd
entryEnd
groupEnd
entryEnd`),
		});
		const state = store.getState();
		expect(state.editorConfigByGroupPath).toEqual({ '': { settings: { value: 99 } } });
		expect(resolveSchemaConfigRoot(settings, state.editorConfigByGroupPath[''], state)).toEqual({ value: 99 });
		expect(resolveSchemaConfigRoot(settings, state.editorConfigByGroupPath.patch, state, 'patch')).toEqual({
			value: 42,
		});
	} finally {
		store.dispose();
	}
});
