import type { ProjectGroupObjectModel, ProjectObjectModel } from '@8f4e/language-spec';
import { ErrorCode, getProjectGroups, getProjectModules } from '@8f4e/language-spec';
import { promises as fs } from 'fs';
import { describe, expect, it } from 'vitest';
import { compileProject, parseProjectSource } from '../src';
import { createTestBlockParser } from './testBlockParser';
import { createMemory } from './testUtils';

async function readProject(relativePath: string) {
	return parseProjectSource(await fs.readFile(new URL(relativePath, import.meta.url), 'utf8'));
}

function replaceGroup(project: ProjectObjectModel, group: ProjectGroupObjectModel): ProjectObjectModel {
	return { ...project, execution: project.execution.map(block => (block.id === group.id ? group : block)) };
}

describe('group compiler metadata and reused syntax', () => {
	it('rejects duplicate sibling names across entries but permits matching names under different parents', async () => {
		const project = parseProjectSource(`8f4e/v1
entry main
group left
entry first
group voice
groupEnd
entryEnd
entry second
group spare
groupEnd
entryEnd
groupEnd
group right
entry main
group voice
groupEnd
entryEnd
groupEnd
entryEnd`);
		await expect(compileProject(project)).resolves.toMatchObject({ compiledModules: {} });
		const [left] = getProjectGroups(project);
		const [, duplicate] = getProjectGroups(left);
		const renamed = { ...duplicate, name: 'voice', code: ['', 'group voice', 'groupEnd'] };
		const invalid = replaceGroup(project, { ...left, execution: replaceGroup(left, renamed).execution });
		await expect(compileProject(invalid)).rejects.toMatchObject({
			diagnostic: {
				domain: 'syntax',
				message: 'Duplicate sibling group "voice"',
				instruction: 'group',
				location: { kind: 'block', projectBlockId: duplicate.id, projectGroupPath: 'left', lineNumber: 1 },
			},
		});
	});

	it('preserves mixed declaration order per entry when reusing module ASTs', async () => {
		const project = parseProjectSource(`8f4e/v1
entry main
module rootA
moduleEnd
group synth
entry main
module voiceA
moduleEnd
module voiceB
moduleEnd
entryEnd
groupEnd
module rootB
moduleEnd
entryEnd
entry alternate
group other
entry main
module voiceA
moduleEnd
entryEnd
groupEnd
module alternateRoot
moduleEnd
entryEnd`);
		const parser = createTestBlockParser(project);
		const first = await compileProject(project, { parseBlock: parser.parseBlock });
		const order = (result: typeof first) =>
			Object.values(result.compiledModules)
				.sort((a, b) => a.index - b.index)
				.map(module => [module.id, module.executionEntryName]);
		expect(order(first)).toEqual([
			['rootA', 'main'],
			['synth/voiceA', 'synth/main'],
			['synth/voiceB', 'synth/main'],
			['rootB', 'main'],
			['other/voiceA', 'other/main'],
			['alternateRoot', 'alternate'],
		]);
		const [rootA, synth, rootB, ...alternate] = project.execution;
		const second = await compileProject(
			{ ...project, execution: [rootA!, rootB!, synth!, ...alternate] },
			{ parseBlock: parser.parseBlock }
		);
		expect(order(second)).toEqual([
			['rootA', 'main'],
			['rootB', 'main'],
			['synth/voiceA', 'synth/main'],
			['synth/voiceB', 'synth/main'],
			['other/voiceA', 'other/main'],
			['alternateRoot', 'alternate'],
		]);
	});
	it('re-resolves scalar initializers and restores declaration defaults when removed', async () => {
		const project = await readProject('./groups/scalar-initializers.test.8f4e');
		const group = getProjectGroups(project)[0]!;
		const parser = createTestBlockParser(project);
		const first = await compileProject(project, { parseBlock: parser.parseBlock });
		const initializerRow = group.code.findIndex(line => line.startsWith('init &foo '));
		const edited = replaceGroup(project, { ...group, code: group.code.with(initializerRow, 'init &foo 22') });
		const second = await compileProject(edited, { parseBlock: parser.parseBlock });
		expect(
			first.memoryDefaultsByModuleId['values/processor']![first.memoryPlan.modules['values/processor'].memory.foo.id]!
				.value
		).toBe(11);
		expect(
			second.memoryDefaultsByModuleId['values/processor']![second.memoryPlan.modules['values/processor'].memory.foo.id]!
				.value
		).toBe(22);
		expect(getProjectModules(group)[0]!.code).toContain('int foo 3');

		const removed = replaceGroup(project, { ...group, code: group.code.toSpliced(initializerRow, 1) });
		const restored = await compileProject(removed, { parseBlock: parser.parseBlock });
		expect(
			restored.memoryDefaultsByModuleId['values/processor']![
				restored.memoryPlan.modules['values/processor'].memory.foo.id
			]!.value
		).toBe(3);
	});

	it('re-resolves group initializers without changing reused declaration syntax', async () => {
		const project = await readProject('./groups/pointer-initializers.test.8f4e');
		const group = getProjectGroups(project)[0]!;
		const parser = createTestBlockParser(project);
		const first = await compileProject(project, { parseBlock: parser.parseBlock });
		const initializerRow = group.code.findIndex(line => line.startsWith('init '));
		const edited = replaceGroup(project, {
			...group,
			code: group.code.with(initializerRow, 'init &input &source:alternate'),
		});
		const second = await compileProject(edited, { parseBlock: parser.parseBlock });
		expect(
			second.memoryDefaultsByModuleId['synth/processor']![second.memoryPlan.modules['synth/processor'].memory.input.id]!
				.value
		).toBe(second.memoryPlan.modules.source!.memory.alternate!.byteAddress);
		expect(
			first.pointerMetadataByModuleId['synth/processor']![first.memoryPlan.modules['synth/processor'].memory.input.id]!
				.pointeeElementCount
		).toBe(3);
		expect(
			second.pointerMetadataByModuleId['synth/processor']![
				second.memoryPlan.modules['synth/processor'].memory.input.id
			]!.pointeeElementCount
		).toBe(2);
		expect(getProjectModules(group).find(module => module.code[0] === 'module processor')!.code).toContain(
			'int* input &fallback'
		);

		const removed = replaceGroup(project, { ...group, code: group.code.toSpliced(initializerRow, 1) });
		const restored = await compileProject(removed, { parseBlock: parser.parseBlock });
		expect(
			restored.memoryDefaultsByModuleId['synth/processor']![
				restored.memoryPlan.modules['synth/processor'].memory.input.id
			]!.value
		).toBe(restored.memoryPlan.modules['synth/processor']!.memory.fallback!.byteAddress);
		expect(
			restored.pointerMetadataByModuleId['synth/processor']![
				restored.memoryPlan.modules['synth/processor'].memory.input.id
			]!.pointeeElementCount
		).toBe(2);
	});

	it('re-resolves passed namespaces when child ASTs are reused', async () => {
		const project = await readProject('./groups/constant-namespace-passes.test.8f4e');
		const parser = createTestBlockParser(project);
		const first = await compileProject(project, { parseBlock: parser.parseBlock });
		const code = ['constants env', 'const SAMPLE_RATE 96000', 'const BLOCK_SIZE SAMPLE_RATE/1000', 'constantsEnd'];

		const constants = project.constants.with(0, { ...project.constants[0], code });
		const second = await compileProject({ ...project, constants }, { parseBlock: parser.parseBlock });

		expect(
			first.memoryDefaultsByModuleId['audio/voice']![first.memoryPlan.modules['audio/voice'].memory.rate.id]!.value
		).toBe(48_000);
		expect(
			second.memoryDefaultsByModuleId['audio/voice']![second.memoryPlan.modules['audio/voice'].memory.rate.id]!.value
		).toBe(96_000);
		expect(
			second.memoryDefaultsByModuleId['audio/nested/nestedVoice']![
				second.memoryPlan.modules['audio/nested/nestedVoice'].memory.blockSize.id
			]!.value
		).toBe(96);
	});

	it.each([
		'function outerHelper\npush 2\nfunctionEnd int',
		'pass anotherHelper outerHelper',
		'entry outerHelper\nentryEnd',
	])('reports a collision on the alias of a passed function: %s', async collision => {
		const project = parseProjectSource(`8f4e/v1
function helper
push 1
functionEnd int
function anotherHelper
push 2
functionEnd int
entry main
group child
pass helper outerHelper
${collision}
entry main
entryEnd
groupEnd
entryEnd`);
		await expect(compileProject(project)).rejects.toMatchObject({
			diagnostic: expect.objectContaining({
				code: ErrorCode.DUPLICATE_IDENTIFIER,
				message: expect.stringContaining('outerHelper'),
			}),
		});
	});

	it('indexes recursively owned group blocks by their canonical paths', async () => {
		const project = await readProject('./groups/recursive-ordering.test.8f4e');
		expect(getProjectGroups(project)).toHaveLength(2);
		const group = getProjectGroups(project)[0]!;
		expect(group).toMatchObject({ name: 'synth', entry: 'test' });

		const result = await compileProject(project);
		const compiledModules = Object.values(result.compiledModules).sort((left, right) => left.index - right.index);
		expect(compiledModules.map(module => module.id)).toEqual([
			'rootA',
			'synth/voiceA',
			'synth/oscillator/tick',
			'synth/voiceB',
			'rootB',
			'tail/last',
			'rootC',
		]);
		expect(result.compiledModules['synth/voiceA']).toMatchObject({
			ast: { projectBlockId: getProjectModules(group)[0]!.id },
			executionEntryName: 'synth/main',
		});
		expect(result.memoryPlan.modules['synth/voiceA']).toBeDefined();
		expect(result.memoryDefaultsByModuleId['synth/voiceA']).toBeDefined();
		expect(result.pointerMetadataByModuleId['synth/voiceA']).toBeDefined();
	});

	it('resolves exposure metadata to the backing declaration without allocating alias memory', async () => {
		const project = await readProject('./groups/memory-exposures.test.8f4e');
		const result = await compileProject(project);
		const exposure = result.projectMemoryExposuresByGroupPath['processing/audio'][0]!;
		const targetMemory = result.memoryPlan.modules['processing/audio/source']!.memory.value!;

		expect(exposure).toMatchObject({
			name: 'exposedValue',
			groupPath: 'processing/audio',
			targetModuleId: 'processing/audio/source',
			targetMemoryName: 'value',
		});
		expect(exposure.targetMemory).toBe(targetMemory);
		expect(result.memoryPlan.modules['processing/audio']).toBeUndefined();
	});

	it('forwards nested group inputs and outputs to the same backing memory', async () => {
		const result = await compileProject(
			parseProjectSource(`8f4e/v1
entry main
module source
int value 41
moduleEnd
group outer
expose input &middle:input
expose out &middle:out
init &input &source:value
entry main
group middle
expose input &inner:input
expose out &inner:out
entry main
group inner
expose input &processor:input
expose out &processor:rendered
entry main
module processor
int* input
int rendered
push *input
push &rendered
store
moduleEnd
entryEnd
groupEnd
entryEnd
groupEnd
entryEnd
groupEnd
module observed
int& input &outer:out
int value
push *input
push &value
store
moduleEnd
entryEnd`)
		);
		const backing = result.memoryPlan.modules['outer/middle/inner/processor'].memory;
		for (const [groupPath, sourceModule, sourceOut] of [
			['outer', 'middle', 'out'],
			['outer/middle', 'inner', 'out'],
			['outer/middle/inner', 'processor', 'rendered'],
		]) {
			const exposures = result.projectMemoryExposuresByGroupPath[groupPath];
			expect(exposures.find(exposure => exposure.name === 'input')).toMatchObject({
				targetModuleName: sourceModule,
				targetMemoryName: 'input',
				targetModuleId: 'outer/middle/inner/processor',
			});
			expect(exposures.find(exposure => exposure.name === 'out')).toMatchObject({
				targetModuleName: sourceModule,
				targetMemoryName: sourceOut,
				targetModuleId: 'outer/middle/inner/processor',
			});
			expect(exposures.find(exposure => exposure.name === 'input')?.targetMemory).toBe(backing.input);
			expect(exposures.find(exposure => exposure.name === 'out')?.targetMemory).toBe(backing.rendered);
			expect(result.memoryPlan.modules[groupPath]).toBeUndefined();
		}
		const memory = createMemory(result.memoryImportLimits);
		const { instance } = await WebAssembly.instantiate(new Uint8Array(result.codeBuffer), { host: { memory } });
		(instance.exports.initDefaults as () => void)();
		(instance.exports.main as () => void)();
		const view = new DataView(memory.buffer);
		expect(view.getInt32(result.memoryPlan.modules.observed.memory.value.byteAddress, true)).toBe(41);
		expect(view.getInt32(backing.input.byteAddress, true)).toBe(
			result.memoryPlan.modules.source.memory.value.byteAddress
		);
	});

	const competingModule = `module inner
int out 41
moduleEnd`;
	const competingGroup = `group inner
expose out &signal:raw
entry main
module signal
int raw 17
moduleEnd
entryEnd
groupEnd`;
	const competingExposure = (...children: string[]) =>
		parseProjectSource(`8f4e/v1
entry main
group outer
expose out &inner:out
entry main
${children.join('\n')}
entryEnd
groupEnd
module observed
int& input &outer:out
int value
push *input
push &value
store
moduleEnd
entryEnd`);

	it.each([
		{ last: 'module', children: [competingGroup, competingModule], backing: 'outer/inner', key: 'out', value: 41 },
		{
			last: 'group',
			children: [competingModule, competingGroup],
			backing: 'outer/inner/signal',
			key: 'raw',
			value: 17,
		},
	])(
		'targets the last declaration for an exposure when the $last is last',
		async ({ children, backing, key, value }) => {
			const result = await compileProject(competingExposure(...children));
			const [exposure] = result.projectMemoryExposuresByGroupPath.outer;
			expect(exposure.targetModuleId).toBe(backing);
			expect(exposure.targetMemory).toBe(result.memoryPlan.modules[backing].memory[key]);

			const memory = createMemory(result.memoryImportLimits);
			const { instance } = await WebAssembly.instantiate(new Uint8Array(result.codeBuffer), { host: { memory } });
			(instance.exports.initDefaults as () => void)();
			(instance.exports.main as () => void)();
			const view = new DataView(memory.buffer);
			expect(view.getInt32(result.memoryPlan.modules.observed.memory.value.byteAddress, true)).toBe(value);
		}
	);

	it('reports a missing exposure on the last-declared group even when an earlier module has that item', async () => {
		const project = competingExposure(competingModule, competingGroup.replace('expose out ', 'expose other '));
		await expect(compileProject(project)).rejects.toMatchObject({
			diagnostic: expect.objectContaining({
				code: ErrorCode.INVALID_PROJECT_MEMORY_EXPOSURE_TARGET,
				message: expect.stringContaining('outer/inner:out'),
				location: {
					kind: 'block',
					projectBlockId: getProjectGroups(project)[0].id,
					projectGroupPath: '',
					lineNumber: 1,
				},
			}),
		});
	});

	it.each([
		{ fixture: 'missing-exposure-module', targetModuleId: 'audio/missing', targetMemoryId: 'value' },
		{ fixture: 'missing-exposure-memory', targetModuleId: 'audio/source', targetMemoryId: 'missing' },
	])('reports invalid unused group exposure targets at their declaration: $fixture', async testCase => {
		const project = await readProject(`./errors/groups/${testCase.fixture}.error.8f4e`);
		const compilation = compileProject(project);

		await expect(compilation).rejects.toMatchObject({
			diagnostic: expect.objectContaining({
				code: ErrorCode.INVALID_PROJECT_MEMORY_EXPOSURE_TARGET,
				message: expect.stringContaining(`${testCase.targetModuleId}:${testCase.targetMemoryId}`),
				location: {
					kind: 'block',
					projectBlockId: getProjectGroups(project)[0].id,
					projectGroupPath: '',
					lineNumber: 1,
				},
			}),
		});
	});
});
