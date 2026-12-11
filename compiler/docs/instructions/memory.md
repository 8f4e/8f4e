# Memory instructions

For identifier prefixes and metadata queries that expand memory identifiers, see [Identifier prefixes](../prefixes.md).

In functions, memory instructions require the `#impure` compiler directive. Impure functions may use
intermodular addresses such as `&source:value` and target metadata such as `sizeof(source:buffer)`. Memory
access remains address-driven: functions cannot read unqualified module memory identifiers or declare
their own memory.

Memory access instructions are non-trapping for out-of-bounds addresses. When the compiler cannot prove that an address is within a safe memory range, it emits a runtime bounds guard. Guarded loads return `0` when the address is out of bounds, and guarded stores skip the write.

Bounds cover the complete imported WebAssembly memory, including page padding. Accesses may cross 8f4e declarations
and modules. Known addresses and proven access widths eliminate redundant guards for loads, stores, byte stores,
copies, and fills. Each copy range is checked independently. The memory import has equal minimum and maximum page
counts, so remaining guards compare against a constant memory size.

### load

The load instruction consumes an address from the stack and reads four bytes at that address. If the read is out
of bounds, it pushes `0` instead of trapping.

Loading from a typed pointer slot, including an element of a pointer array, pushes a pointer of the slot's declared
type. For example, an `int16**` address identifies an `int16*` slot, so `load` pushes an `int16*`. The pointer's
base type and depth come from the slot's type, and its address and bounds remain unknown at compile time. Loading
from a scalar cell or an untyped integer address pushes an `int`.

#### Examples

```
int input 42
push &input
load
```

```8f4e
int16[] samples 1 -42
int16* slot &samples
push &slot
load
load16s
```

### load8s

The load8s instruction consumes an address from the stack and loads an 8-bit signed integer from memory, sign-extending it to 32 bits.
If the address is out of bounds, it pushes `0` instead of trapping.

#### Examples

```
int8[] buffer 1 -1
push &buffer[0]
load8s
```

### load8u

The load8u instruction consumes an address from the stack and loads an 8-bit unsigned integer from memory, zero-extending it to 32 bits.
If the address is out of bounds, it pushes `0` instead of trapping.

#### Examples

```
int8[] buffer 1 127
push &buffer[0]
load8u
```

### load16s

The load16s instruction consumes an address from the stack and loads a 16-bit signed integer from memory, sign-extending it to 32 bits.
If the address is out of bounds, it pushes `0` instead of trapping.

#### Examples

```
int16[] buffer 1 -1
push &buffer[0]
load16s
```

### load16u

The load16u instruction consumes an address from the stack and loads a 16-bit unsigned integer from memory, zero-extending it to 32 bits.
If the address is out of bounds, it pushes `0` instead of trapping.

#### Examples

```
int16[] buffer 1 32000
push &buffer[0]
load16u
```

### loadFloat

The loadFloat instruction consumes an address from the stack and pushes the floating-point value stored there.
A typed `float64*` address loads an eight-byte `float64` value. Other addresses, including untyped integers, retain the existing four-byte `float` behavior.
If the complete value is out of bounds, it pushes zero of the matching floating-point type instead of trapping.

#### Examples

```
float input 1.25
push &input
loadFloat
```

```
float64 precise 1.0000000000000002f64
push &precise
loadFloat
```

### store

`store` takes the destination address from the top of the stack and the value from immediately below it.
`store destination` takes the destination from the source line and consumes only the top value. Repeated named
stores can capture several function results, starting with the last result returned.

Use `&name` for the address of a memory declaration in the current module. Use a typed pointer or a fixed
reference by name to write through that binding, including a reference wired to another module. For example,
`store pointer` writes through a mutable pointer and `store &pointer` updates the pointer slot itself. A fixed
reference has no storage of its own. For a reference to a pointer slot, `store *name` writes through the pointer
stored in that slot. Declare a reference such as `int& wire &other:value` and use `store wire` for a named store
to another module. `store &other:value` is invalid. Use bare `store` when the address is computed on the stack.
Stores through function parameters or locals require `#impure`.

A typed destination determines the required value type and the write width.

| Destination element | Stack value | Bytes written |
| --- | --- | --- |
| `int8`, `int8u` | `int` | 1, low 8 bits |
| `int16`, `int16u` | `int` | 2, low 16 bits |
| `int` | `int` | 4 |
| `float` | `float` | 4 |
| `float64` | `float64` | 8 |
| Pointer slot | Typed pointer or raw integer address | 4 |

