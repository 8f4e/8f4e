import type {
	AddressMetadata,
	CodegenPushLine,
	CompilationContext,
	LiteralPushLine,
	LocalValueMetadata,
	PointeeBaseType,
	PointeeMetadata,
	PointerLocalMetadata,
	ResolvedMemoryDeclaration,
	ResolvedPushLine,
	ResolvedReferencePushLine,
	Stack,
} from '@8f4e/language-spec';
import { ArgumentType, BASE_TYPE_METADATA, getMemoryBaseType, getPointerDepthFromMetadata } from '@8f4e/language-spec';
import { kindToStackItem, resolveArgumentValueKind, resolveMemoryValueKind } from '../utils/pushValueKind';
import { createStackValue, produce } from './stack';

function getAddressMemoryItem(context: CompilationContext, address: AddressMetadata) {
	const range = address.safeRange ?? address.clampRange;
	if (range?.memoryId === undefined) {
		return undefined;
	}

	const moduleId = range.moduleId ?? context.namespace.moduleName;
	const currentModule = context.currentPlannedModule;
	const module = !moduleId || moduleId === currentModule?.id ? currentModule : context.memoryPlan.modules[moduleId];
	return module?.declarations[range.memoryId];
}

function getAddressPointeeMetadata(context: CompilationContext, address: AddressMetadata) {
	const memoryItem = getAddressMemoryItem(context, address);
	if (!memoryItem) {
		return undefined;
	}

	const pointerDepth = memoryItem.pointerDepth + 1;
	if (pointerDepth > 2) {
		return undefined;
	}

	const baseType = memoryItem.pointeeBaseType ?? getMemoryBaseType(memoryItem);

	return {
		baseType,
		pointerDepth,
	} satisfies PointeeMetadata;
}

function pushLiteralStackItems(line: LiteralPushLine, context: CompilationContext): Stack {
	const argument = line.arguments[0];

	if (argument.type === ArgumentType.STRING_LITERAL) {
		return Array.from(argument.value, ch => createStackValue('int', { isNonZero: (ch.charCodeAt(0) & 0xff) !== 0 }));
	}

	const kind = resolveArgumentValueKind(argument);
	const knownValue =
		kind === 'int32' ? argument.value | 0 : kind === 'float32' ? Math.fround(argument.value) : argument.value;
	const sourceAddress = argument.address;
	const address =
		sourceAddress && sourceAddress.clampRange === undefined
			? { ...sourceAddress, clampRange: sourceAddress.safeRange }
			: sourceAddress;

	return [
		kindToStackItem(kind, {
			isNonZero: knownValue !== 0,
			knownValue,
			...(address ? { address, pointsTo: getAddressPointeeMetadata(context, address) } : {}),
		}),
	];
}

function getPointeeMetadata(
	pointerMetadata: ResolvedMemoryDeclaration | LocalValueMetadata
): PointeeMetadata | undefined {
	return pointerMetadata.pointeeBaseType
		? {
				baseType: pointerMetadata.pointeeBaseType,
				pointerDepth: getPointerDepthFromMetadata(pointerMetadata),
			}
		: undefined;
}

function pushDereferencedPointerStackItems(
	line: Extract<ResolvedPushLine, { resolvedTarget: { kind: 'memory-pointer' | 'local-pointer' } }>,
	context: CompilationContext
): Stack {
	const pointerMetadata =
		line.resolvedTarget.kind === 'memory-pointer'
			? line.resolvedTarget.memoryItem
			: (context.locals[line.resolvedTarget.binding.id]! as PointerLocalMetadata);
	// Reference resolution guarantees a pointer target and a valid dereference depth.
	const baseType = pointerMetadata.pointeeBaseType!;

	return dereferencedStackItems(baseType, pointerMetadata.pointerDepth - line.arguments[0].dereferenceDepth);
}

function dereferencedStackItems(baseType: PointeeBaseType, remainingPointerDepth: number): Stack {
	if (remainingPointerDepth > 0) {
		return [
			kindToStackItem('int32', {
				isNonZero: false,
				address: {},
				pointsTo: {
					baseType,
					pointerDepth: remainingPointerDepth,
				},
			}),
		];
	}

	const kind = BASE_TYPE_METADATA[baseType].valueKind;
	return [kindToStackItem(kind, { isNonZero: false })];
}

function pushResolvedTargetStackItems(line: ResolvedPushLine, context: CompilationContext): Stack {
	switch (line.resolvedTarget.kind) {
		case 'reference': {
			const { targetMemory } = line.resolvedTarget.slot;
			const { dereferenceDepth } = (line as ResolvedReferencePushLine).arguments[0];
			return dereferencedStackItems(
				targetMemory.pointeeBaseType ?? getMemoryBaseType(targetMemory),
				targetMemory.pointerDepth + 1 - dereferenceDepth
			);
		}
		case 'memory': {
			const { memoryItem } = line.resolvedTarget;
			const kind = resolveMemoryValueKind(memoryItem);
			const pointsTo = getPointeeMetadata(memoryItem);

			return [
				kindToStackItem(kind, {
					isNonZero: false,
					...(pointsTo ? { pointsTo } : {}),
					...(pointsTo ? { address: {} } : {}),
				}),
			];
		}
		case 'memory-pointer': {
			return pushDereferencedPointerStackItems(
				line as Extract<ResolvedPushLine, { resolvedTarget: { kind: 'memory-pointer' } }>,
				context
			);
		}
		case 'local-pointer': {
			return pushDereferencedPointerStackItems(
				line as Extract<ResolvedPushLine, { resolvedTarget: { kind: 'local-pointer' } }>,
				context
			);
		}
		case 'local':
		default: {
			const local = context.locals[line.resolvedTarget.binding.id]!;
			const pointsTo = getPointeeMetadata(local);
			const value = context.localValueFacts[line.resolvedTarget.binding.id];
			const address = value?.kind === 'address' ? value.address : local.pointeeBaseType ? {} : undefined;

			return [
				kindToStackItem(local.isInteger ? 'int32' : local.isFloat64 ? 'float64' : 'float32', {
					isNonZero: value?.isNonZero ?? false,
					...(value?.knownValue !== undefined ? { knownValue: value.knownValue } : {}),
					...(address ? { address } : {}),
					...(pointsTo ? { pointsTo } : {}),
				}),
			];
		}
	}
}

/**
 * Produces stack items for a semantic-reference push line and appends them to the current stack.
 *
 * @param line - AST line being processed.
 * @param context - Compilation context used by the operation.
 * @returns The relevant stack items for the analysis step.
 */
export function analyzePush(line: CodegenPushLine, context: CompilationContext): Stack {
	const produced =
		'resolvedTarget' in line ? pushResolvedTargetStackItems(line, context) : pushLiteralStackItems(line, context);
	produce(context, produced);
	return produced;
}
