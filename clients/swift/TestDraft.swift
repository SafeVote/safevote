import CSafeVote
import CSafeVoteDraft
import Foundation

extension SafeVote {
    /// Synthetic, offline Format 2 elections only. Never log a seed, choice,
    /// review, or signature. This interface makes no memory erasure guarantee.
    /// Inputs and any retained Data values belong to the caller. The draft
    /// keeps the review for its lifetime, including after finish or cancel.
    /// Copies of the Swift reference share one native session. The C API allows
    /// concurrent finish/cancel calls and consumes the session exactly once.
    public final class TestDraft: @unchecked Sendable {
        public enum Start: Sendable {
            case ready(TestDraft)
            case refused(Data)
        }

        public enum Failure: Error {
            case invalidReply
        }

        private let handle: OpaquePointer
        public let review: Data
        public var tracker: Data { review.subdata(in: 4..<36) }
        public var signingInput: Data { review.subdata(in: 36..<review.count) }

        private init(_ handle: OpaquePointer, review: Data) {
            self.handle = handle
            self.review = review
        }

        deinit { safevote_draft_free_v1(handle) }

        /// Read the authorized synthetic ballot before collecting choices.
        /// Returns the exact UTF-8 presentation JSON or "refuse <code>".
        /// Does not create a draft session or reserve a ballot slot.
        public static func present(definitionPin: Data, electionCode: Data, handle: Data,
                                   credential: Data, evidence: Data) throws -> Data {
            try call([definitionPin, electionCode, handle, credential, evidence]) { b, output, count in
                safevote_draft_present_v1(
                    b[0].baseAddress, b[0].count, b[1].baseAddress, b[1].count,
                    b[2].baseAddress, b[2].count, b[3].baseAddress, b[3].count,
                    b[4].baseAddress, b[4].count, output, count)
            }
        }

        /// Recheck the same account against both SVA1 packets. On a consistent
        /// extension (including an unchanged prefix), return the next presentation.
        /// Clear earlier choices on change or refusal. This does not prove freshness.
        public static func refresh(definitionPin: Data, electionCode: Data, handle: Data,
                                   credential: Data, evidence: Data, nextEvidence: Data) throws -> Data {
            let fields = [definitionPin, electionCode, handle, credential, evidence, nextEvidence]
            return try call(fields) { b, output, count in
                safevote_draft_refresh_v1(
                    b[0].baseAddress, b[0].count, b[1].baseAddress, b[1].count,
                    b[2].baseAddress, b[2].count, b[3].baseAddress, b[3].count,
                    b[4].baseAddress, b[4].count, b[5].baseAddress, b[5].count, output, count)
            }
        }

        /// Check a replacement public credential against a strictly longer
        /// witnessed history for the same account. Clear old choices and reviews.
        /// Returns the new ballot presentation or a refusal, without changing any key.
        public static func checkReissue(definitionPin: Data, electionCode: Data, handle: Data,
                                   credential: Data, evidence: Data, nextEvidence: Data,
                                   replacement: Data) throws -> Data {
            let fields = [definitionPin, electionCode, handle, credential, evidence, nextEvidence, replacement]
            return try call(fields) { b, output, count in
                safevote_draft_reissue_v1(
                    b[0].baseAddress, b[0].count, b[1].baseAddress, b[1].count,
                    b[2].baseAddress, b[2].count, b[3].baseAddress, b[3].count,
                    b[4].baseAddress, b[4].count, b[5].baseAddress, b[5].count,
                    b[6].baseAddress, b[6].count, output, count)
            }
        }

        /// Supply authenticated pins, fresh private entropy, named CBOR choices
        /// and the current SVA1 prefix. Sign only signingInput after review.
        public static func begin(definitionPin: Data, electionCode: Data, handle: Data,
                                 credential: Data, seed: Data, choices: Data,
                                 evidence: Data) throws -> Start {
            try start([definitionPin, electionCode, handle, credential, seed, choices, evidence],
                      selection: false)
        }

