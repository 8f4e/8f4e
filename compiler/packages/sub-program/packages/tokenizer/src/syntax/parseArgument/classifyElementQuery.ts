import { ArgumentType, type ElementQueryKind, type MetadataQueryIdentifier } from '@8f4e/language-spec';
import { SyntaxErrorCode, SyntaxIssue } from '../syntaxError';

function isElementQueryKind(name: string): name is ElementQueryKind {
	return name === 'count' || name === 'sizeof' || name === 'max' || name === 'min';
}

/** Classifies local, intermodular, and pointee metadata queries. */
export function classifyElementQuery(value: string): MetadataQueryIdentifier | null {
	if (!value.endsWith(')')) return null;
	const open = value.indexOf('(');
	if (open === -1) return null;
	const query = value.slice(0, open);
	if (!isElementQueryKind(query)) return null;

	const targetMemoryId = value.slice(open + 1, -1);
	if (targetMemoryId.trim().length === 0) {
		throw new SyntaxIssue(SyntaxErrorCode.INVALID_IDENTIFIER, `Metadata query target is missing: ${value}`);
	}

	const intermodule = parseIntermodularElementQuery(targetMemoryId);
	if (intermodule) {
		return {
			type: ArgumentType.IDENTIFIER,
			value,
			referenceKind: 'metadata-query',
			query,
			scope: 'intermodule',
			...intermodule,
			dereferenceDepth: 0,
		};
	}

	if (targetMemoryId.startsWith('*')) {
		return {
			type: ArgumentType.IDENTIFIER,
			value,
			referenceKind: 'metadata-query',
			query,
			scope: 'local',
			targetMemoryId: getPointeeQueryTarget(value, targetMemoryId),
			dereferenceDepth: 1,
		};
	}

	return {
		type: ArgumentType.IDENTIFIER,
		value,
		referenceKind: 'metadata-query',
		query,
		scope: 'local',
		targetMemoryId,
		dereferenceDepth: 0,
	};
}

function getPointeeQueryTarget(value: string, targetMemoryId: string): string {
	const pointeeTargetMemoryId = targetMemoryId.slice(1);
	if (pointeeTargetMemoryId.trim().length === 0) {
		throw new SyntaxIssue(SyntaxErrorCode.INVALID_IDENTIFIER, `Pointee metadata query target is missing: ${value}`);
	}

	return pointeeTargetMemoryId;
}

function parseIntermodularElementQuery(value: string): { targetModuleId: string; targetMemoryId: string } | null {
	const colonIndex = value.indexOf(':');
	if (colonIndex === -1 || value.indexOf(':', colonIndex + 1) !== -1) {
		return null;
	}

	const targetModuleId = value.slice(0, colonIndex);
	const targetMemoryId = value.slice(colonIndex + 1);
	if (!isValidElementReferenceName(targetModuleId) || !isValidElementReferenceName(targetMemoryId)) {
		return null;
	}

	return { targetModuleId, targetMemoryId };
}

function isValidElementReferenceName(value: string): boolean {
	if (value.length === 0) {
		return false;
	}

	for (let index = 0; index < value.length; index++) {
		const char = value[index];
		if (char === ':' || char === '(' || char === ')' || char.trim() === '') {
			return false;
		}
	}

	return true;
}
