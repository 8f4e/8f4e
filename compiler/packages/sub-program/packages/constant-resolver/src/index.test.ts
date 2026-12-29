import { CompilerError } from '@8f4e/compiler-diagnostics';
import type {
	ArgumentCompileTimeExpression,
	ArgumentIdentifier,
	ArgumentLiteral,
	CompilerASTLine,
	CompileTimeOperator,
	CompileTimeRoundingValue,
	ConstantsLine,
	ConstLine,
	ModuleEndLine,
	ModuleLine,
	ProjectConstantNamespaceScope,
	ProjectPassLine,
	PushLine,
	UseLine,
	ValidatedConstantsAST,
	ValidatedModuleAST,
} from '@8f4e/language-spec';
import { ArgumentType, ErrorCode } from '@8f4e/language-spec';
import { describe, expect, it } from 'vitest';

import { ConstantResolverErrorCode, resolveConstants } from './index';

function id(value: string, referenceKind: 'plain' | 'constant' = 'plain'): ArgumentIdentifier {
	return {
		type: ArgumentType.IDENTIFIER,
		value,
		referenceKind,
		scope: 'local',
	};
}

function literal(value: number): ArgumentLiteral {
	return {
		type: ArgumentType.LITERAL,
		value,
		isInteger: Number.isInteger(value),
	};
}

function sizeofId(targetMemoryId: string): ArgumentIdentifier {
	return {
		type: ArgumentType.IDENTIFIER,
		value: `sizeof(${targetMemoryId})`,
		referenceKind: 'metadata-query',
		query: 'sizeof',
		scope: 'local',
		targetMemoryId,
		dereferenceDepth: 0,
	};
}

function expression(
	left: ArgumentCompileTimeExpression['left'],
	operator: CompileTimeOperator,
	right: NonNullable<ArgumentCompileTimeExpression['right']>,
	rounding?: CompileTimeRoundingValue
): ArgumentCompileTimeExpression {
	return {
		type: ArgumentType.COMPILE_TIME_EXPRESSION,
		left,
		operator,
		right,
		...(rounding ? { rounding } : {}),
	};
}

function roundedOperand(
	left: ArgumentCompileTimeExpression['left'],
	rounding: CompileTimeRoundingValue
): ArgumentCompileTimeExpression {
	return {
		type: ArgumentType.COMPILE_TIME_EXPRESSION,
		left,
		rounding,
	};
}

function moduleLine(lineNumber: number, name: string): ModuleLine {
	return { diagnosticSource: { kind: 'document' }, lineNumber, instruction: 'module', arguments: [id(name)] };
}

function moduleEndLine(lineNumber: number): ModuleEndLine {
	return { diagnosticSource: { kind: 'document' }, lineNumber, instruction: 'moduleEnd', arguments: [] };
}

function constantsLine(lineNumber: number, name: string): ConstantsLine {
	return { diagnosticSource: { kind: 'document' }, lineNumber, instruction: 'constants', arguments: [id(name)] };
}

function useLine(lineNumber: number, name: string): UseLine {
	return { diagnosticSource: { kind: 'document' }, lineNumber, instruction: 'use', arguments: [id(name, 'constant')] };
}

function constLine(lineNumber: number, name: string, value: ConstLine['arguments'][1]): ConstLine {
	return {
		diagnosticSource: { kind: 'document' },
		lineNumber,
		instruction: 'const',
		arguments: [id(name, 'constant'), value],
	};
}

function passLine(lineNumber: number, name: string, alias = name): ProjectPassLine {
	return {
		diagnosticSource: { kind: 'document' },
		lineNumber,
		instruction: 'pass',
		parentName: name,
		localName: alias,
	};
}

function pushLine(lineNumber: number, value: PushLine['arguments'][0]): PushLine {
	return { diagnosticSource: { kind: 'document' }, lineNumber, instruction: 'push', arguments: [value] };
}

function constantsAst(id: string, lines: CompilerASTLine[], constantsLineRef: ConstantsLine): ValidatedConstantsAST {
	return {
		type: 'constants',
		id,
		lines,
		constantsLine: constantsLineRef,
	} as unknown as ValidatedConstantsAST;
}

function moduleAst(id: string, lines: CompilerASTLine[], moduleLineRef: ModuleLine): ValidatedModuleAST {
	return {
		type: 'module',
		id,
		lines,
		moduleLine: moduleLineRef,
	} as unknown as ValidatedModuleAST;
}

