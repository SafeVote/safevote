import SafeVote.Profile.Crypto

/-! Rules for reasoning about successful checks independently of a record format. -/
namespace SafeVote.Profile.Checked

theorem bind_ok {α β : Type} {x : Check α} {f : α → Check β} {b : β} :
    (x >>= f) = .ok b ↔ ∃ a, x = .ok a ∧ f a = .ok b := by
  cases x <;> simp [bind, Except.bind]

theorem require_ok {c : Bool} {reason : String} {u : Unit} :
    require c reason = .ok u ↔ c = true := by
  unfold require
  split <;> simp_all

theorem pure_ok {α : Type} {a b : α} : (pure a : Check α) = .ok b ↔ a = b := by
  simp [pure, Except.pure]

theorem throw_ne_ok {α : Type} {reason : String} {a : α} : (throw reason : Check α) ≠ .ok a :=
  fun h => nomatch h

/-- Loop rule for `for … in` over a list inside `Check`. -/
theorem forIn_ok {α β : Type} {f : α → β → Check (ForInStep β)} {inv : List α → β → Prop}
    {post : β → Prop}
    (step : ∀ a rest b r, inv (a :: rest) b → f a b = .ok r →
      match r with
      | .yield b' => inv rest b'
      | .done b' => post b')
    (stop : ∀ b, inv [] b → post b) :
    ∀ (l : List α) (b out : β), inv l b → forIn l b f = .ok out → post out := by
  intro l
  induction l with
  | nil =>
    intro b out hb h
    rw [List.forIn_nil, pure_ok] at h
    exact h ▸ stop b hb
  | cons a rest ih =>
    intro b out hb h
    rw [List.forIn_cons, bind_ok] at h
    obtain ⟨r, hr, h⟩ := h
    have := step a rest b r hb hr
    cases r with
    | done b' => rw [pure_ok] at h; exact h ▸ this
    | yield b' => exact ih b' out this h

end SafeVote.Profile.Checked
