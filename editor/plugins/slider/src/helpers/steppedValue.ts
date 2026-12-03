/** Snaps or steps between the slider's stops, including an endpoint not aligned to the step size. */
export function steppedValue(start: number, end: number, step: number, value: number, move = 0): number {
	const sign = Math.sign(end - start);
	const span = Math.abs(end - start);
	const distance = (value - start) * sign;
	const stepCount = span / step;
	// Avoid inventing an extra stop when division rounds an exact count slightly upward.
	const endIndex = Math.max(1, Math.ceil(stepCount - Number.EPSILON * stepCount));
	const gridIndex = Math.max(0, Math.min(endIndex - 1, Math.round(distance / step)));
	const nearest = Math.abs(span - distance) <= Math.abs(gridIndex * step - distance) ? endIndex : gridIndex;
	const next = Math.max(0, Math.min(endIndex, nearest + move));
	return next === endIndex ? end : start + next * step * sign;
}
