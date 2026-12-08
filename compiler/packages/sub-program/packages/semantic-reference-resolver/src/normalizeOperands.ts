import type {
	CompilerASTLine,
	InlineOperandLine,
	PushArgument,
	PushLine,
	ResolvedInlineOperandLine,
	RuntimeLoopLine,
} from '@8f4e/language-spec';
import { ArgumentType, getInstructionSpec } from '@8f4e/language-spec';

function pushOperand(line: CompilerASTLine, argument: PushArgument): PushLine {
	return {
		diagnosticSource: line.diagnosticSource,
		lineNumber: line.lineNumber,
		instruction: 'push',
		arguments: [argument],
	};
}

/** Expands source operand shorthand once; each operation keeps the physical source line. */
export function normalizeOperands(line: CompilerASTLine): (CompilerASTLine | RuntimeLoopLine)[] {
	if (line.instruction === 'call') {
		return [
			...line.arguments.slice(1).map(argument => pushOperand(line, argument)),
			{ ...line, arguments: [line.arguments[0]] },
		];
	}
	// Constant and memory reference passes have already resolved compile-time bounds.
	if (line.instruction === 'loop' && line.arguments[0]?.type === ArgumentType.IDENTIFIER) {
		return [pushOperand(line, line.arguments[0]), { ...line, arguments: [], runtimeBound: true }];
	}
	const spec = getInstructionSpec(line.instruction);
	if (spec && 'inlineOperand' in spec && spec.inlineOperand && line.arguments.length) {
		const operation: ResolvedInlineOperandLine = {
			...(line as InlineOperandLine),
			arguments: [],
			...(line.instruction === 'store' ? { inlineStoreDestination: true } : {}),
		};
		return [pushOperand(line, line.arguments[0] as PushArgument), operation];
	}
	return [line];
}
