import type { EditorProjectSnapshot } from './projectSnapshot';
import type { EditorCodeBlock, ParsedDirectiveRecord, ProjectLevel } from './types';

/** Source for an inserted block, independent of its eventual pixel layout. Positions belong in source directives. */
export interface ProjectSourceBlock {
	code: readonly string[];
	entry?: string;
	childLevel?: {
		entries: readonly string[];
		blocks: readonly ProjectSourceBlock[];
	};
}

/** Final intended changes to the attached project tree. Callers supply attached targets; read-only writes and attempts to create reserved environment blocks are ignored. */
export interface ProjectEditPlan {
	updates?: readonly {
		codeBlock: EditorCodeBlock;
		code?: readonly string[];
		/** Requested execution entry, applicable to modules and project groups in the settled source. */
		entry?: string;
	}[];
	inserts?: readonly { targetLevel: ProjectLevel; source: ProjectSourceBlock }[];
	/** Repeated deletes and deletes covered by an ancestor deletion are idempotent. */
	deletes?: readonly EditorCodeBlock[];
}

export interface ProjectEditResult {
	changed: boolean;
	/** Newly attached top-level blocks, in insertion order. */
	insertedBlocks: EditorCodeBlock[];
}

export interface ProjectEditOptions {
	/** Group edits into a typing burst by default, or record one immediate undo step. */
	history?: 'debounced' | 'checkpoint';
}

/** Edit one argument of a current directive record in an attached block. Indexes refer to the original arguments. */
export interface DirectiveArgumentEdit {
	codeBlock: EditorCodeBlock;
	directive: ParsedDirectiveRecord;
	argumentIndex: number;
	/** Replace the source token so undo can restore its previous reference and value. */
	replaceReference?: boolean;
	/** Replacement token; omit to remove an existing argument. An index at the end appends an argument. */
	value?: string;
}

/** Synchronous project mutation and settlement. Callers own edit-mode policy; the compiler validates the source. */
export interface ProjectTransactions {
	apply(plan: ProjectEditPlan, options?: ProjectEditOptions): ProjectEditResult;
	/** Edit directive arguments in one transaction. By default existing references update in place outside history. */
	setDirectiveArguments(edits: readonly DirectiveArgumentEdit[], options?: ProjectEditOptions): boolean;
	/** Capture immutable authored source and retained draft facts, sharing the editor's owned source arrays. */
	capture(): EditorProjectSnapshot;
	/** Restore immutable authored source through the ordinary mutation and settlement path. */
	restore(snapshot: EditorProjectSnapshot): void;
}