function constantsBlock(name: string, firstLine: number, ...lines: CompilerASTLine[]): ValidatedConstantsAST {
	const start = constantsLine(firstLine, name);
	return constantsAst(name, [start, ...lines], start);
}

function resolveBlocks(
	constants: ValidatedConstantsAST[],
	modules: ValidatedModuleAST[] = [],
	projectConstantNamespaceScopes: ProjectConstantNamespaceScope[] = []
) {
	return resolveConstants({ ast: { modules, constants, functions: [] }, projectConstantNamespaceScopes });
}

function getDiagnostic(run: () => unknown) {
	try {
		run();
	} catch (error) {
		expect(error).toBeInstanceOf(CompilerError);
		const { code, message, location } = (error as CompilerError).diagnostic;
		return { code, message, location };
	}
	throw new Error('Expected a diagnostic');
}

function constantDiagnostic(reason: string, lineNumber: number) {
	return {
		code: ErrorCode.CONSTANT_RESOLUTION_FAILED,
		message: expect.stringContaining(reason),
		location: { kind: 'document', lineNumber },
	};
}

describe('constant resolver', () => {
	it('passes named constant namespaces through each explicit project boundary', () => {
		const envLine = constantsLine(1, 'env');
		const env = constantsAst(
			'env',
			[
				envLine,
				constLine(2, 'SAMPLE_RATE', literal(48_000)),
				{ diagnosticSource: { kind: 'document' }, lineNumber: 3, instruction: 'constantsEnd', arguments: [] },
			],
			envLine
		);
		const childModuleLine = moduleLine(1, 'child/module');
		const childUseLine = useLine(2, 'child/env');
		const childPushLine = pushLine(3, id('SAMPLE_RATE', 'constant'));
		const childModule = moduleAst(
			'child/module',
			[childModuleLine, childUseLine, childPushLine, moduleEndLine(4)],
			childModuleLine
		);
		const grandchildModuleLine = moduleLine(1, 'child/grandchild/module');
		const grandchildUseLine = useLine(2, 'child/grandchild/env');
		const grandchildPushLine = pushLine(3, id('SAMPLE_RATE', 'constant'));
		const grandchildModule = moduleAst(
			'child/grandchild/module',
			[grandchildModuleLine, grandchildUseLine, grandchildPushLine, moduleEndLine(4)],
			grandchildModuleLine
		);
		const projectConstantNamespaceScopes: ProjectConstantNamespaceScope[] = [
			{
				groupPath: 'child',
				parentGroupPath: '',
				passes: [passLine(2, 'env')],
			},
			{ groupPath: 'child/grandchild', parentGroupPath: 'child', passes: [passLine(2, 'env')] },
		];

		const result = resolveConstants({
			ast: {
				modules: [childModule, grandchildModule],
				constants: [env],
				functions: [],
			},
			projectConstantNamespaceScopes,
		});

		expect(result.references.modules[0].lineFacts[2]).toEqual({ arguments: [literal(48_000)] });
		expect(result.references.modules[1].lineFacts[2]).toEqual({ arguments: [literal(48_000)] });
		expect(result.namespaces['child/env']).toBe(result.namespaces.env);
		expect(result.namespaces['child/grandchild/env']).toBe(result.namespaces.env);
	});

	it('does not import a passed namespace into child blocks automatically', () => {
		const envLine = constantsLine(1, 'env');
		const env = constantsAst(
			'env',
			[
				envLine,
				constLine(2, 'RATE', literal(48_000)),
				{ diagnosticSource: { kind: 'document' }, lineNumber: 3, instruction: 'constantsEnd', arguments: [] },
			],
			envLine
		);
		const childModuleLine = moduleLine(1, 'child/module');
		const childModule = moduleAst(
			'child/module',
			[childModuleLine, pushLine(2, id('RATE', 'constant')), moduleEndLine(3)],
			childModuleLine
		);

		expect(() =>
			resolveConstants({
				ast: { modules: [childModule], constants: [env], functions: [] },
				projectConstantNamespaceScopes: [{ groupPath: 'child', parentGroupPath: '', passes: [passLine(1, 'env')] }],
			})
		).toThrow('Undeclared identifier: RATE');
	});

	it('requires a namespace pass at every nested project boundary', () => {
		const envLine = constantsLine(1, 'env');
		const env = constantsAst(
			'env',
			[envLine, { diagnosticSource: { kind: 'document' }, lineNumber: 2, instruction: 'constantsEnd', arguments: [] }],
			envLine
		);

		expect(() =>
			resolveConstants({
				ast: { modules: [], constants: [env], functions: [] },
				projectConstantNamespaceScopes: [
					{ groupPath: 'child/nested', parentGroupPath: 'child', passes: [passLine(1, 'env')] },
				],
			})
		).toThrowError(ConstantResolverErrorCode.UNRESOLVED_PASSED_NAMESPACE);
	});

	it.each([undefined, 'localEnv'])(
		'rejects a passed namespace that collides with a child namespace (alias %s)',
		alias => {
			const envLine = constantsLine(1, 'env');
			const env = constantsAst(
				'env',
				[
					envLine,
					{ diagnosticSource: { kind: 'document' }, lineNumber: 2, instruction: 'constantsEnd', arguments: [] },
				],
				envLine
			);
			const childName = `child/${alias ?? 'env'}`;
			const childEnvLine = moduleLine(1, childName);
			const childEnv = moduleAst(childName, [childEnvLine, moduleEndLine(2)], childEnvLine);

			expect(() =>
				resolveConstants({
					ast: { modules: [childEnv], constants: [env], functions: [] },
					projectConstantNamespaceScopes: [
						{ groupPath: 'child', parentGroupPath: '', passes: [passLine(1, 'env', alias)] },
					],
				})
			).toThrowError(ConstantResolverErrorCode.DUPLICATE_NAMESPACE);
		}
	);

	it('rejects two passes using the same local namespace name', () => {
		const envLine = constantsLine(1, 'env');
		const env = constantsAst(
			'env',
			[envLine, { diagnosticSource: { kind: 'document' }, lineNumber: 2, instruction: 'constantsEnd', arguments: [] }],
			envLine
		);
		expect(() =>
			resolveConstants({
				ast: { modules: [], constants: [env], functions: [] },
				projectConstantNamespaceScopes: [
					{
						groupPath: 'child',
						parentGroupPath: '',
						passes: [passLine(1, 'env', 'outerEnv'), passLine(2, 'env', 'outerEnv')],
					},
				],
			})
		).toThrowError(ConstantResolverErrorCode.DUPLICATE_NAMESPACE);
	});

	it.each([undefined, 'outerEnv'])(
		'reports a child pass whose parent has no matching constants block (alias %s)',
		alias => {
			expect(() =>
				resolveConstants({
					ast: { modules: [], constants: [], functions: [] },
					projectConstantNamespaceScopes: [
						{ groupPath: 'child', parentGroupPath: '', passes: [passLine(1, 'env', alias)] },
					],
				})
			).toThrowError(ConstantResolverErrorCode.UNRESOLVED_PASSED_NAMESPACE);
		}
	);

	it('does not pass module constant namespaces', () => {
		const rootModuleLine = moduleLine(1, 'env');
		const rootModule = moduleAst(
			'env',
			[rootModuleLine, constLine(2, 'RATE', literal(48_000)), moduleEndLine(3)],
			rootModuleLine
		);
		expect(() =>
			resolveConstants({
				ast: { modules: [rootModule], constants: [], functions: [] },
				projectConstantNamespaceScopes: [{ groupPath: 'child', parentGroupPath: '', passes: [passLine(1, 'env')] }],
			})
		).toThrowError(ConstantResolverErrorCode.UNRESOLVED_PASSED_NAMESPACE);
	});

	it('keeps AST lines immutable while reporting resolved constant arguments', () => {
		const sharedLine = constantsLine(10, 'SHARED');
		const sharedConstLine = constLine(11, 'SIZE', literal(8));
		const sharedAst = constantsAst(
			'SHARED',
			[
				sharedLine,
				sharedConstLine,
				{ diagnosticSource: { kind: 'document' }, lineNumber: 12, instruction: 'constantsEnd', arguments: [] },
			],
			sharedLine
		);
		const mainLine = moduleLine(20, 'main');
		const useSharedLine = useLine(21, 'SHARED');
		const pushSizeLine = pushLine(22, id('SIZE', 'constant'));
		const mainAst = moduleAst('main', [mainLine, useSharedLine, pushSizeLine, moduleEndLine(23)], mainLine);

		const result = resolveConstants({
			ast: {
				modules: [mainAst],
				constants: [sharedAst],
				functions: [],
			},
		});

		expect(mainAst.lines[1]).toBe(useSharedLine);
		expect(mainAst.lines[2]).toBe(pushSizeLine);
		expect(useSharedLine.arguments[0]).toEqual(id('SHARED', 'constant'));
		expect(sharedConstLine.arguments[0]).toEqual(id('SIZE', 'constant'));
		expect(pushSizeLine.arguments[0]).toEqual(id('SIZE', 'constant'));
		expect(result).toMatchSnapshot();
	});

	it('folds pure constant expressions and only substitutes resolvable operands in memory expressions', () => {
		const mainLine = moduleLine(1, 'main');
		const sizeTimesElementSize = expression(id('SIZE', 'constant'), '*', sizeofId('buffer'));
		const literalExpression = expression(literal(2), '*', literal(3));
		const ast = moduleAst(
			'main',
			[
				mainLine,
				constLine(2, 'SIZE', literal(4)),
				pushLine(3, sizeTimesElementSize),
				pushLine(4, literalExpression),
				moduleEndLine(5),
			],
			mainLine
		);

		const result = resolveConstants({
			ast: {
				modules: [ast],
				constants: [],
				functions: [],
			},
		});

		expect(ast.lines[2].arguments[0]).toBe(sizeTimesElementSize);
		expect(result.references.modules[0].lineFacts[2]).toEqual({
			arguments: [
				{
					...sizeTimesElementSize,
					left: literal(4),
				},
			],
		});
		expect(result.references.modules[0].lineFacts[3]).toEqual({
			arguments: [literal(6)],
		});
	});

	it('applies explicit rounding after resolving constant expressions', () => {
		const mainLine = moduleLine(1, 'main');
		const ast = moduleAst(
			'main',
			[
				mainLine,
				constLine(2, 'ROUNDED_UP', expression(literal(3), '/', literal(2), 'round')),
				constLine(3, 'ROUNDED_DOWN', expression(literal(-3), '/', literal(2), 'round')),
				constLine(4, 'FLOORED', roundedOperand(literal(1.9), 'floor')),
				constLine(5, 'CEILED', roundedOperand(literal(1.1), 'ceil')),
				moduleEndLine(6),
			],
			mainLine
		);

		const result = resolveConstants({
			ast: {
				modules: [ast],
				constants: [],
				functions: [],
			},
		});

		expect(result.namespaces.main).toMatchObject({
			ROUNDED_UP: { value: 2, isInteger: true },
			ROUNDED_DOWN: { value: -2, isInteger: true },
			FLOORED: { value: 1, isInteger: true },
			CEILED: { value: 2, isInteger: true },
		});
	});

	it('throws when a constant declaration needs memory knowledge', () => {
		const mainLine = moduleLine(1, 'main');
		const ast = moduleAst('main', [mainLine, constLine(2, 'BAD', sizeofId('buffer')), moduleEndLine(3)], mainLine);

		expect(() =>
			resolveConstants({
				ast: {
					modules: [ast],
					constants: [],
					functions: [],
				},
			})
		).toThrowError(CompilerError);
		expect(() =>
			resolveConstants({
				ast: {
					modules: [ast],
					constants: [],
					functions: [],
				},
			})
		).toThrowError(ConstantResolverErrorCode.UNRESOLVED_CONSTANT_VALUE);
	});

	it('throws when a used constants namespace cannot be collected', () => {
		const mainLine = moduleLine(1, 'main');
		const ast = moduleAst('main', [mainLine, useLine(2, 'MISSING'), moduleEndLine(3)], mainLine);

		expect(() =>
			resolveConstants({
				ast: {
					modules: [ast],
					constants: [],
					functions: [],
				},
			})
		).toThrowError(CompilerError);
		expect(() =>
			resolveConstants({
				ast: {
					modules: [ast],
					constants: [],
					functions: [],
				},
			})
		).toThrowError(ConstantResolverErrorCode.UNRESOLVED_NAMESPACE);
	});

	it('throws when a module and constants block share a constant namespace id', () => {
		const sharedConstantsLine = constantsLine(1, 'shared');
		const constants = constantsAst(
			'shared',
			[
				sharedConstantsLine,
				constLine(2, 'VALUE', literal(1)),
				{ diagnosticSource: { kind: 'document' }, lineNumber: 3, instruction: 'constantsEnd', arguments: [] },
			],
			sharedConstantsLine
		);
		const sharedModuleLine = moduleLine(4, 'shared');
		const module = moduleAst('shared', [sharedModuleLine, moduleEndLine(5)], sharedModuleLine);

		expect(() =>
			resolveConstants({
				ast: {
					modules: [module],
					constants: [constants],
					functions: [],
				},
			})
		).toThrowError(CompilerError);
		expect(() =>
			resolveConstants({
				ast: {
					modules: [module],
					constants: [constants],
					functions: [],
				},
			})
		).toThrowError(ConstantResolverErrorCode.DUPLICATE_NAMESPACE);
	});
});

