import { parseProjectSource } from '@8f4e/compiler';
import { createPluginTestHarness } from '@8f4e/editor-plugin-testing';
import * as editorState from '@8f4e/editor-state';
import { expect, it, onTestFinished, vi } from 'vitest';
import { configSizePlugin } from './index';

function setup(source: string) {
	const harness = createPluginTestHarness();
	onTestFinished(harness.dispose);
	const { store, events, state } = harness;
	store.registerConfigSchemas({
		data: {
			root: 'data',
			scope: 'group',
			schema: {
				type: 'object',
				properties: { count: { type: 'number' } },
				additionalProperties: { type: 'binary' },
			},
		},
	});
	const uninstall = harness.install(configSizePlugin);
	events.dispatch('loadProject', { project: parseProjectSource(`8f4e/v1\n${source}`) });
	const sizes = (group = '') => state.envConstantContributions.configSize?.[group];
	const block = () => state.project.rootLevel.blocks.find(block => block.name === 'assets')!;
	return { ...harness, uninstall, sizes, block };
}

it('generates decoded byte lengths from inline config in independently scoped groups', () => {
	const test = setup(`note assets
; @config data.kick AQIDBA==
; @size data.kick KICK_SIZE
noteEnd
entry main
group nested
; @config data.kick AQ==
; @size data.kick KICK_SIZE
groupEnd
entryEnd`);
	expect(test.sizes()).toEqual(['; Config byte sizes', 'const KICK_SIZE 4']);
	expect(test.sizes('nested')).toEqual(['; Config byte sizes', 'const KICK_SIZE 1']);
	expect(test.state.project.rootLevel.blocks.find(block => block.name === 'env')?.code).toContain('const KICK_SIZE 4');
	test.uninstall();
	expect(test.state.envConstantContributions.configSize).toBeUndefined();
});

it('scans once when a source edit changes the size directive and its config, settling generated constants with it', () => {
	const test = setup('note assets\n; @config data.kick AQ==\n; @size data.kick FIRST\nnoteEnd');
	const walk = vi.spyOn(editorState, 'walkProjectBlocks');
	onTestFinished(() => walk.mockRestore());
	const revision = test.state.compilerInputRevision;
	test.store.projectTransactions.apply({
		updates: [
			{
				codeBlock: test.block(),
				code: ['note assets', '; @config data.kick AQIDBA==', '; @size data.kick SECOND', 'noteEnd'],
			},
		],
	});
	expect(test.sizes()).toEqual(['; Config byte sizes', 'const SECOND 4']);
	expect(test.state.project.rootLevel.blocks.find(block => block.name === 'env')?.code).toContain('const SECOND 4');
	expect(test.state.compilerInputRevision).toBe(revision + 1);
	expect(walk).toHaveBeenCalledOnce();
});

it('contributes zero for a pending binary path until the provider supplies bytes', () => {
	const test = setup(`note assets
; @size data.kick KICK_SIZE
; @size data.typo TYPO_SIZE
noteEnd`);
	let bytes: Uint8Array | undefined;
	const provider = test.store.registerConfigProvider('test-provider', {
		diagnosticLabel: 'test',
		collect: ({ block }) => ({
			entries:
				block.name === 'assets'
					? [{ path: 'data.kick', sourceLineIndex: 1, ...(bytes ? { value: bytes } : { pending: true as const }) }]
					: [],
		}),
	});
	expect(test.sizes()).toEqual(['; Config byte sizes', 'const KICK_SIZE 0']);
	expect(test.state.codeErrors['config-size'].map(error => error.message)).toEqual([
		"@size: unknown config path 'data.typo'.",
	]);
	const revision = test.state.compilerInputRevision;
	bytes = new Uint8Array(0);
	provider.refresh();
	expect(test.state.compilerInputRevision).toBe(revision);
	bytes = Uint8Array.of(1, 2, 3);
	provider.refresh();
	expect(test.sizes()).toEqual(['; Config byte sizes', 'const KICK_SIZE 3']);
	expect(test.state.compilerInputRevision).toBe(revision + 1);
	provider.dispose();
});

it.each([false, true])(
	'responds to another provider and avoids recompiling for unchanged lengths (binary: %s)',
	binary => {
		const test = setup(`note assets
; @size data.kick KICK_SIZE
noteEnd`);
		let value: string | Uint8Array = binary ? Uint8Array.of(1, 2) : 'AQI=';
		const provider = test.store.registerConfigProvider('test-provider', {
			diagnosticLabel: 'test',
			collect: ({ block }) => ({
				entries: block.name === 'assets' ? [{ path: 'data.kick', value, sourceLineIndex: 1 }] : [],
			}),
		});
		expect(test.sizes()).toEqual(['; Config byte sizes', 'const KICK_SIZE 2']);
		const revision = test.state.compilerInputRevision;
		value = binary ? Uint8Array.of(3, 4) : 'AwQ=';
		provider.refresh();
		expect(test.state.compilerInputRevision).toBe(revision);
		value = binary ? Uint8Array.of(1, 2, 3) : 'AQID';
		provider.refresh();
		expect(test.sizes()).toEqual(['; Config byte sizes', 'const KICK_SIZE 3']);
		expect(test.state.compilerInputRevision).toBeGreaterThan(revision);
		test.store.projectTransactions.apply({ updates: [{ codeBlock: test.block(), code: ['note assets', 'noteEnd'] }] });
		expect(test.sizes()).toBeUndefined();
		provider.dispose();
	}
);

it.each([false, true])(
	'reports invalid declarations and values while allowing zero-byte values (binary: %s)',
	binary => {
		const test = setup(`note assets
; @config data.bad not-base64
; @config data.count 2
; @size data.bad BAD_SIZE
; @size data.count COUNT_SIZE
; @size data.missing MISSING_SIZE
; @size data.bad
noteEnd`);
		const provider = test.store.registerConfigProvider('test-provider', {
			diagnosticLabel: 'test',
			collect: ({ block }) => ({
				entries:
					block.name === 'assets'
						? [{ path: 'data.empty', value: binary ? new Uint8Array(0) : '', sourceLineIndex: 1 }]
						: [],
			}),
		});
		test.store.projectTransactions.apply({
			updates: [
				{
					codeBlock: test.block(),
					code: [...test.block().code.slice(0, -1), '; @size data.empty EMPTY_SIZE', 'noteEnd'],
				},
			],
		});
		expect(test.sizes()).toEqual(['; Config byte sizes', 'const EMPTY_SIZE 0']);
		expect(test.state.codeErrors['runtime-directives'].map(error => error.message)).toContain(
			'@config data.bad: invalid base64 value'
		);
		expect(test.state.codeErrors['config-size'].map(error => error.message)).toEqual([
			"@size: unknown config path 'data.bad'.",
			expect.stringContaining('must be binary data'),
			expect.stringContaining('unknown config path'),
			expect.stringContaining('requires a config path'),
		]);
		provider.dispose();
	}
);
