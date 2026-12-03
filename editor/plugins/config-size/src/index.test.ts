import { parseProjectSource } from '@8f4e/compiler';
import { createPluginTestHarness } from '@8f4e/editor-plugin-testing';
import { expect, it, onTestFinished } from 'vitest';
import { configSizePlugin } from './index';

function setup(source: string) {
	const harness = createPluginTestHarness();
	onTestFinished(harness.dispose);
	const { store, events, state } = harness;
	store.registerConfigSchemas({
		data: {
			root: 'data',
			scope: 'group',
			schema: { type: 'object', properties: { count: { type: 'number' } }, additionalProperties: { type: 'string' } },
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

it('responds to another provider without depending on its syntax and avoids recompiling for unchanged lengths', () => {
	const test = setup(`note assets
; @size data.kick KICK_SIZE
noteEnd`);
	let value = 'AQI=';
	const provider = test.store.registerConfigProvider('test-provider', {
		diagnosticLabel: 'test',
		collect: ({ block }) => ({
			entries: block.name === 'assets' ? [{ path: 'data.kick', value, sourceLineIndex: 1 }] : [],
		}),
	});
	expect(test.sizes()).toEqual(['; Config byte sizes', 'const KICK_SIZE 2']);
	const revision = test.state.compilerInputRevision;
	value = 'AwQ=';
	provider.refresh();
	expect(test.state.compilerInputRevision).toBe(revision);
	value = 'AQID';
	provider.refresh();
	expect(test.sizes()).toEqual(['; Config byte sizes', 'const KICK_SIZE 3']);
	expect(test.state.compilerInputRevision).toBeGreaterThan(revision);
	test.store.projectTransactions.apply({ updates: [{ codeBlock: test.block(), code: ['note assets', 'noteEnd'] }] });
	expect(test.sizes()).toBeUndefined();
	provider.dispose();
});

it('reports invalid declarations and values while allowing zero-byte values', () => {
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
			entries: block.name === 'assets' ? [{ path: 'data.empty', value: '', sourceLineIndex: 1 }] : [],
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
	expect(test.state.codeErrors['config-size'].map(error => error.message)).toEqual([
		expect.stringContaining('not valid base64'),
		expect.stringContaining('must be a string'),
		expect.stringContaining('unknown config path'),
		expect.stringContaining('requires a config path'),
	]);
	provider.dispose();
});
