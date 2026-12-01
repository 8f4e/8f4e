import { compileProject, parseProjectSource } from '@8f4e/compiler';
import { serializeProjectLevel } from '@8f4e/editor-state';
import type { State } from '@8f4e/editor-state-types';

export interface CompiledTestProject {
	project: ReturnType<typeof parseProjectSource>;
	compiled: Awaited<ReturnType<typeof compileProject>>;
}

/** Compiles project source with stack analysis without instantiating the emitted Wasm. */
export async function compileTestProject(source: readonly string[] | string): Promise<CompiledTestProject> {
	const lines = typeof source === 'string' ? source.split('\n') : source;
	const text = lines[0]?.trim() === '8f4e/v1' ? lines : ['8f4e/v1', 'entry main', ...lines, 'entryEnd'];
	const project = parseProjectSource(text.join('\n'));
	const compiled = await compileProject(project, { includeStackAnalysis: true });
	return { project, compiled };
}

/** Captures the loaded project and its compiler revision together before any asynchronous compilation. */
export async function compileCurrentProject(
	state: Pick<State, 'compilerInputRevision' | 'project'>,
	options?: Parameters<typeof compileProject>[1]
): Promise<{ compiled: CompiledTestProject['compiled']; inputRevision: number }> {
	const inputRevision = state.compilerInputRevision;
	const project = serializeProjectLevel(state.project.rootLevel);
	const compiled = await compileProject(project, options);
	return { compiled, inputRevision };
}
