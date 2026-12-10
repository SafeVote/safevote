// The clients support Chrome 111 and Safari 16.4 or later. esbuild lowers syntax
// to its target but supplies no missing library function, so refuse a bundle
// that names one those browsers lack.
const tooNew =
  /\b(?:URL\.(?:canParse|parse)|(?:Object|Map)\.groupBy|Array\.fromAsync|Promise\.(?:withResolvers|try)|AbortSignal\.any|RegExp\.escape|Iterator\.from|Error\.isError|Math\.sumPrecise|Uint8Array\.from(?:Hex|Base64)|Intl\.DurationFormat|Temporal\.[A-Z]\w+)\b|\.(?:toHex|toBase64|setFromHex|setFromBase64|isSubsetOf|isSupersetOf|isDisjointFrom|symmetricDifference|getOrInsert|getOrInsertComputed)\(/g;
export function checkBrowserSupport(file: string, code: string): void {
  const found = new Set(code.match(tooNew));
  if (found.size > 0)
    throw Error(`${file} needs a newer browser than the clients support: ${[...found].join(", ")}`);
}