describe('constant namespace dependency order', () => {
	function chain(length: number): ValidatedConstantsAST[] {
		return Array.from({ length }, (_, i) =>
			constantsBlock(`c${i}`, i * 10, i === 0 ? constLine(1, 'X', literal(7)) : useLine(i * 10 + 1, `c${i - 1}`))
		);
	}

	it.each(['dependency-first', 'reversed', 'interleaved'])('resolves a long chain declared %s', order => {
		const blocks = chain(1024);
		if (order === 'reversed') blocks.reverse();
		if (order === 'interleaved') blocks.sort((a, b) => (Number(a.id.slice(1)) % 7) - (Number(b.id.slice(1)) % 7));

		const { namespaces } = resolveBlocks(blocks);

		expect(Object.keys(namespaces)).toHaveLength(1024);
		expect(Object.values(namespaces).every(namespace => namespace.X.value === 7)).toBe(true);
	});

	it.each([false, true])('visits each chained line a constant number of times (reversed %s)', reversed => {
		const countVisits = (length: number) => {
			let visits = 0;
			const blocks = chain(length).map(block => ({
				...block,
				lines: block.lines.map(line => ({
					...line,
					get instruction() {
						visits++;
						return line.instruction;
					},
				})),
			})) as ValidatedConstantsAST[];
			resolveBlocks(reversed ? blocks.reverse() : blocks);
			return visits;
		};

		expect(countVisits(256)).toBeLessThanOrEqual(countVisits(64) * 4 + 16);
	});

	it('resolves shared and repeated dependencies once per consumer', () => {
		const { namespaces } = resolveBlocks([
			constantsBlock('base', 0, constLine(1, 'A', literal(1))),
			constantsBlock(
				'left',
				10,
				useLine(11, 'base'),
				constLine(12, 'B', expression(id('A', 'constant'), '+', literal(1)))
			),
			constantsBlock('right', 20, useLine(21, 'base'), useLine(22, 'base'), constLine(23, 'C', literal(3))),
			constantsBlock(
				'sink',
				30,
				useLine(31, 'left'),
				useLine(32, 'right'),
				useLine(33, 'left'),
				constLine(34, 'SUM', expression(id('B', 'constant'), '+', id('C', 'constant')))
			),
		]);

		expect(namespaces.sink).toEqual({
			A: { value: 1, isInteger: true },
			B: { value: 2, isInteger: true },
			C: { value: 3, isInteger: true },
			SUM: { value: 5, isInteger: true },
		});
	});

	it('keeps line order when repeated imports and same-name blocks overwrite constants', () => {
		const { namespaces } = resolveBlocks([
			constantsBlock('first', 0, constLine(1, 'X', literal(1))),
			constantsBlock('second', 10, constLine(11, 'X', literal(2))),
			constantsBlock(
				'merged',
				20,
				useLine(21, 'first'),
				constLine(22, 'FROM_FIRST', id('X', 'constant')),
				useLine(23, 'second'),
				constLine(24, 'FROM_SECOND', id('X', 'constant'))
			),
			constantsBlock('consumer', 30, useLine(31, 'merged')),
			constantsBlock('merged', 40, useLine(41, 'first'), constLine(42, 'LATER', id('X', 'constant'))),
		]);

		expect(namespaces.merged).toEqual({
			X: { value: 1, isInteger: true },
			FROM_FIRST: { value: 1, isInteger: true },
			FROM_SECOND: { value: 2, isInteger: true },
			LATER: { value: 1, isInteger: true },
		});
		expect(namespaces.consumer).toEqual(namespaces.merged);
	});

	it('waits on the target of nested passes and accepts provided namespaces', () => {
		const { namespaces } = resolveConstants(
			{
				ast: {
					modules: [],
					constants: [
						constantsBlock('env', 0, useLine(1, 'host')),
						constantsBlock('a/b/local', 10, useLine(11, 'a/b/inner'), useLine(12, 'a/outer')),
					],
					functions: [],
				},
				projectConstantNamespaceScopes: [
					{ groupPath: 'a', parentGroupPath: '', passes: [passLine(1, 'env', 'outer')] },
					{ groupPath: 'a/b', parentGroupPath: 'a', passes: [passLine(1, 'outer', 'inner')] },
				],
			},
			{ namespaces: { host: { RATE: { value: 48_000, isInteger: true } } } }
		);

		expect(namespaces['a/b/local']).toEqual({ RATE: { value: 48_000, isInteger: true } });
		expect(namespaces['a/b/inner']).toBe(namespaces.env);
	});

	it.each([
		{
			name: 'a self import',
			blocks: () => [constantsBlock('ok', 0), constantsBlock('self', 10, useLine(11, 'self'))],
			lineNumber: 11,
		},
		{
			name: 'a cycle after a resolved import',
			blocks: () => [
				constantsBlock('ok', 0),
				constantsBlock('a', 10, useLine(11, 'ok'), useLine(12, 'b')),
				constantsBlock('b', 20, useLine(21, 'a')),
			],
			lineNumber: 12,
		},
		{
			name: 'a consumer declared before the missing target it depends on',
			blocks: () => [constantsBlock('a', 0, useLine(1, 'b')), constantsBlock('b', 10, useLine(11, 'missing'))],
			lineNumber: 1,
		},
		{
			name: 'a missing target behind a resolved chain',
			blocks: () => [...chain(3), constantsBlock('last', 90, useLine(91, 'c2'), useLine(92, 'missing'))],
			lineNumber: 92,
		},
	])('locates the unresolved use of $name', ({ blocks, lineNumber }) => {
		expect(getDiagnostic(() => resolveBlocks(blocks()))).toEqual(
			constantDiagnostic(ConstantResolverErrorCode.UNRESOLVED_NAMESPACE, lineNumber)
		);
	});

	it('reports a bad constant before a blocked use, but not one after it', () => {
		const badLine = constLine(1, 'BAD', id('UNKNOWN', 'constant'));
		const blocked = useLine(2, 'missing');

		expect(getDiagnostic(() => resolveBlocks([constantsBlock('a', 0, badLine, blocked)]))).toEqual(
			constantDiagnostic(ConstantResolverErrorCode.UNRESOLVED_CONSTANT_VALUE, 1)
		);
		expect(getDiagnostic(() => resolveBlocks([constantsBlock('a', 0, blocked, badLine)]))).toEqual(
			constantDiagnostic(ConstantResolverErrorCode.UNRESOLVED_NAMESPACE, 2)
		);
	});

	const bad = (lineNumber: number) => constLine(lineNumber, 'BAD', id('UNKNOWN', 'constant'));

	it.each([
		{
			name: 'later in the source when both unblock in the same sweep',
			blocks: [
				constantsBlock('base', 0),
				constantsBlock('a', 10, useLine(11, 'base'), bad(12)),
				constantsBlock('b', 20, useLine(21, 'c'), bad(22)),
				constantsBlock('c', 30, useLine(31, 'base')),
			],
			lineNumber: 22,
		},
		{
			name: 'that unblocks in the earlier sweep',
			blocks: [
				constantsBlock('base', 0),
				constantsBlock('a', 10, useLine(11, 'c'), bad(12)),
				constantsBlock('c', 20, useLine(21, 'base')),
				constantsBlock('b', 30, useLine(31, 'c'), bad(32)),
			],
			lineNumber: 12,
		},
	])('reports the bad constant $name', ({ blocks, lineNumber }) => {
		expect(getDiagnostic(() => resolveBlocks(blocks))).toEqual(
			constantDiagnostic(ConstantResolverErrorCode.UNRESOLVED_CONSTANT_VALUE, lineNumber)
		);
	});
});
