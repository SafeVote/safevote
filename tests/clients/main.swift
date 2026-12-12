import Foundation

let response: Data
let environment = ProcessInfo.processInfo.environment
typealias Verify = (SafeVote.Mode, Data, Data, Data) throws -> Data
let operations: [(String, Verify)] = [
    ("SAFEVOTE_TEST_DEFINITION", SafeVote.verifyDefinition),
    ("SAFEVOTE_TEST_AMENDED_BALLOT", SafeVote.verifyAmendedBallot),
    ("SAFEVOTE_TEST_ADMISSIONS", SafeVote.verifyAdmissions),
    ("SAFEVOTE_TEST_OBSERVER", SafeVote.verifyObserverHistory),
    ("SAFEVOTE_TEST_OBSERVER_RECENCY", SafeVote.assessObserverHistory),
    ("SAFEVOTE_TEST_PENDING", SafeVote.checkPending),
    ("SAFEVOTE_TEST_PENDING_PAIR", SafeVote.checkPendingPair),
    ("SAFEVOTE_TEST_OPENING", SafeVote.verifyOpening),
    ("SAFEVOTE_TEST_AMENDED_CANVASS", SafeVote.verifyAmendedCanvass),
    ("SAFEVOTE_TEST_AMENDED_TALLY", SafeVote.verifyAmendedTally),
    ("SAFEVOTE_TEST_DISPOSITION", SafeVote.verifyDisposition),
    ("SAFEVOTE_TEST_AMENDED_RECEIPT", SafeVote.verifyAmendedReceipt),
    ("SAFEVOTE_TEST_RECEIPT_LOOKUP", SafeVote.verifyReceiptLookup),
    ("SAFEVOTE_TEST_OPEN_RECEIPT", SafeVote.verifyOpenReceipt),
    ("SAFEVOTE_TEST_TALLY", SafeVote.verifyTally),
    ("SAFEVOTE_TEST_OPEN_TALLY", SafeVote.verifyOpenTally),
]
let amendedAgreement = environment["SAFEVOTE_TEST_AMENDED_AGREEMENT"]
if let path = environment["SAFEVOTE_TEST_LOG_ENTRY"] {
    let entry = try Data(contentsOf: URL(fileURLWithPath: path))
    if entry.isEmpty {
        do {
            _ = try SafeVote.decodeLogEntry(Data(repeating: 0, count: 65536))
            fatalError("accepted oversized log entry")
        } catch SafeVoteError.transport(2) {}
    }
    response = try SafeVote.decodeLogEntry(entry)
} else if let directory = environment["SAFEVOTE_TEST_REVIEW"] {
    let base = URL(fileURLWithPath: directory, isDirectory: true)
    func read(_ name: String) throws -> Data {
        try Data(contentsOf: base.appendingPathComponent(name))
    }
    response = try SafeVote.verifyReview(mode: .test, definitionPin: read("definition.bin"),
        electionCode: read("election.bin"), policy: read("policy.bin"),
        left: read("left.bin"), right: read("right.bin"))
} else if let directory = amendedAgreement ?? environment["SAFEVOTE_TEST_AGREEMENT"] {
    let verifyPair = environment["SAFEVOTE_TEST_TIMES"] == nil
        ? (amendedAgreement == nil ? SafeVote.verifyAgreement : SafeVote.verifyAmendedAgreement)
        : (amendedAgreement == nil ? SafeVote.verifyAgreementReport : SafeVote.verifyAmendedAgreementReport)
    let base = URL(fileURLWithPath: directory, isDirectory: true)
    let pin = try Data(contentsOf: base.appendingPathComponent("definition.bin"))
    let code = try Data(contentsOf: base.appendingPathComponent("election.bin"))
    let left = try Data(contentsOf: base.appendingPathComponent("left.bin"))
    let right = try Data(contentsOf: base.appendingPathComponent("right.bin"))
    func compare(_ a: Data, _ b: Data) throws -> Data {
        try verifyPair(.test, pin, code, a, b)
    }
    response = try compare(left, right)
    if response.starts(with: "agreed ".utf8) {
        for (a, b) in [(Data(count: 31), code), (pin, Data(count: 33))] {
            do {
                _ = try verifyPair(.test, a, b, left, right)
                fatalError("accepted malformed agreement pin")
            } catch SafeVoteError.transport(1) {}
        }
        let live = try verifyPair(.live, pin, code, left, right)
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
} else if let (variable, verify) = operations.first(where: { environment[$0.0] != nil }),
          let directory = environment[variable] {
    let base = URL(fileURLWithPath: directory, isDirectory: true)
    let pin = try Data(contentsOf: base.appendingPathComponent("definition.bin"))
    let code = try Data(contentsOf: base.appendingPathComponent("election.bin"))
    let evidence = try Data(contentsOf: base.appendingPathComponent("evidence.bin"))
    response = try verify(.test, pin, code, evidence)
    let openTally = variable == "SAFEVOTE_TEST_OPEN_TALLY"
    let amendedReceipt = variable == "SAFEVOTE_TEST_AMENDED_RECEIPT"
    let openReceipt = variable == "SAFEVOTE_TEST_OPEN_RECEIPT"
    let receiptLookup = variable == "SAFEVOTE_TEST_RECEIPT_LOOKUP" || openReceipt
    let receipt = amendedReceipt || receiptLookup
    let recency = variable == "SAFEVOTE_TEST_OBSERVER_RECENCY"
    let observer = recency || variable == "SAFEVOTE_TEST_OBSERVER"
    let pair = variable == "SAFEVOTE_TEST_PENDING_PAIR"
    let pending = pair || variable == "SAFEVOTE_TEST_PENDING"
    if !response.starts(with: "refuse ".utf8) &&
        (!openTally || environment["SAFEVOTE_TEST_OPEN_LIMITS"] == "1") &&
        (!receiptLookup || environment["SAFEVOTE_TEST_RECEIPT_LIMITS"] == "1") &&
        (!(pending || amendedReceipt) || environment["SAFEVOTE_TEST_PENDING_LIMITS"] == "1") {
        for (a, b) in [(Data(count: 31), code), (pin, Data(count: 33))] {
            do {
                _ = try verify(.test, a, b, evidence)
                fatalError("accepted malformed pin")
            } catch SafeVoteError.transport(1) {}
        }
        let live = try verify(.live, pin, code, evidence)
        let testOnly = openTally || receipt || pending || observer || variable == "SAFEVOTE_TEST_DISPOSITION"
        let expected = testOnly ? "refuse invalid-arguments" : "refuse definition.invalid"
        precondition(live == Data(expected.utf8))
        let packetLimit = 16 * 1024 * 1024
        let limit = openReceipt ? 36 + 82 * 1024 * 1024 : openTally ? 82 * 1024 * 1024 :
            receipt ? packetLimit + 36 : observer ? packetLimit + 8232 + (recency ? 24 : 0) :
            pair ? 76 + 3 * packetLimit : pending ? 72 + 2 * packetLimit : packetLimit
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
} else {
    FileHandle.standardError.write(Data("Expected a Format 2 fixture selector.\n".utf8))
    exit(2)
}
try FileHandle.standardOutput.write(contentsOf: response)
