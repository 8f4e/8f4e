import { getError } from '@8f4e/compiler-diagnostics';
import {
	EMPTY_REFERENCE_SLOTS,
	ErrorCode,
	type FunctionAST,
	getMemoryBaseType,
	isReferenceSlotLine,
	type ModuleAST,
	type RegisteredFunction,
	type ResolvedReferenceSlot,
	referenceSlotTargetTypes,
} from '@8f4e/language-spec';
import type { MemoryReferenceResolutionContext } from './context';
import { resolveMemoryTarget } from './resolveMemoryTarget';

/** Resolves fixed bindings against the completed allocation plan. */
export function resolveReferenceSlots(
	block: ModuleAST | RegisteredFunction<FunctionAST>,
	context: MemoryReferenceResolutionContext
) {
	const isFunction = 'metadata' in block;
	const ast = isFunction ? block.ast : block;
	const declarations = ast.lines.filter(isReferenceSlotLine);
	const firstDeclaration = declarations[0];
	if (!firstDeclaration) return EMPTY_REFERENCE_SLOTS;
	const symbol = isFunction ? block.metadata.name : block.id;
	if (isFunction && !block.metadata.isImpure) {
		throw getError(ErrorCode.IMPURE_DIRECTIVE_REQUIRED_FOR_MEMORY_IO, firstDeclaration, { symbol });
	}

	const slots: Record<string, ResolvedReferenceSlot> = Object.create(null);
	const localNames = new Set(
		ast.lines
			.filter(line => line.instruction === 'local' || line.instruction === 'param')
			.map(line => line.arguments[1].value)
	);
	for (const line of declarations) {
		const [name, target] = line.arguments;
		if (Object.hasOwn(slots, name.value) || context.currentModule?.memory[name.value] || localNames.has(name.value)) {
			throw getError(ErrorCode.DUPLICATE_IDENTIFIER, line, { symbol, details: { identifier: name.value } });
		}
		const resolved = resolveMemoryTarget(target, context);
		if (!resolved) {
			throw getError(ErrorCode.UNDECLARED_IDENTIFIER, line, { symbol, details: { identifier: target.value } });
		}
		const memory = resolved.targetMemory;
		const targetType = referenceSlotTargetTypes[line.instruction];
		const baseType = memory.pointeeBaseType ?? getMemoryBaseType(memory);
		if (memory.pointerDepth !== targetType.pointerDepth || baseType !== targetType.baseType) {
			throw getError(ErrorCode.TYPE_MISMATCH, line, { symbol });
		}
		const isExposure =
			target.scope === 'intermodule' &&
			'targetMemoryId' in target &&
			context.memoryAliases.get(target.targetModuleId)?.has(target.targetMemoryId);
		slots[name.value] = {
			id: name.value,
			type: line.instruction,
			lineNumber: line.lineNumber,
			targetModuleId: resolved.targetModule.id,
			targetMemory: memory,
			...(isExposure ? { targetExposureId: `${target.targetModuleId}:${target.targetMemoryId}` } : {}),
		};
	}
	return slots;
}
