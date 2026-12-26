import { createFunctionId } from '@8f4e/language-spec';
import { describe, expect, it } from 'vitest';
import { compileProject, parseProjectSource } from '../src';
import { createTestBlockParser } from './testBlockParser';
import { disassembleWasm } from './wasmTestUtils';

describe('fixed reference artifacts', () => {
	it('reports resolved slots on the owning function overload', async () => {
		const project = parseProjectSource(`8f4e/v1
entry main
group bank
expose output &source:signal
entry main
module source
float signal 1.5
moduleEnd
entryEnd
groupEnd
entryEnd

function read
#impure
param int selector
float& signal &bank:output
push *signal
functionEnd float

function read
param float selector
push selector
functionEnd float`);
		const result = await compileProject(project);
		const functions = result.compiledFunctions!;
		const boundFunction = functions[createFunctionId('read', ['int'])];
		const slot = boundFunction.referenceSlots.signal;

		expect(boundFunction.ast.projectBlockId).toBe(project.functions[0].id);
		expect(slot).toMatchObject({
			id: 'signal',
			type: 'float&',
			lineNumber: 3,
			targetModuleId: 'bank/source',
			targetMemory: { id: 0, name: 'signal', lineNumber: 1 },
			targetExposureId: 'bank:output',
		});
		expect(slot.targetMemory).toBe(result.memoryPlan.modules['bank/source'].memory.signal);
		expect(functions[createFunctionId('read', ['float'])].referenceSlots).toEqual({});
	});

	it.each(['&source:output', '&source:0'])(
		'allocates no reference storage and emits one direct typed load for %s',
		async targetAddress => {
			const result = await compileProject(
				parseProjectSource(`8f4e/v1
entry main
module source
float output 1.5
moduleEnd
module sink
float& input ${targetAddress}
push *input
drop
moduleEnd
entryEnd`),
				{ enableFunctionInlining: false }
			);
			const target = result.memoryPlan.modules.source.memory.output;
			expect(result.memoryPlan.modules.sink.memory).toEqual({});
			expect(result.memoryPlan.modules.sink.allocatedByteLength).toBe(0);
			expect(result.memoryDefaultsByModuleId.sink).toEqual({});
			expect(result.compiledModules.sink.referenceSlots.input).toMatchObject({
				type: 'float&',
				targetModuleId: 'source',
				targetMemory: { id: 0, name: 'output' },
			});
			expect(result.compiledModules.sink.referenceSlots.input.targetMemory).toBe(target);
			expect(result.compiledModules.source.referenceSlots).toEqual({});
			const wat = await disassembleWasm(result.codeBuffer);
			expect(wat).toMatch(new RegExp(`i32\\.const ${target.byteAddress}\\s+f32\\.load\\s+drop`));
		}
	);

	it.each([
		['int', 'i32.load'],
		['int16', 'i32.load16_s'],
		['float', 'f32.load'],
	])('emits the slot address and exact load sequence for %s*&', async (type, finalLoad) => {
		const declaration = `${type}*& input &source:output`;
		const source = (reference: string, body = '') =>
			parseProjectSource(`8f4e/v1
entry main
module source
${type}* output -1
moduleEnd
module sink
${reference}
${body}
moduleEnd
entryEnd`);
		const options = { enableFunctionInlining: false, enableMemoryGuards: false };
		const result = await compileProject(
			source(declaration, 'push input\ndrop\npush *input\ndrop\npush **input\ndrop'),
			options
		);
		const target = result.memoryPlan.modules.source.memory.output;
		expect(result.memoryPlan.modules.sink.allocatedByteLength).toBe(0);
		expect(result.memoryDefaultsByModuleId.sink).toEqual({});
		expect(result.compiledModules.sink.referenceSlots.input).toMatchObject({
			type: `${type}*&`,
			lineNumber: 1,
			targetModuleId: 'source',
			targetMemory: { pointerDepth: 1, pointeeBaseType: type },
		});
		expect(result.compiledModules.sink.referenceSlots.input.targetMemory).toBe(target);

		const wat = await disassembleWasm(result.codeBuffer);
		const loadSequences = [
			[`i32.const ${target.byteAddress}`, 'drop'],
			[`i32.const ${target.byteAddress}`, 'i32.load', 'drop'],
			[`i32.const ${target.byteAddress}`, 'i32.load', finalLoad, 'drop'],
		];
		expect(wat.replace(/\s+/g, ' ')).toContain(loadSequences.flat().join(' '));

		const unusedReference = await compileProject(source(declaration), options);
		const noReference = await compileProject(source(''), options);
		expect(unusedReference.codeBuffer).toEqual(noReference.codeBuffer);
	});

	it.each(['float', 'float*'])('rebinds reused %s references without mutating earlier artifacts', async type => {
		const source = (padding: string) =>
			parseProjectSource(`8f4e/v1
entry main
module source
${padding}
${type} output
moduleEnd
module sink
${type}& input &source:output
push input
drop
moduleEnd
entryEnd`);
		const project = source('');
		const parser = createTestBlockParser(project);
		const first = await compileProject(project, { parseBlock: parser.parseBlock });
		const firstSlot = first.compiledModules.sink.referenceSlots.input;
		const originalAddress = firstSlot.targetMemory.byteAddress;
		const second = await compileProject(source('int padding'), { parseBlock: parser.parseBlock });
		expect(second.compiledModules.sink.referenceSlots.input.targetMemory.byteAddress).toBe(originalAddress + 4);
		expect(firstSlot.targetMemory.byteAddress).toBe(originalAddress);
	});

	it('resolves a reused declaration index against the new declaration order', async () => {
		const source = (padding: string) =>
			parseProjectSource(`8f4e/v1
entry main
module source
${padding}
float output 1.5
moduleEnd
module sink
float& input &source:0
push *input
drop
moduleEnd
entryEnd`);
		const project = source('');
		const parser = createTestBlockParser(project);
		const first = await compileProject(project, { parseBlock: parser.parseBlock });
		const firstSlot = first.compiledModules.sink.referenceSlots.input;
		const second = await compileProject(source('float padding 2.5'), {
			parseBlock: parser.parseBlock,
		});
		expect(second.compiledModules.sink.referenceSlots.input.targetMemory).toBe(
			second.memoryPlan.modules.source.memory.padding
		);
		expect(firstSlot.targetMemory).toBe(first.memoryPlan.modules.source.memory.output);
		expect(firstSlot.targetMemory.name).toBe('output');
	});
});
