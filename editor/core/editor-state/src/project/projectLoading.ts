import type { EditorLifecycleEvents, EventDispatcher } from '@8f4e/editor-state-types';
import type { ProjectTransactionService } from './transactions';

export default function registerProjectLoading(
	projectTransactions: Pick<ProjectTransactionService, 'load'>,
	events: EventDispatcher
): () => void {
	const onLoad = ({ project, projectId }: EditorLifecycleEvents['loadProject']) => {
		projectTransactions.load(project, projectId);
	};
	events.on('loadProject', onLoad);
	return () => {
		events.off('loadProject', onLoad);
	};
}
