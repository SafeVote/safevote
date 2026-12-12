import CSafeVote
import Foundation

public enum SafeVoteError: Error {
    case invalidSavedTracker
    case transport(Int32)
}

public enum SafeVote {
    public enum Mode: UInt32 {
        case test = 0
        case live = 1
    }

    /// Decode one canonical public log entry (up to 65,535 bytes).
    /// Returns UTF-8 JSON with the exact public fields, or a Lean refusal.
    /// Decoding alone does not authenticate the entry.
    public static func decodeLogEntry(_ entry: Data) throws -> Data {
        try call(entry, safevote_decode_log_entry_v1)
    }

    /// Supply a trusted mode and two independent 32-byte pins. The response
    /// is UTF-8 text, either "recorded <tracker> <root> <index>" or "refuse <code>".
    public static func verifyRecorded(mode: Mode, definitionPin: Data, electionCode: Data,
                                      evidence: Data) throws -> Data {
        try verifyPinned(mode, definitionPin, electionCode, evidence, safevote_verify_recorded_v1)
    }

    /// Verify public SVT1 evidence with independent 32-byte pins. Returns the
    /// original UTF-8 JSON report or "refuse <code>" without a trailing newline.
    public static func verifyTally(mode: Mode, definitionPin: Data, electionCode: Data,
                                   evidence: Data) throws -> Data {
        try verifyPinned(mode, definitionPin, electionCode, evidence, safevote_verify_tally_v1)
    }

    /// In test mode, verify the signed sums and opened ballots in one SVU1
    /// record. Returns the Lean verifier's UTF-8 report or "refuse <code>".
    public static func verifyOpenTally(mode: Mode, definitionPin: Data, electionCode: Data,
                                       evidence: Data) throws -> Data {
        try verifyPinned(mode, definitionPin, electionCode, evidence, safevote_verify_open_tally_v1)
    }

    /// Test mode only. Verify an SVT1 tally and the counted status of each
    /// admitted ballot. Returns the original UTF-8 JSON or "refuse <code>".
    public static func verifyDisposition(mode: Mode, definitionPin: Data, electionCode: Data,
                                         evidence: Data) throws -> Data {
        try verifyPinned(mode, definitionPin, electionCode, evidence, safevote_verify_disposition_v1)
    }

    /// Check a receipt locally in a closed SVT1 test election. Prefix the
    /// record with the saved 32-byte tracker and big-endian UInt32 revision.
    public static func verifyReceiptLookup(mode: Mode, definitionPin: Data, electionCode: Data,
                                           evidence: Data) throws -> Data {
        try verifyPinned(mode, definitionPin, electionCode, evidence, safevote_verify_receipt_lookup_v1)
    }

    /// Check the private tracker and revision against a complete SVU1 test tally.
    public static func verifyOpenReceipt(mode: Mode, definitionPin: Data, electionCode: Data,
                                         evidence: Data) throws -> Data {
        try verifyPinned(mode, definitionPin, electionCode, evidence, safevote_verify_open_receipt_v1)
    }

    /// Replay SVX1 for the supplied tracker and revision under the independent pins.
    public static func verifyAmendedReceipt(mode: Mode, definitionPin: Data, electionCode: Data,
                                            evidence: Data) throws -> Data {
        try verifyPinned(mode, definitionPin, electionCode, evidence, safevote_verify_amended_receipt_v1)
    }

    /// Verify the witnessed pre-close definition history with independent pins.
    public static func verifyDefinition(mode: Mode, definitionPin: Data, electionCode: Data,
                                        evidence: Data) throws -> Data {
        try verifyPinned(mode, definitionPin, electionCode, evidence, safevote_verify_definition_v1)
    }

    /// Verify every pre-close admission. Retained parts do not establish counting.
    public static func verifyAdmissions(mode: Mode, definitionPin: Data, electionCode: Data,
                                        evidence: Data) throws -> Data {
        try verifyPinned(mode, definitionPin, electionCode, evidence, safevote_verify_admissions_v1)
    }

    /// Test mode only. Supply the independently trusted 32-byte observer code
    /// followed by the exact SVJ1 file. Authentication establishes neither
    /// freshness nor independence from other sources.
    public static func verifyObserverHistory(mode: Mode, definitionPin: Data, electionCode: Data,
                                              evidence: Data) throws -> Data {
        try verifyPinned(mode, definitionPin, electionCode, evidence, safevote_verify_observer_history_v1)
    }

