import { type ArgumentIdentifier, ArgumentType } from '@8f4e/language-spec';
import { SyntaxErrorCode, SyntaxIssue } from '../syntaxError';

type ElementQueryKind = 'count' | 'word-size' | 'max' | 'min';

function getElementQueryKind(name: string): ElementQueryKind | undefined {
	switch (name) {
		case 'count':
		case 'max':
		case 'min':
			return name;
		case 'sizeof':
			return 'word-size';
	}
}

/** Classifies local, intermodular, and pointee metadata queries. */
export function classifyElementQuery(value: string): ArgumentIdentifier | null {
	if (!value.endsWith(')')) return null;
	const open = value.indexOf('(');
	if (open === -1) return null;
	const kind = getElementQueryKind(value.slice(0, open));
	if (!kind) return null;

	const targetMemoryId = value.slice(open + 1, -1);
	if (targetMemoryId.trim().length === 0) {
		throw new SyntaxIssue(SyntaxErrorCode.INVALID_IDENTIFIER, `Metadata query target is missing: ${value}`);
	}

	const intermodule = parseIntermodularElementQuery(targetMemoryId);
	if (intermodule) {
		return {
			type: ArgumentType.IDENTIFIER,
			value,
			referenceKind: `intermodular-element-${kind}`,
			scope: 'intermodule',
			...intermodule,
		};
	}

	if (targetMemoryId.startsWith('*')) {
		return {
			type: ArgumentType.IDENTIFIER,
			value,
			referenceKind: `pointee-element-${kind}`,
			scope: 'local',
			targetMemoryId: getPointeeQueryTarget(value, targetMemoryId),
			isPointee: true,
		};
	}

	return {
		type: ArgumentType.IDENTIFIER,
		value,
		referenceKind: `element-${kind}`,
		scope: 'local',
		targetMemoryId,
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
