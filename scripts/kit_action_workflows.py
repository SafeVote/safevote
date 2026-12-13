"""Inventory pinned Actions in SafeVote's restricted, line-oriented workflow syntax."""

import re
from pathlib import Path


KEY = re.compile(r"([A-Za-z_][A-Za-z0-9_.-]*):(?: +(.*)|$)")
ITEM = re.compile(r"""(?:[A-Za-z0-9_./-]+|"[A-Za-z0-9_./-]*"|'[A-Za-z0-9_./-]*')""")
REMOTE = re.compile(r"([a-z0-9][a-z0-9_-]*(?:/[a-z0-9][a-z0-9_.-]*)+)@([0-9a-f]{40})")
LOCAL = re.compile(r"\./\.github/workflows/([A-Za-z0-9_-][A-Za-z0-9_.-]*\.ya?ml)")
QUOTED = re.compile(r"""(?:"[^"\\]*"|'(?:[^']|'')*')(?: +\#.*)?""")


def _value(text):
    """Accept complete single-line scalars and flat lists of scalar literals."""
    if text.startswith(('"', "'")):
        if not QUOTED.fullmatch(text):
            raise ValueError("unsupported quoted scalar")
        return text
    text = re.split(r"(?:^| +)#", text, maxsplit=1)[0].rstrip()
    if text.startswith("["):
        if not text.endswith("]") or not all(ITEM.fullmatch(x.strip()) for x in text[1:-1].split(",")):
            raise ValueError("unsupported flow collection")
    elif text.startswith(("{", "}", "]", "!", "&", "*", "?", ">", "%", "@", "`", "|", "- ", ": ")) or re.search(r":(?: |$)", text):
        raise ValueError("unsupported workflow syntax")
    return text


def _scan(path):
    parents = []
    calls = []
    events = set()
    top = set()
    anchors = {}
    jobs = set()
    block = None
    content_indent = None
    raw = path.read_bytes().decode("utf-8").replace("\r\n", "\n")
    if re.search(r"[\x00-\x08\x0b-\x1f\x7f\x85\u2028\u2029\ufeff]", raw):
        raise ValueError(f"{path}: unsupported character")
    for number, line in enumerate(raw.split("\n"), 1):
        text = line.lstrip(" ")
        indent = len(line) - len(text)
        if not text.strip():
            continue
        if block is not None and indent > block:
            if content_indent is None:
                content_indent = indent
            if indent < content_indent:
                raise ValueError(f"{path}:{number}: ambiguous block indentation")
            continue
        if text.startswith("#"):
            continue
        block = None
        content_indent = None
        try:
            if "\t" in text:
                raise ValueError("unsupported tab")
            text = text.rstrip()
            while parents and parents[-1][0] >= indent:
                parents.pop()
            sequence = text.startswith("- ")
            if sequence:
                text = text[2:]
                indent += 2
                if not text or text.startswith(" "):
                    raise ValueError("unsupported sequence indentation")
            entry = KEY.fullmatch(text)
            if not entry:
                if sequence:
                    _value(text)
                    continue
                raise ValueError("unsupported mapping key")
            key, value = entry.group(1), entry.group(2) or ""
            context = [name for _, name in parents]
            if not context and not sequence:
                if indent or key in top:
                    raise ValueError("invalid or repeated top-level key")
                top.add(key)
            if value == "|":
                if key in ("uses", "on", "workflow_call"):
                    raise ValueError("expected a single-line value")
                block = indent
                continue
            # native-link.yml reuses entire, already inspected step and output blocks.
            anchor = re.fullmatch(r"([&*])([a-zA-Z][a-zA-Z0-9_-]*)", value)
            if anchor and len(context) == 2 and context[0] == "jobs" and key in ("steps", "outputs"):
                symbol, name = anchor.groups()
                if symbol == "&" and name not in anchors:
                    anchors[name] = key
                    value = ""
                elif symbol == "*" and anchors.get(name) == key:
                    continue
                else:
                    raise ValueError("unresolved, repeated or mismatched block anchor")
            value = _value(value)
            if context == ["jobs"] and not sequence and not value:
                jobs.add(key)
            if key.lower() == "uses":
                job = len(context) == 2 and context[0] == "jobs" and not sequence
                step = len(context) == 3 and context[0] == "jobs" and context[2] == "steps"
                if key != "uses" or not (job or step):
                    raise ValueError("unexpected uses key")
                calls.append((value, job, number))
            if context == ["on"] and not sequence:
                if key == "workflow_call" and value:
                    raise ValueError("workflow_call must be a block or an empty event")
                events.add(key)
            elif not context and key == "on" and value:
                events.update(x.strip() for x in value.strip("[]").split(","))
            if not value:
                parents.append((indent, key))
        except ValueError as exc:
            raise ValueError(f"{path}:{number}: {exc}") from exc
    return calls, bool(jobs) and "workflow_call" in events


def references(root: Path) -> dict[str, str]:
    """Return each remote action path and its immutable Git revision, fully offline."""
    directory = root / ".github" / "workflows"
    if (root / ".github").is_symlink() or directory.is_symlink() or not directory.is_dir():
        raise ValueError("missing or linked workflow directory")
    workflows = {}
    for path in sorted(directory.iterdir()):
        if path.suffix in (".yml", ".yaml"):
            if path.is_symlink() or not path.is_file():
                raise ValueError(f"{path}: workflow must be a regular file")
            workflows[path.name] = _scan(path)
    if not workflows:
        raise ValueError("no workflows")
    pins = {}
    repository_pins = {}
    for name, (calls, _) in workflows.items():
        for value, job, number in calls:
            local = LOCAL.fullmatch(value)
            if local and job and local[1] in workflows and workflows[local[1]][1]:
                continue
            remote = REMOTE.fullmatch(value)
            if not remote or job:
                raise ValueError(f"{name}:{number}: unsupported action or missing reusable workflow: {value}")
            action, revision = remote.groups()
            repository = "/".join(action.split("/")[:2])
            if repository_pins.setdefault(repository, revision) != revision:
                raise ValueError(f"{name}:{number}: conflicting revisions for {repository}")
            pins[action] = revision
    return pins
