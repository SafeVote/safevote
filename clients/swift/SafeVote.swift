import CSafeVote
import Foundation

public enum SafeVoteError: Error {
    case transport(Int32)
}

public enum SafeVote {
    public static func evaluate(_ request: Data) throws -> Data {
        var response: UnsafeMutablePointer<UInt8>?
        var count = 0
        let status = request.withUnsafeBytes { bytes in
            safevote_eval_v1(bytes.bindMemory(to: UInt8.self).baseAddress,
                             bytes.count, &response, &count)
        }
        guard status == 0, let response else { throw SafeVoteError.transport(status) }
        defer { safevote_free_v1(response) }
        return Data(bytes: response, count: count)
    }
}
