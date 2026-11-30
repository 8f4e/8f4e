import { CompilerError, serializeDiagnostic } from '@8f4e/compiler-diagnostics';
import type { ResolveIncludeRequestMessage, ResolveIncludeResultMessage } from '@8f4e/compiler-worker';
import CompilerWorker from '@8f4e/compiler-worker?worker';
import { createNumericMemoryViews } from '@8f4e/editor-state/memory';
import type { MemoryWriter } from '@8f4e/editor-state-types';
import type {
	AssertionSite,
	CompileAndUpdateMemoryResult,
	CompileOptions,
	CompilerDiagnostic,
	ProjectIncludeResolver,
	ProjectObjectModel,
} from '@8f4e/language-spec';

export interface CompilerService {
	compileCode: (
		project: ProjectObjectModel,
		compilerOptions: CompileOptions,
		isCurrent: () => boolean
	) => Promise<CompileAndUpdateMemoryResult>;
	getMemory: () => WebAssembly.Memory | null;
	writeMemory: MemoryWriter;
	getCodeBuffer: () => Uint8Array;
	getAssertionSites: () => AssertionSite[] | undefined;
	dispose: () => void;
}

export function createCompilerService({
	resolveInclude,
	createWorker = () => new CompilerWorker(),
}: {
	resolveInclude?: ProjectIncludeResolver;
	createWorker?: () => Worker;
} = {}): CompilerService {
	let compilerWorker: Worker | null = null;
	let memoryRef: WebAssembly.Memory | null = null;
	let writeViews: { buffer: ArrayBufferLike; values: ReturnType<typeof createNumericMemoryViews> } | undefined;
	let codeBuffer: Uint8Array = new Uint8Array();
	let assertionSites: AssertionSite[] | undefined;
	let nextCompilationId = 0;
	let disposed = false;
	let pendingCompilation:
		| {
				handleMessage: (event: MessageEvent) => void;
				reject: (error: Error) => void;
		  }
		| undefined;

	async function handleIncludeRequest({ data }: MessageEvent): Promise<void> {
		if (data.type !== 'resolveInclude') return;
		const request = data as ResolveIncludeRequestMessage;
		let response: ResolveIncludeResultMessage;
		try {
			response = {
				type: 'resolveIncludeResult',
				payload: {
					requestId: request.payload.requestId,
					source: await resolveInclude?.(request.payload.includeId),
				},
			};
		} catch (error) {
			response = {
				type: 'resolveIncludeResult',
				payload: {
					requestId: request.payload.requestId,
					error: serializeDiagnostic(error, 'include loading'),
				},
			};
		}
		compilerWorker?.postMessage(response);
	}

	function getCompilerWorker(): Worker {
		if (disposed) {
			throw new Error('Compiler service has been disposed');
		}

		if (!compilerWorker) {
			compilerWorker = createWorker();
			compilerWorker.addEventListener('message', handleIncludeRequest);
		}

		return compilerWorker;
	}

	return {
		// The scheduling effect owns serialization and permits one outstanding request.
		async compileCode(project, compilerOptions, isCurrent) {
			assertionSites = undefined;
			const worker = getCompilerWorker();
			const compilationId = nextCompilationId++;

			return new Promise((resolve, reject) => {
				const handleMessage = ({ data }: MessageEvent) => {
					if (data.compilationId !== compilationId) return;
					switch (data.type) {
						case 'success':
							worker.removeEventListener('message', handleMessage);
							pendingCompilation = undefined;
							if (isCurrent()) {
								memoryRef = data.payload.memoryRef;
								codeBuffer = data.payload.codeBuffer;
								assertionSites = data.payload.assertionSites;
							}

							resolve(data.payload);
							break;
						case 'compilationError':
							worker.removeEventListener('message', handleMessage);
							pendingCompilation = undefined;
							reject(new CompilerError(data.payload as CompilerDiagnostic));
							break;
					}
				};

				pendingCompilation = { handleMessage, reject };
				worker.addEventListener('message', handleMessage);

				worker.postMessage({
					type: 'compile',
					compilationId,
					payload: {
						project,
						compilerOptions,
					},
				});
			});
		},
		getMemory: () => memoryRef,
		writeMemory: (target, value) => {
			if (!memoryRef) return;
			const buffer = memoryRef.buffer;
			if (!writeViews || writeViews.buffer !== buffer) {
				writeViews = { buffer, values: createNumericMemoryViews(buffer) };
			}
			const view = writeViews.values[target.valueType];
			view[target.byteAddress / view.BYTES_PER_ELEMENT] = value;
		},
		getCodeBuffer: () => codeBuffer,
		getAssertionSites: () => assertionSites,
		dispose: () => {
			if (disposed) {
				return;
			}

			disposed = true;
			assertionSites = undefined;
			writeViews = undefined;
			const disposalError = new Error('Compiler service has been disposed');
			if (pendingCompilation) {
				const { handleMessage, reject } = pendingCompilation;
				compilerWorker?.removeEventListener('message', handleMessage);
				reject(disposalError);
			}
			pendingCompilation = undefined;
			compilerWorker?.removeEventListener('message', handleIncludeRequest);
			compilerWorker?.terminate();
			compilerWorker = null;
		},
	};
}
