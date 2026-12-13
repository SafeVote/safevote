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


def check(text, *, master_plan="", prior_register=None):
    seen = set()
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
        criterion = words(finish)
        if criterion in PLACEHOLDERS or criterion == words(outcome):
            errors.append(f"{number}: {key} needs a concrete finish condition")
        links = re.findall(r"\[[^]]+\]\(([^)\s]+)\)", visible(finish, mask_code=True))
        for link in links:
            if state != "Done" and not link.startswith(("#", "https://")):
                target = REGISTER.parent / link.split("#")[0]
                if not target.exists():
                    errors.append(f"{number}: {key} missing finish condition reference {link}")
        if state == "Done":
            evidence = [
                link for link in links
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
        previous = {match[2] for match in ROW_ID.finditer(prior_register)}
        if not previous:
            errors.append("prior register has no work IDs")
        for missing in sorted(previous - seen):
            errors.append(f"{missing}: removed work ID from prior register")
    if not seen:
        errors.append("no work items found")
    if errors:
        raise ValueError("\n".join(errors))
    return counts


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--prior-register", type=Path, help="require every work ID in this previous register")
    args = parser.parse_args()
    try:
        counts = check(
            REGISTER.read_text(encoding="utf-8"), master_plan=MASTER_PLAN.read_text(encoding="utf-8"),
            prior_register=args.prior_register.read_text(encoding="utf-8") if args.prior_register else None,
        )
    except (OSError, ValueError) as error:
        raise SystemExit(str(error)) from None
    print("Work register — " + ", ".join(f"{counts[state]} {state}" for state in STATES))
