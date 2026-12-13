"""Check the work register's structure. Reviewers judge the evidence itself."""
import argparse
from collections import Counter
from pathlib import Path
import re

REGISTER = Path(__file__).resolve().parents[1] / "docs/open-work.md"
MASTER_PLAN = REGISTER.parent.parent / "MASTER_PLAN.md"
STATES = ("Open", "Decision", "External", "Done")
HEADER = "| ID | State | Outcome | Finish when |"
SEPARATOR = "| --- | --- | --- | --- |"
ROW_ID = re.compile(r'^\|[ \t]*<a id="([a-z]+-\d+)"></a>([A-Z]+-\d+)[ \t]*\|', re.MULTILINE)
PLACEHOLDERS = {
    "", "todo", "tbd", "tbc", "pending", "n a", "to be decided", "to be defined",
    "to be determined", "to be confirmed", "done", "complete", "completed",
    "when complete", "when completed", "when done", "work is complete",
}


# Table cells occupy one line. Match code spans first so a literal HTML
# comment in a command remains visible. Backtick delimiters must match.
INLINE = re.compile(r"(?<!`)(?P<ticks>`+)(?!`).*?(?<!`)(?P=ticks)(?!`)|<!--.*?(?:-->|$)")
NOTE = re.compile(INLINE.pattern + r"|(?<!\S)\*\*(?P<kind>Progress|Evidence)\.\*\*(?!\S)")
SPACING = re.compile(INLINE.pattern + r"|\s+")


def visible(value, *, mask_code=False):
    def render(match):
        if match["ticks"] is None:
            return ""
        # Keep a label for links written as [`command`](path).
        return "code" if mask_code else match[0]

    return INLINE.sub(render, value)


# A formatting change or a link back to the outcome adds no acceptance test.
def words(value):
    label = re.sub(r"\[([^]]+)\]\([^)]+\)", r"\1", visible(value))
    return " ".join(re.findall(r"\w+", label.casefold()))


def work_links(line, path):
    pattern = rf"\[[^]]+\]\({re.escape(path)}#([a-z]+-\d+)\)"
    return re.findall(pattern, visible(line, mask_code=True), re.IGNORECASE)


def split_finish(value, state):
    kind = "Evidence" if state == "Done" else "Progress"
    for match in NOTE.finditer(value):
        if match["kind"] == kind:
            return value[:match.start()].strip(), value[match.end():].strip()
    return value, None


def agreed(value):
    # The commands and link destinations are part of the agreed test.
    return SPACING.sub(lambda m: m[0] if m["ticks"] else " ", visible(value)).strip()


def targets(value):
    # Even pairs of backslashes render literally. An odd final backslash
    # escapes the opening bracket, so the displayed text supplies no link.
    return re.findall(r"(?<!\\)(?:\\\\)*\[[^]]+\]\(([^)\s]+)\)", visible(value, mask_code=True))


def check(text, *, master_plan="", prior_register=None, changes=None):
    seen = set()
    previous = {}
    if prior_register is not None:
        for line in prior_register.splitlines():
            match = ROW_ID.match(line)
            if match:
                cells = line.split("|")
                if len(cells) != 6:
                    raise ValueError(f"{match[2]}: malformed prior register row")
                state = cells[2].strip()
                criterion, _ = split_finish(cells[4], state)
                previous[match[2]] = state, agreed(criterion)
    counts = Counter()
    rows = None
    errors = []
    related = [
        (f"MASTER_PLAN.md:{number}", target)
        for number, line in enumerate(master_plan.splitlines(), 1)
        for target in work_links(line, "docs/open-work.md")
    ]
    for number, line in enumerate(text.splitlines() + [""], 1):
        related.extend((number, target) for target in work_links(line, ""))
        if rows is not None and (not line.startswith("|") or line == HEADER):
            if not rows:
                errors.append(f"{number}: empty work table")
            rows = None
        if line == HEADER:
            rows = 0
            needs_separator = True
            continue
        if rows is None:
            if '<a id="' in line or re.match(r"^\| [A-Z]+-\d+", line):
                errors.append(f"{number}: work item outside a register table")
            continue
        if needs_separator:
            needs_separator = False
            if line == SEPARATOR:
                continue
            errors.append(f"{number}: missing work table separator")
        rows += 1
        cells = [part.strip() for part in line.split("|")]
        if len(cells) != 6 or cells[0] or cells[-1] or not all(cells[1:-1]):
            errors.append(f"{number}: expected ID, state, outcome and finish condition")
            continue
        _, _, state, outcome, finish, _ = cells
        match = ROW_ID.match(line)
        if not match or match[1].upper() != match[2]:
            errors.append(f"{number}: ID needs a matching lowercase anchor")
            continue
        key = match[2]
        if key in seen:
            errors.append(f"{number}: duplicate {key}")
        seen.add(key)
        if state not in STATES:
            errors.append(f"{number}: {key} has unknown state {state}")
        counts[state] += 1
        gate, note = split_finish(finish, state)
        criterion = words(gate)
        if criterion in PLACEHOLDERS or criterion == words(outcome):
            errors.append(f"{number}: {key} needs a concrete finish condition")
        if key in previous and previous[key][0] != "Done":
            before, after = previous[key][1], agreed(gate)
            if before != after:
                difference = f"{key}: finish condition changed\n  before: {before}\n  after: {after}"
                if state == "Done":
                    errors.append(f"{number}: {difference}")
                elif changes is not None:
                    changes.append(difference)
            if state == "Done" and note is None:
                errors.append(f"{number}: {key} needs an **Evidence.** suffix when closing")
        # An agreed criterion can reference a directory of test cases.
        for link in targets(gate if state == "Done" else finish):
            if not link.startswith(("#", "https://")):
                target = REGISTER.parent / link.split("#")[0]
                if not target.exists():
                    errors.append(f"{number}: {key} missing finish condition reference {link}")
        if state == "Done":
            evidence = [
                link for link in targets(note if note is not None else finish)
                if not link.startswith("#")
                and (link.startswith("https://") or (REGISTER.parent / link.split("#")[0]).resolve() != REGISTER)
            ]
            if not evidence:
                errors.append(f"{number}: {key} needs an evidence link")
            for link in evidence:
                path = link.split("#")[0]
                if not path.startswith("https://") and not (path and (REGISTER.parent / path).is_file()):
                    errors.append(f"{number}: {key} missing evidence file {link}")
    for number, target in related:
        if target != target.lower() or target.upper() not in seen:
            errors.append(f"{number}: unknown related work item #{target}")
    if prior_register is not None:
        if not previous:
            errors.append("prior register has no work IDs")
        for missing in sorted(previous.keys() - seen):
            errors.append(f"{missing}: removed work ID from prior register")
    if not seen:
        errors.append("no work items found")
    if errors:
        raise ValueError("\n".join(errors))
    return counts


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--prior-register", type=Path, help="compare work IDs and finish conditions with this previous register")
    args = parser.parse_args()
    changes = []
    try:
        counts = check(
            REGISTER.read_text(encoding="utf-8"), master_plan=MASTER_PLAN.read_text(encoding="utf-8"),
            prior_register=args.prior_register.read_text(encoding="utf-8") if args.prior_register else None,
            changes=changes,
        )
    except (OSError, ValueError) as error:
        raise SystemExit(str(error)) from None
    for change in changes:
        print(change)
    print("Work register — " + ", ".join(f"{counts[state]} {state}" for state in STATES))