A value with a known pointer type must match the slot's declared base type and pointer depth. A pointer slot
also accepts a raw integer address, such as a word returned by `load` from an untyped address or the literal `0`.

Ordinary pointer arithmetic preserves the destination type. Bare `store` also accepts an untyped integer address
as the destination. At such an address, integers, pointers, and `float` use four bytes and `float64` uses eight.
Bounds checks use the full write width. With guards enabled, an out-of-bounds store skips writing and still
consumes its stack operands.

#### Examples

```8f4e
int result
push 10
store &result
```

```8f4e
int8u[] pixels 4
int8u* pixel &pixels
push 255
push pixel
add 1
store
```

### storeBytes

The storeBytes instruction pops a destination address from the top of the stack, then pops `N` byte values and writes them contiguously to memory in pop order (first pop → `dst + 0`). Each value is truncated to a byte before storing.
Out-of-bounds byte writes are skipped instead of trapping. If only part of the range is in bounds, the in-bounds bytes are still written and the out-of-bounds bytes are skipped.

Stack layout before call: `... , byte1 , byte2 , ... , byteN , dstAddress`

#### Examples

```
int8[] buffer 8
push 72
push 101
push 108
push 108
push 111
push &buffer
storeBytes 5
```

### memoryCopy

The memoryCopy instruction takes a compile-time byte count argument, consumes a destination address and source address from the stack, then copies that many bytes within linear memory. Overlapping ranges are supported, matching WebAssembly `memory.copy` behavior.
If either source or destination range is out of bounds, the copy is skipped instead of trapping.

Stack layout before call: `... , dstAddress , srcAddress`

#### Examples

```
int[] source 5
int[] target 5
push &target
push &source
memoryCopy 20
```

### fill

The fill instruction consumes a destination address, integer byte value, and runtime byte count from the
stack. It fills that many bytes with the low eight bits of the value using WebAssembly `memory.fill`.
It takes no source arguments. The operation works in bytes regardless of the destination pointer type.

With memory guards enabled, a negative byte count or any range outside linear memory skips the entire fill.
A zero byte count writes nothing. Disabling memory guards exposes WebAssembly's native out-of-bounds trap.
Functions using fill require `#impure`.

When the address and byte count are known, the compiler omits the guard if the range fits in the minimum imported
WebAssembly memory size, including page padding. The range may span multiple 8f4e declarations or modules.
Existing proven address-range metadata can also eliminate the guard when it covers a known byte count.
Unknown ranges retain their runtime check; no additional language annotation is required for static ranges.

Stack layout before call: `... , dstAddress , byteValue , byteCount`

#### Examples

```
int8u[] pixels 256
push &pixels
push 0
push count(pixels)
fill
```

### clampAddress

The clampAddress instruction consumes an address and clamps it to the tracked address range carried by that stack value.
It pushes the clamped address back onto the stack and marks it safe for the requested access width, so later load and store instructions can avoid emitting their own runtime guard.

The optional argument is the access width in bytes. If omitted, it defaults to the global alignment boundary, currently `4` bytes.
Supported access widths are `1`, `2`, `4`, and `8`; compile-time expressions such as `sizeof(buffer)` are accepted when they resolve to one of those widths.
The compiler reports an error if the input address does not carry address range metadata, because there is no known range to clamp against.

The last valid address is `rangeEnd - accessWidth`. If the tracked range is shorter than the requested access width, the compiler reports an error because there is no address in that range that can safely satisfy the requested access.

#### Examples

```
int[] buffer 32
push &buffer
push 1024
add
clampAddress
load
```

```
int8[] bytes 16
push &bytes
push 1024
add
clampAddress 1
load8u
```

### clampModuleAddress

The clampModuleAddress instruction consumes an address and clamps it to the current module memory range.
It is available inside modules and uses the same optional access-width argument as clampAddress, defaulting to the global alignment boundary.

#### Examples

```
push 999999
clampModuleAddress
load
```

### clampGlobalAddress

The clampGlobalAddress instruction consumes an address and clamps it to the whole WebAssembly linear memory.
It is useful when the address did not come from a tracked 8f4e memory declaration but should still be made non-trapping before a memory access.

The optional argument is the access width in bytes and defaults to the global alignment boundary. Supported widths are `1`, `2`, `4`, and `8`, including compile-time expressions such as `sizeof(buffer)` when they resolve to one of those values. The last valid start address is based on the current WebAssembly memory size at runtime.

#### Examples

```
push externalAddress
clampGlobalAddress
load
```
