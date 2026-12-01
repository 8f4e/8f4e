import { EventEmitter } from 'node:events';
import type { EditorPluginContext } from '@8f4e/editor-core';
import { afterEach, expect, it, vi } from 'vitest';
import { createPwaUpdatesPlugin } from './index';

class Worker extends EventTarget {
	state: ServiceWorkerState = 'installing';
	postMessage = vi.fn();
}

class Registration extends EventTarget {
	active: Worker | null = new Worker();
	waiting: Worker | null = null;
	installing: Worker | null = null;
}

const cleanups: Array<() => void> = [];
afterEach(() => {
	while (cleanups.length) cleanups.pop()!();
});

function setup(registration = new Registration(), ready = Promise.resolve(registration)) {
	const emitter = new EventEmitter();
	const dispatch = vi.fn((name: string, payload?: unknown) => emitter.emit(name, payload));
	const removeMenu = vi.fn();
	const registerItem = vi.fn((_slot: string, _provider: () => unknown) => removeMenu);
	const addLoading = vi.fn<EditorPluginContext['loading']['add']>(() => ({
		done: vi.fn(),
		fail: vi.fn(),
		cancel: vi.fn(),
	}));
	const dispose = createPwaUpdatesPlugin({
		serviceWorker: { ready: ready as unknown as Promise<ServiceWorkerRegistration> },
	}).setup({
		events: { on: emitter.on.bind(emitter), off: emitter.off.bind(emitter), dispatch },
		loading: { add: addLoading },
		menus: { registerItem },
	} as unknown as EditorPluginContext);
	cleanups.push(dispose);
	return {
		registration,
		dispatch,
		addLoading,
		loadingHandle: (attempt = 0) => addLoading.mock.results[attempt].value,
		removeMenu,
		menu: () => registerItem.mock.calls[0][1](),
		dialogs: () => dispatch.mock.calls.filter(([name]) => name === 'addDialog'),
		dispose,
	};
}

it('keeps the initial installation silent', async () => {
	const registration = new Registration();
	const worker = new Worker();
	registration.active = null;
	registration.installing = worker;
	let resolveReady!: (registration: Registration) => void;
	const ready = new Promise<Registration>(resolve => {
		resolveReady = resolve;
	});
	const test = setup(registration, ready);
	await Promise.resolve();
	registration.dispatchEvent(new Event('updatefound'));
	expect(test.dialogs()).toEqual([]);
	expect(test.menu()).toBeUndefined();
	expect(test.addLoading).not.toHaveBeenCalled();
	registration.installing = null;
	registration.active = worker;
	worker.state = 'activating';
	resolveReady(registration);
	await Promise.resolve();
	worker.state = 'activated';
	worker.dispatchEvent(new Event('statechange'));
	test.dispatch('applyPwaUpdate');
	expect(test.dialogs()).toEqual([]);
	expect(test.addLoading).not.toHaveBeenCalled();
});

it('shows an already waiting update without activating it', async () => {
	const registration = new Registration();
	const waiting = new Worker();
	registration.waiting = waiting;
	const test = setup(registration);
	await Promise.resolve();
	expect(test.dialogs()).toEqual([
		[
			'addDialog',
			{
				id: 'pwa-update',
				title: 'Update available',
				text: expect.stringContaining('all open 8f4e windows'),
				buttons: [{ title: 'Reload', action: 'applyPwaUpdate' }, { title: 'Later' }],
			},
		],
	]);
	expect(test.addLoading).not.toHaveBeenCalled();
	expect(waiting.postMessage).not.toHaveBeenCalled();
	expect(test.menu()).toEqual({ title: 'Reload to update', action: 'showPwaUpdate', close: true });
	test.dispatch('showPwaUpdate');
	expect(test.dialogs()).toHaveLength(2);
	test.dispatch('applyPwaUpdate');
	test.dispatch('applyPwaUpdate');
	expect(waiting.postMessage).toHaveBeenCalledExactlyOnceWith({ type: 'SKIP_WAITING' });
});