        /// Review a compact UTF-8 sv2/select/1 envelope bound to the displayed
        /// presentation. Keep these bytes private and supply a fresh seed.
        public static func select(definitionPin: Data, electionCode: Data, handle: Data,
                                  credential: Data, seed: Data, selection: Data,
                                  evidence: Data) throws -> Start {
            try start([definitionPin, electionCode, handle, credential, seed, selection, evidence],
                      selection: true)
        }

        private static func start(_ fields: [Data], selection: Bool) throws -> Start {
            var token: OpaquePointer?
            defer { if let token { safevote_draft_free_v1(token) } }
            let operation = selection ? safevote_draft_select_v1 : safevote_draft_begin_v1
            let reply = try call(fields) { b, output, count in
                operation(
                    b[0].baseAddress, b[0].count, b[1].baseAddress, b[1].count,
                    b[2].baseAddress, b[2].count, b[3].baseAddress, b[3].count,
                    b[4].baseAddress, b[4].count, b[5].baseAddress, b[5].count,
                    b[6].baseAddress, b[6].count, &token, output, count)
            }
            if token == nil && reply.starts(with: "refuse ".utf8) { return .refused(reply) }
            guard let owned = token, reply.count > 36, reply.starts(with: "SVP1".utf8) else {
                throw Failure.invalidReply
            }
            token = nil
            return .ready(TestDraft(owned, review: reply))
        }

        /// Supply freshly authenticated pins and evidence. Even an invalid
        /// attempt consumes the review. The result is an SVB1 candidate or a
        /// refusal. It does not establish that any ballot has been accepted.
        public func finish(definitionPin: Data, electionCode: Data, evidence: Data,
                           signature: Data) throws -> Data {
            try withExtendedLifetime(self) {
                try Self.call([definitionPin, electionCode, evidence, signature]) { b, output, count in
                    safevote_draft_finish_v1(handle,
                        b[0].baseAddress, b[0].count, b[1].baseAddress, b[1].count,
                        b[2].baseAddress, b[2].count, b[3].baseAddress, b[3].count,
                        output, count)
                }
            }
        }

        /// Return the native "cancelled" reply or a refusal if already consumed.
        public func cancel() throws -> Data {
            try withExtendedLifetime(self) {
                try Self.call([]) { _, output, count in
                    safevote_draft_cancel_v1(handle, output, count)
                }
            }
        }

        // Keep every Data range borrowed until the synchronous C call returns.
        // Do not concatenate the private fields into another request buffer.
        private static func call(_ fields: [Data], _ operation: (
            [UnsafeBufferPointer<UInt8>], UnsafeMutablePointer<UnsafeMutablePointer<UInt8>?>,
            UnsafeMutablePointer<Int>
        ) -> Int32) throws -> Data {
            var buffers: [UnsafeBufferPointer<UInt8>] = []
            var output: UnsafeMutablePointer<UInt8>?
            var count = 0
            func borrow(_ index: Int) -> Int32 {
                if index == fields.count { return operation(buffers, &output, &count) }
                return fields[index].withUnsafeBytes { bytes in
                    buffers.append(bytes.bindMemory(to: UInt8.self))
                    defer { buffers.removeLast() }
                    return borrow(index + 1)
                }
            }
            let status = borrow(0)
            guard status == 0, let output, count > 0 else {
                if let output { safevote_free_v1(output) }
                if status != 0 { throw SafeVoteError.transport(status) }
                throw Failure.invalidReply
            }
            // Transfer the allocation instead of copying the review into a
            // second buffer. The native release clears it when the last owner
            // lets go, including when validation of an SVP1 reply throws.
            return Data(bytesNoCopy: output, count: count, deallocator: .custom { bytes, _ in
                safevote_free_v1(bytes.assumingMemoryBound(to: UInt8.self))
            })
        }
    }
}
