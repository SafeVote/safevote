// Preserve empty lines and require a final LF across arbitrary record chunks.
export async function* lines(
  chunks: AsyncIterable<string> | Iterable<string>,
): AsyncGenerator<string, void, void> {
  let pending = "";
  for await (const chunk of chunks) {
    const parts = (pending + chunk).split("\n");
    pending = parts.pop() ?? "";
    if (pending.length > 1048576) throw Error("request-limit");
    yield* parts;
  }
  if (pending !== "") throw Error("truncated-record");
}
