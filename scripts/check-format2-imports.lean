import Lean

/-! Check the shipped Format 2 entry points, private selection and signature
    driver separately from the diagnostic CLI. Check the full proof library separately
    because it also includes the diagnostic modules. -/

open Lean

private def forbidden (m : Name) : Bool :=
  (`SafeVote.Wire).isPrefixOf m ||
  (`SafeVote.Profile.Wire).isPrefixOf m ||
  (`SafeVote.Profile.Board).isPrefixOf m ||
  (`SafeVote.Profile.Quorum).isPrefixOf m ||
  (`SafeVote.Box).isPrefixOf m

/-- Native entry modules are named by the generated Lean initializers called
    by the C bridge. The current module components are all alphanumeric. -/
private def nativeRoots : IO (List Name) := do
  let source ← IO.FS.readFile "native/safevote.c"
  let mut roots := []
  for suffix in (source.splitOn "initialize_safevote_").drop 1 do
    let symbol := suffix.takeWhile (fun c : Char => c.isAlphanum || c == '_')
    let m := (symbol.toString.replace "_" ".").toName
    unless (`SafeVote.Format2).isPrefixOf m do
      throw <| IO.userError s!"Unexpected native entry module: {symbol}"
    roots := m :: roots
  if roots.isEmpty then throw <| IO.userError "No native Format 2 initializers found"
  return roots.eraseDups

/-- Read the actual entry imports with Lean's header parser. This needs
    neither the standalone executable nor the browser reactors to be built. -/
private def headerRoots (path : String) (expected : Name := `SafeVote.Format2) : IO (List Name) := do
  let (imports, _, messages) ← Elab.parseImports (← IO.FS.readFile path) (some path)
  let roots := imports.toList.map (·.module)
  if messages.hasErrors || !roots.any (expected.isPrefixOf ·) then
    throw <| IO.userError s!"Cannot identify {expected} imports in {path}"
  return roots

private def diagnosticModules : List Name :=
  [`SafeVote.Cbor.Tool, `SafeVote.Log.Command, `SafeVote.Format2.HeaderCommand]

private def checkModules (label : String) (modules : Array Name)
    (allowDiagnostics : Bool := false) : IO Unit := do
  let disallowed := modules.filter forbidden
  unless disallowed.isEmpty do
    throw <| IO.userError s!"Legacy dependencies in {label}: {disallowed}"
  unless allowDiagnostics do
    let leaked := modules.filter fun m => diagnosticModules.any (·.isPrefixOf m)
    unless leaked.isEmpty do
      throw <| IO.userError s!"Diagnostic dependencies in {label}: {leaked}"

private def checkedImports (label : String) (roots : List Name)
    (allowDiagnostics : Bool := false) : IO (Array Name) := do
  let env ← importModules (roots.toArray.map fun m => { module := m }) {}
  let modules := env.header.moduleNames
  checkModules label modules allowDiagnostics
  return modules

private def checkAll (native : List Name) : IO Unit := do
  let _ ← checkedImports "proof library" [`SafeVote] (allowDiagnostics := true)
  let poll ← headerRoots "Main.lean"
  let publicRoots ← headerRoots "wasm/BrowserFormat2.lean"
  let draftRoots ← headerRoots "wasm/BrowserDraft.lean"
  let driver ← headerRoots "tests/sig/SigDriver.lean" `SafeVote.Sig
  let roots := (`SafeVote.Reconcile.ChannelCommand :: `SafeVote.Reconcile.WitnessedSelection :: `SafeVote.Reconcile.Selection ::
    (native ++ poll ++ publicRoots ++ draftRoots ++ driver)).eraseDups
  let _ ← checkedImports "Format 2, selection or signature driver" roots
  let diagnostics ← checkedImports "diagnostics" (← headerRoots "DiagnosticsMain.lean")
    (allowDiagnostics := true)
  for m in diagnosticModules do
    unless diagnostics.contains m do
      throw <| IO.userError s!"Missing diagnostic dependency: {m}"
  IO.println s!"Checked transitive imports of {roots.length} entry modules for Format 2, selection and the signature driver, plus the diagnostic CLI."

/-- One dotted module per line for the native build. Include SHA-256
    directly so that archive member order cannot change the linked image.
    The Lean runtime remains separate. -/
private def printNative (modules : Array Name) : IO Unit := do
  let names := (modules.filter fun m =>
    (`SafeVote).isPrefixOf m || (`Hash.Sha256).isPrefixOf m).map (·.toString)
  for name in names.qsort (· < ·) do
    IO.println name

def main (args : List String) : IO Unit := do
  let native ← nativeRoots
  match args with
  | [] => checkAll native
  | ["--native-roots"] =>
    -- Bootstrap from C before the entry modules have been compiled.
    checkModules "native roots" native.toArray
    printNative native.toArray
  | ["--native-closure"] => printNative (← checkedImports "native bridge" native)
  | _ => throw <| IO.userError "Usage: check-format2-imports.lean [--native-roots|--native-closure]"
