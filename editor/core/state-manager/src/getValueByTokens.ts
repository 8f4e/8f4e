/** Reads a state value through an already tokenized selector. */
export function getValueByTokens(state: unknown, tokens: readonly string[]): unknown {
	let currentValue: unknown = state;

	for (const token of tokens) {
		if (currentValue === null) {
			currentValue = undefined;
			break;
		}

		if (typeof currentValue === 'object' || typeof currentValue === 'function') {
			currentValue = (currentValue as Record<string, unknown>)[token];
		} else {
			currentValue = undefined;
			break;
		}
	}

	return currentValue;
}
