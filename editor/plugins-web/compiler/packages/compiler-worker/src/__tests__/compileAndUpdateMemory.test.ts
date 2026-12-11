import { parseProjectSource } from '@8f4e/compiler';
import type { ProjectObjectModel } from '@8f4e/language-spec';
import { getProjectGroups, getProjectModules } from '@8f4e/language-spec';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type compileAndUpdateMemoryType from '../compileAndUpdateMemory';
import type { CompileAndUpdateMemoryResult } from '../messages';

const compilerOptions = { startingMemoryAllocationUnitAddress: 1 };
let compileAndUpdateMemory: typeof compileAndUpdateMemoryType;

const createInput = (modules: Array<{ code: string[] }>, entry = 'main'): ProjectObjectModel => ({
	entries: [entry],
	execution: [...modules.map((module, id) => ({ ...module, type: 'module' as const, id, entry }))],
	constants: [],
	signatures: [],
	functions: [],
	includes: [],
	notes: [],
	unknown: [],
});

beforeEach(async () => {
	vi.resetModules();
	({ default: compileAndUpdateMemory } = await import('../compileAndUpdateMemory'));
});

describe('compileAndUpdateMemory AST caching', () => {
	it('shares identical block syntax across groups and binds each use to its own project source', async () => {
		const project = parseProjectSource(`8f4e/v1
entry main
group left
entry main
module voice
int value 1
moduleEnd
entryEnd
groupEnd
group right
entry main
module voice
int value 1
moduleEnd
entryEnd
groupEnd
entryEnd`);
		const first = await compileAndUpdateMemory(project, compilerOptions);
		expect(first.astCacheStats).toEqual({ hits: 1, misses: 1 });
		const [left, right] = getProjectGroups(project);
		for (const group of [left, right]) {
			const module = getProjectModules(group)[0];
			const ast = first.compiledModules[`${group.name}/voice`].ast;
			expect(ast.projectBlockId).toBe(module.id);
			expect(ast.lines[1].diagnosticSource).toEqual({
				kind: 'block',
				projectBlockId: module.id,
				projectGroupPath: group.name,
			});
		}
		const second = await compileAndUpdateMemory(project, compilerOptions);
		expect(second.astCacheStats).toEqual({ hits: 3, misses: 1 });
	});

	it('reparses replacement source while retaining syntax for the last successful compilation after an error', async () => {
		const project = createInput([{ code: ['module voice', 'int value 1', 'moduleEnd'] }]);
		const source = getProjectModules(project)[0];
		const first = await compileAndUpdateMemory(project, compilerOptions);
		expect(first.astCacheStats).toEqual({ hits: 0, misses: 1 });
		const address = first.memoryPlan.modules.voice.memory.value.byteAddress;
		const memory = new Int32Array(first.memoryRef.buffer);
		expect(memory[address / 4]).toBe(1);

		const withSourceLine = (line: string) => ({
			...project,
			execution: [{ ...source, code: source.code.with(1, line) }],
		});
		const editedProject = withSourceLine('int value 2');
		const edited = await compileAndUpdateMemory(editedProject, compilerOptions);
		expect(edited.astCacheStats).toEqual({ hits: 0, misses: 2 });
		expect(memory[address / 4]).toBe(2);

		await expect(compileAndUpdateMemory(withSourceLine('notAnInstruction'), compilerOptions)).rejects.toMatchObject({
			diagnostic: { kind: 'source', domain: 'syntax', location: { kind: 'block', projectBlockId: source.id } },
		});
		const restored = await compileAndUpdateMemory(editedProject, compilerOptions);
		expect(restored.astCacheStats).toEqual({ hits: 1, misses: 3 });
		expect(memory[address / 4]).toBe(2);
	});
});

