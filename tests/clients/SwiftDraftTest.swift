// Synthetic test fields arrive on stdin. No signing keys, file output
// or diagnostics containing packet bytes. Exit nonzero on any mismatch.
import Foundation

@main
struct SwiftDraftTest {
    typealias Draft = SafeVote.TestDraft
    enum Failure: Error { case mismatch(UInt) }

    static func require(_ condition: Bool, line: UInt = #line) throws {
        guard condition else { throw Failure.mismatch(line) }
    }

    static func transport(_ status: Int32, line: UInt = #line, _ body: () throws -> Void) throws {
        do {
            try body()
            throw Failure.mismatch(line)
        } catch SafeVoteError.transport(let code) {
            try require(code == status, line: line)
        }
    }

    static func run() throws {
        let input = FileHandle.standardInput.readDataToEndOfFile()
        var pos = 0
        func next() throws -> Data {
            try require(input.count - pos >= 4)
            let size = input[pos..<(pos + 4)].reduce(0) { $0 * 256 + Int($1) }
            pos += 4
            try require(size <= input.count - pos)
            defer { pos += size }
            return input.subdata(in: pos..<(pos + size))
        }
        let pin = try next(), code = try next(), handle = try next(), credential = try next()
        let seed = try next(), choices = try next(), evidence = try next(), signature = try next()
        let review = try next(), submission = try next()
        #if !CHECK_ONLY_RELEASES
        let changed = try next()
        let presentation = try next(), selection = try next(), staleSelection = try next()
        let quiet = try next(), key = try next(), before = try next(), after = try next()
        let reissuePin = try next(), reissueCode = try next(), voter = try next()
        let oldKey = try next(), newKey = try next(), oldHistory = try next(), newHistory = try next()
        try require(pos == input.count)
        let expected = try Draft.present(definitionPin: reissuePin, electionCode: reissueCode,
                                         handle: voter, credential: newKey, evidence: newHistory)
        try require(expected.first == 0x7b)
        func reissue(_ replacement: Data) throws -> Data {
            try Draft.checkReissue(definitionPin: reissuePin, electionCode: reissueCode, handle: voter,
                              credential: oldKey, evidence: oldHistory, nextEvidence: newHistory,
                              replacement: replacement)
        }
        try require(try reissue(newKey) == expected)
        try require(try reissue(oldKey) == Data("refuse row.body-digest".utf8))
        try require(try Draft.checkReissue(definitionPin: reissuePin, electionCode: reissueCode, handle: voter,
                                      credential: newKey, evidence: newHistory, nextEvidence: oldHistory,
                                      replacement: oldKey) == Data("refuse log.consistency".utf8))
        try transport(2) { _ = try reissue(Data(count: (1 << 20) + 1)) }

        let amended = try Draft.present(definitionPin: pin, electionCode: code, handle: quiet,
                                        credential: key, evidence: after)
        try require(amended.first == 0x7b)
        try require(try Draft.refresh(definitionPin: pin, electionCode: code, handle: quiet,
                                      credential: key, evidence: before, nextEvidence: after) == amended)
        try require(try Draft.refresh(definitionPin: pin, electionCode: code, handle: quiet,
                                      credential: key, evidence: after, nextEvidence: before)
                    == Data("refuse log.consistency".utf8))
        let consumed = Data("refuse session.consumed".utf8)

        func present(voter: Data = handle, history: Data = evidence) throws -> Data {
            try Draft.present(definitionPin: pin, electionCode: code, handle: voter,
                              credential: credential, evidence: history)
        }
        try require(try present() == presentation)
        try require(try present(voter: Data(count: 32)) == Data("refuse ballot.handle".utf8))
        try require(try present(history: Data()) == Data("refuse invalid-wire".utf8))
        try transport(1) { _ = try present(voter: Data(count: 31)) }
        try transport(2) { _ = try present(history: Data(count: (16 << 20) + 1)) }

        func refresh(_ next: Data) throws -> Data {
            try Draft.refresh(definitionPin: pin, electionCode: code, handle: handle,
                              credential: credential, evidence: evidence, nextEvidence: next)
        }
        try require(try refresh(evidence) == presentation)
        try require(try refresh(changed) == Data("refuse ballot.replacement".utf8))
        try require(try refresh(Data()) == Data("refuse invalid-wire".utf8))
        try transport(2) { _ = try refresh(Data(count: (16 << 20) + 1)) }

        #endif
        func begin(draw: Data = seed, selection: Data = choices, history: Data = evidence) throws -> Draft.Start {
            try Draft.begin(definitionPin: pin, electionCode: code, handle: handle,
                            credential: credential, seed: draw, choices: selection, evidence: history)
        }
        func start() throws -> Draft {
            guard case .ready(let draft) = try begin() else { throw Failure.mismatch(#line) }
            try require(draft.review == review)
            try require(draft.tracker == review[4..<36])
            try require(draft.signingInput == review.dropFirst(36))
            return draft
        }
        func finish(_ draft: Draft, definition: Data = pin, history: Data = evidence,
                    sig: Data = signature) throws -> Data {
            try draft.finish(definitionPin: definition, electionCode: code,
                             evidence: history, signature: sig)
        }
        #if CHECK_SWIFT_CLEANUP
        // End the handle and Data lifetimes at distinct function returns,
        // even in an optimized build. Only the review should still be live.
        enum End: CaseIterable { case release, cancel, finish }
        @inline(never) func leaveDraft(_ operation: End) throws -> Data {
            let active = try start()
            switch operation {
            case .release: break
            case .cancel: try require(try active.cancel() == Data("cancelled".utf8))
            case .finish: try require(try finish(active) == submission)
            }
            return active.review
        }
        @inline(never) func inspect(_ operation: End) throws {
            let kept = try leaveDraft(operation)
            try require(kept == review)
            kept.withUnsafeBytes { check_retained_review($0.baseAddress, $0.count) }
        }
        for operation in End.allCases {
            watch_draft(0)
            try inspect(operation)
            check_released(operation == .release ? 2 : 3)
        }
        // Failing the reply allocation leaves an unpublished handle to clear.
        watch_draft(2)
        try transport(4) { _ = try start() }
        check_released(1)
        #if CHECK_ONLY_RELEASES
        FileHandle.standardOutput.write(Data("Swift cleanup checked\n".utf8))
        #endif
        #endif
        #if !CHECK_ONLY_RELEASES
        func select(_ bytes: Data) throws -> Draft.Start {
            try Draft.select(definitionPin: pin, electionCode: code, handle: handle,
                             credential: credential, seed: seed, selection: bytes, evidence: evidence)
        }
        guard case .refused(let mismatch) = try select(staleSelection),
              case .ready(let selected) = try select(selection) else {
            throw Failure.mismatch(#line)
        }
        try require(mismatch == Data("refuse ballot.state".utf8))
        try require(selected.review == review)
        try require(try finish(selected) == submission)
        try require(try selected.cancel() == consumed)
        try transport(2) { _ = try select(Data(count: 160 * 1024 + 1)) }

        try transport(1) { _ = try begin(draw: Data(count: 31)) }
        try transport(2) { _ = try begin(selection: Data(count: 160 * 1024 + 1)) }
        guard case .refused(let malformed) = try begin(selection: choices + Data([0])),
              case .refused(let occupied) = try begin(history: changed) else {
            throw Failure.mismatch(#line)
        }
        try require(malformed == Data("refuse invalid-wire".utf8))
        try require(occupied == Data("refuse ballot.replacement".utf8))

        let first = try start(), cancelled = try start()
        try require(try cancelled.cancel() == Data("cancelled".utf8))
        try require(try cancelled.cancel() == consumed)
        try require(try finish(cancelled) == consumed)
        try require(try finish(first) == submission)
        try require(try finish(first) == consumed)
        try require(try first.cancel() == consumed)

        for size in [3405, 4213] {
            let bad = try start()
            try require(try finish(bad, sig: Data(count: size)) == Data("refuse ballot.signature".utf8))
            try require(try finish(bad) == consumed)
        }
        let stale = try start()
        try require(try finish(stale, history: changed) == Data("refuse session.changed".utf8))
        try require(try finish(stale) == consumed)
        let invalid = try start()
        try transport(1) { _ = try finish(invalid, definition: Data(count: 31)) }
        try require(try finish(invalid) == consumed)
        let oversize = try start()
        try transport(2) { _ = try finish(oversize, sig: Data(count: 4214)) }
        try require(try finish(oversize) == consumed)

        // A caller may keep the review and its field values past ARC cleanup
        // of the session, and may mutate a returned Data independently.
        weak var dropped: Draft?
        var retained: Data
        let signing: Data
        do {
            let active = try start()
            dropped = active
            retained = active.review
            signing = active.signingInput
            try require(dropped != nil)
        }
        try require(dropped == nil)
        try require(retained == review && signing == review.dropFirst(36))
        retained.append(0)
        try require(retained.dropLast() == review && signing == review.dropFirst(36))

        // Compare the borrowed inputs with the independent frames after
        // successful, refused and throwing calls.
        pos = 0
        for field in [pin, code, handle, credential, seed, choices, evidence, signature,
                      review, submission, changed, presentation, selection, staleSelection] {
            try require(field == next())
        }
        #endif
    }

    static func main() {
        do {
            try run()
        } catch Failure.mismatch(let line) {
            FileHandle.standardError.write(Data("Swift draft check failed at line \(line)\n".utf8))
            exit(1)
        } catch {
            exit(1)
        }
    }
}
