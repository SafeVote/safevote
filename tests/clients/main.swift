import Foundation

let request = FileHandle.standardInput.readDataToEndOfFile()
try FileHandle.standardOutput.write(contentsOf: SafeVote.evaluate(request))
