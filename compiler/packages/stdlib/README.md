# @8f4e/stdlib

`@8f4e/stdlib` contains standard-library `.8f4e` include source files.

The package exports:

- `./package.json`: package metadata for locating the source directory through Node's package resolution.
- `./std/*`: standard-library source files.

This is a source-only package with no build or generation step.

This package owns:

- Standard-library include source files.
- Stable include ids such as `std/math/clamp` and `std/memory/loadAt`.
- Marking every public include function with `#export`.
- Inline function, parameter, and return documentation for editor tooltips.

This package does not own:

- Project include resolution or file loading policy.
- Source parsing, semantic validation, memory planning, or code generation.
- Runtime host behavior.

Callers load the exported source files through their own environment-specific resolver. Include IDs follow source
paths without the `.8f4e` extension: `std/math/clamp` resolves to `@8f4e/stdlib/std/math/clamp.8f4e`. Browser consumers
can use `@8f4e/vite-plugin-sources` to discover the files and load their text on demand.

## Include exports

Stdlib source files must explicitly mark their public include functions with `#export`:

```8f4e
function clamp
#export
; @doc Constrains a value to an inclusive range.
; @returns The clamped value.
; @param value Value to constrain.
param int value
; @param minValue Inclusive lower bound.
param int minValue
; @param maxValue Inclusive upper bound.
param int maxValue
; ...
functionEnd int
```

In stdlib include context, `#export` means "make this function available to the including project." It is consumed by
the project preparser and does not create a WebAssembly export. Private helper functions should omit `#export`; the
preparser prefixes those helper names when expanding the include.

