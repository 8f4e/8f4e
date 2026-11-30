import { type DialogButtonTargetResolver, mountDefaultEditor } from '@8f4e/editor-default';
import type { EditorWebMcpBridge } from '@8f4e/editor-webmcp';

const canvas = document.querySelector<HTMLCanvasElement>('#glcanvas');

if (!canvas) {
	throw new Error('Editor canvas not found');
}

const url = new URL(window.location.href);
const initialProjectUrl = url.searchParams.get('projectUrl') || undefined;
const previewDialogTargets = url.searchParams.get('previewDialogTargets') === '1';
if (initialProjectUrl || previewDialogTargets) {
	url.searchParams.delete('projectUrl');
	url.searchParams.delete('previewDialogTargets');
	window.history.replaceState({}, '', `${url.pathname}${url.search}${url.hash}`);
}

async function startEditor(canvas: HTMLCanvasElement) {
	canvas.focus({ preventScroll: true });
	let resolveDialogButtonTarget: DialogButtonTargetResolver | undefined;
	const editor = await mountDefaultEditor(canvas, {
		initialProjectUrl,
		storage: window.localStorage,
		storageNamespace: 'editor',
		pwaUpdates: import.meta.env.PROD ? navigator.serviceWorker : undefined,
		registerDialogButtonTargetResolver: previewDialogTargets
			? resolve => {
					resolveDialogButtonTarget = resolve;
					return () => {
						resolveDialogButtonTarget = undefined;
					};
				}
			: undefined,
	});
	Object.assign(window, { state: editor.state });
	if (previewDialogTargets) {
		Object.assign(window, {
			getPreviewDialogButtonTarget: (dialogId: string, buttonAction: string) =>
				resolveDialogButtonTarget?.(dialogId, buttonAction),
		});
	}
	if (import.meta.env.PROD) {
		void import('./pwa')
			.then(({ registerEditorPwa }) => registerEditorPwa())
			.catch(error => console.error('Failed to load offline support:', error));
	}
	let bridge: EditorWebMcpBridge | undefined;
	let disposed = false;

	import.meta.hot?.dispose(() => {
		disposed = true;
		bridge?.dispose();
		editor.dispose();
	});

	void import('@8f4e/editor-webmcp')
		.then(({ createEditorWebMcp }) => {
			if (disposed) return;
			bridge = createEditorWebMcp({ document, editor, getCompilerDiagnostics: editor.getCompilerDiagnostics });
			return bridge.ready;
		})
		.catch(error => console.error('Failed to load editor site tools:', error));
}

// Let the entry module finish evaluating before lazy plugin chunks import its shared exports.
void startEditor(canvas);
