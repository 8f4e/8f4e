import { parseProjectSource } from '@8f4e/compiler';
import { createPluginTestHarness } from '@8f4e/editor-plugin-testing';
import { compileCurrentProject } from '@8f4e/editor-plugin-testing/compile';
import * as editorState from '@8f4e/editor-state';
import { expect, it, onTestFinished, vi } from 'vitest';
import { createConfigToMemoryBinderPlugin } from './index';

const SOURCE = `8f4e/v1
note config
; @config data.primary AQIDBAUG
; @config data.other CQgH
noteEnd
entry main
module player
int8[] buffer 4
; @bind data.primary &buffer
moduleEnd
module preview
int8[] buffer 4
; @bind data.other &buffer
moduleEnd
module spare
int8[] buffer 4
moduleEnd
entryEnd`;

async function setup({ source = SOURCE, compile = true, schema = true } = {}) {
	const harness = createPluginTestHarness();
	onTestFinished(harness.dispose);
	const { store, state, events, publishCompileResult } = harness;
	const memory = new Uint8Array(65536);
	const getMemoryBytes = vi.fn<() => Uint8Array | undefined>(() => memory);
	const registerSchema = () =>
		store.registerConfigSchemas({
			data: {
				root: 'data',
				scope: 'group',
				schema: { type: 'object', additionalProperties: { type: 'binary' } },
			},
		});
	if (schema) registerSchema();
	const uninstall = harness.install(createConfigToMemoryBinderPlugin({ getMemoryBytes }));
	const load = (text: string) => events.dispatch('loadProject', { project: parseProjectSource(text) });
	const publish = async (memoryGeneration = 1) => {
		const { compiled, inputRevision } = await compileCurrentProject(state);
		publishCompileResult(compiled, inputRevision, { memoryGeneration });
		return compiled;
	};
	load(source);
	if (compile) await publish();
	const block = (name: string) => state.project.rootLevel.blocks.find(block => block.name === name)!;
	const target = (moduleId: string) => state.compiler.result.memoryPlan.modules[moduleId].memory.buffer;
	const read = (moduleId: string, bytes = memory) => {
		const { byteAddress, allocatedByteLength } = target(moduleId);
		return [...bytes.slice(byteAddress, byteAddress + allocatedByteLength)];
	};
	const setConfig = (path: string, value: string | Uint8Array) => store.setConfigValue('', path, value);
	return {
		...harness,
		memory,
		getMemoryBytes,
		registerSchema,
		uninstall,
		load,
		publish,
		block,
		target,
		read,
		setConfig,
	};
}

it('waits for accepted memory, then copies only as many bytes as each allocation holds', async () => {
	const test = await setup({ compile: false });
	expect(test.getMemoryBytes).not.toHaveBeenCalled();
	await test.publish();
	expect(test.read('player')).toEqual([1, 2, 3, 4]);
	expect(test.read('preview')).toEqual([9, 8, 7, 0]);
	expect(test.read('spare')).toEqual([0, 0, 0, 0]);
});

it.each([false, true])(
	'copies a changed value only once and preserves unrelated runtime writes and ordinary recompilations (referenced: %s)',
	async referenced => {
		const source = referenced ? SOURCE.replace('AQIDBAUG', 'AQIDBAUG' + 'AAAA'.repeat(16)) : SOURCE;
		const test = await setup({ source });
		test.memory[test.target('preview').byteAddress] = 42;
		test.getMemoryBytes.mockClear();
		test.setConfig('data.primary', Uint8Array.of(16, 15, 14, 13));
		expect(test.read('player')).toEqual([16, 15, 14, 13]);
		expect(test.read('preview')).toEqual([42, 8, 7, 0]);
		expect(test.getMemoryBytes).toHaveBeenCalledOnce();
		const revision = test.state.compilerInputRevision;
		test.setConfig('data.primary', Uint8Array.of(40, 42, 38, 37));
		expect(test.state.compilerInputRevision).toBe(referenced ? revision : revision + 1);
		expect(test.read('player')).toEqual([40, 42, 38, 37]);
		test.memory[test.target('player').byteAddress] = 99;
		const player = test.block('player');
		test.store.projectTransactions.apply({
			updates: [{ codeBlock: player, code: [...player.code.slice(0, -1), 'push 1', 'drop', 'moduleEnd'] }],
		});
		test.getMemoryBytes.mockClear();
		await test.publish();
		expect(test.getMemoryBytes).not.toHaveBeenCalled();
		expect(test.read('player')[0]).toBe(99);
		expect(test.read('preview')[0]).toBe(42);
	}
);

