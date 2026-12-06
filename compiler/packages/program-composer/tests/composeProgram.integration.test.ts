import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { getProjectGroups, getProjectModules } from '@8f4e/language-spec';
import { parseProjectSource } from '@8f4e/project-preparser';
import { parseSourceBlock, type SourceBlockParser } from '@8f4e/tokenizer';
import { describe, expect, it, vi } from 'vitest';
import { composeProgram } from '../src';

const currentDirectory = path.dirname(fileURLToPath(import.meta.url));
const fixtureDirectory = path.join(currentDirectory, 'fixtures');
const snapshotDirectory = path.join(currentDirectory, '__snapshots__');

function readFixtureNames(): string[] {
	return readdirSync(fixtureDirectory, { withFileTypes: true })
		.filter(entry => entry.isFile() && entry.name.endsWith('.8f4e'))
		.map(entry => entry.name)
		.sort();
}

function createCompositionSnapshot(fixtureName: string) {
	const source = readFileSync(path.join(fixtureDirectory, fixtureName), 'utf8');
	const project = parseProjectSource(source);
	const program = composeProgram(project);

	return {
		entries: program.entries,
		...(program.projectConstantNamespaceScopes.length > 0
			? { projectConstantNamespaceScopes: program.projectConstantNamespaceScopes }
			: {}),
		memoryExposures: program.memoryExposures,
		...(program.memoryAliases.size > 0
			? {
					memoryAliases: Object.fromEntries(
						[...program.memoryAliases].map(([groupPath, aliases]) => [groupPath, Object.fromEntries(aliases)])
					),
				}
			: {}),
		ast: program.ast,
	};
}

describe('composeProgram fixtures', () => {
	const fixtureNames = readFixtureNames();

	it('has project fixtures', () => {
		expect(fixtureNames.length).toBeGreaterThan(0);
	});

	it('binds exposure declarations to their owning block while preserving stored rows', () => {
		const project = parseProjectSource(`8f4e/v1
entry main
group outer
entry main
group inner
; keep this row
expose value &source:value
groupEnd
entryEnd
groupEnd
entryEnd`);
		const [inner] = getProjectGroups(getProjectGroups(project)[0]);
		expect(composeProgram(project).memoryExposures).toEqual([
			{
				name: 'value',
				targetModuleName: 'source',
				targetMemoryName: 'value',
				lineNumber: 2,
				groupPath: 'outer/inner',
				targetModuleId: 'outer/inner/source',
				targetMemoryId: 'value',
				diagnosticSource: { kind: 'block', projectBlockId: inner.id, projectGroupPath: 'outer' },
				instruction: 'expose',
			},
		]);
	});

	it('binds reused source syntax independently in each owning scope', () => {
		const source = readFileSync(path.join(fixtureDirectory, 'module-namespaces.8f4e'), 'utf8');
		const project = parseProjectSource(source);
		const [root] = getProjectModules(project);
		const [child] = getProjectModules(getProjectGroups(project)[0]);
		const parsed = parseSourceBlock(root.code);
		const parseBlock = vi.fn<SourceBlockParser>(() => parsed);
		const program = composeProgram(project, parseBlock);
		expect(parseBlock).toHaveBeenCalledTimes(2);
		expect(program.ast.modules.map(ast => ({ id: ast.id, owner: ast.moduleLine.diagnosticSource }))).toEqual([
			{ id: 'same', owner: { kind: 'block', projectBlockId: root.id, projectGroupPath: '' } },
			{ id: 'child/same', owner: { kind: 'block', projectBlockId: child.id, projectGroupPath: 'child' } },
		]);
		expect(parsed.ok && parsed.value.lines[0].diagnosticSource).toEqual({ kind: 'document' });
	});

	it('recomputes function passes without changing reusable source calls', () => {
		const source = readFileSync(path.join(fixtureDirectory, 'function-passes.8f4e'), 'utf8');
		const project = parseProjectSource(source);
		const parsed = new Map<string, ReturnType<SourceBlockParser>>();
		const parseBlock: SourceBlockParser = code => {
			const key = JSON.stringify(code);
			const result = parsed.get(key) ?? parseSourceBlock(code);
			parsed.set(key, result);
			return result;
		};
		const shared = composeProgram(project, parseBlock);
		const callTarget = (program: ReturnType<typeof composeProgram>) =>
			program.ast.modules.find(ast => ast.id === 'voice/output')!.lines.find(line => line.instruction === 'call')!
				.arguments[0].value;
		expect(callTarget(shared)).toBe('double');
		const voice = project.execution.find(block => block.type === 'group')!;
		const edited = { ...voice, code: voice.code.filter(line => line.trim() !== 'pass double') };
		const execution = project.execution.map(block => (block === voice ? edited : block));
		expect(callTarget(composeProgram({ ...project, execution }, parseBlock))).toBe('voice/double');
		expect(callTarget(shared)).toBe('double');
	});

	it.each(fixtureNames)('matches the composed program snapshot for %s', async fixtureName => {
		await expect(createCompositionSnapshot(fixtureName)).toMatchFileSnapshot(
			path.join(snapshotDirectory, `${fixtureName}.program.snap`)
		);
	});
});
