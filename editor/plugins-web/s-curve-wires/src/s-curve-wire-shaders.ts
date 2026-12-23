export const sCurveWireVertexShader = `#version 300 es
	precision highp float;
	precision highp int;

	layout(location = 0) in vec4 a_endpoints;
	layout(location = 1) in vec3 a_dashSegmentsAndFlow;
	layout(location = 2) in vec4 a_color;
	uniform vec2 u_pixelToClip;

	flat out vec4 v_color;
	flat out vec4 v_segment;
	flat out vec2 v_previousStart;
	flat out vec2 v_distanceAndStep;
	flat out float v_dashed;
	flat out float v_flow;
	flat out float v_wireLength;
	flat out int v_hasPrevious;

	const vec2 CORNERS[6] = vec2[](
		vec2(0.0, -0.5), vec2(0.0, 0.5), vec2(1.0, -0.5),
		vec2(1.0, -0.5), vec2(0.0, 0.5), vec2(1.0, 0.5)
	);

	vec2 sampleWire(vec2 start, vec2 end, float t) {
		// Cubic interpolation of height gives horizontal tangents and a central inflection.
		return floor(mix(start, end, vec2(t, smoothstep(0.0, 1.0, t))) + 0.5);
	}

	float wireSpeed(vec2 delta, float t) {
		return length(vec2(delta.x, delta.y * 6.0 * t * (1.0 - t)));
	}

	float wireDistance(vec2 delta, float t) {
		// Three-point Gauss–Legendre integration of the cubic's speed on [0, t].
		return t * (
			5.0 * wireSpeed(delta, t * 0.1127017) +
			8.0 * wireSpeed(delta, t * 0.5) +
			5.0 * wireSpeed(delta, t * 0.8872983)
		) / 18.0;
	}

	void main() {
		vec2 from = a_endpoints.xy;
		vec2 to = a_endpoints.zw;
		int segments = int(a_dashSegmentsAndFlow.y);
		int segment = gl_VertexID / 6;
		if (segment >= segments) {
			gl_Position = vec4(2.0, 2.0, 0.0, 1.0);
			return;
		}

		float startT = float(segment) / float(segments);
		float endT = float(segment + 1) / float(segments);
		vec2 start = sampleWire(from, to, startT);
		vec2 end = sampleWire(from, to, endT);
		v_segment = vec4(start, end);
		v_previousStart = segment > 0 ? sampleWire(from, to, float(segment - 1) / float(segments)) : start;
		v_hasPrevious = segment > 0 ? 1 : 0;
		v_color = a_color;
		v_dashed = a_dashSegmentsAndFlow.x;
		float flow = a_dashSegmentsAndFlow.z;
		v_flow = flow;
		v_wireLength = 0.0;
		v_distanceAndStep = vec2(0.0);
		if (v_dashed > 0.0 || flow != 0.0) {
			vec2 wireDelta = to - from;
			float startDistance = segments == 1 ? 0.0 : wireDistance(wireDelta, startT);
			float endDistance = segments == 1 ? length(wireDelta) : wireDistance(wireDelta, endT);
			vec2 span = abs(end - start);
			float distancePerStep = (endDistance - startDistance) / max(max(span.x, span.y), 1.0);
			if (flow != 0.0) {
				v_wireLength = segments == 1 ? endDistance : wireDistance(wireDelta, 1.0);
			}
			// Measure flow from its logical source, even when endpoints were canonicalized.
			if (flow < 0.0) {
				v_distanceAndStep = vec2(v_wireLength - startDistance, -distancePerStep);
			} else {
				v_distanceAndStep = vec2(startDistance, distancePerStep);
			}
		}

		vec2 delta = end - start;
		bool xMajor = abs(delta.x) >= abs(delta.y);
		if (!xMajor) {
			start = start.yx;
			end = end.yx;
		}
		if (start.x > end.x) {
			vec2 previousStart = start;
			start = end;
			end = previousStart;
		}
		delta = end - start;

		// Limit raster work to a narrow quad around each segment.
		vec2 corner = CORNERS[gl_VertexID % 6];
		vec2 direction = vec2(1.0, delta.y / max(delta.x, 1.0));
		vec2 pixelPosition = mix(start, end, corner.x) + 0.5 + direction * (corner.x - 0.5);
		pixelPosition.y += corner.y * 3.0;
		if (!xMajor) pixelPosition = pixelPosition.yx;
		gl_Position = vec4(pixelPosition * u_pixelToClip + vec2(-1.0, 1.0), 0.0, 1.0);
	}
`;

export const sCurveWireFragmentShader = `#version 300 es
	precision highp float;
	precision highp int;

	uniform vec2 u_pixelToClip;
	uniform float u_flowProgress;
	uniform vec4 u_flowColor;
	flat in vec4 v_color;
	flat in vec4 v_segment;
	flat in vec2 v_previousStart;
	flat in vec2 v_distanceAndStep;
	flat in float v_dashed;
	flat in float v_flow;
	flat in float v_wireLength;
	flat in int v_hasPrevious;
	out vec4 outColor;

	bool coversPixel(vec2 pixel, vec2 start, vec2 end) {
		vec2 delta = end - start;
		if (abs(delta.x) < abs(delta.y)) {
			pixel = pixel.yx;
			start = start.yx;
			end = end.yx;
		}
		if (start.x > end.x) {
			vec2 previousStart = start;
			start = end;
			end = previousStart;
		}
		delta = end - start;
		float step = pixel.x - start.x;
		if (step < 0.0 || step > delta.x) return false;
		// The staircase advances one whole pixel at a time along its major axis.
		float minorStep = floor(step * abs(delta.y) / max(delta.x, 1.0) + 0.5);
		float center = start.y + sign(delta.y) * minorStep;
		return pixel.y == center;
	}

	void main() {
		vec2 pixel = floor(vec2(gl_FragCoord.x, -2.0 / u_pixelToClip.y - gl_FragCoord.y));
		if (!coversPixel(pixel, v_segment.xy, v_segment.zw)) discard;
		// Share only the pixels actually covered by the previous segment, even if its major axis differs.
		if (v_hasPrevious != 0 && coversPixel(pixel, v_previousStart, v_segment.xy)) discard;
		if (v_dashed > 0.0 || v_flow != 0.0) {
			vec2 delta = v_segment.zw - v_segment.xy;
			vec2 offset = pixel - v_segment.xy;
			float step = abs(delta.x) >= abs(delta.y) ? offset.x : offset.y * sign(delta.y);
			float distance = v_distanceAndStep.x + step * v_distanceAndStep.y;
			if (v_dashed > 0.0 && mod(distance, 10.0) >= 6.0) discard;
			if (v_flow != 0.0) {
				const float pulseLength = 10.0;
				// Let the complete pulse leave the destination before it enters at the source again.
				float head = u_flowProgress * (v_wireLength + pulseLength);
				float alongWire = clamp(distance, 0.0, v_wireLength);
				if (alongWire >= head - pulseLength && alongWire < head) {
					outColor = u_flowColor;
					return;
				}
			}
		}
		outColor = vec4(v_color.rgb * v_color.a, v_color.a);
	}
`;
