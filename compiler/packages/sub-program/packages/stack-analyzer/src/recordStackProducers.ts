import type { CompiledStackAnalysisLine, ResolvedCall, StackAnalysisResult } from '@8f4e/language-spec';

/** Builder for merging operations that belong to the same source line before publication. */
export interface UnattributedStackAnalysisLine {
	readonly lineNumber: number;
	readonly instruction: string;
	stackAnalysis: StackAnalysisResult;
	resolvedCall?: ResolvedCall;
}

/** Attributes stack values after grouping lowered operations into their original source instructions. */
export function recordStackProducers(
	lines: readonly UnattributedStackAnalysisLine[]
): readonly CompiledStackAnalysisLine[] {
	const producers: number[] = [];
	return lines.map(line => {
		const { stackBefore, stackAfter, consumedOperands, producedStackItems } = line.stackAnalysis;
		const consumedOperandProducerLines = producers.slice(stackBefore.length - consumedOperands.length);
		// Only a suffix is replaced. Conditional exits can report dropped values while preserving the fallthrough stack.
		producers.length = stackAfter.length - producedStackItems.length;
		for (let index = 0; index < producedStackItems.length; index++) producers.push(line.lineNumber);
		return { ...line, consumedOperandProducerLines };
	});
}
