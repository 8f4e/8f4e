import { syntaxErrorAt } from '@8f4e/compiler-diagnostics';
import { type DiagnosticSource, isValidModuleName, type ProjectEntryExposure } from '@8f4e/language-spec';
import { SyntaxErrorCode } from '@8f4e/tokenizer';

type EntryExposureDeclaration = Omit<ProjectEntryExposure, 'lineNumber'>;

/** Parses a group entry exposure; targets stay local or name a direct child's public entry. */
export function parseProjectEntryExposureLine(
	line: string,
	lineNumber: number,
	diagnosticSource: DiagnosticSource = { kind: 'document' }
): EntryExposureDeclaration {
	const [instruction, name, kind, target, ...extra] = line.split(';', 1)[0].trim().split(/\s+/);
	const parts = target?.split(':') ?? [];
	if (
		instruction !== 'expose' ||
		!isValidModuleName(name ?? '') ||
		kind !== 'entry' ||
		parts.length < 1 ||
		parts.length > 2 ||
		!parts.every(isValidModuleName) ||
		extra.length > 0
	) {
		throw syntaxErrorAt(
			SyntaxErrorCode.INVALID_BLOCK_STRUCTURE,
			'Expected "expose <name> entry <localEntry|child:exposedEntry>"',
			diagnosticSource,
			{ lineNumber: lineNumber - 1, instruction: 'expose' }
		);
	}
	return {
		name,
		target:
			parts.length === 1
				? { kind: 'local-entry', name: parts[0] }
				: { kind: 'exposed-entry', groupName: parts[0], publicName: parts[1] },
	};
}

/** Reads complete entry exposures for live editor projections. */
export function tryParseProjectEntryExposureLine(line: string): EntryExposureDeclaration | undefined {
	if (!/^\s*expose\s+\S+\s+entry(?:\s|$)/.test(line)) return undefined;
	try {
		return parseProjectEntryExposureLine(line, 1);
	} catch {
		return undefined;
	}
}
