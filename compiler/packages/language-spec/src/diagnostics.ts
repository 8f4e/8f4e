import type { ProjectEntryName, ProjectGroupPath } from './project';

/** Source ownership is explicit even before a document has been divided into blocks. */
export type DiagnosticSource =
	| { readonly kind: 'document' }
	| { readonly kind: 'block'; readonly projectBlockId: number; readonly projectGroupPath: ProjectGroupPath }
	| {
			readonly kind: 'include-file';
			readonly includeId: string;
			/** Present when this file was loaded through a project declaration. */
			readonly includeSite?: {
				readonly projectBlockId: number;
				readonly projectGroupPath: ProjectGroupPath;
				readonly lineNumber: number;
			};
	  }
	| {
			readonly kind: 'include';
			readonly includeId: string;
			readonly symbolName: string;
			readonly projectGroupPath: ProjectGroupPath;
			readonly includeSite: { readonly projectBlockId: number; readonly lineNumber: number };
	  };

/** Zero-based line in the identified document, block, or include source. */
export type LineDiagnosticLocation = DiagnosticSource & { readonly lineNumber: number };

/** An entry-table declaration, which has a name and scope but no code-block row. */
export interface ProjectEntryDiagnosticLocation {
	readonly kind: 'project-entry';
	readonly projectGroupPath: ProjectGroupPath;
	readonly entryName: ProjectEntryName;
}

export type DiagnosticLocation = LineDiagnosticLocation | ProjectEntryDiagnosticLocation;

/** Source line supplied to diagnostic construction after syntax has identified its position. */
export interface CompilerDiagnosticLine {
	readonly diagnosticSource: DiagnosticSource;
	readonly lineNumber: number;
	readonly instruction?: string;
	readonly arguments?: readonly unknown[];
}

/** Serializable compiler diagnostic shared across syntax and semantic stages. */
export interface SourceDiagnostic {
	readonly kind: 'source';
	readonly domain: 'syntax' | 'semantic' | 'include';
	/** Numeric code from the registry identified by domain: ErrorCode, SyntaxErrorCode, or IncludeErrorCode. */
	readonly code: number;
	readonly message: string;
	readonly location: DiagnosticLocation;
	readonly instruction?: string;
	readonly symbol?: string;
}

/** Unexpected failures retain debugging context without inventing a source position. */
export interface InternalCompilerDiagnostic {
	readonly kind: 'internal';
	readonly message: string;
	readonly stage: string;
	readonly stack?: string;
	readonly location?: DiagnosticLocation;
}

/** Complete, serializable diagnostic shared by compiler hosts and worker transports. */
export type CompilerDiagnostic = SourceDiagnostic | InternalCompilerDiagnostic;
