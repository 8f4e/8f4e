import type { SourceDiagnostic } from '@8f4e/language-spec';
import { describe, expect, expectTypeOf, it } from 'vitest';
import { CompilerError, serializeDiagnostic, withAsyncCompilerStage, withCompilerStage } from './compilerError';

const diagnostic = {
	kind: 'source',
	domain: 'semantic',
	code: 1,
	message: 'Unknown value',
	location: { kind: 'block', projectBlockId: 7, projectGroupPath: 'audio', lineNumber: 3 },
	instruction: 'push',
} satisfies SourceDiagnostic;

describe('compiler diagnostics', () => {
	it('publishes the supplied diagnostic and reuses it during serialization', () => {
		const error = new CompilerError(diagnostic);
		expect(error.diagnostic).toBe(diagnostic);
		expect(serializeDiagnostic(error, 'compile')).toBe(error.diagnostic);
	});

	it('exposes readonly fields even when the constructor infers its kind from a writable input', () => {
		const input = {
			...diagnostic,
			location: {
				kind: 'include-file' as const,
				includeId: 'math',
				lineNumber: 1,
				includeSite: { projectBlockId: 7, projectGroupPath: 'audio', lineNumber: 3 },
			},
		};
		const error = new CompilerError(input);
		const check = () => {
			// @ts-expect-error The constructor publishes the readonly diagnostic type.
			error.diagnostic.message = 'changed';
			const location = error.diagnostic.location;
			if (location.kind === 'include-file' && location.includeSite) {
				// @ts-expect-error Nested include sites are readonly.
				location.includeSite.lineNumber = 99;
			}
		};
		expectTypeOf(error.diagnostic).toMatchTypeOf<SourceDiagnostic>();
		expectTypeOf(check).toBeFunction();
	});

	it('retains transported internal failures without inventing source positions', () => {
		const original = new Error('Unexpected failure');
		const serialized = serializeDiagnostic(original, 'memory planning');
		expect(serialized).toEqual({
			kind: 'internal',
			message: 'Unexpected failure',
			stage: 'memory planning',
			stack: original.stack,
		});
		expect(serializeDiagnostic(new CompilerError(serialized), 'worker')).toBe(serialized);
		expect(serialized).not.toHaveProperty('location');
	});

	it('records the available location when an unexpected failure happens during a source operation', () => {
		expect(serializeDiagnostic('unexpected value', 'lowering', diagnostic.location)).toEqual({
			kind: 'internal',
			message: 'unexpected value',
			stage: 'lowering',
			location: diagnostic.location,
		});
	});
	it('adds a known location by creating a new record for a transported internal diagnostic', () => {
		const original = serializeDiagnostic(new Error('Loading failed'), 'include fetch');
		const error = new CompilerError(original);
		const location = { ...diagnostic.location };
		const snapshot = serializeDiagnostic(error, 'outer', location);
		expect(snapshot).toEqual({ ...original, location: diagnostic.location });
		expect(snapshot.location).toBe(location);
		expect(snapshot).not.toBe(original);
		expect(error.diagnostic).not.toHaveProperty('location');
	});

	describe.each([
		{ name: 'synchronous', boundary: withCompilerStage },
		{ name: 'asynchronous', boundary: withAsyncCompilerStage },
	])('$name stage boundaries', ({ boundary }) => {
		it('adds a missing location while preserving the original failure details and cause', async () => {
			const original = serializeDiagnostic(new Error('Loading failed'), 'include fetch');
			const error = new CompilerError(original);
			await expect(async () =>
				boundary(
					'include loading',
					() => {
						throw error;
					},
					diagnostic.location
				)
			).rejects.toMatchObject({
				cause: error,
				diagnostic: { ...original, location: diagnostic.location },
			});
			expect(error.diagnostic).toEqual(original);
		});

		it.each([diagnostic, serializeDiagnostic(new Error('Located failure'), 'inner', diagnostic.location)])(
			'preserves an already located $kind error',
			async locatedDiagnostic => {
				const error = new CompilerError(locatedDiagnostic);
				expect(serializeDiagnostic(error, 'outer', { kind: 'document', lineNumber: 10 })).toBe(locatedDiagnostic);
				await expect(async () =>
					boundary(
						'outer',
						() => {
							throw error;
						},
						{ kind: 'document', lineNumber: 10 }
					)
				).rejects.toBe(error);
			}
		);
	});

	it('keeps the original failing phase and cause through outer stage boundaries', () => {
		const cause = new Error('Broken invariant');
		try {
			withCompilerStage('outer', () =>
				withCompilerStage('memory planning', () => {
					throw cause;
				})
			);
			throw new Error('Expected stage failure');
		} catch (error) {
			expect(error).toBeInstanceOf(CompilerError);
			expect((error as Error).cause).toBe(cause);
			expect(serializeDiagnostic(error, 'transport')).toMatchObject({
				kind: 'internal',
				stage: 'memory planning',
				message: cause.message,
			});
		}
	});
});
