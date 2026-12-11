import type {
	CompilationContext,
	SemanticReferenceLine,
	StackAnalysisLineFacts,
	StackAnalysisResult,
} from '@8f4e/language-spec';
import { getInstructionSpec, hasBinaryMatchingOperands } from '@8f4e/language-spec';
import { analyzeByInstruction } from './instructionAnalyzers';
import { getNumericOperandKind } from './instructionAnalyzers/numeric/shared';
import { validateInstruction } from './validateInstruction';

/**
 * Validates one AST line, updates stack state, and records the before/after stack analysis metadata.
 *
 * @param line - AST line being processed.
 * @param context - Compilation context used by the operation.
 * @returns The computed result.
 */
export function analyzeInstruction(
	line: SemanticReferenceLine,
	context: CompilationContext,
	includeStackAnalysis: boolean
): StackAnalysisLineFacts {
	const spec = getInstructionSpec(line.instruction);
	// Branches, joins, and loop backedges need dataflow merging before local facts can survive them.
	if (
		(spec?.placement && 'block' in spec.placement) ||
		line.instruction === 'branch' ||
		line.instruction === 'branchIfTrue' ||
		line.instruction === 'exitIfTrue'
	) {
		context.localValueFacts = {};
	}
	const pointerAddress =
		line.instruction === 'push' && 'resolvedTarget' in line && line.resolvedTarget.kind === 'local-pointer'
			? context.localValueFacts[line.resolvedTarget.binding.id]
			: undefined;
	const stackBefore = includeStackAnalysis ? context.stack.slice() : undefined;
	validateInstruction(line, context);
	const { consumed, produced, dropped, targetFunctionId, numericOperandKind, map, clamp } = analyzeByInstruction(
		line,
		context
	);
	const derivedNumericOperandKind =
		numericOperandKind ??
		(hasBinaryMatchingOperands(getInstructionSpec(line.instruction))
			? getNumericOperandKind(consumed[0], consumed[1])
			: undefined);
	const stackAnalysis: StackAnalysisResult | undefined = stackBefore
		? {
				stackBefore,
				stackAfter: context.stack.slice(),
				consumedOperands: consumed,
				producedStackItems: produced,
				...(dropped ? { droppedStackItems: dropped } : {}),
			}
		: undefined;

	return {
		consumedOperands: consumed,
		producedStackItems: produced,
		...(dropped ? { droppedStackItems: dropped } : {}),
		...(stackAnalysis ? { stackAnalysis } : {}),
		...(pointerAddress ? { pointerAddress } : {}),
		...(targetFunctionId ? { targetFunctionId } : {}),
		...(derivedNumericOperandKind ? { numericOperandKind: derivedNumericOperandKind } : {}),
		...(map ? { map } : {}),
		...(clamp ? { clamp } : {}),
	};
}
