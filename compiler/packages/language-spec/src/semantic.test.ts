import { expectTypeOf, it } from 'vitest';
import type { CompiledStackAnalysisLine } from './compiled';
import type { CompilationContext, StackAddress } from './semantic';

it('keeps the active stack mutable and shares immutable facts in published stack reports', () => {
	const check = (line: CompiledStackAnalysisLine, address: StackAddress, context: CompilationContext) => {
		context.stack.push(address);
		// @ts-expect-error Published snapshots cannot change.
		line.stackAnalysis.stackAfter.push(address);
		// @ts-expect-error Published producer attribution cannot change.
		line.consumedOperandProducerLines[0] = 0;
		// @ts-expect-error Published stack items cannot change.
		address.knownValue = 5;
		if (address.address.safeRange) {
			// @ts-expect-error Published address ranges cannot change.
			address.address.safeRange.safeByteLength = 1;
		}
		if (address.pointsTo) {
			// @ts-expect-error Published pointee metadata cannot change.
			address.pointsTo.pointerDepth = 2;
		}
		// @ts-expect-error Published address metadata cannot change.
		address.address.safeRange = undefined;
	};
	expectTypeOf(check).toBeFunction();
});
