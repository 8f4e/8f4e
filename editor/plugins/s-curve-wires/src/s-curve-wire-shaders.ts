const MAX_SEGMENTS = 64;
export const S_CURVE_WIRE_VERTEX_COUNT = 6 * MAX_SEGMENTS;

export const sCurveWireVertexShader = `#version 300 es
	precision highp float;
	precision highp int;

	layout(location = 0) in vec4 a_endpoints;
	layout(location = 1) in float a_thickness;
	layout(location = 2) in vec4 a_color;
	uniform vec2 u_pixelToClip;

	flat out vec4 v_color;
	flat out vec4 v_segment;
	flat out vec2 v_previousStart;
	flat out int v_hasPrevious;
	flat out int v_thickness;

	const vec2 CORNERS[6] = vec2[](
		vec2(0.0, -0.5), vec2(0.0, 0.5), vec2(1.0, -0.5),
		vec2(1.0, -0.5), vec2(0.0, 0.5), vec2(1.0, 0.5)
	);

	vec2 sampleWire(vec2 start, vec2 end, float t) {
		// Cubic interpolation of height gives horizontal tangents and a central inflection.
		return floor(mix(start, end, vec2(t, smoothstep(0.0, 1.0, t))) + 0.5);
	}

	void main() {
		vec2 from = floor(a_endpoints.xy + 0.5);
		vec2 to = floor(a_endpoints.zw + 0.5);
		// Canonical order keeps the same pixel staircase when endpoints are reversed.
		if (from.x > to.x || (from.x == to.x && from.y > to.y)) {
			vec2 previous = from;
			from = to;
			to = previous;
		}
		vec2 span = to - from;
		int segments = 1;
		if (span.x != 0.0 && span.y != 0.0) {
			// The cubic's maximum chord error is 3 * abs(dy) / (4 * segments^2).
			// Use even counts with a half-pixel error target, capped for long offscreen wires.
			float pairs = clamp(ceil(sqrt(abs(span.y) * 0.375)), 2.0, ${MAX_SEGMENTS / 2}.0);
			segments = int(min(2.0 * pairs, max(span.x, abs(span.y))));
		}
		int segment = gl_VertexID / 6;
		if (segment >= segments) {
			gl_Position = vec4(2.0, 2.0, 0.0, 1.0);
			return;
		}

		vec2 start = sampleWire(from, to, float(segment) / float(segments));
		vec2 end = sampleWire(from, to, float(segment + 1) / float(segments));
		v_segment = vec4(start, end);
		v_previousStart = sampleWire(from, to, float(max(segment - 1, 0)) / float(segments));
		v_hasPrevious = segment > 0 ? 1 : 0;
		v_color = a_color;
		v_thickness = int(a_thickness);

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
		pixelPosition.y += corner.y * float(v_thickness + 2);
		if (!xMajor) pixelPosition = pixelPosition.yx;
		gl_Position = vec4(pixelPosition * u_pixelToClip + vec2(-1.0, 1.0), 0.0, 1.0);
	}
`;

export const sCurveWireFragmentShader = `#version 300 es
	precision highp float;
	precision highp int;

	uniform vec2 u_pixelToClip;
	flat in vec4 v_color;
	flat in vec4 v_segment;
	flat in vec2 v_previousStart;
	flat in int v_hasPrevious;
	flat in int v_thickness;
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
		float offset = pixel.y - center + float(v_thickness / 2);
		return offset >= 0.0 && offset < float(v_thickness);
	}

	void main() {
		vec2 pixel = floor(vec2(gl_FragCoord.x, -2.0 / u_pixelToClip.y - gl_FragCoord.y));
		if (!coversPixel(pixel, v_segment.xy, v_segment.zw)) discard;
		// Share only the pixels actually covered by the previous segment, even if its major axis differs.
		if (v_hasPrevious != 0 && coversPixel(pixel, v_previousStart, v_segment.xy)) discard;
		outColor = vec4(v_color.rgb * v_color.a, v_color.a);
	}
`;