it('uses the entire populated layout again when memory is replaced or a project is reopened', async () => {
	const test = await setup();
	const replacement = new Uint8Array(65536);
	test.getMemoryBytes.mockReturnValue(replacement);
	await test.publish(2);
	expect(test.read('player', replacement)).toEqual([1, 2, 3, 4]);
	expect(test.read('preview', replacement)).toEqual([9, 8, 7, 0]);
	replacement[test.target('player').byteAddress] = 55;
	replacement[test.target('preview').byteAddress] = 66;
	test.getMemoryBytes.mockClear();
	test.load(SOURCE);
	expect(test.getMemoryBytes).not.toHaveBeenCalled();
	expect(test.read('player', replacement)[0]).toBe(55);
	await test.publish(2);
	expect(test.read('player', replacement)).toEqual([1, 2, 3, 4]);
	expect(test.read('preview', replacement)).toEqual([9, 8, 7, 0]);
});

it('copies a new binding without reapplying unrelated destinations, and removing it does not clear bytes', async () => {
	const test = await setup();
	test.memory[test.target('player').byteAddress] = 77;
	const spare = test.block('spare');
	const code = [...spare.code];
	test.store.projectTransactions.apply({
		updates: [{ codeBlock: spare, code: [...code.slice(0, -1), '; @bind data.primary &buffer', 'moduleEnd'] }],
	});
	expect(test.read('spare')).toEqual([1, 2, 3, 4]);
	expect(test.read('player')[0]).toBe(77);
	test.store.projectTransactions.apply({ updates: [{ codeBlock: spare, code }] });
	expect(test.read('spare')).toEqual([1, 2, 3, 4]);
});

it('preserves a shared destination without recopying when one of its bindings is removed', async () => {
	const test = await setup({
		source: SOURCE.replace('; @bind data.primary &buffer', '; @bind data.primary &buffer\n; @bind data.other &buffer'),
	});
	expect(test.read('player')).toEqual([9, 8, 7, 4]);
	test.memory[test.target('player').byteAddress] = 77;
	const player = test.block('player');
	test.getMemoryBytes.mockClear();
	test.store.projectTransactions.apply({
		updates: [{ codeBlock: player, code: player.code.filter(line => line !== '; @bind data.other &buffer') }],
	});
	await test.publish();
	expect(test.getMemoryBytes).not.toHaveBeenCalled();
	expect(test.read('player')).toEqual([77, 8, 7, 4]);
});

it('reapplies all bindings when an exposed target redirects within the same memory generation', async () => {
	const source = SOURCE.replace(
		'; @config data.other CQgH',
		'; @config data.other CQgH\n; @bind data.primary &audio:publicBuffer'
	)
		.replace('; @bind data.primary &buffer\n', '')
		.replace(
			'module spare\nint8[] buffer 4\nmoduleEnd',
			'group audio\nexpose publicBuffer &one:buffer\nentry main\nmodule one\nint8[] buffer 4\nmoduleEnd\nmodule two\nint8[] buffer 4\nmoduleEnd\nentryEnd\ngroupEnd'
		);
	const test = await setup({ source });
	expect(test.read('audio/one')).toEqual([1, 2, 3, 4]);
	expect(test.read('audio/two')).toEqual([0, 0, 0, 0]);
	test.memory[test.target('preview').byteAddress] = 55;
	const group = test.block('audio');
	test.store.projectTransactions.apply({
		updates: [{ codeBlock: group, code: group.code.map(line => line.replace('&one:buffer', '&two:buffer')) }],
	});
	expect(test.read('audio/two')).toEqual([0, 0, 0, 0]);
	await test.publish();
	expect(test.read('audio/two')).toEqual([1, 2, 3, 4]);
	expect(test.read('preview')).toEqual([9, 8, 7, 0]);
});

