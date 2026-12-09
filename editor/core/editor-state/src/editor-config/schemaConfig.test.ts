import { createMockMemoryDeclarationSource, createMockState } from '@8f4e/editor-state-testing';
import { describe, expect, it, vi } from 'vitest';
import { createEditorConfigResolver } from './resolveConfigEntries';
import { collectSchemaConfigPaths, resolveSchemaConfigRoot, resolveSchemaConfigValue } from './schemaValidator';

const resolveEditorConfigEntries = createEditorConfigResolver();

const settings = {
	root: 'settings',
	defaults: { scale: 1 },
	schema: {
		type: 'object',
		properties: {
			scale: { type: 'number', minimum: 1 },
			targetAddress: {
				format: 'memory-address',
				anyOf: [
					{ type: 'integer', minimum: 0 },
					{ type: 'string', pattern: '^[^:\\s]+:[^:\\s]+$' },
				],
			},
		},
	},
} as const;

const state = createMockState({
	editorConfig: {
		settings: {
			scale: 2,
			targetAddress: 'source:buffer',
		},
	},
	compiler: {
		result: {
			projectMemoryExposuresByGroupPath: {},
			projectEntryExposuresByGroupPath: {},
			compiledModules: {},
			memoryPlan: {
				modules: {
					source: {
						id: 'source',
						lineNumber: 0,
						byteAddress: 0,
						allocationUnitCount: 0,
						allocatedByteLength: 0,
						endByteAddress: 0,
						memory: {
							buffer: {
								id: 0,
								source: createMockMemoryDeclarationSource('int', 1, 'buffer'),
								name: 'buffer',
								allocationUnitAddress: 32,
								pointerDepth: 0,
							},
						},
						declarations: [],
					},
				},
				moduleList: [],
			},
			memoryDefaultsByModuleId: {},
		},
	},
});

function entry(path: string, value: string, moduleId?: string) {
	return {
		path,
		value,
		moduleId,
		groupPath: '',
		sourceLineIndex: 1,
		codeBlockId: 0,
		providerId: 'test',
		writable: true,
		diagnosticLabel: '@config',
	};
}

