import { CompilerError, getError } from '@8f4e/compiler-diagnostics';
import { ArgumentType, type CompilerASTLine, ErrorCode, isScalarMemoryDeclarationLine } from '@8f4e/language-spec';
import type { MemoryReferenceResolutionContext } from './context';
import { getMetadataQuery } from './metadataQuery';

/** Reports missing initializer targets after declaration references have been folded. */
export function validateScalarMemoryDefaultReference(
	line: CompilerASTLine,
	context: MemoryReferenceResolutionContext
): void {
	if (!isScalarMemoryDeclarationLine(line) || line.arguments.length !== 2) return;
	const [name, initializer] = line.arguments;
	// Other declaration shapes, including invalid allocation names, are handled when defaults are assembled.
	if (
		name.type !== ArgumentType.IDENTIFIER ||
		name.referenceKind !== 'plain' ||
		name.value === 'this' ||
		initializer.type !== ArgumentType.IDENTIFIER
	) {
		return;
	}

	let message: string;
	if (initializer.referenceKind === 'memory-reference' || initializer.referenceKind === 'element-count') {
		message = 'Unknown memory declaration.';
	} else if (initializer.referenceKind === 'intermodular-reference') {
		message = 'Unresolved intermodule memory default value.';
	} else {
		const query = getMetadataQuery(initializer);
		if (query?.scope !== 'intermodule') return;
		message = context.memoryPlan.modules[query.targetModuleId]
			? 'Unknown memory declaration in memory default.'
			: 'Unknown module in memory default.';
	}

	const error = getError(ErrorCode.UNDECLARED_IDENTIFIER, line);
	throw new CompilerError({ ...error.diagnostic, message });
}
