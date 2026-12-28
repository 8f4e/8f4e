import { ErrorCode } from '@8f4e/language-spec';
import { describe, expect, it } from 'vitest';
import { diagnosticToCodeError } from './diagnostic-presentation';

describe('diagnostic presentation', () => {
	it('presents a named project-entry diagnostic as a project error without inventing a code-block target', () => {
		const message = 'Root entry name "initDefaults" is reserved for a compiler-generated export.';
		expect(
			diagnosticToCodeError({
				kind: 'source',
				domain: 'semantic',
				code: ErrorCode.RESERVED_ROOT_ENTRY_NAME,
				message,
				instruction: 'entry',
				location: { kind: 'project-entry', projectGroupPath: '', entryName: 'initDefaults' },
			})
		).toEqual({ message });
	});

	it('presents the supplied block identity and row directly for an exposure failure', () => {
		expect(
			diagnosticToCodeError({
				kind: 'source',
				domain: 'semantic',
				code: 73,
				message: 'Undeclared exposure target',
				instruction: 'expose',
				location: { kind: 'block', projectBlockId: 12, projectGroupPath: 'outer', lineNumber: 4 },
			})
		).toEqual({ message: 'Undeclared exposure target', codeBlockId: 12, projectPath: 'outer', lineNumber: 4 });
	});
	it('targets the include declaration for file-level validation failures', () => {
		expect(
			diagnosticToCodeError({
				kind: 'source',
				domain: 'syntax',
				code: 2,
				message: 'Too many arguments for #export.',
				location: {
					kind: 'include-file',
					includeId: 'std/test',
					lineNumber: 7,
					includeSite: { projectBlockId: 23, projectGroupPath: 'audio', lineNumber: 2 },
				},
			})
		).toEqual({
			codeBlockId: 23,
			projectPath: 'audio',
			lineNumber: 2,
			message: 'std/test:8: Too many arguments for #export.',
		});
	});

	it('retains the file and row when no project declaration is available', () => {
		expect(
			diagnosticToCodeError({
				kind: 'source',
				domain: 'syntax',
				code: 2,
				message: 'Too many arguments for #export.',
				location: { kind: 'include-file', includeId: 'std/test', lineNumber: 7 },
			})
		).toEqual({ message: 'std/test:8: Too many arguments for #export.' });
	});

	it('targets an include declaration while retaining the included source in the message', () => {
		expect(
			diagnosticToCodeError({
				kind: 'source',
				domain: 'semantic',
				code: 1,
				message: 'Unknown value',
				location: {
					kind: 'include',
					includeId: 'std/test',
					symbolName: 'helper',
					projectGroupPath: 'audio',
					lineNumber: 7,
					includeSite: { projectBlockId: 23, lineNumber: 2 },
				},
			})
		).toEqual({ codeBlockId: 23, projectPath: 'audio', lineNumber: 2, message: 'std/test (helper): Unknown value' });
	});
	it('keeps unexpected failures visible without inventing a source target', () => {
		expect(diagnosticToCodeError({ kind: 'internal', message: 'Worker failed', stage: 'compilation' })).toEqual({
			message: 'Internal compiler error (compilation): Worker failed',
		});
	});
});
