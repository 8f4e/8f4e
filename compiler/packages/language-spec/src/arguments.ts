export const ArgumentType = {
	LITERAL: 'literal',
	IDENTIFIER: 'identifier',
	STRING_LITERAL: 'string_literal',
	COMPILE_TIME_EXPRESSION: 'compile_time_expression',
} as const;

/** The operation requested by a metadata query. */
export type ElementQueryKind = 'count' | 'sizeof' | 'max' | 'min';

/**
 * The syntactic class of an identifier-shaped argument.
 * Computed from token shape alone by the tokenizer; no semantic resolution is needed.
 */
export type ReferenceKind =
	| 'plain'
	| 'constant'
	| 'memory-pointer'
	| 'memory-reference'
	| 'end-address'
	| 'intermodular-reference'
	| 'intermodular-module-nth-reference'
	| 'metadata-query';

export type ArgumentLiteral = {
	readonly type: typeof ArgumentType.LITERAL;
	readonly value: number;
	readonly isInteger: boolean;
	readonly isFloat64?: boolean;
	readonly isHex?: boolean;
};

type IdentifierBase<K extends ReferenceKind, S extends 'local' | 'intermodule'> = {
	readonly type: typeof ArgumentType.IDENTIFIER;
	readonly value: string;
	readonly referenceKind: K;
	readonly scope: S;
};

type PlainIdentifier = IdentifierBase<'plain', 'local'>;
type ConstantIdentifier = IdentifierBase<'constant', 'local'>;
export type MemoryPointerIdentifier = IdentifierBase<'memory-pointer', 'local'> & {
	readonly targetMemoryId: string;
	readonly dereferenceDepth: number;
};
type MemoryReferenceIdentifier = IdentifierBase<'memory-reference', 'local'> & {
	readonly targetMemoryId: string;
};

/** A `count`, `sizeof`, `max`, or `min` query. The requested dereference depth is distinct from declared pointer depth. */
export type MetadataQueryIdentifier =
	| (IdentifierBase<'metadata-query', 'local'> & {
			readonly query: ElementQueryKind;
			readonly targetMemoryId: string;
			readonly dereferenceDepth: 0 | 1;
	  })
	| (IdentifierBase<'metadata-query', 'intermodule'> & {
			readonly query: ElementQueryKind;
			readonly targetModuleId: string;
			readonly targetMemoryId: string;
			readonly dereferenceDepth: 0;
	  });

/** An explicit exclusive-end query, independent of start-address reference syntax. */
export type EndAddressIdentifier =
	| (IdentifierBase<'end-address', 'local'> & {
			readonly targetKind: 'memory' | 'pointee';
			readonly targetMemoryId: string;
	  })
	| (IdentifierBase<'end-address', 'intermodule'> & {
			readonly targetKind: 'memory';
			readonly targetModuleId: string;
			readonly targetMemoryId: string;
	  })
	| (IdentifierBase<'end-address', 'intermodule'> & {
			readonly targetKind: 'indexed-memory';
			readonly targetModuleId: string;
			readonly targetMemoryIndex: number;
	  });

type IntermodularReferenceIdentifier = IdentifierBase<'intermodular-reference', 'intermodule'> & {
	readonly targetModuleId: string;
	readonly targetMemoryId: string;
};
type IntermodularModuleNthReferenceIdentifier = IdentifierBase<'intermodular-module-nth-reference', 'intermodule'> & {
	readonly targetModuleId: string;
	readonly targetMemoryIndex: number;
};

export type ArgumentIdentifier =
	| PlainIdentifier
	| ConstantIdentifier
	| MemoryPointerIdentifier
	| MemoryReferenceIdentifier
	| MetadataQueryIdentifier
	| EndAddressIdentifier
	| IntermodularReferenceIdentifier
	| IntermodularModuleNthReferenceIdentifier;

export type ArgumentStringLiteral = {
	readonly type: typeof ArgumentType.STRING_LITERAL;
	readonly value: string;
};

/**
 * A fully parsed compile-time expression operand.
 * Operands are either numeric literals or classified identifier nodes;
 * they are never nested expressions because the grammar only allows a single operator.
 */
export type CompileTimeOperand = ArgumentLiteral | ArgumentIdentifier;

export type CompileTimeOperator = '+' | '-' | '*' | '/' | '^';

export const CompileTimeRounding = {
	ROUND: 'round',
	FLOOR: 'floor',
	CEIL: 'ceil',
} as const;

export type CompileTimeRoundingValue = (typeof CompileTimeRounding)[keyof typeof CompileTimeRounding];

export type ArgumentCompileTimeBinaryExpression = {
	readonly type: typeof ArgumentType.COMPILE_TIME_EXPRESSION;
	readonly left: CompileTimeOperand;
	readonly operator: CompileTimeOperator;
	readonly right: CompileTimeOperand;
	readonly rounding?: CompileTimeRoundingValue;
};

export type ArgumentCompileTimeRoundedOperand = {
	readonly type: typeof ArgumentType.COMPILE_TIME_EXPRESSION;
	readonly left: CompileTimeOperand;
	readonly operator?: never;
	readonly right?: never;
	readonly rounding: CompileTimeRoundingValue;
};

export type ArgumentCompileTimeExpression = ArgumentCompileTimeBinaryExpression | ArgumentCompileTimeRoundedOperand;

export function isBinaryCompileTimeExpression(
	expression: ArgumentCompileTimeExpression
): expression is ArgumentCompileTimeBinaryExpression {
	return expression.operator !== undefined;
}

export type Argument = ArgumentLiteral | ArgumentIdentifier | ArgumentStringLiteral | ArgumentCompileTimeExpression;
