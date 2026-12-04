import type {
	EditorConfigProvider,
	EditorConfigProviderDiagnostic,
	EditorConfigProviderEntry,
	ProjectTransactions,
	RegisterEditorConfigProvider,
} from '@8f4e/editor-state-types';

type DirectiveArgumentWriter = Pick<ProjectTransactions, 'setDirectiveArguments'>;

function createConfigDirectiveProvider(projectTransactions: DirectiveArgumentWriter): EditorConfigProvider {
	return {
		diagnosticLabel: '@config',
		collect: ({ directives }) => {
			const entries: EditorConfigProviderEntry[] = [];
			const errors: EditorConfigProviderDiagnostic[] = [];
			for (const { name, args, sourceLineIndex } of directives) {
				if (name !== 'config') continue;
				if (args.length !== 2) {
					errors.push({
						sourceLineIndex,
						message: '@config requires exactly 2 arguments: <path> <value>',
					});
					continue;
				}
				const [path, value] = args;
				entries.push({ path, value, sourceLineIndex });
			}
			return { entries, errors };
		},
		write: (block, source, value) => {
			if (value instanceof Uint8Array) return false;
			const directive = block.parsedDirectives.find(record => record.sourceLineIndex === source.sourceLineIndex)!;
			return projectTransactions.setDirectiveArguments([
				{
					codeBlock: block,
					directive,
					argumentIndex: 1,
					value: String(value),
				},
			]);
		},
	};
}

// Only the state service's provider and transaction contracts are required; no editor-core runtime dependency.
interface ConfigDirectiveContext {
	store: {
		registerConfigProvider: RegisterEditorConfigProvider;
		projectTransactions: DirectiveArgumentWriter;
	};
}

/** Supplies and writes back config declared with the @config source directive. */
export const configDirectivePlugin = {
	id: 'config-directive',
	setup: ({ store }: ConfigDirectiveContext): (() => void) =>
		store.registerConfigProvider('config-directive', createConfigDirectiveProvider(store.projectTransactions)).dispose,
};