it('resolves group-local data and memory independently, including unopened groups', async () => {
	const source = SOURCE.replace(
		'module spare\nint8[] buffer 4\nmoduleEnd',
		`group nested
; @config data.primary BwgJCg==
entry main
module player
int8[] buffer 4
; @bind data.primary &buffer
moduleEnd
entryEnd
groupEnd`
	);
	const test = await setup({ source });
	expect(test.read('player')).toEqual([1, 2, 3, 4]);
	expect(test.read('nested/player')).toEqual([7, 8, 9, 10]);
});

it('binds global config strings from nested groups without requiring a binary asset schema', async () => {
	const source = SOURCE.replace(
		'module spare\nint8[] buffer 4\nmoduleEnd',
		`group nested
entry main
module player
int8[] buffer 4
; @bind data.primary &buffer
moduleEnd
entryEnd
groupEnd`
	);
	const test = await setup({ source, schema: false });
	test.store.registerConfigSchemas({
		data: { root: 'data', schema: { type: 'object', additionalProperties: { type: 'binary' } } },
	});
	expect(test.read('player')).toEqual([1, 2, 3, 4]);
	expect(test.read('nested/player')).toEqual([1, 2, 3, 4]);
});

it('copies global and group-scoped config updates together after config resolution settles', async () => {
	const test = await setup({
		source: SOURCE.replaceAll('data.other', 'shared.other'),
	});
	test.store.registerConfigSchemas({
		shared: { root: 'shared', schema: { type: 'object', additionalProperties: { type: 'binary' } } },
	});
	expect(test.read('player')).toEqual([1, 2, 3, 4]);
	expect(test.read('preview')).toEqual([9, 8, 7, 0]);
	test.getMemoryBytes.mockClear();
	const walk = vi.spyOn(editorState, 'walkProjectBlocks');
	onTestFinished(() => walk.mockRestore());

	const config = test.block('config');
	test.store.projectTransactions.apply({
		updates: [
			{
				codeBlock: config,
				code: config.code.map(line => line.replace('AQIDBAUG', 'BAUGBw==').replace('CQgH', 'BwgJCg==')),
			},
		],
	});
	expect(test.read('player')).toEqual([4, 5, 6, 7]);
	expect(test.read('preview')).toEqual([7, 8, 9, 10]);
	expect(test.getMemoryBytes).toHaveBeenCalledOnce();
	expect(walk).toHaveBeenCalledOnce();
});

it('binds native bytes directly and recopies only on replacement or memory layout changes', async () => {
	const test = await setup({ source: SOURCE.replace('; @config data.primary AQIDBAUG', '; @native data.primary') });
	let bytes = Uint8Array.of(1, 2, 3, 4, 5);
	const provider = test.store.registerConfigProvider('native', {
		diagnosticLabel: '@native',
		collect: ({ directives }) => ({
			entries: directives
				.filter(d => d.name === 'native')
				.map(d => ({ path: d.args[0], value: bytes, sourceLineIndex: d.sourceLineIndex })),
		}),
	});
	expect(test.read('player')).toEqual([1, 2, 3, 4]);
	expect(test.read('preview')).toEqual([9, 8, 7, 0]);
	test.memory[test.target('player').byteAddress] = 77;
	test.getMemoryBytes.mockClear();
	provider.refresh();
	expect(test.read('player')[0]).toBe(77);
	expect(test.getMemoryBytes).not.toHaveBeenCalled();
	bytes = bytes.slice();
	provider.refresh();
	expect(test.read('player')).toEqual([1, 2, 3, 4]);
	expect(test.getMemoryBytes).toHaveBeenCalledOnce();
	bytes = Uint8Array.of(4, 3, 2, 1);
	provider.refresh();
	expect(test.read('player')).toEqual([4, 3, 2, 1]);
	const replacement = new Uint8Array(65536);
	test.getMemoryBytes.mockReturnValue(replacement);
	await test.publish(2);
	expect(test.read('player', replacement)).toEqual([4, 3, 2, 1]);
	expect(test.read('preview', replacement)).toEqual([9, 8, 7, 0]);
	provider.dispose();
});