describe('compileAndUpdateMemory execution entries', () => {
	const createModules = (baseDefault: number): Array<{ code: string[] }> => [
		{
			code: `
module setup
int base ${baseDefault}
int derived 0
push &base
load
push 1
add
store &derived
moduleEnd
`
				.trim()
				.split('\n'),
		},
	];

	const getAddresses = (result: CompileAndUpdateMemoryResult) => ({
		base: result.memoryPlan.modules.setup!.memory.base!.byteAddress / 4,
		derived: result.memoryPlan.modules.setup!.memory.derived!.byteAddress / 4,
	});

	it('initializes defaults without running execution entries', async () => {
		const firstResult = await compileAndUpdateMemory(createInput(createModules(1), 'init'), compilerOptions);
		const addresses = getAddresses(firstResult);
		const memoryView = new Int32Array(firstResult.memoryRef.buffer);

		const exportKeys = Object.keys(
			(
				await WebAssembly.instantiate(firstResult.codeBuffer, {
					host: { memory: new WebAssembly.Memory({ initial: 1, maximum: 1, shared: true }) },
				})
			).instance.exports as Record<string, unknown>
		);

		expect(exportKeys).toContain('init');
		expect(firstResult.compiledModules.setup.executionEntryName).toBe('init');
		expect(firstResult.astCacheStats).toEqual({ hits: 0, misses: 1 });
		expect(memoryView[addresses.base]).toBe(1);
		expect(memoryView[addresses.derived]).toBe(0);

		const secondResult = await compileAndUpdateMemory(createInput(createModules(10), 'init'), compilerOptions);
		const updatedMemory = new Int32Array(secondResult.memoryRef.buffer);

		expect(secondResult.astCacheStats).toEqual({ hits: 0, misses: 2 });
		expect(updatedMemory[addresses.base]).toBe(10);
		expect(updatedMemory[addresses.derived]).toBe(0);
	});

	it('initializes a project with all assertion imports without running its test entry', async () => {
		const project = createInput(
			[
				{
					code: `module checks
int ran 0
push 0
assert
push 1
assertEqual 2
push 1.0
assertEqual 2.0
push 1.0f64
assertEqual 2.0f64
push 1
store &ran
moduleEnd`.split('\n'),
				},
			],
			'test'
		);
		const result = await compileAndUpdateMemory(project, { ...compilerOptions, enableAssertions: true });
		const imports = WebAssembly.Module.imports(new WebAssembly.Module(new Uint8Array(result.codeBuffer)));
		expect(result.assertionSites).toMatchObject([
			{ instruction: 'assert', codeBlockId: 'checks', lineNumber: 3 },
			{ instruction: 'assertEqual', lineNumber: 5 },
			{ instruction: 'assertEqual', lineNumber: 7 },
			{ instruction: 'assertEqual', lineNumber: 9 },
		]);

		expect(imports.filter(item => item.kind === 'function').map(item => item.name)).toEqual([
			'assertCondition',
			'assertEqualI32',
			'assertEqualF32',
			'assertEqualF64',
		]);
		const address = result.memoryPlan.modules.checks.memory.ran.byteAddress / 4;
		expect(new Int32Array(result.memoryRef.buffer)[address]).toBe(0);
	});

	it('does not run execution entries when defaults are unchanged', async () => {
		const firstResult = await compileAndUpdateMemory(createInput(createModules(3), 'init'), compilerOptions);
		const addresses = getAddresses(firstResult);
		const memoryView = new Int32Array(firstResult.memoryRef.buffer);

		expect(memoryView[addresses.base]).toBe(3);
		expect(memoryView[addresses.derived]).toBe(0);

		memoryView[addresses.base] = 5;

		const secondResult = await compileAndUpdateMemory(createInput(createModules(3), 'init'), compilerOptions);
		const secondMemory = new Int32Array(secondResult.memoryRef.buffer);

		expect(secondResult.astCacheStats).toEqual({ hits: 1, misses: 1 });
		expect(secondMemory[addresses.base]).toBe(5);
		expect(secondMemory[addresses.derived]).toBe(0);
	});
});

