import { describe, expectTypeOf, it } from 'vitest';
import type {
	ArgumentCompileTimeBinaryExpression,
	ArgumentLiteral,
	ArgumentStringLiteral,
	ElementQueryKind,
	EndAddressIdentifier,
	MemoryPointerIdentifier,
	MetadataQueryIdentifier,
} from './arguments';
import type { CompilerASTLine, PairedIfLine, PushLine, ValidatedFunctionAST, ValidatedModuleAST } from './ast';
import type { CompiledFunction, CompiledModule } from './compiled';
import type { FunctionParameter, FunctionValueType } from './functionTypes';
import type { PlannedMemoryDeclaration } from './memory';

describe('shared AST contracts', () => {
	it('keeps metadata query targets explicit per scope', () => {
		type LocalQuery = Extract<MetadataQueryIdentifier, { scope: 'local' }>;
		type IntermoduleQuery = Extract<MetadataQueryIdentifier, { scope: 'intermodule' }>;
		expectTypeOf<MetadataQueryIdentifier['query']>().toEqualTypeOf<ElementQueryKind>();
		expectTypeOf<LocalQuery['dereferenceDepth']>().toEqualTypeOf<0 | 1>();
		expectTypeOf<LocalQuery>().not.toHaveProperty('targetModuleId');
		expectTypeOf<IntermoduleQuery['dereferenceDepth']>().toEqualTypeOf<0>();
		expectTypeOf<IntermoduleQuery['targetModuleId']>().toEqualTypeOf<string>();
	});

	it('exposes readonly parsed lines, operand tuples, and function signature arrays', () => {
		expectTypeOf<ValidatedModuleAST['lines']>().toEqualTypeOf<readonly CompilerASTLine[]>();
		expectTypeOf<PushLine['arguments']>().toEqualTypeOf<readonly [PushLine['arguments'][0]]>();
		expectTypeOf<ValidatedFunctionAST['signature']['parameters']>().toEqualTypeOf<readonly FunctionParameter[]>();
		expectTypeOf<ValidatedFunctionAST['signature']['returns']>().toEqualTypeOf<readonly FunctionValueType[]>();
		const check = (ast: ValidatedFunctionAST, push: PushLine, control: PairedIfLine) => {
			// @ts-expect-error AST line collections cannot be reordered or overwritten.
			ast.lines.push(push);
			// @ts-expect-error Token metadata cannot be replaced.
			push.lineNumber = 3;
			// @ts-expect-error A source line's operand tuple is immutable.
			push.arguments[0] = { type: 'literal', value: 1, isInteger: true };
			// @ts-expect-error Control-flow metadata may share result-type arrays.
			control.ifBlock.resultTypes.push('int');
			// @ts-expect-error Signature parameter records are immutable.
			ast.signature.parameters[0].name = 'renamed';
			// @ts-expect-error Return types are immutable.
			ast.signature.returns[0] = 'int';
		};
		expectTypeOf(check).toBeFunction();
	});

	it('keeps literal, reference, and nested expression fields readonly', () => {
		const check = (
			literal: ArgumentLiteral,
			string: ArgumentStringLiteral,
			pointer: MemoryPointerIdentifier,
			end: Extract<EndAddressIdentifier, { targetKind: 'indexed-memory' }>,
			expression: ArgumentCompileTimeBinaryExpression
		) => {
			// @ts-expect-error Literal values may be shared across compilations.
			literal.value = 2;
			// @ts-expect-error String literals are also immutable.
			string.value = 'changed';
			// @ts-expect-error Reference payloads are immutable.
			pointer.dereferenceDepth = 2;
			// @ts-expect-error Fields of indexed reference variants cannot be modified.
			end.targetMemoryIndex = 2;
			// @ts-expect-error Expression nodes are immutable.
			expression.operator = '*';
			if (expression.left.type === 'literal') {
				// @ts-expect-error Nested operands share the same readonly contract.
				expression.left.value = 2;
			}
		};
		expectTypeOf(check).toBeFunction();
	});

	it('preserves the readonly AST contract in compiled module, function, and memory metadata', () => {
		const check = (module: CompiledModule, func: CompiledFunction, memory: PlannedMemoryDeclaration) => {
			// @ts-expect-error Compiled ASTs remain read-only.
			module.ast = { ...module.ast, id: 'other' };
			// @ts-expect-error Compiled AST line operands may still reference reusable syntax.
			module.ast.moduleLine.arguments[0].value = 'renamed';
			// @ts-expect-error Function metadata signatures are immutable as well.
			func.signature = func.ast.signature;
			// @ts-expect-error Compiled function AST signatures share the same contract.
			func.ast.signature.parameters.push({ name: 'new', type: 'int' });
			// @ts-expect-error Declaration source also exposes immutable AST lines.
			memory.source.arguments[0] = { type: 'identifier', referenceKind: 'plain', scope: 'local', value: 'other' };
		};
		expectTypeOf(check).toBeFunction();
	});
});
