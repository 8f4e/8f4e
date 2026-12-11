import { getError } from '@8f4e/compiler-diagnostics';
import {
	type ComposedFunctionAST,
	type ComposedSignatureAST,
	ErrorCode,
	MAX_FUNCTION_PARAMETERS,
	MAX_FUNCTION_RETURN_VALUES,
} from '@8f4e/language-spec';

/** Enforces the same language limits for functions and named callable signatures. */
export function validateCallableSignature(ast: ComposedFunctionAST | ComposedSignatureAST): void {
	if (ast.signature.parameters.length > MAX_FUNCTION_PARAMETERS) {
		let parameterCount = 0;
		const overflowLine = ast.lines.find(
			line => line.instruction === 'param' && ++parameterCount > MAX_FUNCTION_PARAMETERS
		)!;
		throw getError(ErrorCode.FUNCTION_SIGNATURE_OVERFLOW, overflowLine, { symbol: ast.name });
	}
	if (ast.signature.returns.length > MAX_FUNCTION_RETURN_VALUES) {
		const endLine = ast.type === 'function' ? ast.functionEndLine : ast.signatureEndLine;
		throw getError(ErrorCode.FUNCTION_SIGNATURE_OVERFLOW, endLine, { symbol: ast.name });
	}
}
