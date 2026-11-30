import { compileProject, parseProjectSource } from '@8f4e/compiler';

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