describe('compileAndUpdateMemory live code updates', () => {
	it('preserves live memory when reordering module replacements', async () => {
		const project = createInput([
			{ code: 'module voice\nint out\npush out\nadd 1\nstore &out\nmoduleEnd'.split('\n') },
			{ code: 'module sentinel\nint value 7\nmoduleEnd'.split('\n') },
			{ code: 'module voice\nint out\npush out\nmul 2\nadd 1\nstore &out\nmoduleEnd'.split('\n') },
		]);
		const run = async (result: CompileAndUpdateMemoryResult) => {
			const { instance } = await WebAssembly.instantiate(new Uint8Array(result.codeBuffer), {
				host: { memory: result.memoryRef },
			});
			(instance.exports.main as CallableFunction)();
		};
		const first = await compileAndUpdateMemory(project, compilerOptions);
		const out = first.memoryPlan.modules.voice!.memory.out!.byteAddress / 4;
		const sentinel = first.memoryPlan.modules.sentinel!.memory.value!.byteAddress / 4;
		const memory = new Int32Array(first.memoryRef.buffer);
		memory[out] = 123;
		memory[sentinel] = 456;
		await run(first);
		expect(memory[out]).toBe(247);

		const reordered = { ...project, execution: project.execution.toReversed() };
		const second = await compileAndUpdateMemory(reordered, compilerOptions);
		expect(second.memoryRef).toBe(first.memoryRef);
		expect(second.memoryGeneration).toBe(first.memoryGeneration);
		expect(memory[out]).toBe(247);
		expect(memory[sentinel]).toBe(456);
		await run(second);
		expect(memory[out]).toBe(248);

		const restored = await compileAndUpdateMemory(project, compilerOptions);
		expect(restored.memoryRef).toBe(first.memoryRef);
		expect(restored.memoryGeneration).toBe(first.memoryGeneration);
		await run(restored);
		expect(memory[out]).toBe(497);
		expect(memory[sentinel]).toBe(456);
	});

	it('still resets memory when a declaration changes size', async () => {
		const project = createInput([{ code: 'module voice\nint state\nmoduleEnd'.split('\n') }]);
		const first = await compileAndUpdateMemory(project, compilerOptions);
		const address = first.memoryPlan.modules.voice!.memory.state!.byteAddress / 4;
		new Int32Array(first.memoryRef.buffer)[address] = 123;

		const edited = createInput([{ code: ['module voice', 'int[] state 2', 'moduleEnd'] }]);
		const second = await compileAndUpdateMemory(edited, compilerOptions);
		expect(second.memoryRef).not.toBe(first.memoryRef);
		expect(second.memoryGeneration).toBe(first.memoryGeneration + 1);
		const state = second.memoryPlan.modules.voice!.memory.state!;
		expect(Array.from(new Int32Array(second.memoryRef.buffer, state.byteAddress, state.numberOfElements))).toEqual([
			0, 0,
		]);
	});

	it('advances the memory generation when another declaration is added after an unchanged buffer', async () => {
		const project = createInput([{ code: ['module voice', 'int8[] buffer 4', 'moduleEnd'] }]);
		const first = await compileAndUpdateMemory(project, compilerOptions);
		const buffer = first.memoryPlan.modules.voice.memory.buffer;
		new Uint8Array(first.memoryRef.buffer)[buffer.byteAddress] = 123;

		const edited = createInput([{ code: ['module voice', 'int8[] buffer 4', 'int unrelated', 'moduleEnd'] }]);
		const second = await compileAndUpdateMemory(edited, compilerOptions);
		const nextBuffer = second.memoryPlan.modules.voice.memory.buffer;
		expect(nextBuffer.byteAddress).toBe(buffer.byteAddress);
		expect(nextBuffer.allocatedByteLength).toBe(buffer.allocatedByteLength);
		expect(second.allocatedMemoryBytes).toBe(first.allocatedMemoryBytes);
		expect(second.memoryRef).not.toBe(first.memoryRef);
		expect(second.memoryGeneration).toBe(first.memoryGeneration + 1);
		expect(new Uint8Array(second.memoryRef.buffer)[nextBuffer.byteAddress]).toBe(0);
	});

	it('keeps anonymous declaration IDs and live memory when source lines move', async () => {
		const project = createInput([{ code: ['module voice', 'int 42', 'int 7', 'moduleEnd'] }]);
		const first = await compileAndUpdateMemory(project, compilerOptions);
		const firstDeclarations = first.memoryPlan.modules.voice!.declarations;
		const [firstCell, secondCell] = firstDeclarations;
		const memory = new Int32Array(first.memoryRef.buffer);
		expect(memory[firstCell.allocationUnitAddress]).toBe(42);
		memory[firstCell.allocationUnitAddress] = 99;

		const edited = createInput([{ code: ['module voice', '', 'int 42', 'int 8', 'moduleEnd'] }]);
		const second = await compileAndUpdateMemory(edited, compilerOptions);
		const secondDeclarations = second.memoryPlan.modules.voice!.declarations;
		expect(secondDeclarations.map(({ id, byteAddress }) => ({ id, byteAddress }))).toEqual(
			firstDeclarations.map(({ id, byteAddress }) => ({ id, byteAddress }))
		);
		expect(secondDeclarations.map(({ lineNumber }) => lineNumber)).toEqual([2, 3]);
		expect(second.memoryRef).toBe(first.memoryRef);
		expect(second.memoryGeneration).toBe(first.memoryGeneration);
		expect(memory[firstCell.allocationUnitAddress]).toBe(99);
		expect(memory[secondCell.allocationUnitAddress]).toBe(8);
	});
});

