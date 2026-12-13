import type { FunctionMetadata } from '@8f4e/language-spec';
import { ErrorCode } from '@8f4e/language-spec';
import { parseSourceBlock } from '@8f4e/tokenizer';
import { describe, expect, it } from 'vitest';
import { resolveSemanticReferences } from '../src';

function resolveFunction(body: string[], isImpure = false) {
	const parsed = parseSourceBlock([
		'function caller',
		...(isImpure ? ['#impure'] : []),
		'param int* pointer',
		...body,
		'functionEnd',
	]);
	if (!parsed.ok) throw new Error(parsed.issue.message);
	if (parsed.value.type !== 'function') throw new Error('Expected function syntax');
	const ast = parsed.value;
	const metadata: FunctionMetadata = {
		id: 'caller__int_p',
		name: 'caller',
		signature: { parameters: [{ name: 'value', type: 'int*' }], returns: [] },
		...(isImpure ? { isImpure: true } : {}),
	};
	const consumer: FunctionMetadata = {
		id: 'consume__int',
		name: 'consume',
		signature: { parameters: [{ name: 'value', type: 'int' }], returns: [] },
	};

	return resolveSemanticReferences({
		callableBindings: new Map(),
		ast: { modules: [], constants: [] },
		registeredFunctions: [{ ast, metadata }],
		memoryPlan: { modules: {}, moduleList: [] },
		memoryAliases: new Map(),
		pointerMetadataByModuleId: {},
		constantReferences: { modules: [], constants: [], functions: [{ lineFacts: [] }] },
		memoryReferences: {
			modules: [],
			constants: [],
			functions: [{ lineFacts: [], referenceSlots: {} }],
			declarationSourcesByModuleId: {},
			pointerMetadataByModuleId: {},
		},
		functions: {
			byId: { [metadata.id]: metadata, [consumer.id]: consumer },
			arityByName: { caller: 1, consume: 1 },
		},
	}).references.functions[metadata.id];
}

const memoryIoBodies = [
	...['load', 'load8u', 'load8s', 'load16u', 'load16s', 'loadFloat'].map(instruction => ({
		name: instruction,
		body: ['push pointer', instruction, 'drop'],
	})),
	{ name: 'store', body: ['push 1', 'push pointer', 'store'] },
	{ name: 'storeBytes', body: ['push pointer', 'push "ab"', 'storeBytes 2'] },
	{ name: 'memoryCopy', body: ['push pointer', 'push pointer', 'memoryCopy 4'] },
	{ name: 'fill', body: ['push pointer', 'push 0', 'push 4', 'fill'] },
	{ name: 'pointer dereference', body: ['push *pointer', 'drop'] },
	{ name: 'inline pointer dereference', body: ['call consume *pointer'] },
];

describe('semantic memory IO permissions', () => {
	it.each(memoryIoBodies)('rejects $name in a pure function before stack analysis or codegen', ({ body }) => {
		expect(() => resolveFunction(body)).toThrow(String(ErrorCode.IMPURE_DIRECTIVE_REQUIRED_FOR_MEMORY_IO));
	});

	it.each(memoryIoBodies)('accepts $name in an impure function', ({ body }) => {
		expect(() => resolveFunction(body, true)).not.toThrow();
	});

	it('allows pure functions to pass pointer values without dereferencing them', () => {
		expect(resolveFunction(['push pointer', 'drop']).body).toHaveLength(2);
	});
});
