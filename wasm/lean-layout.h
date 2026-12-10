/* Compile with every Lean-generated C module. The pinned Lean header
   selects the 32-bit scalar layout using LEAN_EMSCRIPTEN, including on
   WASI. One source literal must occupy two words, preserving all 8 bytes. */
#include <lean/lean.h>
_Static_assert(sizeof(void *) == 4, "expected a wasm32 target");
_Static_assert(sizeof((lean_object *[]){
    LEAN_SCALAR_PTR_LITERAL(1, 2, 3, 4, 5, 6, 7, 8)
}) == 8, "Lean scalar literals require two wasm32 words");
