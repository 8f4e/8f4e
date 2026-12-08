import { getError } from '@8f4e/compiler-diagnostics';
import type { CompilationContext, CompilerASTLine, Stack } from '@8f4e/language-spec';
import { ErrorCode } from '@8f4e/language-spec';
import { requireFunctionValueType } from '../utils/requireFunctionValueType';
import { consume } from './stack';

/**
 * Consumes and validates function return values against the parsed function signature.
 *
 * @param line - Source AST line being processed.
 * @param context - Compilation context used by the operation.
 * @returns Stack-analysis result for the function end instruction.
 */
export function analyzeFunctionEnd(line: CompilerASTLine, context: CompilationContext): Stack {
	const returnTypes = context.currentFunctionMetadata!.signature.returns;

	if (context.stack.length !== returnTypes.length) {
		throw getError(ErrorCode.STACK_MISMATCH_FUNCTION_RETURN, line, { symbol: context.codeBlockId });
	}

	for (let i = 0; i < returnTypes.length; i++) {
		const stackItem = context.stack[context.stack.length - returnTypes.length + i];
		const returnType = returnTypes[i];
		if (requireFunctionValueType(stackItem, line, context) !== returnType) {
			throw getError(ErrorCode.STACK_MISMATCH_FUNCTION_RETURN, line, { symbol: context.codeBlockId });
		}
	}

	return consume(context, returnTypes.length);
}

/** Checks pointer depth on the values returned by an early return. Other stack items are discarded. */
export function validateEarlyReturnPointerDepth(line: CompilerASTLine, context: CompilationContext): void {
	const returnCount = context.currentFunctionMetadata!.signature.returns.length;
	const results = context.stack.slice(Math.max(0, context.stack.length - returnCount));
	for (const result of results) {
		requireFunctionValueType(result, line, context);
	}
}
