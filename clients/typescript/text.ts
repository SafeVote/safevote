/**
 * Whether a text is a token of chapter 2: 1 to 64 characters, each an ASCII
 * letter or digit or one of `-`, `.`, `_` and `:`. The type of a row, a value of
 * an enumeration and the id of an element are tokens. A text that should be one
 * and is not is refused as `encoding.token`.
 */
export function isToken(text: string): boolean {
  return /^[A-Za-z0-9._:-]{1,64}$/.test(text);
}

/**
 * Whether a text has no C0 or C1 control character, which are U+0000 to U+001F
 * and U+0080 to U+009F. A text that may have none and has one is refused as
 * `encoding.control-char`.
 */
export function isPlain(text: string): boolean {
  for (let i = 0; i < text.length; i++) {
    const unit = text.charCodeAt(i);
    if (unit < 0x20 || (unit >= 0x80 && unit < 0xa0)) return false;
  }
  return true;
}
