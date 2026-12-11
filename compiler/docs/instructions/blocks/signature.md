# Signature block

`signature NAME` / `signatureEnd` declares the type of a callable dependency without an executable body:

```8f4e
signature transform
param float value
signatureEnd float

signature tick
signatureEnd
```

Parameters use `param`, and zero or more return types follow `signatureEnd` in stack order. Types and arity limits
match ordinary functions, including pointer element types and depths. Empty signatures describe entries or functions
with no parameters and no return values. Parameter names document the interface; compatibility depends on types.

Signatures belong to their project or group scope. A child group can use `pass transform` or `pass transform localType`
to receive a signature from its immediate parent. Signature blocks contain only their header, parameters, closing
instruction, and comments. They allocate no memory and emit no function body.

Inside a module, use a signature to declare a permanent callable binding:

```8f4e
module processor
fn& transform shape double
float out

call shape 0.5
store &out
moduleEnd
```

The syntax is `fn& signatureName functionName functionReference`. The final operand names a visible function, local
entry, or direct child group's exposed entry. It has no leading `&`. The declared signature selects a concrete
function overload, and both its parameter and return types must match. Binding names are local to the module and
must not collide with its memory, fixed memory references, constants, locals, or another callable binding.
Unqualified function targets use ordinary function identifiers, including names such as `compute!$`.

Use the built-in `void` signature in `fn&` to bind a function or entry with zero parameters and zero results.
It is available in every project and group scope. A visible signature named `void`, declared locally or received
through `pass`, takes precedence over the built-in.

`call functionName` consumes arguments and produces results using the ordinary stack convention. Binding declarations
are resolved at compile time, allocate no memory, and produce ordinary direct calls. They cannot be pushed, passed,
returned, stored, or reassigned as runtime values. The editor displays callable connectors as `[>]` and draws their
connections independently of memory addresses.
