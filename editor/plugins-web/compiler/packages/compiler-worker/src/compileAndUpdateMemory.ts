import { compileProject } from '@8f4e/compiler';
import type {
	CompileOptions,
	MemoryDefaultValue,
	ProjectIncludeResolver,
	ProjectObjectModel,
} from '@8f4e/language-spec';
import { IGNORED_ASSERTION_IMPORTS } from '@8f4e/language-spec';
import { createASTCache } from './astCache';
import getMemoryValueChanges, { type ProgramMemoryDefaults } from './getMemoryValueChanges';
import getOrCreateMemory from './getOrCreateMemory';
import type { CompileAndUpdateMemoryResult } from './messages';

let previousCompileState: ProgramMemoryDefaults | undefined;
const astCache = createASTCache();

type MemoryBufferView = Int8Array | Int16Array | Int32Array | Float32Array | Float64Array;

function patchElements(view: MemoryBufferView, firstElementIndex: number, value: MemoryDefaultValue): void {
	if (typeof value === 'object') {
		Object.entries(value).forEach(([index, item]) => {
			view[firstElementIndex + parseInt(index, 10)] = item;
		});
		return;
	}

	view[firstElementIndex] = value;
}

export default async function compileAndUpdateMemory(
	project: ProjectObjectModel,
	compilerOptions: CompileOptions,
	resolveInclude: ProjectIncludeResolver = () => undefined
): Promise<CompileAndUpdateMemoryResult> {
	const syntax = astCache.beginCompilation();
	const {
		assertionSites,
		codeBuffer,
		compiledModules,
		requiredMemoryBytes,
		memoryImportLimits,
		compiledFunctions,
		memoryPlan,
		memoryDefaultsByModuleId,
		projectMemoryExposuresByGroupPath,
		projectEntryExposuresByGroupPath,
	} = await compileProject(project, {
		...compilerOptions,
		parseBlock: syntax.parseBlock,
		resolveInclude,
	});
	const currentCompileState = {
		memoryPlan,
		memoryDefaultsByModuleId,
	};
	const { memoryRef, recreated, memoryGeneration, commit } = getOrCreateMemory(
		memoryImportLimits,
		memoryPlan,
		previousCompileState?.memoryPlan
	);

	const { instance } = await WebAssembly.instantiate(new Uint8Array(codeBuffer), {
		host: { memory: memoryRef, ...IGNORED_ASSERTION_IMPORTS },
	});
	const initDefaults = instance.exports.initDefaults as CallableFunction;

	if (recreated) {
		initDefaults();
	} else {
		// Narrow integer arrays are packed by element width, so a declaration must be patched through a view
		// matching its element size instead of always assuming 4-byte allocation units.
		const memoryBufferInt8 = new Int8Array(memoryRef.buffer);
		const memoryBufferInt16 = new Int16Array(memoryRef.buffer);
		const memoryBufferInt = new Int32Array(memoryRef.buffer);
		const memoryBufferFloat = new Float32Array(memoryRef.buffer);
		const memoryBufferFloat64 = new Float64Array(memoryRef.buffer);
		const memoryValueChanges = getMemoryValueChanges(currentCompileState, previousCompileState!);

		for (const { declaration, value } of memoryValueChanges) {
			const { byteAddress, elementWordSize, isInteger } = declaration;
			const firstElementIndex = byteAddress / elementWordSize;

			if (isInteger && elementWordSize === 1) {
				patchElements(memoryBufferInt8, firstElementIndex, value);
			} else if (isInteger && elementWordSize === 2) {
				patchElements(memoryBufferInt16, firstElementIndex, value);
			} else if (isInteger) {
				patchElements(memoryBufferInt, firstElementIndex, value);
			} else if (elementWordSize === 8) {
				patchElements(memoryBufferFloat64, firstElementIndex, value);
			} else {
				patchElements(memoryBufferFloat, firstElementIndex, value);
			}
		}
	}

	previousCompileState = currentCompileState;
	commit();
	syntax.commit();

	return {
		assertionSites,
		codeBuffer,
		compiledModules,
		compiledFunctions,
		memoryPlan,
		memoryDefaultsByModuleId,
		projectMemoryExposuresByGroupPath,
		projectEntryExposuresByGroupPath,
		requiredMemoryBytes,
		allocatedMemoryBytes: memoryRef.buffer.byteLength,
		astCacheStats: astCache.getStats(),
		memoryRef,
		memoryGeneration,
	};
}
