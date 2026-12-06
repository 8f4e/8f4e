import type { WasmTypeValue } from '@8f4e/compiler-wasm-utils';
import type { FunctionTypeSignature, WasmMemoryImportLimits } from './compiled';
import type { FunctionImportMetadata } from './functionTypes';

/** Wasm operations with unencoded operands. A number denotes an opcode without immediates. */
export type WasmIRInstruction =
	| number
	| { readonly kind: 'i32.const' | 'f32.const' | 'f64.const'; readonly value: number }
	| { readonly kind: 'local.get' | 'local.set' | 'local.tee'; readonly binding: number }
	| { readonly kind: 'call'; readonly targetFunctionId: string }
	| { readonly kind: 'block'; readonly opcode: number; readonly results: readonly WasmTypeValue[] }
	| { readonly kind: 'branch'; readonly opcode: number; readonly depth: number }
	| { readonly kind: 'memoryAccess'; readonly opcode: number; readonly alignment: number; readonly offset: number }
	| { readonly kind: 'prefixed'; readonly prefix: number; readonly opcode: number }
	| { readonly kind: 'memory.size' | 'memory.copy' | 'memory.fill' }
	| { readonly kind: 'memory.init'; readonly dataSegmentId: string };

export interface WasmIRBody {
	readonly instructions: readonly WasmIRInstruction[];
	/** Body-relative bindings, including parameters in signature order. */
	readonly locals: readonly WasmTypeValue[];
}

export type WasmIRFunction = { readonly signature: FunctionTypeSignature } & (
	| { readonly body: WasmIRBody; readonly import?: never }
	| { readonly import: FunctionImportMetadata; readonly body?: never }
);

/** Complete module before assigning function, type, or data segment indices. */
export interface WasmIR {
	readonly functions: ReadonlyMap<string, WasmIRFunction>;
	readonly exports: ReadonlyMap<string, string>;
	readonly memory: FunctionImportMetadata & WasmMemoryImportLimits;
	readonly dataSegments: ReadonlyMap<string, Uint8Array>;
}

export function wasmLocalGet(binding: number): WasmIRInstruction[] {
	return [{ kind: 'local.get', binding }];
}

export function wasmLocalSet(binding: number): WasmIRInstruction[] {
	return [{ kind: 'local.set', binding }];
}

/** Reserved symbolic ID for an assertion callback in the Wasm function table. */
export function assertionFunctionId(fieldName: string): string {
	return `\0assertion:${fieldName}`;
}
