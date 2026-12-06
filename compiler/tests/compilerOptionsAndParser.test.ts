import { createFunctionId, isMemoryDeclarationLine } from '@8f4e/language-spec';
import { describe, expect, expectTypeOf, test } from 'vitest';

import { compileProject, parseProjectSource, type SourceBlockParseResult } from '../src';
import { createTestBlockParser } from './testBlockParser';
import { compileFixtureProgramSource, createMemory, getExportedFunction } from './testUtils';

describe('compiler options and injected block parser', () => {
	test('exposes immutable shared syntax through the parser and compiler APIs', () => {
		// Compile the contract without executing its deliberately invalid assignments.
		const check = (
			parsed: Extract<SourceBlockParseResult, { ok: true }>,
			compiled: Awaited<ReturnType<typeof compileProject>>
		) => {
			// @ts-expect-error Parsed syntax lines are read-only.
			parsed.value.lines.push(parsed.value.lines[0]);
			const parsedPush = parsed.value.lines.find(line => line.instruction === 'push');
			if (parsedPush?.arguments[0].type === 'literal') {
				// @ts-expect-error A shared parsed operand cannot be edited.
				parsedPush.arguments[0].value = 7;
			}
			const module = compiled.compiledModules.example.ast;
			// @ts-expect-error Compiled syntax lines are read-only as well.
			module.lines[0] = module.lines[1];
			const compiledPush = module.lines.find(line => line.instruction === 'push');
			if (compiledPush?.arguments[0].type === 'literal') {
				// @ts-expect-error A compiled operand may share its parser's syntax.
				compiledPush.arguments[0].value = 7;
			}
			const fn = compiled.compiledFunctions!.example;
			// @ts-expect-error Published signature parameter objects and return arrays are immutable.
			fn.signature.parameters[0].name = 'edited';
			// @ts-expect-error Compiled AST signature arrays are read-only.
			fn.ast.signature.returns.push('int');
		};
		expectTypeOf(check).toBeFunction();
	});

	test('always exposes AST and exposes stack analysis only when requested', async () => {
		const source = `
8f4e/v1

entry main
module optionSurface
int output
push &output
push 1
store
moduleEnd
entryEnd

function double
param int value
push value
push value
add
functionEnd int
`;
		const defaultResult = (await compileFixtureProgramSource(source)).compileResult;
		const analyzedResult = (
			await compileFixtureProgramSource(source, {
				includeStackAnalysis: true,
			})
		).compileResult;
		const functionId = createFunctionId('double', ['int']);

		expect(defaultResult.compiledModules.optionSurface.ast.id).toBe('optionSurface');
		expect(defaultResult.compiledModules.optionSurface.stackAnalysis).toBeUndefined();
		expect(defaultResult.compiledFunctions![functionId].stackAnalysis).toBeUndefined();

		expect(analyzedResult.compiledModules.optionSurface.ast.id).toBe('optionSurface');
		expect(analyzedResult.compiledModules.optionSurface.stackAnalysis?.map(line => line.instruction)).toEqual([
			'push',
			'push',
			'store',
		]);
		expect(analyzedResult.compiledFunctions![functionId].stackAnalysis?.map(line => line.instruction)).toEqual([
			'push',
			'push',
			'add',
			'functionEnd',
		]);
	});

	test('exposes resolved float constant values in stack analysis', async () => {
		const source = `
8f4e/v1

entry main
module floatConstants
use values
push FLOAT32
push 2.0
div
drop
push FLOAT64
push 2f64
div
drop
moduleEnd
entryEnd

constants values
const FLOAT32 3.141592653589793
const FLOAT64 3.141592653589793f64
constantsEnd
`;
		const result = (
			await compileFixtureProgramSource(source, {
				includeStackAnalysis: true,
			})
		).compileResult;
		const pushLines = result.compiledModules.floatConstants.stackAnalysis?.filter(line => line.instruction === 'push');
		const divLines = result.compiledModules.floatConstants.stackAnalysis?.filter(line => line.instruction === 'div');

		expect(pushLines?.[0]?.stackAnalysis.producedStackItems).toEqual([
			{ kind: 'value', valueType: 'float', isNonZero: true, knownValue: Math.fround(Math.PI) },
		]);
		expect(pushLines?.[2]?.stackAnalysis.producedStackItems).toEqual([
			{ kind: 'value', valueType: 'float64', isNonZero: true, knownValue: Math.PI },
		]);
		expect(divLines?.[0]?.stackAnalysis.producedStackItems).toEqual([
			{ kind: 'value', valueType: 'float', isNonZero: true, knownValue: Math.fround(Math.fround(Math.PI) / 2) },
		]);
		expect(divLines?.[1]?.stackAnalysis.producedStackItems).toEqual([
			{ kind: 'value', valueType: 'float64', isNonZero: true, knownValue: Math.PI / 2 },
		]);
	});

	test('uses the supplied parser for modules and functions', async () => {
		const source = `
8f4e/v1

entry main
module cachedModule
int value 1
moduleEnd
entryEnd

function cachedFunction
push 1
functionEnd int
`;
		const project = parseProjectSource(source.trimStart());
		const parser = createTestBlockParser(project);
		const expected = await compileProject(project);
		const result = await compileProject(project, { parseBlock: parser.parseBlock });

		expect(parser.parseBlock).toHaveBeenCalledWith(project.execution[0].code);
		expect(parser.parseBlock).toHaveBeenCalledWith(project.functions[0].code);
		expect(result.codeBuffer).toEqual(expected.codeBuffer);
	});

	test('binds reused source-relative syntax to each current group', async () => {
		const moduleCode = ['module state', 'int value', 'moduleEnd'];
		const project = parseProjectSource(`8f4e/v1
entry main
group left
entry main
${moduleCode.join('\n')}
entryEnd
groupEnd
group right
entry main
${moduleCode.join('\n')}
entryEnd
groupEnd
entryEnd`);
		const parser = createTestBlockParser(project);
		const result = await compileProject(project, { parseBlock: parser.parseBlock });
		const left = result.compiledModules['left/state'].ast;
		const right = result.compiledModules['right/state'].ast;
		expect(left.projectBlockId).not.toBe(right.projectBlockId);
		expect(left.lines[1].diagnosticSource).toMatchObject({
			kind: 'block',
			projectGroupPath: 'left',
			projectBlockId: left.projectBlockId,
		});
		expect(right.lines[1].diagnosticSource).toMatchObject({
			kind: 'block',
			projectGroupPath: 'right',
			projectBlockId: right.projectBlockId,
		});
		expect(parser.getAST(moduleCode).lines[1].diagnosticSource).toEqual({ kind: 'document' });
	});

	test('binds reused include syntax to the current alias and include site', async () => {
		const project = parseProjectSource(`8f4e/v1
entry main
group left
includes
include shared value leftValue
includesEnd
entry main
module caller
call leftValue
drop
moduleEnd
entryEnd
groupEnd
group right
includes
include shared value rightValue
includesEnd
entry main
module caller
call rightValue
drop
moduleEnd
entryEnd
groupEnd
entryEnd`);
		const includedCode = ['function value', '', 'push 1', 'functionEnd int'];
		const parser = createTestBlockParser(project, [includedCode]);
		const result = await compileProject(project, {
			parseBlock: parser.parseBlock,
			resolveInclude: () => 'function value\n#export\npush 1\nfunctionEnd int',
		});
		const left = result.compiledFunctions![createFunctionId('left/leftValue', [])].ast;
		const right = result.compiledFunctions![createFunctionId('right/rightValue', [])].ast;
		expect(left.lines[2].diagnosticSource).toMatchObject({
			kind: 'include',
			includeId: 'shared',
			projectGroupPath: 'left',
			symbolName: 'leftValue',
			includeSite: { projectBlockId: left.projectBlockId },
		});
		expect(right.lines[2].diagnosticSource).toMatchObject({
			kind: 'include',
			includeId: 'shared',
			projectGroupPath: 'right',
			symbolName: 'rightValue',
			includeSite: { projectBlockId: right.projectBlockId },
		});
		expect(left.projectBlockId).not.toBe(right.projectBlockId);
		expect(parser.parseBlock).toHaveBeenCalledWith(includedCode);
	});

	test('preserves function signatures from shared immutable parser syntax', async () => {
		const project = parseProjectSource(`8f4e/v1
function helper
param float* source
param float64 factor
push source
push factor
functionEnd float* float64`);
		const parser = createTestBlockParser(project);
		const id = createFunctionId('helper', ['float*', 'float64']);
		const syntax = parser.getAST(project.functions[0].code);
		if (syntax.type !== 'function') throw new Error('Expected function syntax');
		const first = (await compileProject(project, { parseBlock: parser.parseBlock })).compiledFunctions![id];
		const next = (await compileProject(project, { parseBlock: parser.parseBlock })).compiledFunctions![id];
		const signature = {
			parameters: [
				{ name: 'source', type: 'float*' },
				{ name: 'factor', type: 'float64' },
			],
			returns: ['float*', 'float64'],
		};
		expect(first.signature).toEqual(signature);
		expect(next.signature).toEqual(signature);
		expect(syntax.signature).toEqual(signature);
	});

	test('recompiles an exported function after replacing its source', async () => {
		const project = parseProjectSource(`8f4e/v1
function example
#export
push 1
functionEnd int`);
		const parser = createTestBlockParser(project);
		await compileProject(project, { parseBlock: parser.parseBlock });
		const [func] = project.functions;
		const edited = { ...project, functions: [{ ...func, code: func.code.with(2, 'push 2') }] };
		const second = await compileProject(edited, { parseBlock: parser.parseBlock });
		const { instance } = await WebAssembly.instantiate(new Uint8Array(second.codeBuffer), {
			host: { memory: createMemory(second.memoryImportLimits) },
		});

		expect(getExportedFunction(instance.exports, 'example')()).toBe(2);
	});

	test('re-resolves constants when reusing an unchanged module AST', async () => {
		const createSource = (size: number) => `
8f4e/v1

entry main
module cachedConstants
use config
int[] buffer SIZE
moduleEnd
entryEnd

constants config
const SIZE ${size}
constantsEnd
`;
		const parser = createTestBlockParser(parseProjectSource(createSource(2).trimStart()));
		const first = await compileFixtureProgramSource(createSource(2), { parseBlock: parser.parseBlock });
		const moduleSyntax = parser.getAST(first.project.execution[0].code);
		const second = await compileFixtureProgramSource(createSource(4), { parseBlock: parser.parseBlock });

		expect(parser.parseBlock).toHaveBeenCalledWith(second.project.execution[0].code);
		const before = first.compileResult.memoryPlan.modules.cachedConstants.memory.buffer;
		const after = second.compileResult.memoryPlan.modules.cachedConstants.memory.buffer;
		expect(after.numberOfElements).toBe(4);
		expect(before.source.arguments[1]).toMatchObject({ value: 2 });
		expect(after.source.arguments[1]).toMatchObject({ value: 4 });
		const syntaxMemoryDeclaration = moduleSyntax.lines.find(isMemoryDeclarationLine);
		expect(syntaxMemoryDeclaration?.arguments[1]).toEqual(expect.objectContaining({ value: 'SIZE' }));
	});

	test('re-resolves overrides after reordering and removing constants blocks with reused consumer syntax', async () => {
		const project = parseProjectSource(`8f4e/v1
constants preset
const SIZE 2
const KEPT 7
constantsEnd

constants preset
const SIZE 4
const KEPT 9
constantsEnd

entry main
module consumer
use preset
int[] buffer SIZE
int kept KEPT
moduleEnd
entryEnd`);
		const parser = createTestBlockParser(project);
		const first = await compileProject(project, { parseBlock: parser.parseBlock });
		expect(first.memoryPlan.modules.consumer!.memory.buffer!.numberOfElements).toBe(4);

		const constants = project.constants.toReversed();
		const reordered = await compileProject({ ...project, constants }, { parseBlock: parser.parseBlock });
		expect(reordered.memoryPlan.modules.consumer!.memory.buffer!.numberOfElements).toBe(2);
		expect(
			reordered.memoryDefaultsByModuleId.consumer![reordered.memoryPlan.modules.consumer.memory.kept.id]!.value
		).toBe(7);
		expect(first.memoryPlan.modules.consumer!.memory.buffer!.numberOfElements).toBe(4);

		const removed = await compileProject(
			{ ...project, constants: constants.slice(0, -1) },
			{ parseBlock: parser.parseBlock }
		);
		expect(removed.memoryPlan.modules.consumer!.memory.buffer!.numberOfElements).toBe(4);
		expect(removed.memoryDefaultsByModuleId.consumer![removed.memoryPlan.modules.consumer.memory.kept.id]!.value).toBe(
			9
		);
	});

	test('selects module replacements after reordering and removing definitions with reused consumer syntax', async () => {
		const project = parseProjectSource(`8f4e/v1
entry main
module voice
const SIZE 2
int[] buffer SIZE
int value 11
moduleEnd

module consumer
use voice
int[] buffer SIZE
int* input &voice:value
moduleEnd

module voice
const SIZE 4
int[] buffer SIZE
int value 22
moduleEnd
entryEnd`);
		const parser = createTestBlockParser(project);
		const first = await compileProject(project, { parseBlock: parser.parseBlock });
		expect(first.memoryPlan.modules.voice!.memory.buffer!.numberOfElements).toBe(4);
		expect(first.memoryDefaultsByModuleId.voice![first.memoryPlan.modules.voice.memory.value.id]!.value).toBe(22);

		const execution = project.execution.toReversed();
		const reordered = await compileProject({ ...project, execution }, { parseBlock: parser.parseBlock });
		expect(reordered.compiledModules.voice!.ast.projectBlockId).toBe(execution[2]!.id);
		expect(reordered.memoryPlan.modules.voice!.memory.buffer!.numberOfElements).toBe(2);
		expect(reordered.memoryPlan.modules.consumer!.memory.buffer!.numberOfElements).toBe(2);
		expect(reordered.memoryDefaultsByModuleId.voice![reordered.memoryPlan.modules.voice.memory.value.id]!.value).toBe(
			11
		);
		expect(
			reordered.memoryDefaultsByModuleId.consumer![reordered.memoryPlan.modules.consumer.memory.input.id]!.value
		).toBe(reordered.memoryPlan.modules.voice!.memory.value!.byteAddress);
		expect(first.memoryDefaultsByModuleId.voice![first.memoryPlan.modules.voice.memory.value.id]!.value).toBe(22);

		const removed = await compileProject(
			{ ...project, execution: execution.slice(0, -1) },
			{ parseBlock: parser.parseBlock }
		);
		expect(removed.compiledModules.voice!.ast.projectBlockId).toBe(execution[0]!.id);
		expect(removed.memoryPlan.modules.consumer!.memory.buffer!.numberOfElements).toBe(4);
		expect(removed.memoryDefaultsByModuleId.voice![removed.memoryPlan.modules.voice.memory.value.id]!.value).toBe(22);
	});
});
