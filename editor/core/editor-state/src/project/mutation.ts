import type { EditorCodeBlock, ProjectLevel } from '@8f4e/editor-state-types';
import { isOrdinaryCommentLine } from '../directives/directiveRecords';

interface SourceBefore {
	code: readonly string[];
	entry: string | undefined;
}

/** Record the changes made during a transaction, before settlement and publication. */
export interface Mutation {
	before: Map<EditorCodeBlock, SourceBefore>;
	insertedBlocks: EditorCodeBlock[];
	collections: Set<ProjectLevel>;
	longArgumentChanged?: boolean;
	placeProject?: ProjectLevel;
}

export function sameSource(first: readonly string[], second: readonly string[]): boolean {
	return first.length === second.length && first.every((line, index) => line === second[index]);
}

function sourceAffectsCompilation(before: readonly string[], after: readonly string[]): boolean {
	return (
		before.length !== after.length ||
		before.some(
			(line, index) => line !== after[index] && (!isOrdinaryCommentLine(line) || !isOrdinaryCommentLine(after[index]))
		)
	);
}

export function rememberSource(mutation: Mutation, block: EditorCodeBlock): void {
	if (!mutation.before.has(block)) mutation.before.set(block, { code: block.code, entry: block.entry });
}

export function setSource(mutation: Mutation, block: EditorCodeBlock, code: readonly string[]): boolean {
	if (sameSource(code, block.code)) return false;
	rememberSource(mutation, block);
	block.code = code;
	return true;
}

export function collectChanges(mutation: Mutation) {
	let compilation = mutation.collections.size > 0;
	let changed = compilation || mutation.longArgumentChanged === true;
	for (const [block, before] of mutation.before) {
		if (!sameSource(before.code, block.code)) {
			changed = true;
			compilation ||= sourceAffectsCompilation(before.code, block.code);
		} else {
			block.code = before.code;
		}
		if (before.entry !== block.entry) {
			changed = true;
			compilation = true;
		}
	}
	return { changed, compilation };
}
