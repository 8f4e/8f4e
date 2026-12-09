import { getError } from '@8f4e/compiler-diagnostics';
import { type ComposedEntry, type DiagnosticSource, ErrorCode, type ProjectEntryExposure } from '@8f4e/language-spec';
import type { ComposedProgram } from './types';

/** Resolves a group's local entries and explicit direct-child forwarding into concrete dispatcher identities. */
export function appendEntryExposures(
	program: ComposedProgram,
	groupPath: string,
	exposures: readonly ProjectEntryExposure[],
	entries: ReadonlyMap<string, ComposedEntry>,
	childGroups: ReadonlySet<string>,
	diagnosticSource: DiagnosticSource
): void {
	const aliases = new Map<string, string>();
	for (const exposure of exposures) {
		const [child, publicName] = exposure.target.split(':');
		const target =
			publicName === undefined
				? entries.get(child)?.id
				: childGroups.has(child)
					? program.entryAliases.get(`${groupPath}/${child}`)?.get(publicName)
					: undefined;
		if (!target)
			throw getError(
				ErrorCode.INVALID_PROJECT_ENTRY_EXPOSURE_TARGET,
				{ ...exposure, diagnosticSource, instruction: 'expose' },
				{ details: { identifier: exposure.target } }
			);
		aliases.set(exposure.name, target);
		program.entryExposures.push({ ...exposure, groupPath, targetEntryId: target });
	}
	program.entryAliases.set(groupPath, aliases);
}
