import { createFunctionType, type WasmTypeValue } from '@8f4e/compiler-wasm-utils';
import type { FunctionTypeSignature } from '@8f4e/language-spec';

/** Compares two WebAssembly type lists by value and order. */
function wasmTypeListsEqual(left: WasmTypeValue[], right: WasmTypeValue[]): boolean {
	return left.length === right.length && left.every((type, index) => type === right[index]);
}

/** Intern signatures in type-section order; the position is the emitted type index. */
export function createFunctionTypeRegistry() {
	const signatures: FunctionTypeSignature[] = [];
	return {
		getOrRegister(signature: FunctionTypeSignature): number {
			const existing = signatures.findIndex(
				type => wasmTypeListsEqual(type.params, signature.params) && wasmTypeListsEqual(type.results, signature.results)
			);
			if (existing !== -1) return existing;
			const index = signatures.length;
			signatures.push({ params: [...signature.params], results: [...signature.results] });
			return index;
		},
		encodeTypes: () => signatures.map(({ params, results }) => createFunctionType(params, results)),
	};
}
