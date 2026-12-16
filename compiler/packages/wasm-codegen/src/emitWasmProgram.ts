import {
	createCodeSection,
	createDataCountSection,
	createDataSection,
	createExportSection,
	createFunction,
	createFunctionExport,
	createFunctionImport,
	createFunctionSection,
	createImportSection,
	createLocalDeclaration,
	createMemoryImport,
	createPassiveDataSegment,
	createTypeSection,
	createWasmVersion,
	type LocalDeclaration,
	WASM_HEADER,
	type WasmTypeValue,
} from '@8f4e/compiler-wasm-utils';
import type { WasmIR } from '@8f4e/language-spec';
import { emitWasmInstructions } from './emitWasmInstructions';
import { createFunctionTypeRegistry } from './functionTypeRegistry';

/** Declares each run of consecutive same-type locals once. */
function createLocalDeclarations(locals: readonly WasmTypeValue[]): LocalDeclaration[] {
	const declarations: LocalDeclaration[] = [];
	for (let start = 0; start < locals.length; ) {
		let end = start + 1;
		while (locals[end] === locals[start]) end++;
		declarations.push(createLocalDeclaration(locals[start], end - start));
		start = end;
	}
	return declarations;
}

/** Assigns indices and serializes an already lowered Wasm module. */
export function emitWasmProgram(program: WasmIR): Uint8Array {
	const types = createFunctionTypeRegistry();
	const functions = [...program.functions];
	const imports = functions.filter(([, func]) => func.import !== undefined);
	const definitions = functions.filter(([, func]) => func.body !== undefined);
	const functionIndices = new Map([...imports, ...definitions].map(([id], index) => [id, index]));
	const typeIndices = new Map(functions.map(([id, func]) => [id, types.getOrRegister(func.signature)]));
	const dataIndices = new Map([...program.dataSegments.keys()].map((id, index) => [id, index]));
	const bodies = definitions.map(([, func]) =>
		createFunction(
			createLocalDeclarations(func.body!.locals.slice(func.signature.params.length)),
			emitWasmInstructions(func.body!.instructions, functionIndices, dataIndices, types.getOrRegister)
		)
	);
	const memory = program.memory;
	const dataSegments = [...program.dataSegments.values()].map(createPassiveDataSegment);
	return Uint8Array.from([
		...WASM_HEADER,
		...createWasmVersion(1),
		...createTypeSection(types.encodeTypes()),
		...createImportSection([
			...imports.map(([id, func]) =>
				createFunctionImport(func.import!.moduleName, func.import!.fieldName, typeIndices.get(id)!)
			),
			createMemoryImport(memory.moduleName, memory.fieldName, memory.minPages, memory.maxPages),
		]),
		...createFunctionSection(definitions.map(([id]) => typeIndices.get(id)!)),
		...createExportSection(
			[...program.exports].map(([name, id]) => createFunctionExport(name, functionIndices.get(id)!))
		),
		...(dataSegments.length ? createDataCountSection(dataSegments.length) : []),
		...createCodeSection(bodies),
		...(dataSegments.length ? createDataSection(dataSegments) : []),
	]);
}
