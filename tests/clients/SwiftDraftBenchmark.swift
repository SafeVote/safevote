// Only the signed synthetic replay from benchmark-ios-draft.py. No real
// entropy, device key, ballot output or signing input in the report.
#if !os(iOS) || !targetEnvironment(simulator)
#error("This benchmark requires the iOS simulator.")
#endif
import Foundation

@main
enum SwiftDraftBenchmark {
    typealias Draft = SafeVote.TestDraft
    enum Failure: Error { case mismatch }

    static func run() throws {
        let input = FileHandle.standardInput
        func next() throws -> Data {
            let header = input.readData(ofLength: 4)
            let n = header.reduce(0) { $0 * 256 + Int($1) }
            guard header.count == 4, (1...(16 << 20)).contains(n) else { throw Failure.mismatch }
            let data = input.readData(ofLength: n)
            guard data.count == n else { throw Failure.mismatch }
            return data
        }
        let pin = try next(), code = try next(), handle = try next(), credential = try next()
        let seed = try next(), selection = try next(), evidence = try next(), signature = try next()
        let presentation = try next(), review = try next(), submission = try next(), stale = try next()
        let consumed = Data("refuse session.consumed".utf8)

        func prepare(_ choices: Data) throws -> Draft.Start {
            try Draft.select(definitionPin: pin, electionCode: code, handle: handle,
                             credential: credential, seed: seed, selection: choices, evidence: evidence)
        }
        func finish(_ draft: Draft) throws -> Data {
            try draft.finish(definitionPin: pin, electionCode: code, evidence: evidence, signature: signature)
        }
        func time() -> UInt64 { DispatchTime.now().uptimeNanoseconds }
        // Wait for the driver to finish the other process's trial first.
        func waitFor(_ step: UInt8) throws {
            guard input.readData(ofLength: 1) == Data([step]) else { throw Failure.mismatch }
        }
        for step in 1...4 {
            try waitFor(UInt8(step))
            let start = time()
            let shown = try Draft.present(definitionPin: pin, electionCode: code,
                                          handle: handle, credential: credential, evidence: evidence)
            let shownAt = time()
            guard shown == presentation else { throw Failure.mismatch }
            let preparing = time()
            let result = try prepare(selection)
            let prepared = time()
            guard case .ready(let draft) = result, draft.review == review else { throw Failure.mismatch }
            let finishing = time()
            let ballot = try finish(draft)
            let finished = time()
            guard ballot == submission, try draft.cancel() == consumed else { throw Failure.mismatch }
            let trial = ["present": shownAt - start, "select": prepared - preparing,
                         "finish": finished - finishing]
            var line = try JSONSerialization.data(withJSONObject: trial, options: [.sortedKeys])
            line.append(10)
            FileHandle.standardOutput.write(line)
        }

        // Refusals and cancellation must pass too, outside the timed sections.
        try waitFor(5)
        guard case .refused(let reply) = try prepare(stale), reply == Data("refuse ballot.state".utf8),
              case .ready(let cancelled) = try prepare(selection), cancelled.review == review,
              try cancelled.cancel() == Data("cancelled".utf8), try finish(cancelled) == consumed
        else { throw Failure.mismatch }
    }

    static func main() {
        do { try run() } catch {
            FileHandle.standardError.write(Data("Draft benchmark failed.\n".utf8))
            exit(1)
        }
    }
}
