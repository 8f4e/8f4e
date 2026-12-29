/**
 * Shared types used across multiple features in editor-state.
 * These types do not belong to any single feature and are used by multiple subsystems.
 */

import type { ProjectGroupPath } from '@8f4e/language-spec';
import type { EditorCodeBlock } from '../features/code-blocks/types';
import type { EditorEventArguments, EditorEventPayload } from './events';

/**
 * Generic size dimensions used across features.
 */
export interface Size {
	width: number;
	height: number;
}

/**
 * Generic x,y position coordinates used across features.
 */
export interface Position {
	x: number;
	y: number;
}

/**
 * Grid coordinates represent logical cell positions in the editor grid.
 * These are distinct from pixel coordinates used at runtime.
 */
export interface GridCoordinates {
	x: number;
	y: number;
}

export interface EventSubscriptionOptions {
	/** Run in the capture phase of this layer, or before unlayered normal listeners. */
	capture?: boolean;
	/** UI handlers run from higher layers to lower layers, newest registration first within each phase.
	 * Unlayered listeners retain capture/normal registration order after the UI layers.
	 */
	layer?: number;
}

/**
 * Event dispatcher interface for managing event subscriptions and dispatching.
 * Used throughout the editor for decoupled communication between features.
 */
export interface EventDispatcher {
	on: <Name extends string, Payload = unknown>(
		eventName: Name,
		callback: (event: EditorEventPayload<Name, Payload>) => void,
		options?: EventSubscriptionOptions
	) => void;
	off: <Name extends string, Payload = unknown>(
		eventName: Name,
		callback: (event: EditorEventPayload<Name, Payload>) => void
	) => void;
	dispatch: <Name extends string, Payload = unknown>(
		eventName: Name,
		...args: EditorEventArguments<Name, Payload, EventDispatchOptions>
	) => void;
}

export interface EventDispatchOptions {
	/** Deliver one phase only; omitted means capture followed by ordinary listeners. */
	phase?: 'capture' | 'normal';
}

/**
 * Device-independent pointer input translated by browser input adapters.
 */
export interface InternalPointerEvent {
	x: number;
	y: number;
	movementX: number;
	movementY: number;
	buttons: number;
	stopPropagation: boolean;
	/** A guard rejected the press before any control could claim it. */
	blocked?: boolean;
	canvasWidth: number;
	canvasHeight: number;
	/** Alt/Option key modifier state */
	altKey: boolean;
}

export interface CodeBlockPointerDownEvent {
	x: number;
	y: number;
	buttons: number;
	relativeX: number;
	relativeY: number;
	codeBlock: EditorCodeBlock;
	/** A control sets this when it takes ownership of the pointer. */
	stopPropagation: boolean;
}

/**
 * A raw source error contributed to shared editor state.
 */
export interface CodeError {
	lineNumber?: number;
	message: string;
	/** Creation index of the code block that owns the error, unique only within its project level. */
	codeBlockId?: number;
	/** Path of the project level that contains the block. Required to locate `codeBlockId`. */
	projectPath?: ProjectGroupPath;
}
