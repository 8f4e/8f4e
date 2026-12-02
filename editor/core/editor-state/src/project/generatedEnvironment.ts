import type { EditorCodeBlock, State } from '@8f4e/editor-state-types';
import type { ProjectGroupPath } from '@8f4e/language-spec';
import { getProjectBlockType } from '@8f4e/project-preparser';
import getCodeBlockNameFromSource from './blocks/getCodeBlockNameFromSource';

const ENV_BLOCK_NAME = 'env';
const GENERATED_ENV_HEADER = ['; Auto-generated environment constants', '; Changes will be overwritten'] as const;

export function isEnvironmentSource(code: readonly string[]): boolean {
	return getProjectBlockType(code) === 'constants' && getCodeBlockNameFromSource(code) === ENV_BLOCK_NAME;
}

/** Identify the generated block, not ordinary blocks of other types named env. */
export function isGeneratedEnvironmentBlock(block: EditorCodeBlock): boolean {
	return block.readOnly === true && block.blockType === 'constants' && block.name === ENV_BLOCK_NAME;
}

/** Collect nonempty contributions per scope, preserving contributor order within each scope. */
export function groupEnvironmentContributions(contributions: State['envConstantContributions']) {
	const byScope = new Map<ProjectGroupPath, string[][]>();
	for (const contributor of Object.values(contributions)) {
		for (const [path, lines] of Object.entries(contributor)) {
			if (lines.length === 0) continue;
			const scoped = byScope.get(path) ?? [];
			scoped.push(lines);
			byScope.set(path, scoped);
		}
	}
	return byScope;
}

/** Build the auto-managed constants block at the origin from one scope's contributions. */
export function generateEnvironmentSource(contributions: string[][]): string[] {
	const lines = [`constants ${ENV_BLOCK_NAME}`, '; @pos 0 0', ...GENERATED_ENV_HEADER, ''];
	for (const [index, contribution] of contributions.entries()) {
		if (index > 0) lines.push('');
		lines.push(...contribution);
	}
	lines.push('', 'constantsEnd');
	return lines;
}