Document each overload with `; @doc`, `; @param NAME` directly above each matching `param` instruction, and `; @returns`
when it returns values. Continue longer descriptions with `; -` on adjacent lines. See the
[function documentation syntax](../../docs/instructions/blocks/function.md#function-documentation).

Run `npx nx run @8f4e/stdlib:test` from the repository root to check documentation for every shipped function
declaration, including private helpers.

Use an `includes` block before the functions to import dependencies from other library files. A library can call
its own functions and directly imported exports. These imports stay private to the library. A project declares
its own include if it needs to call the same dependency directly.

## Floating-point math

`std/math/lerp`, `std/math/smoothstep`, and `std/math/fract` have both `float` and `float64` overloads. Interpolation
and easing retain the supplied precision. `fract` returns a signed fraction using truncation toward zero; its double
overload accepts the full finite double range without an integer conversion.

`std/math/log2` approximates the base-two logarithm for finite, strictly positive `float` and `float64` inputs,
including subnormals. See the [standard-library reference](../../docs/standard-library.md#stdmathlog2) for the input
contract and tested approximation bounds.

## Audio helpers

`std/audio/dbToGain` converts amplitude decibels to linear gain. Zero dB gives unity; negative values attenuate.
It uses the existing `exp2` approximation, including its exponent range, so the result is limited to `2^-24..64`.
Keep device-specific attenuation steps and mute values in the caller.

`std/audio/hzToRadians` converts a finite frequency in Hz to radians per sample, taking a positive integer sample
rate explicitly. It supports signed frequencies and does not read project environment constants.

`std/audio/tptLowPass` processes one low-pass sample from input, frequency coefficient `g`, damping, and two current
integrator states. It returns the output and both next states on the stack, with no memory IO. The caller initializes
and persists the state; reused intermediate calculations use locals. Supply finite values with `g >= 0` and
`damping > 0`, using `g = tan(PI * cutoffHz / sampleRate)` for a cutoff below half the sample rate.

`std/audio/biquad` is a pure Direct Form I sample processor. It accepts five normalized coefficients (`a0 = 1`)
and the previous two input and output samples, returning the next output. The caller calculates coefficients and
maintains all history; the helper performs no memory IO. Its feedback convention subtracts `a1*y1` and `a2*y2`.
See the [biquad reference](../../docs/standard-library.md#stdaudiobiquad) for argument order and a usage example.

See the [audio helper reference](../../docs/standard-library.md#stdaudiohztoradians) for signatures, return order,
and an example that stores the next states in module memory.

## Integer clocks

`std/time/advanceClock` takes a phase remainder, source tick rate and output sample rate, returning elapsed ticks
and the next remainder on the stack. It performs no memory IO and reads no environment constants. The caller owns
state, pause and reset behavior. Supply a non-negative tick rate, positive sample rate and a phase in
`0..sampleRate-1`; `phase + tickRate` must fit in a signed integer. Preserving the remainder keeps integer timing
exact across sample rates and supports more than one tick per sample.

## RGB colors

`std/color/lerpRGB` blends two packed `0xRRGGBB` colors with a finite `float` or `float64` amount in `0..1`. It
interpolates stored channel values and rounds each result to the nearest byte value, with halfway values rounded
to even. Input high bytes are ignored, and the result's high byte is zero.

`std/color/srgbByteToLinear` decodes an sRGB byte into a linear-light float in `0..1`.
`std/color/linearToSrgbByte` clamps a finite linear float to `0..1`, encodes it, and rounds to a byte.
See the [conversion reference](../../docs/standard-library.md#stdcolorsrgbbytetolinear) for approximation bounds.

`std/memory/storeRGB` writes a packed color as three consecutive R, G, B bytes through an `int8u*` pointer. Supply
three writable bytes at any byte alignment. It carries `#impure` and leaves all other bytes unchanged.

## RGB downsampling

`std/image/downsampleRGB2x` resolves each 2x2 block of interleaved sRGB bytes to one RGB pixel in linear light.
Pass source and destination pointers, output width and height, source and destination row strides in bytes, and a
finite `float` amount in `0..1`. Zero selects the top-left sample, one averages all four, and intermediate amounts
blend in linear light. Supply non-overlapping buffers; source data and destination row padding are preserved.
Zero-sized outputs perform no memory access.

See the [downsampling reference](../../docs/standard-library.md#stdimagedownsamplergb2x) for buffer sizes, strides,
and an example.

## Pointer swaps

`std/memory/swapPointers` exchanges the addresses stored in two pointer variables of the same type. Pass their
addresses, such as `call swapPointers &display &drawing`. Overloads cover pointers to `int`, `int8`, `int8u`,
`int16`, `int16u`, `float`, and `float64`. Swapping a slot with itself is a no-op, and null pointer values are valid.

The helper carries `#impure` and only accesses the pointer slots, leaving the pointed-to data unchanged. It writes
the first slot and then the second with ordinary stores. See the
[standard-library reference](../../docs/standard-library.md#stdmemoryswappointers) for the full contract and an example.

## Byte buffers and grids

`std/memory/loadAt` and `std/memory/storeAt` accept both `int*` and `int8u*` buffers. Their index is an element
index; unsigned-byte loads return integers from 0 to 255, and byte stores retain the low eight bits of the value.

`std/memory/readAndAdvance` reads an unsigned byte at a caller-owned index and increments that index. Pass an
`int8u*` buffer and the address of a valid integer cursor. It does not wrap at the end of the buffer.

The following helpers support row-major byte buffers:

| Include | Signature | Behavior |
| --- | --- | --- |
| `std/grid/indexToXY` | `(index, width) -> x, y` | Converts a non-negative element index using a positive width. |
| `std/memory/loadAt2D` | `(buffer, width, height, x, y) -> value` | Reads an unsigned byte, returning zero for coordinates outside the grid. |

Grid dimensions must be non-negative, and the supplied buffer must hold `width * height` bytes. Memory helpers
perform IO and carry `#impure`; coordinate conversion is pure.

Use the built-in [fill instruction](../../docs/instructions/memory.md#fill) to initialize byte ranges directly.
Its stack order is destination address, byte value, then byte count. It uses WebAssembly `memory.fill` and repeats
the low eight bits of the value.

## Indexed rings

`std/memory/ringPush` and `std/memory/ringPop` use a caller-owned integer index and support every integer value,
including zero. Both accept an integer buffer, its positive element count and the address of the relevant cursor.
Push also takes the value; pop returns the consumed word without clearing its slot. Cursors advance modulo the
element count. Callers ensure space before pushing and data before popping; the helpers do not check availability.

For a FIFO whose equal read and write indices mean empty, reserve one slot to distinguish empty from full. The
existing `queuePush` and `queuePop` keep their separate zero-marked FIFO contract.

## Packed binary grids

These helpers address pixels in the texture runtime's `1bit` layout: pixels run from the most-significant bit to
the least-significant bit of each byte, and each row occupies `ceil(width / 8)` bytes. Dimensions are pixel counts,
must be non-negative, and require a buffer holding `ceil(width / 8) * height` bytes.

| Include | Signature | Behavior |
| --- | --- | --- |
| `std/memory/loadBitAt2D` | `(buffer, width, height, x, y) -> value` | Reads a pixel as 0 or 1; coordinates outside the grid return zero. |
| `std/memory/storeBitAt2D` | `(buffer, width, height, x, y, value)` | Zero clears a pixel and nonzero sets it; coordinates outside the grid do nothing. |

Both helpers accept `int8u*` buffers and carry `#impure`. Pixel writes preserve every other bit, including unused
bits at the end of a row. Padding bits are outside the grid and cannot be addressed through these helpers.

## Bit fields

`std/bitwise/extractBits` accepts `(word, offset, count)` and returns the selected bits in the low bits of an integer.
Offsets count from the least-significant bit. Callers provide `0 <= count <= 32` and `0 <= offset <= 32 - count`.
A count of zero returns zero; a count of 32 returns the original word, including its signed integer representation.
The function is pure and uses an unsigned right shift for fields narrower than 32 bits.