describe('editor config schema contributions', () => {
	const resolve = (entries: ReturnType<typeof entry>[]) => resolveEditorConfigEntries(entries, { settings });

	it.each([
		{ value: '24', expected: 24 },
		{ value: 'source:buffer', expected: 'source:buffer' },
		{ value: 'buffer', moduleId: 'source', expected: 'source:buffer' },
	])('resolves numeric and symbolic authored addresses ($value)', ({ value, moduleId, expected }) => {
		expect(resolve([entry('settings.scale', '2'), entry('settings.targetAddress', value, moduleId)])).toEqual({
			config: { settings: { scale: 2, targetAddress: expected } },
			sources: {
				global: {
					'settings.scale': { providerId: 'test', writable: true, codeBlockId: 0, sourceLineIndex: 1, value: 2 },
					'settings.targetAddress': {
						providerId: 'test',
						writable: true,
						codeBlockId: 0,
						sourceLineIndex: 1,
						value: expected,
					},
				},
				byGroupPath: {},
			},
			errors: [],
		});
	});

	it('reports invalid values and unknown paths in source order', () => {
		const { config, errors } = resolve([
			entry('settings.targetAddress', 'source'),
			entry('settings.targetAddress', '&buffer', 'source'),
			entry('settings.scale', '0'),
			entry('settings.unknown', '1'),
		]);
		expect(config).toEqual({});
		expect(errors.map(error => error.message)).toEqual([
			"@config settings.targetAddress: invalid value 'source'",
			"@config settings.targetAddress: invalid value '&buffer'",
			'@config settings.scale: value 0 must be at least 1',
			"@config: unknown config path 'settings.unknown'",
		]);
	});

	it('resolves memory-address formatted config values against compiled memory maps', () => {
		const config = resolveSchemaConfigRoot(settings, state.editorConfig, state);

		expect(config).toMatchObject({
			scale: 2,
			targetAddress: 32,
		});
	});

	it('validates dynamic object properties from additionalProperties schemas', () => {
		const bindings = {
			root: 'bindings',
			schema: {
				type: 'object',
				properties: {
					entries: {
						type: 'object',
						additionalProperties: {
							type: 'object',
							properties: {
								index: { type: 'integer', minimum: 0 },
								name: { type: 'string', pattern: '^[A-Za-z_][A-Za-z0-9_]*$' },
							},
							additionalProperties: false,
						},
					},
				},
				additionalProperties: false,
			},
		} as const;
		const { config, errors } = resolveEditorConfigEntries(
			[
				entry('bindings.entries.0.index', '0'),
				entry('bindings.entries.0.name', 'exampleName'),
				entry('bindings.entries.0.name', 'bad-name'),
				entry('bindings.entries.0.unrelatedProperty', '1'),
			],
			{ bindings }
		);

		expect(collectSchemaConfigPaths(bindings.root, bindings.schema)).toEqual([
			'bindings.entries.*.index',
			'bindings.entries.*.name',
		]);
		expect(config).toEqual({ bindings: { entries: { '0': { index: 0, name: 'exampleName' } } } });
		expect(errors.map(error => error.message)).toEqual([
			"@config bindings.entries.0.name: invalid string value 'bad-name'",
			"@config: unknown config path 'bindings.entries.0.unrelatedProperty'",
		]);
	});

	it('qualifies module-memory IDs using the directive module', () => {
		const { config, errors } = resolveEditorConfigEntries(
			[
				entry('targets.memory', 'value', 'source'),
				entry('targets.memory', 'value'),
				entry('targets.memory', '&value', 'source'),
			],
			{
				targets: {
					root: 'targets',
					schema: {
						type: 'object',
						properties: { memory: { type: 'string', format: 'module-memory-id' } },
						additionalProperties: false,
					},
				},
			}
		);

		expect(config).toEqual({ targets: { memory: 'source:value' } });
		expect(errors.map(error => error.message)).toEqual([
			"@config targets.memory: memory value 'value' must include a module id outside module blocks",
			"@config targets.memory: invalid string value '&value'",
		]);
	});

	it('normalizes binary leaves and preserves native arrays in resolved config roots', () => {
		const assets = {
			root: 'assets',
			schema: {
				type: 'object',
				properties: {
					label: { type: 'string' },
					onlyBytes: { type: 'binary' },
					payload: { anyOf: [{ type: 'string' }, { type: 'binary' }] },
				},
			},
			defaults: { payload: Uint8Array.of(0) },
		} as const;
		const bytes = Uint8Array.of(1, 2, 3);
		const result = resolveEditorConfigEntries(
			[
				entry('assets.payload', 'AQID'),
				{ ...entry('assets.payload', ''), value: bytes },
				{ ...entry('assets.label', ''), value: bytes },
				entry('assets.onlyBytes', 'AQID'),
				entry('assets.onlyBytes', 'not-base64!'),
			],
			{ assets }
		);
		expect(result.config.assets).toEqual({ payload: bytes, onlyBytes: bytes });
		expect(result.sources.global['assets.payload'].value).toBe(bytes);
		expect(resolveSchemaConfigRoot(assets, result.config).payload).toBe(bytes);
		expect(result.sources.global['assets.onlyBytes'].value).toEqual(bytes);
		expect(result.errors.map(error => error.message)).toEqual([
			'@config assets.label: invalid binary value',
			'@config assets.onlyBytes: invalid base64 value',
		]);
	});

	it('resolves a matching schema alternative once, including binary normalization', () => {
		const bytes = Uint8Array.of(1, 2, 3);
		const decode = vi.fn(() => bytes);
		const result = resolveSchemaConfigValue(
			entry('assets.payload', 'AQID'),
			{ anyOf: [{ type: 'integer' }, { type: 'binary' }] },
			decode
		);
		expect(result).toEqual({ value: bytes });
		expect(decode).toHaveBeenCalledExactlyOnceWith('AQID');
		if ('value' in result) expect(result.value).toBe(bytes);
	});

	it('keeps decoded values separate between resolver installations', () => {
		const first = createEditorConfigResolver();
		const second = createEditorConfigResolver();
		const entries = [entry('data', 'AQID')];
		const schemas = { data: { root: 'data', schema: { type: 'binary' } } } as const;
		const value = first(entries, schemas).config.data;
		expect(first(entries, schemas).config.data).toBe(value);
		expect(second(entries, schemas).config.data).toEqual(value);
		expect(second(entries, schemas).config.data).not.toBe(value);
	});
});
