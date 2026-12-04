import type {
	EditorEventArguments,
	EventDispatcher,
	EventDispatchOptions,
	EventSubscriptionOptions,
} from '@8f4e/editor-state-types';

export type EventHandler<T> = (event: T) => void;

export interface EventObject {
	stopPropagation?: boolean;
}

export type { EventDispatcher } from '@8f4e/editor-state-types';

interface DisposableEventDispatcher extends EventDispatcher {
	dispatchAsync: <Name extends string, Payload = unknown>(
		type: Name,
		...args: EditorEventArguments<Name, Payload>
	) => Promise<void>;
	dispose: () => void;
}

type Phase = 'capture' | 'normal';
type Subscription = { handler: EventHandler<unknown>; phase: Phase; layer?: number };
const PHASES = ['capture', 'normal'] as const;

export default function events(): DisposableEventDispatcher {
	const subscriptions: Record<string, Subscription[]> = {};

	function on<T>(eventName: string, callback: EventHandler<T>, options: EventSubscriptionOptions = {}): void {
		(subscriptions[eventName] ??= []).push({
			handler: callback as EventHandler<unknown>,
			phase: options.capture ? 'capture' : 'normal',
			layer: options.layer,
		});
	}

	function off<T>(eventName: string, callback: EventHandler<T>): void {
		const listeners = subscriptions[eventName];
		if (!listeners) return;
		for (const phase of PHASES) {
			const index = listeners.findIndex(
				subscription => subscription.phase === phase && subscription.handler === callback
			);
			if (index !== -1) listeners.splice(index, 1);
		}
	}

	function dispatch(
		type: string,
		eventObject?: unknown,
		options: EventDispatchOptions = {},
		pending?: Array<void | Promise<void>>
	): void {
		const listeners = subscriptions[type];
		if (!listeners) return;

		const deliver = (snapshot: Subscription[]): boolean => {
			for (const { handler } of snapshot) {
				if (eventObject && (eventObject as EventObject).stopPropagation) return false;
				const result = handler(eventObject);
				pending?.push(result);
			}
			return true;
		};
		// Snapshot UI registrations together. Stable sorting preserves reverse registration order within a layer and phase.
		const layered = listeners
			.filter(listener => listener.layer !== undefined && (!options.phase || listener.phase === options.phase))
			.reverse()
			.sort((a, b) => b.layer! - a.layer! || Number(a.phase === 'normal') - Number(b.phase === 'normal'));
		if (!deliver(layered)) return;

		// Read each ordinary phase when reached, preserving listeners added by the capture phase.
		for (const phase of PHASES) {
			if (options.phase && options.phase !== phase) continue;
			if (!deliver(listeners.filter(listener => listener.layer === undefined && listener.phase === phase))) return;
		}
	}

	const dispatchAsync: DisposableEventDispatcher['dispatchAsync'] = async (type, ...args) => {
		const pending: Array<void | Promise<void>> = [];
		dispatch(type, args[0], {}, pending);
		await Promise.all(pending);
	};

	function dispose(): void {
		for (const listeners of Object.values(subscriptions)) listeners.length = 0;
	}

	return { on, off, dispatch, dispatchAsync, dispose };
}
