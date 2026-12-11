import type { ProjectObjectModel } from '@8f4e/language-spec';
import { ALLOCATION_UNIT_BYTE_SIZE, WASM_MEMORY_PAGE_SIZE } from '@8f4e/language-spec';
import { describe, expect, it } from 'vitest';
import { disassembleWasm } from '../tests/wasmTestUtils';
import { compileProject, parseProjectSource } from '.';

const source = [
	'8f4e/v1',
	'',
	'function one',
	'push 1',
	'functionEnd int',
	'',
	'entry main',
	'module counter',
	'int value 2',
	'push value',
	'call one',
	'add',
	'drop',
	'moduleEnd',
	'entryEnd',
].join('\n');

const directProject: ProjectObjectModel = {
	entries: ['main'],
	execution: [
		{
			type: 'module',
			id: 8,
			entry: 'main',
			code: ['module counter', 'int value 2', 'push value', 'call one', 'add', 'drop', 'moduleEnd'],
		},
	],
	signatures: [],
	functions: [{ id: 3, code: ['function one', 'push 1', 'functionEnd int'] }],
	constants: [],
	includes: [],
	notes: [],
	unknown: [],
};

const relocatedProject: ProjectObjectModel = {
	...directProject,
	functions: [],
	execution: [
		{
			type: 'module',
			id: 1,
			entry: 'main',
			code: ['module relocated', 'int input 7', 'int output', 'push input', 'push &output', 'store', 'moduleEnd'],
		},
	],

	entries: ['main'],
};

describe('project compiler API', () => {
	it('parses text into the canonical project collections', () => {
		expect(parseProjectSource(source)).toEqual(directProject);
	});

	it('compiles directly from an object without a text round trip', async () => {
		const result = await compileProject(directProject);
		expect(result.compiledModules.counter).toBeDefined();
		expect(Object.values(result.compiledFunctions ?? {}).some(func => func.name === 'one')).toBe(true);
	});

	it('produces equivalent output for parsed and directly constructed projects', async () => {
		const [parsedResult, directResult] = await Promise.all([
			compileProject(parseProjectSource(source)),
			compileProject(directProject),
		]);
		expect(new Uint8Array(parsedResult.codeBuffer)).toEqual(new Uint8Array(directResult.codeBuffer));
		expect(parsedResult.memoryPlan).toEqual(directResult.memoryPlan);
	});

	it('exports root entries while keeping group entries in their own scope', async () => {
		const project = parseProjectSource(`8f4e/v1
entry foo
entryEnd
entry main
group child
entry foo
entryEnd
entry bar
entryEnd
groupEnd
entryEnd`);
		const result = await compileProject(project);
		const exports = WebAssembly.Module.exports(new WebAssembly.Module(new Uint8Array(result.codeBuffer)));
		expect(exports.map(item => item.name).sort()).toEqual(['foo', 'initDefaults', 'main']);
	});

	it('applies the configured starting memory word address to planned and emitted module memory', async () => {
		const [defaultResult, zeroResult, relocatedResult] = await Promise.all([
			compileProject(relocatedProject),
			compileProject(relocatedProject, { startingMemoryAllocationUnitAddress: 0 }),
			compileProject(relocatedProject, { startingMemoryAllocationUnitAddress: 8 }),
		]);

		expect(defaultResult.memoryPlan.modules.relocated.byteAddress).toBe(4);
		expect(zeroResult.memoryPlan.modules.relocated.byteAddress).toBe(0);
		expect(relocatedResult.memoryPlan.modules.relocated.byteAddress).toBe(32);
		expect(relocatedResult.memoryPlan.modules.relocated.memory.input.byteAddress).toBe(32);
		expect(relocatedResult.memoryPlan.modules.relocated.memory.output.byteAddress).toBe(36);
		expect(relocatedResult.requiredMemoryBytes).toBe(40);

		const { minPages, maxPages } = relocatedResult.memoryImportLimits;
		const memory = new WebAssembly.Memory({ initial: minPages, maximum: maxPages, shared: true });
		const { instance } = await WebAssembly.instantiate(new Uint8Array(relocatedResult.codeBuffer), {
			host: { memory },
		});
		(instance.exports.initDefaults as CallableFunction)();
		(instance.exports.main as CallableFunction)();

		expect(new Int32Array(memory.buffer)[9]).toBe(7);
	});

	it.each([
		[0, 1],
		[WASM_MEMORY_PAGE_SIZE, 1],
		[WASM_MEMORY_PAGE_SIZE + ALLOCATION_UNIT_BYTE_SIZE, 2],
	])('matches compiled shared-memory limits at %i required bytes', async (requiredBytes, expectedPages) => {
		const project = requiredBytes === 0 ? parseProjectSource('8f4e/v1\nentry main\nentryEnd') : relocatedProject;
		const result = await compileProject(project, {
			startingMemoryAllocationUnitAddress: Math.max(0, requiredBytes / ALLOCATION_UNIT_BYTE_SIZE - 2),
		});
		expect(result.requiredMemoryBytes).toBe(requiredBytes);
		expect(result.memoryImportLimits).toEqual({ minPages: expectedPages, maxPages: expectedPages });
		const wat = await disassembleWasm(result.codeBuffer);
		const memoryImport = wat
			.split('\n')
			.find(line => line.includes('(import "host" "memory"'))
			?.trim();
		expect(memoryImport).toBe(`(import "host" "memory" (memory (;0;) ${expectedPages} ${expectedPages} shared))`);
		const { minPages, maxPages } = result.memoryImportLimits;
		const memory = new WebAssembly.Memory({ initial: minPages, maximum: maxPages, shared: true });
		await expect(WebAssembly.instantiate(result.codeBuffer, { host: { memory } })).resolves.toBeDefined();
	});

	it('preserves module array order while grouping execution by entry', async () => {
		const project: ProjectObjectModel = {
			...directProject,
			functions: [],
			execution: [
				{ type: 'module', id: 1, entry: 'alternate', code: ['module firstAlternate', 'moduleEnd'] },
				{ type: 'module', id: 2, entry: 'main', code: ['module mainModule', 'moduleEnd'] },
				{ type: 'module', id: 3, entry: 'alternate', code: ['module secondAlternate', 'moduleEnd'] },
			],

			entries: ['alternate', 'main'],
		};

		const result = await compileProject(project);
		expect(Object.values(result.compiledModules).sort((a, b) => a.index - b.index)).toMatchObject([
			{ id: 'firstAlternate', executionEntryName: 'alternate' },
			{ id: 'mainModule', executionEntryName: 'main' },
			{ id: 'secondAlternate', executionEntryName: 'alternate' },
		]);
	});
});
