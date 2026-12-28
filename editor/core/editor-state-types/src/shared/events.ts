import type { ProjectObjectModel } from '@8f4e/language-spec';
import type { CodeBlockLayoutsChangedEvent, FocusedGapKeyDownEvent } from '../features/code-blocks/layout';
import type { EditorCodeBlock, ProjectLevel } from '../features/code-blocks/types';
import type { ProgramArtifacts } from '../features/program-compiler/types';
import type { Position } from './types';

/** Core lifecycle notifications. Plugin action names remain open and infer payloads from their handlers. */
export interface EditorLifecycleEvents {
	/** Prepare initial project source before the font atlas or grid becomes available. Handlers must not await rendering or geometry. */
	prepareInitialProject: void;
	/** Initial project, grid, and viewport have settled and the first frame has drawn. */
	ready: void;
	dispose: void;
	beforeProjectEdit: void;
	/** Replace the project. Only a trusted session restore supplies a previously saved project ID. */
	loadProject: { project: ProjectObjectModel; projectId?: string };
	/** Start of replacement; the outgoing tree and derived configuration are current. Synchronous contributions settle with the replacement. */
	projectWillReplace: void;
	/** Parsed project source and resolved config are current. Synchronous contributions settle before generated source and project completion. */
	projectDirectivesChanged: { sourceChanged: boolean; configChanged: boolean };
	/** Group navigation switched the active level. The destination viewport is placed after this notification. */
	projectLevelNavigated: { level: ProjectLevel };
	compilationSucceeded: ProgramArtifacts;
	codeBlockLayoutContributionsChanged: { codeBlock?: EditorCodeBlock };
	codeBlockLayoutsChanged: CodeBlockLayoutsChangedEvent;
	focusedGapKeyDown: FocusedGapKeyDownEvent;
	gridSizeChanged: void;
	/** Resolve first-visit placement after the destination project source and layout have settled. */
	resolveInitialProjectViewport: { level: ProjectLevel; position: Position };
	/** The logical viewport has reached the supplied coordinates. The source describes the operation, not timing. */
	viewportChanged: { previousX: number; previousY: number; x: number; y: number; source?: 'navigation' | 'pan' };
}

export type EditorEventPayload<Name extends string, Payload = unknown> = Name extends keyof EditorLifecycleEvents
	? EditorLifecycleEvents[Name]
	: Payload;

export type EditorEventArguments<Name extends string, Payload = unknown, Options = never> =
	void extends EditorEventPayload<Name, Payload>
		? [eventObject?: EditorEventPayload<Name, Payload>, options?: Options]
		: [eventObject: EditorEventPayload<Name, Payload>, options?: Options];
