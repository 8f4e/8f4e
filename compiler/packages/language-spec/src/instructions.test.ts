import { describe, expect, it } from 'vitest';
import { type InstructionSpec, instructionSpecs } from './instructionSpecs';
import {
	compilerBlockInstructionPairs,
	compilerSourceBlockInstructionPairs,
	hasBinaryMatchingOperands,
	importedFunctionDeclarationInstructionNames,
	isImportedFunctionDeclarationInstructionName,
	isSubProgramInstructionName,
	knownInstructionNameSet,
	stackBlockInstructionPairs,
} from './instructions';

const functionInstructionClassificationSamples = [
	'push',
	'local',
	'call',
	'param',
	'functionEnd',
	'const',
	'use',
	'#import',
	'#impure',
	'#loopCap',
	'#export',
] as const;

describe('instruction block classification', () => {
	it('snapshots derived block tables', () => {
		const binaryMatchingInstructionNames = Object.entries(instructionSpecs)
			.filter(([, spec]) => hasBinaryMatchingOperands(spec))
			.map(([instruction]) => instruction);

		expect({
			binaryMatchingInstructionNames,
			compilerBlockInstructionPairs,
			compilerSourceBlockInstructionPairs,
			stackBlockInstructionPairs,
		}).toMatchSnapshot();
	});
});

describe('function instruction classification', () => {
	it('snapshots function classification tables', () => {
		expect({
			importedFunctionDeclarationInstructionNames,
			samples: Object.fromEntries(
				functionInstructionClassificationSamples.map(instruction => [
					instruction,
					{
						isImportedFunctionDeclaration: isImportedFunctionDeclarationInstructionName(instruction),
					},
				])
			),
		}).toMatchSnapshot();
	});
});

describe('instruction prologue placement', () => {
	it('declares which instructions keep a source block prologue open', () => {
		const prologues = Object.entries(instructionSpecs).flatMap(([instruction, spec]: [string, InstructionSpec]) =>
			spec.placement?.prologue ? [[instruction, spec.placement.prologue]] : []
		);

		expect(Object.fromEntries(prologues)).toEqual({
			'#loopCap': { phase: 'directives', required: true },
			'#export': { phase: 'directives', required: true },
			'#import': { phase: 'directives', required: true },
			'#skipExecution': { phase: 'directives', required: true },
			'#impure': { phase: 'directives', required: true },
			param: { phase: 'parameters', required: true },
			const: { phase: 'parameters' },
			use: { phase: 'parameters' },
		});
	});
});

describe('instruction name classification', () => {
	it('includes project instructions in the complete set but excludes them from subprograms', () => {
		expect(knownInstructionNameSet.has('group')).toBe(true);
		expect(knownInstructionNameSet.has('groupEnd')).toBe(true);
		expect(knownInstructionNameSet.has('expose')).toBe(true);
		expect(knownInstructionNameSet.has('init')).toBe(true);
		expect(knownInstructionNameSet.has('bind')).toBe(false);
		expect(knownInstructionNameSet.has('pass')).toBe(true);
		for (const instruction of ['template', 'templateEnd']) {
			expect(knownInstructionNameSet.has(instruction)).toBe(true);
			expect(isSubProgramInstructionName(instruction)).toBe(false);
		}
		expect(isSubProgramInstructionName('group')).toBe(false);
		expect(isSubProgramInstructionName('expose')).toBe(false);
		expect(isSubProgramInstructionName('init')).toBe(false);
		expect(isSubProgramInstructionName('pass')).toBe(false);
		expect(isSubProgramInstructionName('push')).toBe(true);
	});
});
