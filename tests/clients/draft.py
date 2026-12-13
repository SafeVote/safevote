"""Signed synthetic fixture only. Read framed inputs in memory, never print their contents."""
from concurrent.futures import ThreadPoolExecutor
import copy
import sys
from threading import Barrier

from loaded_pair import check_loaded_pair
from safevote_draft import Draft, SyntheticDrafts


def frame():
    size = sys.stdin.buffer.read(4)
    assert len(size) == 4
    n = int.from_bytes(size, "big")
    assert 0 < n <= 16 * 1024 * 1024
    data = sys.stdin.buffer.read(n)
    assert len(data) == n
    return data


(pin, code, handle, credential, seed, choices, evidence, signature, review, submission,
 changed, presentation, selection, stale_selection,
 quiet, key, before, after) = (frame() for _ in range(18))
(reissue_pin, reissue_code, voter, old_key, new_key, prior, later) = (frame() for _ in range(7))
assert not sys.stdin.buffer.read(1)
api = SyntheticDrafts(sys.argv[1])
check_loaded_pair(api._client._lib, sys.argv[1], "safevote_draft_begin_v1")
spent = b"refuse session.consumed"


def begin():
    d = api.begin(pin, code, handle, credential, seed, choices, evidence)
    assert isinstance(d, Draft)
    assert b"SVP1" + d.tracker + d.signing_input == review
    return d


def select(packet):
    return api.select(pin, code, handle, credential, seed, packet, evidence)


def finish(d):
    return d.finish(pin, code, evidence, signature)


assert api.present(pin, code, handle, credential, evidence) == presentation
assert api.present(pin, code, handle, credential, changed) == b"refuse ballot.replacement"
assert api.present(pin, code, handle, b"", evidence) == b"refuse row.body-digest"
amended = api.present(pin, code, quiet, key, after)
assert amended.startswith(b"{")
assert api.refresh(pin, code, quiet, key, before, after) == amended
assert api.refresh(pin, code, quiet, key, after, before) == b"refuse log.consistency"
assert api.refresh(pin, code, handle, credential, evidence, evidence) == presentation
assert api.refresh(pin, code, handle, credential, evidence, changed) == b"refuse ballot.replacement"
account = (reissue_pin, reissue_code, voter)
replacement = api.present(*account, new_key, later)
assert replacement.startswith(b"{")
assert api.check_reissue(*account, old_key, prior, later, new_key) == replacement
assert api.check_reissue(*account, new_key, later, prior, old_key) == b"refuse log.consistency"
assert api.check_reissue(*account, old_key, prior, later, old_key) == b"refuse row.body-digest"
assert api.check_reissue(*account, old_key, prior, prior, old_key) == b"refuse ballot.credential"
try:
    api.present(pin, code, handle[:-1], credential, evidence)
except ValueError:
    pass
else:
    raise AssertionError("accepted short handle")
assert select(stale_selection) == b"refuse ballot.state"
try:
    select(bytes(163841))
except ValueError:
    pass
else:
    raise AssertionError("accepted oversize selection")
with select(selection) as draft:
    assert b"SVP1" + draft.tracker + draft.signing_input == review
    assert finish(draft) == submission
    assert finish(draft) == spent
    assert draft.cancel() == spent
with select(selection) as draft:
    assert draft.cancel() == b"cancelled"
    assert finish(draft) == spent

assert api.begin(pin, code, handle, credential, seed, b"", evidence).startswith(b"refuse ")
with begin() as draft:
    assert finish(draft) == submission
    assert finish(draft) == spent
    assert draft.cancel() == spent
with begin() as draft:
    assert draft.cancel() == b"cancelled"
    assert finish(draft) == spent
with begin() as draft:
    assert draft.finish(pin, code, changed, signature) == b"refuse session.changed"
    assert finish(draft) == spent
for size in (len(signature), 4213):
    with begin() as draft:
        assert draft.finish(pin, code, evidence, bytes(size)) == b"refuse ballot.signature"
        assert finish(draft) == spent
with begin() as draft:
    try:
        copy.copy(draft)
    except TypeError:
        pass
    else:
        raise AssertionError("copyable review")
draft.close()
assert finish(draft) == spent
for bad, expected in [(bytearray(1), TypeError), (bytes(4214), ValueError)]:
    with begin() as draft:
        try:
            draft.finish(pin, code, evidence, bad)
        except expected:
            pass
        else:
            raise AssertionError("expected input error")
        assert finish(draft) == spent


def raced(d, gate):
    gate.wait()
    return finish(d)


with begin() as draft, ThreadPoolExecutor(max_workers=2) as pool:
    gate = Barrier(2)
    tasks = [pool.submit(raced, draft, gate) for _ in range(2)]
    assert sorted(t.result() for t in tasks) == sorted([submission, spent])
