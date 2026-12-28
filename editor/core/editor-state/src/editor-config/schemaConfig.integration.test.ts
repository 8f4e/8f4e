import { EventEmitter } from 'node:events';
import { parseProjectSource } from '@8f4e/project-preparser';
import { expect, it } from 'vitest';
import initState from '~/__tests__/helpers/configState';
import {
	applyCodeBlockSourceEdits,
	findCodeErrorLocation,
	resolveConfigSource,
	resolveConfigValue,
	resolveSchemaConfigRoot,
} from '~/index';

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

it('retains normalized memory-address config leaves and their owning group sources', () => {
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
		const rootPlayer = state.project.rootLevel.blocks.find(block => block.name === 'player')!;
		const patch = state.project.rootLevel.blocks.find(block => block.name === 'patch')!.childLevel!;
		const nestedPlayer = patch.blocks.find(block => block.name === 'player')!;
		expect(state.codeErrors['runtime-directives']).toEqual([]);
		expect(resolveConfigValue(state, '', 'settings.addresses.explicit')).toBe('player:buffer');
		expect(resolveConfigValue(state, 'patch', 'settings.addresses.explicit')).toBe('player:buffer');
		expect(resolveConfigValue(state, 'patch', 'settings.addresses.implicit')).toBe('patch/player:buffer');
		expect(resolveConfigValue(state, 'patch', 'settings.addresses.numeric')).toBe(123);
		expect(resolveConfigSource(state, '', 'settings.addresses.explicit')).toMatchObject({
			providerId: 'config-directive',
			codeBlockId: rootPlayer.creationIndex,
			sourceLineIndex: 2,
			value: 'player:buffer',
		});
		expect(resolveConfigSource(state, 'patch', 'settings.addresses.explicit')).toMatchObject({
			providerId: 'config-directive',
			codeBlockId: nestedPlayer.creationIndex,
			sourceLineIndex: 2,
			value: 'player:buffer',
		});
	} finally {
		store.dispose();
	}
});

it('leaves group config leaves absent when no value is authored in that group', () => {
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
		expect(state.editorConfigSources.byGroupPath.patch).toBeUndefined();
		expect(resolveConfigSource(state, 'patch', 'settings.value')).toBeUndefined();
	} finally {
		store.dispose();
	}
});

it('locates config errors on group declarations and nested blocks after the group is renamed', () => {
	const emitter = new EventEmitter();
	const events = { on: emitter.on.bind(emitter), off: emitter.off.bind(emitter), dispatch: emitter.emit.bind(emitter) };
	const store = initState(events, { callbacks: {} });
	try {
		store.projectTransactions.load(
			parseProjectSource(`8f4e/v1
entry main
group audio
; @config missing 1
entry main
module voice
; @config missing 2
moduleEnd
entryEnd
groupEnd
entryEnd`)
		);
		const { project, codeErrors } = store.getState();
		const group = project.rootLevel.blocks.find(block => block.name === 'audio')!;
		const locatedBlocks = () =>
			codeErrors['runtime-directives'].map(error => findCodeErrorLocation(project.rootLevel, error)?.codeBlock);
		const blocks = [group, group.childLevel!.blocks[0]];
		expect(locatedBlocks()).toEqual(blocks);
		applyCodeBlockSourceEdits(store, [
			{ codeBlock: group, code: group.code.map(line => line.replace('group audio', 'group synth')) },
		]);
		expect(blocks[1].projectPath).toBe('synth');
		expect(locatedBlocks()).toEqual(blocks);
	} finally {
		store.dispose();
	}
});
