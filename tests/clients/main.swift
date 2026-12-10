import Foundation

let response: Data
if let fixture = ProcessInfo.processInfo.environment["SAFEVOTE_TEST_SEAL_FIXTURE"] {
    response = try SafeVote.seal(Data(contentsOf: URL(fileURLWithPath: fixture)))
} else {
    response = try SafeVote.evaluate(FileHandle.standardInput.readDataToEndOfFile())
}
try FileHandle.standardOutput.write(contentsOf: response)
