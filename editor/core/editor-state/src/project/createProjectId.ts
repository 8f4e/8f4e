/** Identify one editor project across edits and session restoration, independently of its source. */
export function createProjectId(): string {
	return crypto.getRandomValues(new Uint32Array(4)).join('-');
}
