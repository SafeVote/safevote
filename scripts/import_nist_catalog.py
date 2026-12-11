"""Read the ballot catalog of a single NIST ERR v2 pre-election report for review."""
import argparse
from graphlib import CycleError, TopologicalSorter
import hashlib
import json
from pathlib import Path
import re


def distinct(values, label):
    if len(set(values)) != len(values):
        raise ValueError(f"duplicate {label}")
    return values


def unique_object(pairs):
    distinct([key for key, _ in pairs], "JSON key")
    return dict(pairs)


def typed(value, kind):
    if not isinstance(value, dict) or value.get("@type") != "ElectionResults." + kind:
        raise ValueError(f"expected {kind}")
    return value


def rows(record, key):
    values = record[key]
    if not isinstance(values, list) or not values:
        raise ValueError(f"expected a nonempty {key} list")
    return values


def token(value):
    if not isinstance(value, str) or not re.fullmatch(r"[A-Za-z0-9._:-]{1,64}", value):
        raise ValueError("identifier outside the SafeVote token alphabet")
    return value


def text(value):
    if not isinstance(value, str) or not value:
        raise ValueError("expected nonempty text")
    return value


def names(value):
    result = []
    for row in rows(typed(value, "InternationalizedText"), "Text"):
        translation = typed(row, "LanguageString")
        result.append([text(translation["Language"]), text(translation["Content"])])
    distinct([lang.casefold() for lang, _ in result], "translation language")
    return result


def refs(record, key, known):
    values = distinct([token(ref) for ref in rows(record, key)], key)
    if not all(ref in known for ref in values):
        raise ValueError(f"unresolved {key}")
    return values


def invalid_constant(value):
    raise ValueError(f"invalid JSON number {value}")


def read_catalog(raw):
    report = typed(json.loads(raw.decode("utf-8"), object_pairs_hook=unique_object, parse_constant=invalid_constant), "ElectionReport")
    if report["Status"] != "pre-election" or any(
        type(report[key]) is not int or report[key] != 1 for key in ("SequenceStart", "SequenceEnd")
    ):
        raise ValueError("expected one complete pre-election report")
    elections = rows(report, "Election")
    if len(elections) != 1:
        raise ValueError("expected one election")
    election = typed(elections[0], "Election")
    object_ids = set()

    def identified(row, kind):
        value = token(typed(row, kind)["@id"])
        if value in object_ids:
            raise ValueError(f"duplicate object ID {value}")
        object_ids.add(value)
        return value

    units = {}
    source_units = rows(report, "GpUnit")
    for row in source_units:
        unit = identified(row, "ReportingUnit")
        units[unit] = {"id": unit, "type": text(row["Type"]), "name": names(row["Name"]), "parentIds": []}
    for row in source_units:
        if row.get("ComposingGpUnitIds", []) != []:
            for child in refs(row, "ComposingGpUnitIds", units):
                units[child]["parentIds"].append(row["@id"])
    try:
        tuple(TopologicalSorter({key: unit["parentIds"] for key, unit in units.items()}).static_order())
    except CycleError as exc:
        raise ValueError("cyclic reporting units") from exc
    scope = token(election["ElectionScopeId"])
    if scope not in units:
        raise ValueError("unresolved election scope")

    options = {}
    contests = []
    for row in rows(election, "Contest"):
        contest = identified(row, "BallotMeasureContest")
        district = token(row["ElectionDistrictId"])
        if district not in units:
            raise ValueError("unresolved contest district")
        choices = []
        for selection in rows(row, "ContestSelection"):
            choice = identified(selection, "BallotMeasureSelection")
            choices.append({"id": choice, "name": names(selection["Selection"])})
        options[contest] = {choice["id"] for choice in choices}
        contests.append({"id": contest, "name": text(row["Name"]), "ballotTitle": names(row["BallotTitle"]),
                         "districtId": district, "variation": text(row["VoteVariation"]), "options": choices})

    styles = []
    for row in rows(election, "BallotStyle"):
        typed(row, "BallotStyle")
        if row.get("PartyIds", []) != []:
            raise ValueError("party-specific styles require a party catalog")
        ids = [token(ref["Value"]) for ref in rows(row, "ExternalIdentifier")
               if typed(ref, "ExternalIdentifier")["Type"] == "local-level"]
        if len(ids) != 1:
            raise ValueError("style requires one local-level identifier")
        content = []
        for item in rows(row, "OrderedContent"):
            contest = token(typed(item, "OrderedContest")["ContestId"])
            if contest not in options:
                raise ValueError("unresolved ordered contest")
            order = refs(item, "OrderedContestSelectionIds", options[contest])
            if set(order) != options[contest]:
                raise ValueError("incomplete style option order")
            content.append({"contestId": contest, "optionIds": order})
        distinct([item["contestId"] for item in content], "contest in style")
        styles.append({"id": ids[0], "unitIds": refs(row, "GpUnitIds", units), "content": content})
    distinct([style["id"] for style in styles], "style ID")
    return {"sourceSha256": hashlib.sha256(raw).hexdigest(), "electionName": names(election["Name"]),
            "scopeId": scope, "units": list(units.values()), "contests": contests, "styles": styles}


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("report", type=Path)
    args = parser.parse_args()
    try:
        print(json.dumps(read_catalog(args.report.read_bytes()), ensure_ascii=False, indent=2, allow_nan=False))
    except (OSError, UnicodeError, ValueError, KeyError, TypeError, RecursionError) as exc:
        parser.exit(1, f"Catalog import failed: {exc}\n")