    /// Test mode only. Prepend now, maximum age and future skew in seconds
    /// (three big-endian UInt64 values) to the observer verification request.
    /// Each value must be at most 2^53 - 1. Recency covers both the signed
    /// collection time and a witness quorum. A newer record may still exist.
    public static func assessObserverHistory(mode: Mode, definitionPin: Data, electionCode: Data,
                                              evidence: Data) throws -> Data {
        try verifyPinned(mode, definitionPin, electionCode, evidence, safevote_assess_observer_history_v1)
    }

    /// Test mode only. Compare the saved submission with a witnessed history
    /// using the check-pending wire format. Keep the request on the device.
    /// Only "exact" establishes recording at the saved position in this view.
    public static func checkPending(mode: Mode, definitionPin: Data, electionCode: Data,
                                    evidence: Data) throws -> Data {
        try verifyPinned(mode, definitionPin, electionCode, evidence, safevote_check_pending_v1)
    }

    /// Test mode only. Compare a private saved submission with two witnessed
    /// histories locally. Frame the first SVA1 with its big-endian UInt32 length.
    /// Neither the findings nor their relation establish freshness or counting.
    public static func checkPendingPair(mode: Mode, definitionPin: Data, electionCode: Data,
                                        evidence: Data) throws -> Data {
        try verifyPinned(mode, definitionPin, electionCode, evidence, safevote_check_pending_pair_v1)
    }

    /// Verify SVO1 evidence under independent pins. The UTF-8 reply is a
    /// refusal or a JSON report. Check quorum even on a verified report.
    public static func verifyOpening(mode: Mode, definitionPin: Data, electionCode: Data,
                                     evidence: Data) throws -> Data {
        try verifyPinned(mode, definitionPin, electionCode, evidence, safevote_verify_opening_v1)
    }

    /// Verify both closes and the selected ballots. This does not verify tally totals.
    public static func verifyAmendedCanvass(mode: Mode, definitionPin: Data, electionCode: Data,
                                            evidence: Data) throws -> Data {
        try verifyPinned(mode, definitionPin, electionCode, evidence, safevote_verify_amended_canvass_v1)
    }

    /// Verify the witnessed tally after election rule changes, including both closes.
    public static func verifyAmendedTally(mode: Mode, definitionPin: Data, electionCode: Data,
                                          evidence: Data) throws -> Data {
        try verifyPinned(mode, definitionPin, electionCode, evidence, safevote_verify_amended_tally_v1)
    }

    /// Verify the signed ballot in its amended state. This does not establish counting.
    public static func verifyAmendedBallot(mode: Mode, definitionPin: Data, electionCode: Data,
                                           evidence: Data) throws -> Data {
        try verifyPinned(mode, definitionPin, electionCode, evidence, safevote_verify_amended_ballot_v1)
    }

    private static func verifyPinned(_ mode: Mode, _ definitionPin: Data, _ electionCode: Data,
                                     _ evidence: Data, _ operation: (
        UInt32, UnsafePointer<UInt8>?, Int, UnsafePointer<UInt8>?, Int,
        UnsafePointer<UInt8>?, Int, UnsafeMutablePointer<UnsafeMutablePointer<UInt8>?>?,
        UnsafeMutablePointer<Int>?
    ) -> Int32) throws -> Data {
        try definitionPin.withUnsafeBytes { pin in
            try electionCode.withUnsafeBytes { code in
                try call(evidence) { bytes, length, response, count in
                    operation(mode.rawValue, pin.bindMemory(to: UInt8.self).baseAddress, pin.count,
                              code.bindMemory(to: UInt8.self).baseAddress, code.count,
                              bytes, length, response, count)
                }
            }
        }
    }

    /// Independently verify two SVT1 packets under the same trusted pins.
    /// Returns "agreed <rootHex> <size>" or "refuse <code>" as UTF-8 bytes.
    public static func verifyAgreement(mode: Mode, definitionPin: Data, electionCode: Data,
                                       left: Data, right: Data) throws -> Data {
        try verifyPair(mode, definitionPin, electionCode, left, right, safevote_verify_agreement_v1)
    }

    /// Independently verify two SVX1 packets under the same trusted pins.
    /// Returns "agreed <rootHex> <size>" or "refuse <code>" as UTF-8 bytes.
    public static func verifyAmendedAgreement(mode: Mode, definitionPin: Data, electionCode: Data,
                                       left: Data, right: Data) throws -> Data {
        try verifyPair(mode, definitionPin, electionCode, left, right, safevote_verify_amended_agreement_v1)
    }