it('shows only a loading indicator during the download and announces readiness once', async () => {
	const test = setup();
	await Promise.resolve();
	const old = new Worker();
	test.registration.installing = old;
	test.registration.dispatchEvent(new Event('updatefound'));
	test.dispatch('showPwaUpdate');
	test.dispatch('applyPwaUpdate');
	expect(test.dialogs()).toEqual([]);
	expect(old.postMessage).not.toHaveBeenCalled();
	expect(test.addLoading).toHaveBeenCalledExactlyOnceWith({
		id: 'pwa-update',
		message: 'Downloading editor update...',
	});
	expect(test.menu()).toBeUndefined();
	const current = new Worker();
	test.registration.installing = current;
	test.registration.dispatchEvent(new Event('updatefound'));
	expect(test.loadingHandle().cancel).toHaveBeenCalledOnce();
	expect(test.addLoading).toHaveBeenCalledTimes(2);
	test.registration.installing = null;
	test.registration.waiting = current;
	old.dispatchEvent(new Event('statechange'));
	expect(test.dialogs()).toEqual([]);
	current.state = 'installed';
	current.dispatchEvent(new Event('statechange'));
	current.dispatchEvent(new Event('statechange'));
	expect(test.loadingHandle(1).done).toHaveBeenCalledOnce();
	expect(test.loadingHandle().done).not.toHaveBeenCalled();
	expect(test.addLoading).toHaveBeenCalledTimes(2);
	expect(test.dialogs()).toHaveLength(1);
	expect(test.dialogs().at(-1)?.[1]).toMatchObject({
		buttons: [{ title: 'Reload', action: 'applyPwaUpdate' }, { title: 'Later' }],
	});
	test.dispose();
	const count = test.dispatch.mock.calls.length;
	current.dispatchEvent(new Event('statechange'));
	test.registration.dispatchEvent(new Event('updatefound'));
	test.dispatch('applyPwaUpdate');
	expect(test.dispatch.mock.calls).toHaveLength(count + 1);
	expect(current.postMessage).not.toHaveBeenCalled();
	expect(test.removeMenu).toHaveBeenCalledOnce();
	expect(test.dispatch).toHaveBeenCalledWith('removeDialog', { id: 'pwa-update' });
});

it('does not reopen a dismissed ready dialog during another download', async () => {
	const registration = new Registration();
	registration.waiting = new Worker();
	registration.waiting.state = 'installed';
	const test = setup(registration);
	await Promise.resolve();
	expect(test.dialogs()).toHaveLength(1);
	test.dispatch('removeDialog', { id: 'pwa-update' });
	const worker = new Worker();
	registration.installing = worker;
	registration.dispatchEvent(new Event('updatefound'));
	worker.dispatchEvent(new Event('statechange'));
	expect(test.dialogs()).toHaveLength(1);
	expect(test.menu()).toEqual({ title: 'Reload to update', action: 'showPwaUpdate', close: true });
	test.dispatch('showPwaUpdate');
	expect(test.dialogs()).toHaveLength(2);
	registration.installing = null;
	registration.waiting = worker;
	worker.state = 'installed';
	worker.dispatchEvent(new Event('statechange'));
	expect(test.loadingHandle().done).toHaveBeenCalledOnce();
	expect(test.dialogs()).toHaveLength(3);
});

it('reports a failed download without opening a dialog', async () => {
	const registration = new Registration();
	const worker = new Worker();
	registration.installing = worker;
	const test = setup(registration);
	await Promise.resolve();
	expect(test.dialogs()).toEqual([]);
	registration.installing = null;
	worker.state = 'redundant';
	worker.dispatchEvent(new Event('statechange'));
	expect(test.loadingHandle().fail).toHaveBeenCalledOnce();
	expect(test.dialogs()).toEqual([]);
	expect(test.menu()).toBeUndefined();
});

it('clears the prompt and menu when a ready update starts activating elsewhere', async () => {
	const registration = new Registration();
	const waiting = new Worker();
	waiting.state = 'installed';
	registration.waiting = waiting;
	const test = setup(registration);
	await Promise.resolve();
	expect(test.dialogs()).toHaveLength(1);
	registration.waiting = null;
	waiting.state = 'activating';
	waiting.dispatchEvent(new Event('statechange'));
	expect(test.dispatch).toHaveBeenCalledWith('removeDialog', { id: 'pwa-update' });
	expect(test.menu()).toBeUndefined();
	test.dispatch('showPwaUpdate');
	expect(test.dialogs()).toHaveLength(1);
});

it('tracks a new download even when an older update is waiting and cancels it on disposal', async () => {
	const registration = new Registration();
	registration.waiting = new Worker();
	const test = setup(registration);
	await Promise.resolve();
	registration.installing = new Worker();
	registration.dispatchEvent(new Event('updatefound'));
	expect(test.dialogs()).toHaveLength(1);
	expect(test.addLoading).toHaveBeenCalledOnce();
	test.dispose();
	expect(test.loadingHandle().cancel).toHaveBeenCalledOnce();
});

it('ignores a registration that becomes ready after disposal', async () => {
	const registration = new Registration();
	registration.waiting = new Worker();
	let resolve!: (registration: Registration) => void;
	const ready = new Promise<Registration>(done => {
		resolve = done;
	});
	const test = setup(registration, ready);
	test.dispose();
	resolve(registration);
	await Promise.resolve();
	expect(test.dialogs()).toEqual([]);
	expect(test.addLoading).not.toHaveBeenCalled();
	expect(test.menu()).toBeUndefined();
	expect(registration.waiting.postMessage).not.toHaveBeenCalled();
});
