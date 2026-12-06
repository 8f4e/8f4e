import { expectTypeOf, it } from 'vitest';
import type { FunctionTypeSignature } from './compiled';
import type { FunctionImportMetadata } from './functionTypes';
import type { WasmIRInstruction } from './wasmIR';

it('keeps symbolic instructions, signature arrays and import metadata readonly', () => {
	const check = (
		instruction: WasmIRInstruction,
		signature: FunctionTypeSignature,
		imported: FunctionImportMetadata
	) => {
		if (typeof instruction === 'object' && instruction.kind === 'local.set') {
			// @ts-expect-error Remapping a binding requires a new instruction.
			instruction.binding = 1;
		}
		if (typeof instruction === 'object' && instruction.kind === 'block') {
			// @ts-expect-error Block result types may be shared by the encoder.
			instruction.results.pop();
		}
		// @ts-expect-error Signature fields cannot be reassigned.
		signature.params = [];
		// @ts-expect-error Signature types may be shared by the encoder.
		signature.results.pop();
		// @ts-expect-error Imports are immutable IR metadata.
		imported.fieldName = 'other';
	};
	expectTypeOf(check).toBeFunction();
});
