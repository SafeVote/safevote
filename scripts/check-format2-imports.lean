import Lean

/-! Check just the dependencies of the native and browser Format 2 entry
    points and the private selection relation. Importing the umbrella
    SafeVote library would bring the reference CLI into the check. -/

open Lean

private def forbidden (m : Name) : Bool :=
  (`SafeVote.Wire).isPrefixOf m ||
  (`SafeVote.Profile.Wire).isPrefixOf m ||
  (`SafeVote.Profile.Board).isPrefixOf m ||
  ((`SafeVote.Box).isPrefixOf m &&
    ![`SafeVote.Box.Comb, `SafeVote.Box.PublicProof, `SafeVote.Box.Joint].contains m)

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

/-- Wasm adapters are compiled outside Lake. Read their actual imports using
    Lean's header parser, without needing to build either reactor. -/
private def browserRoots (path : String) : IO (List Name) := do
  let (imports, _, messages) ← Elab.parseImports (← IO.FS.readFile path) (some path)
  let roots := imports.toList.map (·.module)
  if messages.hasErrors || !roots.any (fun m => (`SafeVote.Format2).isPrefixOf m) then
    throw <| IO.userError s!"Cannot identify Format 2 imports in {path}"
  return roots

def main : IO Unit := do
  let native ← nativeRoots
  let publicRoots ← browserRoots "wasm/BrowserFormat2.lean"
  let draftRoots ← browserRoots "wasm/BrowserDraft.lean"
  let roots := (`SafeVote.Reconcile.Selection :: (native ++ publicRoots ++ draftRoots)).eraseDups
  let env ← importModules (roots.toArray.map fun m => { module := m }) {}
  let modules := env.header.moduleNames
  let disallowed := modules.filter forbidden
  unless disallowed.isEmpty do
    throw <| IO.userError s!"Legacy dependencies in Format 2 or selection: {disallowed}"
  IO.println s!"Checked transitive imports of {roots.length} Format 2 and selection entry modules."
