"""Check the work register's structure. Reviewers judge the evidence itself."""
from collections import Counter
from pathlib import Path
import re

REGISTER = Path(__file__).resolve().parents[1] / "docs/open-work.md"
STATES = ("Open", "Decision", "External", "Done")
HEADER = "| ID | State | Outcome | Finish when |"
PLACEHOLDERS = {
    "", "todo", "tbd", "tbc", "pending", "n a", "to be decided", "to be defined",
    "to be determined", "to be confirmed",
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


def check(text):
    seen = set()
    counts = Counter()
    rows = None
    errors = []
    related = []
    for number, line in enumerate(text.splitlines() + [""], 1):
        if rows is not None and not line.startswith("|"):
            if not rows:
                errors.append(f"{number}: empty work table")
            rows = None
        if line == HEADER:
            rows = 0
            continue
        if rows is None:
            if '<a id="' in line or re.match(r"^\| [A-Z]+-\d+", line):
                errors.append(f"{number}: work item outside a register table")
            continue
        if line == "| --- | --- | --- | --- |":
            continue
        rows += 1
        cells = [part.strip() for part in line.split("|")]
        if len(cells) != 6 or cells[0] or cells[-1] or not all(cells[1:-1]):
            errors.append(f"{number}: expected ID, state, outcome and finish condition")
            continue
        _, name, state, outcome, finish, _ = cells
        match = re.fullmatch(r'<a id="([a-z]+-\d+)"></a>([A-Z]+-\d+)', name)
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
            if re.fullmatch(r"#[a-z]+-\d+", link, re.IGNORECASE):
                related.append((number, key, link[1:]))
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
    for number, key, target in related:
        if target != target.lower() or target.upper() not in seen:
            errors.append(f"{number}: {key} unknown related work item #{target}")
    if not seen:
        errors.append("no work items found")
    if errors:
        raise ValueError("\n".join(errors))
    return counts


if __name__ == "__main__":
    try:
        counts = check(REGISTER.read_text(encoding="utf-8"))
    except ValueError as error:
        raise SystemExit(str(error)) from None
    print("Work register — " + ", ".join(f"{counts[state]} {state}" for state in STATES))
