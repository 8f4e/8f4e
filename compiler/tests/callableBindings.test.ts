import { readFile } from 'node:fs/promises';
import {
	ErrorCode,
	getProjectGroups,
	getProjectModules,
	MAX_FUNCTION_PARAMETERS,
	MAX_FUNCTION_RETURN_VALUES,
} from '@8f4e/language-spec';
import { describe, expect, it } from 'vitest';
import { compileProject, parseProjectSource, parseSourceBlock } from '../src';
import { createTestBlockParser } from './testBlockParser';
import { createMemory } from './testUtils';
import { disassembleWasm } from './wasmTestUtils';

const source = `8f4e/v1
signature tick
signatureEnd
entry main
group outer
expose tick entry child:tick
entry main
group child
expose tick entry advance
expose count &counter:count
entry advance
module counter
int count
push count
add 1
store &count
moduleEnd
entryEnd
groupEnd
entryEnd
groupEnd
module scheduler
fn& tick advance outer:tick
call advance
moduleEnd
entryEnd`;

async function instantiate(text: string) {
	const project = parseProjectSource(text);
	const result = await compileProject(project, { enableFunctionInlining: false, includeStackAnalysis: true });
	const memory = createMemory(result.memoryImportLimits);
	const { instance } = await WebAssembly.instantiate(new Uint8Array(result.codeBuffer), { host: { memory } });
	(instance.exports.initDefaults as CallableFunction)();
	return { project, result, memory, exports: instance.exports as Record<string, CallableFunction> };
}

