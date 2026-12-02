import { createFunctionId, isMemoryDeclarationLine } from '@8f4e/language-spec';
import { describe, expect, test } from 'vitest';

import { compileProject, parseProjectSource } from '../src';
import { createTestBlockParser } from './testBlockParser';
import { compileFixtureProgramSource, createMemory, getExportedFunction } from './testUtils';

describe('compiler options and injected block parser', () => {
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

	test('reuses cached AST entries when recompiling unchanged source', async () => {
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
		const parser = createTestBlockParser();
		const first = await compileFixtureProgramSource(source, { parseBlock: parser.parseBlock });
		const cachedModuleAst = parser.getAST(first.project.execution[0].code);
		const cachedFunctionAst = parser.getAST(first.project.functions[0].code);
		const second = await compileFixtureProgramSource(source, { parseBlock: parser.parseBlock });

		expect(parser.getAST(second.project.execution[0].code)).toBe(cachedModuleAst);
		expect(parser.getAST(second.project.functions[0].code)).toBe(cachedFunctionAst);
		expect(parser.stats).toEqual({ hits: 2, misses: 2 });
		expect(second.compileResult.codeBuffer).toEqual(first.compileResult.codeBuffer);
		expect(second.compileResult).not.toHaveProperty('cache');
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
		const parser = createTestBlockParser();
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
		expect(parser.getAST(moduleCode)?.lines[1].diagnosticSource).toEqual({ kind: 'document' });
		expect(parser.stats).toEqual({ hits: 1, misses: 1 });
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
		const parser = createTestBlockParser();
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
		expect(parser.stats).toEqual({ hits: 1, misses: 3 });
	});

	test('keeps function signatures detached from parser-owned syntax', async () => {
		const project = parseProjectSource(`8f4e/v1
function helper
param float* source
param float64 factor
push source
push factor
functionEnd float* float64`);
		const parser = createTestBlockParser();
		const id = createFunctionId('helper', ['float*', 'float64']);
		const first = (await compileProject(project, { parseBlock: parser.parseBlock })).compiledFunctions![id];
		first.signature.parameters[0].name = 'edited';
		first.ast.signature.returns[0] = 'int';
		const next = (await compileProject(project, { parseBlock: parser.parseBlock })).compiledFunctions![id];
		expect(parser.stats).toEqual({ hits: 1, misses: 1 });
		expect(next.signature).toEqual({
			parameters: [
				{ name: 'source', type: 'float*' },
				{ name: 'factor', type: 'float64' },
			],
			returns: ['float*', 'float64'],
		});
	});

	test('recompiles an exported function after an in-place source edit', async () => {
		const project = parseProjectSource(`8f4e/v1
function example
#export
push 1
functionEnd int`);
		const parser = createTestBlockParser();
		await compileProject(project, { parseBlock: parser.parseBlock });
		project.functions[0]!.code[2] = 'push 2';
		const second = await compileProject(project, { parseBlock: parser.parseBlock });
		const { instance } = await WebAssembly.instantiate(new Uint8Array(second.codeBuffer), {
			host: { memory: createMemory(second.memoryImportLimits) },
		});

		expect(getExportedFunction(instance.exports, 'example')()).toBe(2);
	});

	test('re-resolves constants when reusing an unchanged module AST from cache', async () => {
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
		const parser = createTestBlockParser();
		const first = await compileFixtureProgramSource(createSource(2), { parseBlock: parser.parseBlock });
		const cachedModuleAst = parser.getAST(first.project.execution[0].code);
		const second = await compileFixtureProgramSource(createSource(4), { parseBlock: parser.parseBlock });

		expect(parser.stats.hits).toBe(1);
		expect(parser.getAST(second.project.execution[0].code)).toBe(cachedModuleAst);
		const before = first.compileResult.memoryPlan.modules.cachedConstants.memory.buffer;
		const after = second.compileResult.memoryPlan.modules.cachedConstants.memory.buffer;
		expect(after.numberOfElements).toBe(4);
		expect(before.source.arguments[1]).toMatchObject({ value: 2 });
		expect(after.source.arguments[1]).toMatchObject({ value: 4 });
		const cachedMemoryDeclaration = cachedModuleAst?.lines.find(isMemoryDeclarationLine);
		expect(cachedMemoryDeclaration?.arguments[1]).toEqual(expect.objectContaining({ value: 'SIZE' }));
	});

	test('re-resolves overrides after reordering and removing constants blocks with a cached consumer', async () => {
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
		const parser = createTestBlockParser();
		const first = await compileProject(project, { parseBlock: parser.parseBlock });
		const cachedModuleAst = parser.getAST(project.execution[0].code);
		expect(first.memoryPlan.modules.consumer!.memory.buffer!.numberOfElements).toBe(4);

		project.constants.reverse();
		const reordered = await compileProject(project, { parseBlock: parser.parseBlock });
		expect(parser.stats.hits).toBe(3);
		expect(parser.getAST(project.execution[0].code)).toBe(cachedModuleAst);
		expect(reordered.memoryPlan.modules.consumer!.memory.buffer!.numberOfElements).toBe(2);
		expect(
			reordered.memoryDefaultsByModuleId.consumer![reordered.memoryPlan.modules.consumer.memory.kept.id]!.value
		).toBe(7);
		expect(first.memoryPlan.modules.consumer!.memory.buffer!.numberOfElements).toBe(4);

		project.constants.pop();
		const removed = await compileProject(project, { parseBlock: parser.parseBlock });
		expect(removed.memoryPlan.modules.consumer!.memory.buffer!.numberOfElements).toBe(4);
		expect(removed.memoryDefaultsByModuleId.consumer![removed.memoryPlan.modules.consumer.memory.kept.id]!.value).toBe(
			9
		);
	});

	test('selects module replacements after reordering and removing definitions with a cached consumer', async () => {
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
		const parser = createTestBlockParser();
		const first = await compileProject(project, { parseBlock: parser.parseBlock });
		const cachedConsumer = parser.getAST(project.execution[1].code);
		expect(first.memoryPlan.modules.voice!.memory.buffer!.numberOfElements).toBe(4);
		expect(first.memoryDefaultsByModuleId.voice![first.memoryPlan.modules.voice.memory.value.id]!.value).toBe(22);

		project.execution.reverse();
		const reordered = await compileProject(project, { parseBlock: parser.parseBlock });
		expect(parser.stats.hits).toBe(3);
		expect(parser.getAST(project.execution[1].code)).toBe(cachedConsumer);
		expect(reordered.compiledModules.voice!.ast.projectBlockId).toBe(project.execution[2]!.id);
		expect(reordered.memoryPlan.modules.voice!.memory.buffer!.numberOfElements).toBe(2);
		expect(reordered.memoryPlan.modules.consumer!.memory.buffer!.numberOfElements).toBe(2);
		expect(reordered.memoryDefaultsByModuleId.voice![reordered.memoryPlan.modules.voice.memory.value.id]!.value).toBe(
			11
		);
		expect(
			reordered.memoryDefaultsByModuleId.consumer![reordered.memoryPlan.modules.consumer.memory.input.id]!.value
		).toBe(reordered.memoryPlan.modules.voice!.memory.value!.byteAddress);
		expect(first.memoryDefaultsByModuleId.voice![first.memoryPlan.modules.voice.memory.value.id]!.value).toBe(22);

		project.execution.pop();
		const removed = await compileProject(project, { parseBlock: parser.parseBlock });
		expect(removed.compiledModules.voice!.ast.projectBlockId).toBe(project.execution[0]!.id);
		expect(removed.memoryPlan.modules.consumer!.memory.buffer!.numberOfElements).toBe(4);
		expect(removed.memoryDefaultsByModuleId.voice![removed.memoryPlan.modules.voice.memory.value.id]!.value).toBe(22);
	});
});
