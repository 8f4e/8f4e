import { compileProject, parseProjectSource } from '@8f4e/compiler';
import { describe, expect, it } from 'vitest';
import { loadExample } from './exampleRuntime';
import { type ProgramSourceId, readProgramSource, resolveStdlibInclude } from './programSources';

const sampleProjects = [
	{ file: 'projects/audio/amigaMods/aftertouch', last: 27, secondPack: 16 },
	{ file: 'projects/audio/amigaMods/chiller', last: 17, secondPack: 16 },
	{ file: 'projects/audio/amigaMods/chronodemon', last: 17, secondPack: 16 },
	{ file: 'projects/audio/amigaMods/escapeFromSuicide', last: 30, secondPack: 16, silent: [2] },
	{ file: 'projects/audio/amigaMods/hymn_to_aurora', last: 12, singlePack: true, zeroFallback: true },
	{ file: 'projects/audio/amigaMods/lowerIntentions', last: 17, secondPack: 10, missing: [0, 8], baseFallback: true },
	{ file: 'projects/audio/amigaMods/movinShadows', last: 21, secondPack: 16 },
	{ file: 'projects/audio/amigaMods/pneumatic', last: 31, secondPack: 16, silent: [9], zeroFallback: true },
	{ file: 'benchmarks/hymnToAurora', last: 12, singlePack: true, zeroFallback: true },
] satisfies Array<{
	file: ProgramSourceId;
	last: number;
	secondPack?: number;
	silent?: number[];
	singlePack?: boolean;
	zeroFallback?: boolean;
	missing?: number[];
	baseFallback?: boolean;
}>;

async function instantiate(source: string) {
	const result = await compileProject(parseProjectSource(source), {
		resolveInclude: resolveStdlibInclude,
	});
	const { minPages, maxPages } = result.memoryImportLimits;
	const memory = new WebAssembly.Memory({ initial: minPages, maximum: maxPages, shared: true });
	const { instance } = await WebAssembly.instantiate(new Uint8Array(result.codeBuffer), { host: { memory } });
	(instance.exports.initDefaults as CallableFunction)();
	return { result, lookup: instance.exports.lookup as (...args: number[]) => number };
}

describe('example address dependencies', () => {
	it.each(sampleProjects)('preserves sample selection and fallbacks in $file', async project => {
		const source = await readProgramSource(`${project.file}.8f4e`);
		const { result, lookup } = await instantiate(`${source}
function lookup
#export
#impure
param int sampleNumber
call sampleNumberToAddr sampleNumber
functionEnd int`);
		for (const sample of [-2147483648, -2, -1, ...Array.from({ length: 34 }, (_, i) => i), 1024, 2147483647]) {
			const fallback = sample < 0 || sample > project.last || project.missing?.includes(sample);
			const silent = project.silent?.includes(sample);
			let expected: number;
			if (fallback && project.zeroFallback) expected = 0;
			else if (fallback && project.baseFallback) expected = result.memoryPlan.modules.samplePack1.byteAddress;
			else {
				const selected = fallback || silent ? 0 : sample;
				const pack = project.singlePack ? 'samplePack' : `samplePack${selected >= project.secondPack! ? 2 : 1}`;
				expected = result.memoryPlan.modules[pack].memory[`sample${selected}`].byteAddress;
			}
			expect(lookup(sample), `sample ${sample}`).toBe(expected);
		}
	});

	it('advances through the Amiga pattern-order table and wraps to the first pattern', async () => {
		const { instance, modules, view } = await loadExample('audio/amigaMods/aftertouch.8f4e');
		const table = modules.patternOrder.memory.patterns;
		const { patternPointer, previousTrigger, rowCounter, out } = modules.modRowCounter.memory;
		const stepSample = instance.exports.sample as () => void;
		const lastPattern = table.byteAddress + table.allocatedByteLength - table.elementWordSize;

		expect(view.getInt32(patternPointer.byteAddress, true)).toBe(table.byteAddress);
		view.setInt32(patternPointer.byteAddress, lastPattern - table.elementWordSize, true);
		view.setInt32(previousTrigger.byteAddress, 1, true);
		view.setInt32(rowCounter.byteAddress, 64, true);
		stepSample();
		expect(view.getInt32(patternPointer.byteAddress, true)).toBe(lastPattern);

		view.setInt32(rowCounter.byteAddress, 64, true);
		stepSample();
		expect(view.getInt32(patternPointer.byteAddress, true)).toBe(table.byteAddress);
		expect(view.getInt32(out.byteAddress, true)).toBe(64 * view.getInt32(table.byteAddress, true));
	});
});