describe('permanent callable bindings', () => {
	it.each(['constructor', 'toString', '__proto__'])('supports entry exposures on a group named %s', async name => {
		const { result, memory, exports } = await instantiate(
			source.replace('group outer', `group ${name}\nexpose count &child:count`).replace('outer:tick', `${name}:tick`)
		);
		expect(Object.hasOwn(result.projectEntryExposuresByGroupPath, name)).toBe(true);
		expect(result.projectEntryExposuresByGroupPath[name]).toMatchObject([
			{ name: 'tick', targetEntryId: `${name}/child/advance` },
		]);
		expect(result.projectMemoryExposuresByGroupPath[name]).toMatchObject([
			{ name: 'count', targetModuleId: `${name}/child/counter` },
		]);
		exports.main();
		const count = result.memoryPlan.modules[`${name}/child/counter`].memory.count;
		expect(new Int32Array(memory.buffer)[count.allocationUnitAddress]).toBe(1);
	});

	it('forwards a child entry, retains its state, and emits direct calls without allocating binding memory', async () => {
		const { result, memory, exports } = await instantiate(source);
		exports.main();
		exports.main();
		const count = result.memoryPlan.modules['outer/child/counter'].memory.count;
		expect(new Int32Array(memory.buffer)[count.allocationUnitAddress]).toBe(2);
		expect(result.memoryPlan.modules.scheduler.declarations).toEqual([]);
		expect(result.compiledModules.scheduler.callableBindings).toMatchObject([
			{ name: 'advance', targetFunctionId: 'outer/child/advance__void' },
		]);
		expect(result.projectEntryExposuresByGroupPath.outer).toMatchObject([
			{ name: 'tick', targetEntryId: 'outer/child/advance' },
		]);
		expect(Object.keys(exports).sort()).toEqual(['initDefaults', 'main']);
		const wat = await disassembleWasm(result.codeBuffer);
		expect(wat).not.toContain('call_indirect');
		expect(wat).not.toContain('(table');
		expect(wat).toContain('call ');
	});

	it('re-resolves changed bindings and exposures without mutating reused syntax', async () => {
		const project = parseProjectSource(source);
		const parser = createTestBlockParser(project);
		const first = await compileProject(project, { parseBlock: parser.parseBlock });
		const second = await compileProject(project, { parseBlock: parser.parseBlock });
		expect(second.codeBuffer).toEqual(first.codeBuffer);
		const [scheduler] = getProjectModules(project);
		expect(parser.getAST(scheduler.code).lines.find(line => line.instruction === 'call')?.arguments[0].value).toBe(
			'advance'
		);
		const [outer] = getProjectGroups(project);
		await expect(
			compileProject(
				{
					...project,
					execution: project.execution.map(block =>
						block === outer
							? {
									...outer,
									entryExposures: [
										{ name: 'tick', target: { kind: 'local-entry' as const, name: 'missing' }, lineNumber: 1 },
									],
								}
							: block
					),
				},
				{ parseBlock: parser.parseBlock }
			)
		).rejects.toMatchObject({ diagnostic: { code: ErrorCode.INVALID_PROJECT_ENTRY_EXPOSURE_TARGET } });
	});

	it.each(['localSignature', 'void'])('passes a signature as %s into an isolated group', async alias => {
		const { result, memory, exports } = await instantiate(`8f4e/v1
signature transform
param int x
signatureEnd int
function addOne
param int x
push x
add 1
functionEnd int
entry main
group voice
pass transform ${alias}
pass addOne localFunction
entry main
module caller
fn& ${alias} apply localFunction
int out
call apply 41
store &out
moduleEnd
entryEnd
groupEnd
entryEnd`);
		exports.main();
		expect(
			new Int32Array(memory.buffer)[result.memoryPlan.modules['voice/caller'].memory.out.allocationUnitAddress]
		).toBe(42);
	});

	it('binds child entry targets with void and keeps the same binding name private to each nested module', async () => {
		const { result, memory, exports } = await instantiate(`8f4e/v1
entry main
group outer
entry main
group voice
expose tick entry advance
entry advance
module counter
int count
push count
add 1
store &count
moduleEnd
entryEnd
groupEnd
module first
fn& void run voice:tick
call run
moduleEnd
module second
fn& void run voice:tick
call run
moduleEnd
entryEnd
groupEnd
entryEnd`);
		exports.main();
		const count = result.memoryPlan.modules['outer/voice/counter'].memory.count;
		expect(new Int32Array(memory.buffer)[count.allocationUnitAddress]).toBe(2);
		for (const name of ['outer/first', 'outer/second']) {
			expect(result.compiledModules[name].callableBindings).toMatchObject([
				{ name: 'run', connectionId: 'entry:outer/voice:tick', targetFunctionId: 'outer/voice/advance__void' },
			]);
		}
	});

	it('binds an ordinary function with void', async () => {
		const { result, exports } = await instantiate(`8f4e/v1
function helper
functionEnd
entry main
module scheduler
fn& void run helper
call run
moduleEnd
entryEnd`);
		exports.main();
		expect(result.compiledModules.scheduler.callableBindings).toMatchObject([
			{ name: 'run', signature: { parameters: [], returns: [] }, targetFunctionId: 'helper__void' },
		]);
	});

	it.each([
		['missing signature', 'fn& missing run helper', ErrorCode.UNDEFINED_CALLABLE_SIGNATURE],
		['missing target', 'fn& tick run missing', ErrorCode.INVALID_CALLABLE_BINDING_TARGET],
		['private group entry', 'fn& tick run outer:main', ErrorCode.INVALID_CALLABLE_BINDING_TARGET],
		['return mismatch', 'fn& tick run helper', ErrorCode.CALLABLE_SIGNATURE_MISMATCH],
		['void binding with a return value', 'fn& void run helper', ErrorCode.CALLABLE_SIGNATURE_MISMATCH],
		['void binding with a parameter', 'fn& void run needsArgument', ErrorCode.CALLABLE_SIGNATURE_MISMATCH],
		['duplicate binding', 'fn& tick run main\nfn& tick run main', ErrorCode.DUPLICATE_IDENTIFIER],
		['memory collision', 'int run\nfn& tick run main', ErrorCode.DUPLICATE_IDENTIFIER],
		['following memory collision', 'fn& tick run main\nint run', ErrorCode.DUPLICATE_IDENTIFIER],
		['fixed reference collision', 'int value\nint& run &value\nfn& tick run main', ErrorCode.DUPLICATE_IDENTIFIER],
		['local collision', 'local int run\nfn& tick run main', ErrorCode.DUPLICATE_IDENTIFIER],
		['following local collision', 'fn& tick run main\nlocal int run', ErrorCode.DUPLICATE_IDENTIFIER],
		['constant collision', 'const RUN 7\nfn& tick RUN main', ErrorCode.DUPLICATE_IDENTIFIER],
		['following constant collision', 'fn& tick RUN main\nconst RUN 7', ErrorCode.DUPLICATE_IDENTIFIER],
	] as const)('rejects %s at the binding declaration', async (_label, binding, code) => {
		const text = `8f4e/v1
signature tick
signatureEnd
function helper
push 1
functionEnd int
function needsArgument
param int input
functionEnd
entry main
module scheduler
${binding}
moduleEnd
entryEnd`;
		await expect(compileProject(parseProjectSource(text))).rejects.toMatchObject({
			diagnostic: { domain: 'semantic', code, instruction: 'fn&', location: { kind: 'block' } },
		});
	});

	it.each([
		['signature empty', 'push 1', 'signatureEnd'],
		['signature empty', 'param bogus value', 'signatureEnd'],
		['signature empty', 'param int value', 'param int value', 'signatureEnd'],
		['module caller', 'fn& tick invoke &helper', 'moduleEnd'],
		['function caller', 'fn& tick invoke helper', 'functionEnd'],
	])('rejects invalid signature or binding syntax: %j', (...code) => {
		expect(parseSourceBlock(code).ok).toBe(false);
	});

	it('selects only the declared overload when validating bound call arguments', async () => {
		const text = await readFile(new URL('./callables/fixed-bindings.test.8f4e', import.meta.url), 'utf8');
		await expect(
			compileProject(parseProjectSource(text.replace('call increment 10', 'call increment 10.0')))
		).rejects.toMatchObject({ diagnostic: { code: ErrorCode.FUNCTION_OVERLOAD_NO_MATCH } });
	});
});

