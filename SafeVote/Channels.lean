import Std

/-! Channel identifiers shared by the public rule and the private inventory.
    Their declaration order supplies the alphabet, never a ranking. -/
namespace SafeVote.Reconcile

inductive Channel where
  | remote | mail | inPerson | backup | provisional
  deriving DecidableEq, BEq, Repr

def channels := [Channel.remote, .mail, .inPerson, .backup, .provisional]

def Channel.label : Channel → String
  | .remote => "remote"
  | .mail => "mail"
  | .inPerson => "in-person"
  | .backup => "backup"
  | .provisional => "provisional"

def Channel.parse (name : String) : Option Channel :=
  channels.find? fun c => c.label == name

def completeOrder (order : List Channel) : Bool :=
  order.length == channels.length && channels.all order.contains

end SafeVote.Reconcile
