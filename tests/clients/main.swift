import Foundation

let response: Data
let environment = ProcessInfo.processInfo.environment
if let directory = environment["SAFEVOTE_TEST_AGREEMENT"] {
    let base = URL(fileURLWithPath: directory, isDirectory: true)
    let pin = try Data(contentsOf: base.appendingPathComponent("definition.bin"))
    let code = try Data(contentsOf: base.appendingPathComponent("election.bin"))
    let left = try Data(contentsOf: base.appendingPathComponent("left.bin"))
    let right = try Data(contentsOf: base.appendingPathComponent("right.bin"))
    func compare(_ a: Data, _ b: Data) throws -> Data {
        try SafeVote.verifyAgreement(mode: .test, definitionPin: pin, electionCode: code,
                                     left: a, right: b)
    }
    response = try compare(left, right)
    if response.starts(with: "agreed ".utf8) {
        for (a, b) in [(Data(count: 31), code), (pin, Data(count: 33))] {
            do {
                _ = try SafeVote.verifyAgreement(mode: .test, definitionPin: a, electionCode: b,
                                                  left: left, right: right)
                fatalError("accepted malformed agreement pin")
            } catch SafeVoteError.transport(1) {}
        }
        let live = try SafeVote.verifyAgreement(mode: .live, definitionPin: pin, electionCode: code,
                                                left: left, right: right)
        precondition(live == Data("refuse definition.invalid".utf8))
        let limit = 16 * 1024 * 1024
        for bad in [Data(), Data(count: limit + 1)] {
            for (a, b) in [(bad, right), (left, bad)] {
                do {
                    _ = try compare(a, b)
                    fatalError("accepted invalid agreement packet length")
                } catch SafeVoteError.transport(let status) {
                    precondition(status == (bad.isEmpty ? 1 : 2))
                }
            }
        }
    }
} else if let directory = environment["SAFEVOTE_TEST_DEFINITION"] ??
          environment["SAFEVOTE_TEST_AMENDED_BALLOT"] ??
          environment["SAFEVOTE_TEST_ADMISSIONS"] ??
          environment["SAFEVOTE_TEST_AMENDED_CANVASS"] ?? environment["SAFEVOTE_TEST_TALLY"] {
    let verify = environment["SAFEVOTE_TEST_DEFINITION"] != nil ? SafeVote.verifyDefinition :
        environment["SAFEVOTE_TEST_AMENDED_BALLOT"] != nil ? SafeVote.verifyAmendedBallot :
        environment["SAFEVOTE_TEST_ADMISSIONS"] != nil ? SafeVote.verifyAdmissions :
        environment["SAFEVOTE_TEST_AMENDED_CANVASS"] != nil ? SafeVote.verifyAmendedCanvass :
        SafeVote.verifyTally
    let base = URL(fileURLWithPath: directory, isDirectory: true)
    let pin = try Data(contentsOf: base.appendingPathComponent("definition.bin"))
    let code = try Data(contentsOf: base.appendingPathComponent("election.bin"))
    let evidence = try Data(contentsOf: base.appendingPathComponent("evidence.bin"))
    response = try verify(.test, pin, code, evidence)
    if !response.starts(with: "refuse ".utf8) {
        for (a, b) in [(Data(count: 31), code), (pin, Data(count: 33))] {
            do {
                _ = try verify(.test, a, b, evidence)
                fatalError("accepted malformed pin")
            } catch SafeVoteError.transport(1) {}
        }
        let live = try verify(.live, pin, code, evidence)
        precondition(live == Data("refuse definition.invalid".utf8))
        let limit = 16 * 1024 * 1024
        let malformed = try verify(.test, pin, code, Data(count: limit))
        precondition(malformed == Data("refuse invalid-wire".utf8))
        do {
            _ = try verify(.test, pin, code, Data(count: limit + 1))
            fatalError("accepted oversized evidence")
        } catch SafeVoteError.transport(2) {}
    }
} else if let directory = environment["SAFEVOTE_TEST_EXTENSION"] {
    let base = URL(fileURLWithPath: directory, isDirectory: true)
    let pin = try Data(contentsOf: base.appendingPathComponent("definition.bin"))
    let code = try Data(contentsOf: base.appendingPathComponent("election.bin"))
    let earlier = try Data(contentsOf: base.appendingPathComponent("earlier.bin"))
    let later = try Data(contentsOf: base.appendingPathComponent("later.bin"))
    func compare(_ a: Data, _ b: Data) throws -> Data {
        try SafeVote.verifyExtension(mode: .test, definitionPin: pin, electionCode: code,
                                     earlier: a, later: b)
    }
    response = try compare(earlier, later)
    if response.starts(with: "consistent ".utf8) {
        for bad in [Data(), Data(count: 4 * 1024 * 1024 + 1)] {
            for (a, b) in [(bad, later), (earlier, bad)] {
                do {
                    _ = try compare(a, b)
                    fatalError("accepted invalid view length")
                } catch SafeVoteError.transport(let status) {
                    precondition(status == (bad.isEmpty ? 1 : 2))
                }
            }
        }
    }
} else if let directory = environment["SAFEVOTE_TEST_RECORDING"] {
    let base = URL(fileURLWithPath: directory, isDirectory: true)
    let pin = try Data(contentsOf: base.appendingPathComponent("definition.bin"))
    let code = try Data(contentsOf: base.appendingPathComponent("election.bin"))
    let evidence = try Data(contentsOf: base.appendingPathComponent("evidence.bin"))
    for (a, b) in [(Data(count: 31), code), (pin, Data(count: 33))] {
        do {
            _ = try SafeVote.verifyRecorded(mode: .test, definitionPin: a, electionCode: b, evidence: evidence)
            fatalError("accepted malformed recording pin")
        } catch SafeVoteError.transport(1) {}
    }
    response = try SafeVote.verifyRecorded(mode: .test, definitionPin: pin, electionCode: code,
                                           evidence: evidence)
    let saved = try Data(contentsOf: base.appendingPathComponent("tracker.bin"))
    func check(_ tracker: Data) throws -> Data {
        try SafeVote.verifyMyRecording(mode: .test, definitionPin: pin, electionCode: code,
                                       evidence: evidence, savedTracker: tracker)
    }
    for bad in [Data(count: 31), Data(count: 33)] {
        do {
            _ = try check(bad)
            fatalError("accepted malformed saved tracker")
        } catch SafeVoteError.invalidSavedTracker {}
    }
    let matched = try check(saved)
    precondition(matched == response)
    var wrong = saved
    wrong[31] ^= 1
    let changed = try check(wrong)
    precondition(changed == (response.starts(with: "recorded ".utf8)
                             ? Data("refuse host.tracker-mismatch".utf8) : response))
    if response.starts(with: "recorded ".utf8) {
        let live = try SafeVote.verifyRecorded(mode: .live, definitionPin: pin, electionCode: code,
                                               evidence: evidence)
        precondition(live == Data("refuse definition.invalid".utf8))
        do {
            _ = try SafeVote.verifyRecorded(mode: .test, definitionPin: pin, electionCode: code,
                                            evidence: Data(count: 4 * 1024 * 1024 + 1))
            fatalError("accepted oversized recording")
        } catch SafeVoteError.transport(2) {}
    }
} else if let fixture = environment["SAFEVOTE_TEST_SEAL_FIXTURE"] {
    response = try SafeVote.seal(Data(contentsOf: URL(fileURLWithPath: fixture)))
} else {
    response = try SafeVote.evaluate(FileHandle.standardInput.readDataToEndOfFile())
}
try FileHandle.standardOutput.write(contentsOf: response)