it('keeps module-local bindings ahead of passed functions with the same name', async () => {
	const { result, memory, exports } = await instantiate(`8f4e/v1
signature transform
param int value
signatureEnd int
function addOne
param int value
push value
add 1
functionEnd int
entry main
group voice
pass transform
pass addOne apply
function double
param int value
push value
mul 2
functionEnd int
entry main
module caller
fn& transform apply double
int out
call apply 21
store &out
moduleEnd
entryEnd
groupEnd
entryEnd`);
	exports.main();
	expect(
		new Int32Array(memory.buffer)[result.memoryPlan.modules['voice/caller'].memory.out.allocationUnitAddress]
	).toBe(42);
});

describe.each(['function', 'signature'] as const)('%s signature limits', kind => {
	const end = kind === 'function' ? 'functionEnd' : 'signatureEnd';

	it('accepts the maximum parameter count', async () => {
		const parameters = Array.from({ length: MAX_FUNCTION_PARAMETERS }, (_, index) => `param int value${index}`);
		await expect(
			compileProject(parseProjectSource(['8f4e/v1', `${kind} wide`, ...parameters, end].join('\n')))
		).resolves.toBeDefined();
	});

	it('reports the first excess parameter at its declaration', async () => {
		const parameters = Array.from({ length: MAX_FUNCTION_PARAMETERS + 1 }, (_, index) => `param int value${index}`);
		await expect(
			compileProject(parseProjectSource(['8f4e/v1', `${kind} wide`, ...parameters, end].join('\n')))
		).rejects.toMatchObject({
			diagnostic: {
				code: ErrorCode.FUNCTION_SIGNATURE_OVERFLOW,
				domain: 'semantic',
				instruction: 'param',
				location: { kind: 'block', lineNumber: MAX_FUNCTION_PARAMETERS + 1 },
			},
		});
	});

	it.each([MAX_FUNCTION_RETURN_VALUES, MAX_FUNCTION_RETURN_VALUES + 1])(
		'checks %i return values at the closing line',
		async count => {
			const body = kind === 'function' ? Array.from({ length: count }, () => 'push 1') : [];
			const closing = `${end} ${Array.from({ length: count }, () => 'int').join(' ')}`;
			const compilation = compileProject(parseProjectSource(['8f4e/v1', `${kind} wide`, ...body, closing].join('\n')));
			if (count === MAX_FUNCTION_RETURN_VALUES) await expect(compilation).resolves.toBeDefined();
			else
				await expect(compilation).rejects.toMatchObject({
					diagnostic: {
						code: ErrorCode.FUNCTION_SIGNATURE_OVERFLOW,
						domain: 'semantic',
						instruction: end,
						location: { kind: 'block', lineNumber: body.length + 1 },
					},
				});
		}
	);
});