it.each([false, true])('binds bytes when a pending source resolves (size changes: %s)', async dynamicSize => {
	const source = SOURCE.replace('; @config data.primary AQIDBAUG', '; @native data.primary').replace(
		'module player\nint8[] buffer 4',
		dynamicSize ? 'module player\nuse env\nint8[] buffer SIZE' : 'module player\nint8[] buffer 4'
	);
	const test = await setup({ source, compile: false });
	let bytes: Uint8Array | undefined;
	const provider = test.store.registerConfigProvider('native', {
		diagnosticLabel: '@native',
		collect: ({ block }) => ({
			entries:
				block.name === 'config'
					? [{ path: 'data.primary', sourceLineIndex: 1, ...(bytes ? { value: bytes } : { pending: true as const }) }]
					: [],
		}),
	});
	// Model an independent contribution that changes the layout after the provider supplies bytes.
	const updateSize = () => {
		test.store.set('envConstantContributions.size', { '': [`const SIZE ${bytes?.byteLength ?? 0}`] });
	};
	if (dynamicSize) {
		test.events.on('projectDirectivesChanged', updateSize);
		updateSize();
	}
	await test.publish();
	expect(test.state.codeErrors['config-to-memory-binder']).toEqual([]);
	expect(test.read('player')).toEqual(dynamicSize ? [] : [0, 0, 0, 0]);
	test.getMemoryBytes.mockClear();
	bytes = Uint8Array.of(5, 6, 7, 8);
	provider.refresh();
	if (dynamicSize) {
		expect(test.read('player')).toEqual([]);
		await test.publish();
	} else {
		expect(test.getMemoryBytes).toHaveBeenCalledOnce();
	}
	expect(test.read('player')).toEqual([5, 6, 7, 8]);
	expect(test.state.codeErrors['config-to-memory-binder']).toEqual([]);
	test.events.off('projectDirectivesChanged', updateSize);
	provider.dispose();
});

it('works when config schemas register later, skips invalid values and stops writing on disposal', async () => {
	const test = await setup({ schema: false });
	expect(test.read('player')).toEqual([0, 0, 0, 0]);
	test.registerSchema();
	expect(test.read('player')).toEqual([1, 2, 3, 4]);
	test.setConfig('data.primary', 'not-base64!');
	expect(test.read('player')).toEqual([1, 2, 3, 4]);
	test.uninstall();
	test.setConfig('data.primary', 'BAUGBw==');
	expect(test.read('player')).toEqual([1, 2, 3, 4]);
});

it('reports invalid config values and checks destination diagnostics against accepted memory', async () => {
	const source = SOURCE.replace(
		'; @config data.other CQgH',
		'; @config data.other CQgH\n; @config data.bad not-base64!'
	).replace(
		'; @bind data.other &buffer',
		'; @bind data.other &buffer\n; @bind data.missing &buffer\n; @bind data.bad &buffer\n; @bind data.primary &missing'
	);
	const test = await setup({ source, compile: false });
	const preview = test.block('preview');
	expect(test.state.codeErrors['runtime-directives'].map(error => error.message)).toContain(
		'@config data.bad: invalid base64 value'
	);
	const messages = () => test.state.codeErrors['config-to-memory-binder']?.map(error => error.message);
	expect(messages()).toEqual(["@bind: unknown config path 'data.missing'.", "@bind: unknown config path 'data.bad'."]);
	await test.publish();
	expect(messages()).toEqual([
		"@bind: unknown config path 'data.missing'.",
		"@bind: unknown config path 'data.bad'.",
		"@bind: memory target '&missing' not found.",
	]);
	expect(
		test.state.codeErrors['config-to-memory-binder']?.every(error => error.codeBlockId === preview.creationIndex)
	).toBe(true);
	const spare = test.block('spare');
	test.store.projectTransactions.apply({
		updates: [{ codeBlock: spare, code: ['module spare', 'int8[] buffer 4', 'push 1', 'drop', 'moduleEnd'] }],
	});
	expect(messages()).toEqual(["@bind: unknown config path 'data.missing'.", "@bind: unknown config path 'data.bad'."]);
	await test.publish();
	expect(messages()).toContain("@bind: memory target '&missing' not found.");
	test.store.projectTransactions.apply({
		updates: [
			{ codeBlock: preview, code: ['module preview', 'int8[] buffer 4', '; @bind data.other &buffer', 'moduleEnd'] },
		],
	});
	expect(messages()).toEqual([]);
	test.uninstall();
	expect(test.state.codeErrors['config-to-memory-binder']).toBeUndefined();
});
