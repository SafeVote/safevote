// WebView messages carry serialized wire documents only. Each host global exists
// only inside its own packaged WebView, so every one may be absent.

/** What the Swift host's WKWebView exposes. A handler exists only if the host registered it. */
export interface SwiftBridge {
  messageHandlers?: {
    safeVote?: { postMessage(request: string): Promise<string> };
    saveEvidence?: { postMessage(request: string): Promise<unknown> };
  };
}
/** What the Kotlin host injects. Answers come back through `safeVoteReply`. */
export interface KotlinBridge {
  available(): boolean;
  submit(id: number, request: string): void;
  saveEvidence(request: string): void;
}
export type NativeReply = (id: number, response: string) => void;

declare global {
  var webkit: SwiftBridge | undefined;
  var SafeVoteAndroid: KotlinBridge | undefined;
  var safeVoteReply: NativeReply | undefined;
}