    /// Independently verify two SVT1 packets under the same trusted pins.
    /// Returns signed times as JSON or "refuse <code>" as UTF-8 bytes.
    public static func verifyAgreementReport(mode: Mode, definitionPin: Data, electionCode: Data,
                                       left: Data, right: Data) throws -> Data {
        try verifyPair(mode, definitionPin, electionCode, left, right, safevote_verify_agreement_report_v1)
    }

    /// Independently verify two SVX1 packets under the same trusted pins.
    /// Returns signed times as JSON or "refuse <code>" as UTF-8 bytes.
    public static func verifyAmendedAgreementReport(mode: Mode, definitionPin: Data, electionCode: Data,
                                       left: Data, right: Data) throws -> Data {
        try verifyPair(mode, definitionPin, electionCode, left, right, safevote_verify_amended_agreement_report_v1)
    }

    /// Apply an external SVR1 policy. Inspect "satisfied" even on a JSON reply.
    public static func verifyReview(mode: Mode, definitionPin: Data, electionCode: Data,
                                    policy: Data, left: Data, right: Data) throws -> Data {
        try policy.withUnsafeBytes { rules in
            try verifyPair(mode, definitionPin, electionCode, left, right) {
                kind, pin, pinLen, code, codeLen, a, aLen, b, bLen, output, count in
                safevote_verify_review_v1(kind, pin, pinLen, code, codeLen,
                    rules.bindMemory(to: UInt8.self).baseAddress, rules.count,
                    a, aLen, b, bLen, output, count)
            }
        }
    }

    /// Replay both recordings. Equal logs are consistent. No freshness claim.
    public static func verifyExtension(mode: Mode, definitionPin: Data, electionCode: Data,
                                       earlier: Data, later: Data) throws -> Data {
        try verifyPair(mode, definitionPin, electionCode, earlier, later, safevote_verify_extension_v1)
    }

    private static func verifyPair(_ mode: Mode, _ definitionPin: Data, _ electionCode: Data,
                                   _ left: Data, _ right: Data,
                                   _ operation: (UInt32, UnsafePointer<UInt8>?, Int,
                                     UnsafePointer<UInt8>?, Int, UnsafePointer<UInt8>?, Int,
                                     UnsafePointer<UInt8>?, Int, UnsafeMutablePointer<UnsafeMutablePointer<UInt8>?>?,
                                     UnsafeMutablePointer<Int>?) -> Int32) throws -> Data {
        try definitionPin.withUnsafeBytes { pin in
            try electionCode.withUnsafeBytes { code in
                try left.withUnsafeBytes { first in
                    try call(right) { bytes, length, response, count in
                        operation(
                            mode.rawValue, pin.bindMemory(to: UInt8.self).baseAddress, pin.count,
                            code.bindMemory(to: UInt8.self).baseAddress, code.count,
                            first.bindMemory(to: UInt8.self).baseAddress, first.count,
                            bytes, length, response, count)
                    }
                }
            }
        }
    }

    /// Match the verified recording to a tracker saved separately by the voter.
    public static func verifyMyRecording(mode: Mode, definitionPin: Data, electionCode: Data,
                                         evidence: Data, savedTracker: Data) throws -> Data {
        guard savedTracker.count == 32 else { throw SafeVoteError.invalidSavedTracker }
        let expected = savedTracker.map { String(format: "%02x", $0) }.joined()
        let reply = try verifyRecorded(mode: mode, definitionPin: definitionPin,
                                       electionCode: electionCode, evidence: evidence)
        if reply.starts(with: "recorded ".utf8) && !reply.starts(with: "recorded \(expected) ".utf8) {
            return Data("refuse host.tracker-mismatch".utf8)
        }
        return reply
    }

    private static func call(_ request: Data, _ operation: (
        UnsafePointer<UInt8>?, Int, UnsafeMutablePointer<UnsafeMutablePointer<UInt8>?>?,
        UnsafeMutablePointer<Int>?
    ) -> Int32) throws -> Data {
        var response: UnsafeMutablePointer<UInt8>?
        var count = 0
        let status = request.withUnsafeBytes { bytes in
            operation(bytes.bindMemory(to: UInt8.self).baseAddress, bytes.count, &response, &count)
        }
        guard status == 0, let response else { throw SafeVoteError.transport(status) }
        defer { safevote_free_v1(response) }
        return Data(bytes: response, count: count)
    }
}
