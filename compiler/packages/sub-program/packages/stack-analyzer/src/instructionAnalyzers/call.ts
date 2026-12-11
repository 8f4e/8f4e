import { getError } from '@8f4e/compiler-diagnostics';
import type {
	CompilationContext,
	FunctionMetadata,
	FunctionValueType,
	SemanticCallLine,
	Stack,
} from '@8f4e/language-spec';
import { createFunctionId, ErrorCode, functionValueTypeToStackItem } from '@8f4e/language-spec';
import { requireFunctionValueType } from '../utils/requireFunctionValueType';
import { consume, produce } from './stack';

function formatFunctionCallSignature(functionName: string, parameters: readonly FunctionValueType[]): string {
	return `${functionName}(${parameters.join(', ')})`;
}

function resolveTargetFunction(line: SemanticCallLine, context: CompilationContext): FunctionMetadata {
	const functionName = line.arguments[0].value;
	const functionRegistry = context.namespace.functions!;
	const fixedTarget = line.callTarget.kind === 'fixed' ? line.callTarget.function : undefined;
	const arity = line.callTarget.kind === 'overload' ? line.callTarget.arity : fixedTarget!.signature.parameters.length;

	if (context.stack.length < arity) {
		throw getError(ErrorCode.INSUFFICIENT_OPERANDS, line, { symbol: context.codeBlockId });
	}

	const operands = context.stack.slice(context.stack.length - arity);
	const inferredParameterTypes = operands.map(operand => requireFunctionValueType(operand, line, context));
	const exactMatch = fixedTarget
		? fixedTarget.signature.parameters.every((parameter, index) => parameter.type === inferredParameterTypes[index])
			? fixedTarget
			: undefined
		: functionRegistry.byId[createFunctionId(functionName, inferredParameterTypes)];
	if (exactMatch) {
		return exactMatch;
	}

	const availableOverloadSignatures = (
		fixedTarget
			? [fixedTarget]
			: Object.values(functionRegistry.byId).filter(functionMetadata => functionMetadata.name === functionName)
	)
		.map(functionMetadata =>
			formatFunctionCallSignature(
				functionName,
				functionMetadata.signature.parameters.map(parameter => parameter.type)
			)
		)
		.sort((left, right) => left.localeCompare(right));

	throw getError(ErrorCode.FUNCTION_OVERLOAD_NO_MATCH, line, {
		symbol: context.codeBlockId,
		details: {
			identifier: functionName,
			inferredCallSignature: formatFunctionCallSignature(functionName, inferredParameterTypes),
			availableOverloadSignatures,
		},
	});
}

/**
 * Applies function-call stack effects after validating arguments against the resolved target signature.
 *
 * @param line - AST line being processed.
 * @param context - Compilation context used by the operation.
 * @returns The relevant stack items for the analysis step.
 */
export function analyzeCall(
	line: SemanticCallLine,
	context: CompilationContext
): { consumed: Stack; produced: Stack; targetFunctionId: string } {
	const targetFunction = resolveTargetFunction(line, context);
	const { parameters, returns } = targetFunction.signature;

	const consumed = consume(context, parameters.length);
	const produced = returns.map(returnType => functionValueTypeToStackItem(returnType));
	produce(context, produced);
	return { consumed, produced, targetFunctionId: targetFunction.id };
}