describe('compileAndUpdateMemory memory generation', () => {
	const compile = (values: string, marker: number, size = 4) =>
		compileAndUpdateMemory(
			createInput([
				{ code: ['module sample', `int8[] values ${size} ${values}`, `int marker ${marker}`, 'moduleEnd'] },
			]),
			compilerOptions
		);

	it('keeps the generation while changing and reverting defaults in reused memory', async () => {
		const first = await compile('1 2 3 4', 7);
		const { values, marker } = first.memoryPlan.modules.sample.memory;
		const markerAddress = marker.allocationUnitAddress;
		const bytes = new Int8Array(first.memoryRef.buffer, values.byteAddress, 4);
		const words = new Int32Array(first.memoryRef.buffer);
		expect([...bytes]).toEqual([1, 2, 3, 4]);
		expect(words[markerAddress]).toBe(7);

		const changed = await compile('4 3 2 1', 7);
		expect([...bytes]).toEqual([4, 3, 2, 1]);
		const unchanged = await compile('4 3 2 1', 7);
		const reverted = await compile('1 2 3 4', 9);
		expect([...bytes]).toEqual([1, 2, 3, 4]);
		expect(words[markerAddress]).toBe(9);
		for (const result of [changed, unchanged, reverted]) {
			expect(result.memoryRef).toBe(first.memoryRef);
			expect(result.memoryGeneration).toBe(first.memoryGeneration);
		}

		const recreated = await compile('1 2 3 4 5', 9, 5);
		const reused = await compile('1 2 3 4 5', 10, 5);
		expect(recreated.memoryRef).not.toBe(first.memoryRef);
		expect(recreated.memoryGeneration).toBe(first.memoryGeneration + 1);
		expect(reused.memoryRef).toBe(recreated.memoryRef);
		expect(reused.memoryGeneration).toBe(recreated.memoryGeneration);
	});
});

describe('compileAndUpdateMemory float64 incremental patching', () => {
	it('patches float64 scalar default correctly on incremental recompile', async () => {
		const createModules = (val: number): Array<{ code: string[] }> => [
			{ code: `module mymod\nfloat64 value ${val}\nmoduleEnd`.split('\n') },
		];

		const firstResult = await compileAndUpdateMemory(createInput(createModules(1.5)), compilerOptions);
		const memEntry = firstResult.memoryPlan.modules.mymod!.memory.value!;
		const float64Index = memEntry.byteAddress / 8;
		const firstView = new Float64Array(firstResult.memoryRef.buffer);

		expect(firstView[float64Index]).toBeCloseTo(1.5);

		const secondResult = await compileAndUpdateMemory(createInput(createModules(2.5)), compilerOptions);
		const secondView = new Float64Array(secondResult.memoryRef.buffer);

		expect(secondView[float64Index]).toBeCloseTo(2.5);
	});

	it('does not overwrite float64 memory when default is unchanged on incremental recompile', async () => {
		const createModules = (val: number): Array<{ code: string[] }> => [
			{ code: `module mymod\nfloat64 value ${val}\nmoduleEnd`.split('\n') },
		];

		const firstResult = await compileAndUpdateMemory(createInput(createModules(3.14)), compilerOptions);
		const memEntry = firstResult.memoryPlan.modules.mymod!.memory.value!;
		const float64Index = memEntry.byteAddress / 8;

		const firstView = new Float64Array(firstResult.memoryRef.buffer);
		expect(firstView[float64Index]).toBeCloseTo(3.14);

		// Manually overwrite the value in memory
		firstView[float64Index] = 9.99;

		const secondResult = await compileAndUpdateMemory(createInput(createModules(3.14)), compilerOptions);
		const secondView = new Float64Array(secondResult.memoryRef.buffer);

		// Should NOT have been reset to 3.14 since the default didn't change
		expect(secondView[float64Index]).toBeCloseTo(9.99);
	});
});

