import { EventEmitter } from 'node:events';
import { compileProject, parseProjectSource } from '@8f4e/compiler';
import { expect, it } from 'vitest';
import initState from '~/__tests__/helpers/configState';
import { projectCompilerResult, resolveConfigValue, resolveSchemaConfigRoot, serializeToProject } from '~/index';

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
		expect(resolveSchemaConfigRoot(settings, undefined, state)).toEqual({
			addresses: { explicit: rootAddress },
		});
		expect(resolveSchemaConfigRoot(settings, undefined, state, 'patch')).toEqual({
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
		expect(resolveConfigValue(state, '', 'settings.value')).toBe(99);
		expect(resolveConfigValue(state, 'patch', 'settings.value')).toBeUndefined();
		expect(resolveConfigValue(state, '', 'settings')).toBeUndefined();
		expect(resolveSchemaConfigRoot(settings, undefined, state)).toEqual({ value: 99 });
		expect(resolveSchemaConfigRoot(settings, undefined, state, 'patch')).toEqual({
			value: 42,
		});
	} finally {
		store.dispose();
	}
});
