import type { ProjectObjectModel } from '@8f4e/language-spec';
import { vi } from 'vitest';
import { parseSourceBlock, type SourceBlockParser } from '../src';

function freezeSyntax(value: unknown): void {
	if (value === null || typeof value !== 'object' || Object.isFrozen(value)) return;
	for (const child of Object.values(value)) freezeSyntax(child);
	Object.freeze(value);
}

function authoredSourceBlocks(project: ProjectObjectModel): readonly (readonly string[])[] {
	return [
		...project.constants.map(block => block.code),
		...project.signatures.map(block => block.code),
		...project.functions.map(block => block.code),
		...project.execution.flatMap(block => (block.type === 'group' ? authoredSourceBlocks(block) : [block.code])),
	];
}

/** Supplies the same pre-parsed immutable fixtures for unchanged source; changed blocks use the normal parser. */
export function createTestBlockParser(
	project: ProjectObjectModel,
	additionalBlocks: readonly (readonly string[])[] = []
) {
	const fixtures = new Map<string, Extract<ReturnType<SourceBlockParser>, { ok: true }>>();
	for (const code of [...authoredSourceBlocks(project), ...additionalBlocks]) {
		const result = parseSourceBlock(code);
		if (!result.ok) throw new Error(result.issue.message);
		freezeSyntax(result);
		fixtures.set(JSON.stringify(code), result);
	}
	const parseBlock = vi.fn<SourceBlockParser>(code => fixtures.get(JSON.stringify(code)) ?? parseSourceBlock(code));
	return {
		parseBlock,
		getAST(code: readonly string[]) {
			const fixture = fixtures.get(JSON.stringify(code));
			if (!fixture) throw new Error('Expected pre-parsed source fixture');
			return fixture.value;
		},
	};
}