describe('compileAndUpdateMemory narrow integer incremental patching', () => {
	const compileModule = async (declaration: string) => {
		const modules = [{ code: `module mymod\n${declaration}\nint marker 7\nmoduleEnd`.split('\n') }];

		return compileAndUpdateMemory(createInput(modules), compilerOptions);
	};

	const writeMarker = (result: CompileAndUpdateMemoryResult) => {
		const marker = result.memoryPlan.modules.mymod!.memory.marker!;
		new Int32Array(result.memoryRef.buffer)[marker.byteAddress / 4] = 1234;
		return marker;
	};

	const readMarker = (result: CompileAndUpdateMemoryResult, markerByteAddress: number) =>
		new Int32Array(result.memoryRef.buffer)[markerByteAddress / 4];

	it('patches int8 array defaults through a one-byte view', async () => {
		const first = await compileModule('int8[] values 4 1 2 3 4');
		const marker = writeMarker(first);

		const second = await compileModule('int8[] values 4 -7 -128 127 5');
		const values = second.memoryPlan.modules.mymod!.memory.values!;

		expect(second.memoryRef).toBe(first.memoryRef);
		expect(second.memoryGeneration).toBe(first.memoryGeneration);
		expect(Array.from(new Uint8Array(second.memoryRef.buffer, values.byteAddress, values.elementByteLength))).toEqual([
			0xf9, 0x80, 0x7f, 0x05,
		]);
		expect(readMarker(second, marker.byteAddress)).toBe(1234);
	});

	it('patches int16 array defaults through a two-byte view', async () => {
		const first = await compileModule('int16[] values 4 1 2 3 4');
		const marker = writeMarker(first);

		const second = await compileModule('int16[] values 4 -12345 258 7 -2');
		const values = second.memoryPlan.modules.mymod!.memory.values!;

		expect(second.memoryRef).toBe(first.memoryRef);
		expect(second.memoryGeneration).toBe(first.memoryGeneration);
		expect(Array.from(new Int16Array(second.memoryRef.buffer, values.byteAddress, values.numberOfElements))).toEqual([
			-12345, 258, 7, -2,
		]);
		expect(Array.from(new Uint8Array(second.memoryRef.buffer, values.byteAddress, values.elementByteLength))).toEqual([
			0xc7, 0xcf, 0x02, 0x01, 0x07, 0x00, 0xfe, 0xff,
		]);
		expect(readMarker(second, marker.byteAddress)).toBe(1234);
	});

	it('keeps the raw byte representation of unsigned narrow arrays', async () => {
		const createModules = (bytesInitializer: string, halvesInitializer: string) => [
			{
				code: `module mymod
int8u[] bytes 3 ${bytesInitializer}
int16u[] halves 3 ${halvesInitializer}
moduleEnd`.split('\n'),
			},
		];

		const first = await compileAndUpdateMemory(createInput(createModules('1 2 3', '1 2 3')), compilerOptions);

		const second = await compileAndUpdateMemory(
			createInput(createModules('249 200 1', '54321 65535 1')),
			compilerOptions
		);
		const { bytes, halves } = second.memoryPlan.modules.mymod!.memory;

		expect(second.memoryRef).toBe(first.memoryRef);
		expect(second.memoryGeneration).toBe(first.memoryGeneration);
		expect(Array.from(new Uint8Array(second.memoryRef.buffer, bytes!.byteAddress, bytes!.elementByteLength))).toEqual([
			0xf9, 0xc8, 0x01,
		]);
		expect(Array.from(new Uint8Array(second.memoryRef.buffer, halves!.byteAddress, halves!.elementByteLength))).toEqual(
			[0x31, 0xd4, 0xff, 0xff, 0x01, 0x00]
		);
		expect(Array.from(new Uint16Array(second.memoryRef.buffer, halves!.byteAddress, halves!.numberOfElements))).toEqual(
			[54321, 65535, 1]
		);
	});

	it('does not overwrite narrow array memory when defaults are unchanged', async () => {
		const first = await compileModule('int8[] values 4 1 2 3 4');

		const values = first.memoryPlan.modules.mymod!.memory.values!;
		const firstView = new Int8Array(first.memoryRef.buffer, values.byteAddress, values.numberOfElements);
		expect(Array.from(firstView)).toEqual([1, 2, 3, 4]);
		firstView[1] = 9;

		const second = await compileModule('int8[] values 4 1 2 3 4');
		const secondView = new Int8Array(second.memoryRef.buffer, values.byteAddress, values.numberOfElements);

		expect(second.memoryRef).toBe(first.memoryRef);
		expect(second.memoryGeneration).toBe(first.memoryGeneration);
		expect(Array.from(secondView)).toEqual([1, 9, 3, 4]);
	});

	it.each([
		{
			instruction: 'int[]',
			initializer: '1 2 3 4',
			updatedInitializer: '-1 -2 -3 -4',
			read: (buffer: ArrayBufferLike, byteAddress: number, length: number) =>
				Array.from(new Int32Array(buffer, byteAddress, length)),
			expected: [-1, -2, -3, -4],
		},
		{
			instruction: 'float[]',
			initializer: '1.5 2.5 3.5 4.5',
			updatedInitializer: '-1.5 -2.5 -3.5 -4.5',
			read: (buffer: ArrayBufferLike, byteAddress: number, length: number) =>
				Array.from(new Float32Array(buffer, byteAddress, length)),
			expected: [-1.5, -2.5, -3.5, -4.5],
		},
	])(
		'keeps $instruction array patching unchanged',
		async ({ instruction, initializer, updatedInitializer, read, expected }) => {
			const first = await compileModule(`${instruction} values 4 ${initializer}`);
			const marker = writeMarker(first);

			const second = await compileModule(`${instruction} values 4 ${updatedInitializer}`);
			const values = second.memoryPlan.modules.mymod!.memory.values!;

			expect(second.memoryRef).toBe(first.memoryRef);
			expect(second.memoryGeneration).toBe(first.memoryGeneration);
			expect(read(second.memoryRef.buffer, values.byteAddress, values.numberOfElements)).toEqual(expected);
			expect(readMarker(second, marker.byteAddress)).toBe(1234);
		}
	);

	it('keeps the last initialized memory when Wasm instantiation fails after allocation', async () => {
		const first = await compileModule('int value 42');
		const valueMeta = first.memoryPlan.modules.mymod!.memory.value!;
		expect(new Int32Array(first.memoryRef.buffer, valueMeta.byteAddress, 1)[0]).toBe(42);

		await expect(
			compileAndUpdateMemory(
				{
					entries: ['main'],
					execution: [
						{
							type: 'module',
							id: 0,
							entry: 'main',
							code: ['module mymod', 'int value 42', 'int extra 0', 'call missingHostFn', 'drop', 'moduleEnd'],
						},
					],
					signatures: [],
					functions: [
						{
							id: 1,
							code: ['function missingHostFn', '#import', 'functionEnd int'],
						},
					],
					constants: [],
					includes: [],
					notes: [],
					unknown: [],
				},
				{ startingMemoryAllocationUnitAddress: 0 }
			)
		).rejects.toThrow();

		const reverted = await compileModule('int value 42');
		expect(reverted.memoryRef).toBe(first.memoryRef);
		expect(reverted.memoryGeneration).toBe(first.memoryGeneration);
		expect(new Int32Array(reverted.memoryRef.buffer, valueMeta.byteAddress, 1)[0]).toBe(42);
	});
});
