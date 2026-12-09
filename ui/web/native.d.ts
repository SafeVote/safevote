// WebView messages carry serialized wire documents only.
declare var webkit: {
  messageHandlers: {
    safeVote: { postMessage(request: string): Promise<string> };
    saveEvidence?: { postMessage(request: string): void };
  };
};
declare var SafeVoteAndroid: {
  available(): boolean;
  submit(id: number, request: string): void;
  saveEvidence(request: string): void;
};
declare var safeVoteReply: (id: number, response: string) => void;
