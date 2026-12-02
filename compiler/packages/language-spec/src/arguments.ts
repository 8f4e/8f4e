export const ArgumentType = {
	LITERAL: 'literal',
	IDENTIFIER: 'identifier',
	STRING_LITERAL: 'string_literal',
	COMPILE_TIME_EXPRESSION: 'compile_time_expression',
} as const;

/**
 * The syntactic class of an identifier-shaped argument.
 * Computed from token shape alone by the tokenizer; no semantic resolution is needed.
 */
export type ReferenceKind =
	| 'plain'
	| 'constant'
	| 'memory-pointer'
	| 'memory-reference'
	| 'element-count'
	| 'element-word-size'
	| 'element-max'
	| 'element-min'
	| 'pointee-element-count'
	| 'pointee-element-word-size'
	| 'pointee-element-max'
	| 'pointee-element-min'
	| 'end-address'
	| 'intermodular-reference'
	| 'intermodular-module-reference'
	| 'intermodular-module-nth-reference'
	| 'intermodular-element-count'
	| 'intermodular-element-word-size'
	| 'intermodular-element-max'
	| 'intermodular-element-min';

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
type ElementCountIdentifier = IdentifierBase<'element-count', 'local'> & {
	readonly targetMemoryId: string;
};
type ElementWordSizeIdentifier = IdentifierBase<'element-word-size', 'local'> & { readonly targetMemoryId: string };
type ElementMaxIdentifier = IdentifierBase<'element-max', 'local'> & {
	readonly targetMemoryId: string;
};
type ElementMinIdentifier = IdentifierBase<'element-min', 'local'> & {
	readonly targetMemoryId: string;
};
type PointeeElementCountIdentifier = IdentifierBase<'pointee-element-count', 'local'> & {
	readonly targetMemoryId: string;
	readonly isPointee: true;
};
type PointeeElementWordSizeIdentifier = IdentifierBase<'pointee-element-word-size', 'local'> & {
	readonly targetMemoryId: string;
	readonly isPointee: true;
};
type PointeeElementMaxIdentifier = IdentifierBase<'pointee-element-max', 'local'> & {
	readonly targetMemoryId: string;
	readonly isPointee: true;
};
type PointeeElementMinIdentifier = IdentifierBase<'pointee-element-min', 'local'> & {
	readonly targetMemoryId: string;
	readonly isPointee: true;
};
/** An explicit exclusive-end query, independent of start-address reference syntax. */
export type EndAddressIdentifier =
	| (IdentifierBase<'end-address', 'local'> & {
			readonly targetKind: 'memory' | 'pointee';
			readonly targetMemoryId: string;
	  })
	| (IdentifierBase<'end-address', 'intermodule'> & { readonly targetKind: 'module'; readonly targetModuleId: string })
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
type IntermodularModuleReferenceIdentifier = IdentifierBase<'intermodular-module-reference', 'intermodule'> & {
	readonly targetModuleId: string;
};
type IntermodularModuleNthReferenceIdentifier = IdentifierBase<'intermodular-module-nth-reference', 'intermodule'> & {
	readonly targetModuleId: string;
	readonly targetMemoryIndex: number;
};
type IntermodularElementCountIdentifier = IdentifierBase<'intermodular-element-count', 'intermodule'> & {
	readonly targetModuleId: string;
	readonly targetMemoryId: string;
};
type IntermodularElementWordSizeIdentifier = IdentifierBase<'intermodular-element-word-size', 'intermodule'> & {
	readonly targetModuleId: string;
	readonly targetMemoryId: string;
};
type IntermodularElementMaxIdentifier = IdentifierBase<'intermodular-element-max', 'intermodule'> & {
	readonly targetModuleId: string;
	readonly targetMemoryId: string;
};
type IntermodularElementMinIdentifier = IdentifierBase<'intermodular-element-min', 'intermodule'> & {
	readonly targetModuleId: string;
	readonly targetMemoryId: string;
};

export type ArgumentIdentifier =
	| PlainIdentifier
	| ConstantIdentifier
	| MemoryPointerIdentifier
	| MemoryReferenceIdentifier
	| ElementCountIdentifier
	| ElementWordSizeIdentifier
	| ElementMaxIdentifier
	| ElementMinIdentifier
	| PointeeElementCountIdentifier
	| PointeeElementWordSizeIdentifier
	| PointeeElementMaxIdentifier
	| PointeeElementMinIdentifier
	| EndAddressIdentifier
	| IntermodularReferenceIdentifier
	| IntermodularModuleReferenceIdentifier
	| IntermodularModuleNthReferenceIdentifier
	| IntermodularElementCountIdentifier
	| IntermodularElementWordSizeIdentifier
	| IntermodularElementMaxIdentifier
	| IntermodularElementMinIdentifier;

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
