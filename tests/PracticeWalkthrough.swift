// Test-only actions on the public fixture, from the fresh ballot after foreground return.
@MainActor
func finishPracticeWalkthrough(
    click: (String) async throws -> Void,
    wait: (String, String) async throws -> Void
) async throws {
    try await click("toggle/city/yes")
    try await click("prepare")
    try await wait("review", #"document.querySelector('[data-testid="answer/city"]')?.textContent === 'yes'"#)
    try await click("edit")
    try await wait("choosing", #"document.querySelector('[data-testid="toggle/city/yes"]')?.checked"#)
    try await click("skip/city")
    try await wait("choosing", #"document.querySelector('[data-testid="skip/city"]')?.checked && !document.querySelector('[data-testid="toggle/city/yes"]').checked"#)
    try await click("prepare")
    try await wait("review", #"document.querySelector('[data-testid="answer/city"]')?.textContent === 'Skipped'"#)
    try await click("confirm")
    try await wait("done", #"document.querySelector('h1')?.textContent === 'Practice complete' && !document.querySelector('[data-testid^="answer/"]')"#)
    try await click("start")
    try await wait("choosing", #"document.querySelector('input') && !document.querySelector('input:checked') && document.querySelector('[data-testid="prepare"]').disabled"#)
}
