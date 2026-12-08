import { getError } from '@8f4e/compiler-diagnostics';
import type { CompilationContext, CompilerASTLine, FunctionValueType, StackItem } from '@8f4e/language-spec';
import { ErrorCode, stackItemToFunctionValueType } from '@8f4e/language-spec';

/** Resolves the signature type without treating an unsupported pointer as a scalar. */
export function requireFunctionValueType(
	item: StackItem,
	line: CompilerASTLine,
	context: CompilationContext
): FunctionValueType {
	const type = stackItemToFunctionValueType(item);
	if (type === undefined) {
		throw getError(ErrorCode.UNSUPPORTED_FUNCTION_POINTER_DEPTH, line, { symbol: context.codeBlockId });
	}
	return type;
}
