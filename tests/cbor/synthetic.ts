// Test inputs only. Valid values go through the existing reference encoder.
// Noncanonical forms and cutoffs start from explicit wire bytes.
import { encode, type Value } from "../reference/cbor.ts";
import { unhex, type Entry } from "./lines.ts";

const sequence = (length: number, from = 0): Uint8Array =>
  Uint8Array.from({ length }, (_, i) => from + i);

export function synthetic(
  section: (heading: string) => void,
  add: (label: string, bytes: Uint8Array, entry?: Entry, depth?: number, size?: number) => void,
): void {
  function value(label: string, input: Value, entry: Entry = "item") {
    const encoded = encode({ depth: 16, size: 65536 }, input);
    if (!encoded.ok) throw Error(label);
    add(label, encoded.bytes, entry);
  }
  function raw(label: string, digits: string, entry?: Entry, depth?: number, size?: number) {
    add(label, unhex(digits), entry, depth, size);
  }

  section(`# Unsigned integers
# Every argument is in its shortest form. The values around 2^53 are where a
# reader that keeps integers in a double goes wrong.`);
  for (const n of [
    0n,
    1n,
    10n,
    23n,
    24n,
    25n,
    100n,
    255n,
    256n,
    1000n,
    65535n,
    65536n,
    1000000n,
    2n ** 32n - 1n,
    2n ** 32n,
    1000000000000n,
    2n ** 53n - 1n,
    2n ** 53n,
    2n ** 53n + 1n,
    2n ** 63n - 1n,
    2n ** 63n,
    2n ** 64n - 2n,
    2n ** 64n - 1n,
  ])
    value(`the integer ${n}`, n);

  section(`# Byte strings`);
  value("the empty byte string", sequence(0));
  value("one zero byte", sequence(1));
  value("four bytes", sequence(4, 1));
  value("23 bytes, the longest with the length in the first byte", sequence(23));
  value("24 bytes, the shortest with one byte of length", sequence(24));
  value("255 bytes", sequence(255));
  value("256 bytes, the shortest with two bytes of length", sequence(256));
  value(
    "bytes that would be ill-formed as text are fine in a byte string",
    Uint8Array.of(0xc0, 0x80),
  );

  section(`# Text strings
# Text is well-formed UTF-8 and nothing more at this level: any scalar value is
# accepted and no normalisation is applied. The rules for control characters and
# tokens are further down.`);
  value("the empty text", "");
  value("one letter", "a");
  value("four letters", "IETF");
  value("a quotation mark and a backslash", '"\\');
  value("23 bytes of text", "abcdefghijklmnopqrstuvw");
  value("24 bytes of text", "abcdefghijklmnopqrstuvwx");
  value("U+007F, the last character of one byte", "\u007f");
  value("U+0080, the first character of two bytes", "\u0080");
  value("U+00FC", "\u00fc");
  value("U+07FF, the last character of two bytes", "\u07ff");
  value("U+0800, the first character of three bytes", "\u0800");
  value("U+6C34", "\u6c34");
  value("U+D7FF, the last character before the surrogates", "\ud7ff");
  value("U+E000, the first character after the surrogates", "\ue000");
  value("U+FEFF at the start is a character and stays", "\ufeffabc");
  value("U+FFFD", "\ufffd");
  value("U+FFFF, a noncharacter and the last character of three bytes", "\uffff");
  value("U+10000, the first character of four bytes", "\ud800\udc00");
  value("U+10151", "\ud800\udd51");
  value("U+1F600", "\ud83d\ude00");
  value("U+10FFFF, the last character", "\udbff\udfff");
  value("U+0000 is a character like any other here", "\u0000");
  value("a line feed", "\n");
  value("e with an acute accent as one character (NFC)", "\u00e9");
  value("e and a combining acute accent (NFD): accepted, and a different text", "e\u0301");
  value("text in several scripts", "Z\u00fcrich \u6c34 \ud800\udd51");

  section(`# Arrays`);
  value("the empty array", []);
  value("three integers", [1n, 2n, 3n]);
  value("arrays in an array", [1n, [2n, 3n], [4n, 5n]]);
  value("one of each type", [1n, "a", Uint8Array.of(1), []]);
  value("23 items", Array<bigint>(23).fill(0n));
  value("24 items, the shortest with one byte of count", Array<bigint>(24).fill(0n));
  value("256 items, the shortest with two bytes of count", Array<bigint>(256).fill(0n));
  value("an optional value that is absent and one that is present", [[], [42n]]);
  value("a boolean is the integer 0 or 1", [0n, 1n]);
  raw("sixteen arrays inside each other, which is the depth limit", "81".repeat(15) + "80");
  value("a row: type, version and body", [
    "credential",
    1n,
    [sequence(32), "webauthn-es256", Uint8Array.of(4, ...sequence(64)), []],
  ]);
  value("a log entry: type, version, critical, body digest and public fields", [
    "ballot-header",
    1n,
    1n,
    sequence(32, 32),
    [sequence(32, 64), sequence(32, 96), 3n],
  ]);

  section(`# Arguments that are not in their shortest form
# RFC 8949 section 4.2.1: preferred serialization must be used.`);
  raw("0 in one byte of argument", "1800");
  raw("23 in one byte of argument", "1817");
  raw("0 in two bytes", "190000");
  raw("255 in two bytes", "1900ff");
  raw("0 in four bytes", "1a00000000");
  raw("65535 in four bytes", "1a0000ffff");
  raw("0 in eight bytes", "1b0000000000000000");
  raw("4294967295 in eight bytes", "1b00000000ffffffff");
  raw("an empty byte string with one byte of length", "5800");
  raw("a byte string of 23 bytes with one byte of length", "5817" + "00".repeat(23));
  raw("the same head with no content: the head is judged first", "5817");
  raw("a byte string of 255 bytes with two bytes of length", "5900ff" + "00".repeat(255));
  raw("a byte string with four bytes of length", "5a0000000100");
  raw("a byte string with eight bytes of length", "5b000000000000000100");
  raw("an empty text with one byte of length", "7800");
  raw("a text of one byte with two bytes of length", "79000161");
  raw("a text with four bytes of length", "7a0000000161");
  raw("a text with eight bytes of length", "7b000000000000000161");
  raw("an empty array with one byte of count", "9800");
  raw("an array of one item with two bytes of count", "99000100");
  raw("an array of one item with four bytes of count", "9a0000000100");
  raw("an array of one item with eight bytes of count", "9b000000000000000100");
  raw("a long form inside an array", "82001817");

  section(`# Indefinite lengths and reserved additional information
# In the four major types additional information 31 is refused as an indefinite
# length, for integers too, and 28 to 30 as reserved. In the other major types
# the major type is the refusal whatever the low bits are: see the next section.`);
  raw("an integer with additional information 31", "1f");
  raw("an indefinite byte string, opened only", "5f");
  raw("an indefinite byte string of two chunks", "5f42010243030405ff");
  raw("an indefinite text, opened only", "7f");
  raw("an indefinite text of two chunks", "7f657374726561646d696e67ff");
  raw("an indefinite array, opened only", "9f");
  raw("an empty indefinite array", "9fff");
  raw("an indefinite array of three items", "9f010203ff");
  raw("an indefinite array inside an array", "83018202039f0405ff");
  for (const major of [0, 2, 3, 4]) {
    for (const info of [28, 29, 30]) {
      add(
        `additional information ${info} in major type ${major}`,
        Uint8Array.of(major * 32 + info),
      );
    }
  }
  raw("reserved additional information inside an array", "811c");

  section(`# Major types outside the four
# Negative integers, maps, tags, floats and simple values, false, true and null
# among them. The first byte is enough: nothing after it is read.`);
  raw("-1", "20");
  raw("-24", "37");
  raw("-100", "3863");
  raw("-18446744073709551616", "3bffffffffffffffff");
  raw("a negative integer with additional information 31", "3f");
  raw("a negative integer with reserved additional information", "3c");
  raw("an empty map", "a0");
  raw("a map of two pairs", "a201020304");
  raw("a map with one byte of count", "b818");
  raw("an indefinite map: the major type is named, not the length", "bf");
  raw("an indefinite map with content", "bf61610161629f0203ffff");
  raw("a map with reserved additional information", "bc");
  raw("tag 0 on a text", "c074323031332d30332d32315432303a30343a30305a");
  raw("tag 2, a bignum of 2^64", "c249010000000000000000");
  raw("tag 24 on a byte string", "d818456449455446");
  raw("tag 55799, the self-described CBOR tag, on an integer", "d9d9f700");
  raw("a tag with additional information 31", "df");
  raw("a tag with reserved additional information", "dc");
  raw("false", "f4");
  raw("true", "f5");
  raw("null", "f6");
  raw("undefined", "f7");
  raw("simple value 0", "e0");
  raw("simple value 16", "f0");
  raw("simple value 255", "f8ff");
  raw("a float of 16 bits", "f93c00");
  raw("a float of 32 bits", "fa47c35000");
  raw("a float of 64 bits", "fb3ff199999999999a");
  raw("a float of 16 bits cut short: still the major type", "f93c");
  raw("simple value with reserved additional information", "fc");
  raw("the break byte on its own", "ff");
  raw("a negative integer in an array", "8120");
  raw("null where an optional value would be absent", "8200f6");
  raw("true and false in an array", "82f5f4");
  raw("a map in an array", "826161a161626163");
  raw("the break byte where an item should be", "81ff");

  section(`# Text that is not well-formed UTF-8
# Table 3-7 of the Unicode Standard: the shortest form of each scalar value and
# nothing else.`);
  raw("a continuation byte on its own", "6180");
  raw("the last continuation byte on its own", "61bf");
  raw("a lead byte of two with nothing after it", "61c2");
  raw("a lead byte of two followed by a letter", "62c241");
  raw("a lead byte of two followed by another lead byte", "62c2c2");
  raw("U+0000 in two bytes", "62c080");
  raw("U+007F in two bytes", "62c1bf");
  raw("U+0000 in three bytes", "63e08080");
  raw("U+07FF in three bytes", "63e09fbf");
  raw("a lead byte of three followed by one byte", "62e282");
  raw("a lead byte of three with a letter in third place", "63e28241");
  raw("U+D800, a high surrogate", "63eda080");
  raw("U+DBFF, the last high surrogate", "63edafbf");
  raw("U+DC00, a low surrogate", "63edb080");
  raw("U+DFFF, the last surrogate", "63edbfbf");
  raw("U+10000 as a pair of surrogates (CESU-8)", "66eda080edb080");
  raw("U+0000 in four bytes", "64f0808080");
  raw("U+FFFF in four bytes", "64f08fbfbf");
  raw("a lead byte of four followed by two bytes", "63f09f98");
  raw("a lead byte of four with a letter in fourth place", "64f09f9841");
  raw("U+110000, one past the last character", "64f4908080");
  raw("a lead byte of four that only starts values past the last character", "64f5808080");
  raw("a lead byte of five", "65f888808080");
  raw("a lead byte of six", "66fc8480808080");
  raw("the byte FE", "61fe");
  raw("the byte FF", "61ff");
  raw("good text and then a bad byte", "6461626380");
  raw("a bad byte and then good text", "6480616263");
  raw("a character cut by the end of the string, with its last byte in the next item", "8261c280");
  raw("bad text in an array", "8161ff");

  section(`# Input that ends inside an item`);
  raw("no input", "");
  raw("one byte of argument is missing", "18");
  raw("two bytes of argument are missing", "19");
  raw("one of two bytes of argument is missing", "1900");
  raw("four bytes of argument are missing", "1a");
  raw("two of four bytes of argument are missing", "1a0102");
  raw("eight bytes of argument are missing", "1b");
  raw("one of eight bytes of argument is missing", "1b01020304050607");
  raw("a byte string of one byte without it", "41");
  raw("a byte string of four bytes with three", "44010203");
  raw("a byte string that claims 4294967295 bytes", "5affffffff00");
  raw("a byte string that claims 2^64 - 1 bytes", "5bffffffffffffffff010203");
  raw("a text of one byte without it", "61");
  raw("a text that claims 4294967295 bytes", "7affffffff00");
  raw("a text that claims 2^63 - 1 bytes", "7b7fffffffffffffff010203");
  raw("an array of one item without it", "81");
  raw("an array of two items with one", "8200");
  raw("nine arrays of one item and no item", "81".repeat(9));
  raw("an array whose count is cut short", "98");
  raw("an array that claims 33488896 items", "9a01ff0000");
  raw("an array that claims 2^64 - 1 items and has one", "9bffffffffffffffff00");
  raw("an array whose last item is cut short", "83010219");

  section(`# Bytes after the item
# \`item\` takes the whole input as one item. \`prefix\` takes one item from the
# front and says how many bytes it read, which is how rows are read one after
# another.`);
  raw("two integers", "0000");
  raw("an integer and a byte that starts no item", "00ff");
  raw("an array and an integer", "8000");
  raw("a text and a letter", "616161");
  raw("an array and the break byte that would close an indefinite one", "83010203ff");
  raw("the first of two integers", "0001", "prefix");
  raw("an integer before a byte that starts no item", "00ff", "prefix");
  raw("an array before more bytes", "83010203ff", "prefix");
  raw("a whole input is its own prefix", "4401020304", "prefix");
  raw("no input has no first item", "", "prefix");
  raw("a first item that is refused", "f600", "prefix");
  raw("a first item that is cut short", "8201", "prefix");

  section(`# The depth limit
# A value that is not an array has depth 0 and an array of such values has depth
# 1. The count of an array is read before its depth is judged, and its items are
# not read at all once the depth is refused.`);
  raw("an integer at depth 0", "00", "item", 0);
  raw("a text at depth 0", "6161", "item", 0);
  raw("the empty array at depth 0", "80", "item", 0);
  raw("the empty array at depth 1", "80", "item", 1);
  raw("an array in an array at depth 1", "8180", "item", 1);
  raw("an array in an array at depth 2", "8180", "item", 2);
  raw("the second item is the one too deep", "82008100", "item", 1);
  raw("seventeen arrays inside each other at depth 16", "81".repeat(16) + "80");
  raw(
    "an array without its item at depth 0: the depth is judged before the items",
    "81",
    "item",
    0,
  );
  raw("a count that is cut short at depth 0: the head is judged first", "98", "item", 0);
  raw("a count in a long form at depth 0: the head is judged first", "9800", "item", 0);
  raw("an indefinite array at depth 0: the head is judged first", "9f", "item", 0);
  raw("a map at depth 0", "a0", "item", 0);

  section(`# The size limit
# \`item\` refuses an input longer than the limit before it reads any of it.
# \`prefix\` refuses with encoding.size when the item would need more bytes than
# the limit and the input has them, and with encoding.truncated when the input
# ends first.`);
  raw("an input of one byte under a limit of one", "00", "item", 16, 1);
  raw("an input of one byte under a limit of zero", "00", "item", 16, 0);
  raw("no input under a limit of zero", "", "item", 16, 0);
  raw("five bytes under a limit of five", "4401020304", "item", 16, 5);
  raw("five bytes under a limit of four", "4401020304", "item", 16, 4);
  raw("an input over the limit is refused before a bad byte in it is seen", "ff00", "item", 16, 1);
  raw("a first item of one byte under a limit of one", "0001", "prefix", 16, 1);
  raw("a first item under a limit of zero", "00", "prefix", 16, 0);
  raw("a first item of five bytes under a limit of five", "440102030405", "prefix", 16, 5);
  raw("a first item of five bytes under a limit of four", "440102030405", "prefix", 16, 4);
  raw("the limit falls inside the argument", "190100ff", "prefix", 16, 2);
  raw("the limit falls between the items of an array", "8301020304", "prefix", 16, 3);
  raw("the input ends before the limit does", "4401", "prefix", 16, 8);
  raw("the input ends exactly where the limit does", "4401", "prefix", 16, 2);
  raw("a refusal inside the limit is reported as itself", "f6000000", "prefix", 16, 2);

  section(`# Tokens
# \`token\` takes the whole input as a token: a text of 1 to 64 bytes, each an
# ASCII letter or digit or one of - . _ :
# A text that is not a token is refused as encoding.token and an item that is
# not a text as schema.type.`);
  for (const token of [
    "a",
    "0",
    "sv2",
    "definition",
    "ballot-header",
    "webauthn-es256",
    "sv2-int4096-sha256",
    "ocd-division.country:us",
    "A-Z_a.z:0-9",
    "-",
    ".",
    "_",
    ":",
  ])
    value(`the token ${token}`, token, "token");
  value("a token of 64 bytes", "a".repeat(64), "token");
  value("the empty text", "", "token");
  value("65 bytes", "a".repeat(65), "token");
  value("a space", "ballot header", "token");
  value("a slash", "a/b", "token");
  value("a plus sign", "a+b", "token");
  value("an at sign, which comes just before A", "@", "token");
  value("a left bracket, which comes just after Z", "[", "token");
  value("a grave accent, which comes just before a", "`", "token");
  value("a left brace, which comes just after z", "{", "token");
  value("a slash, which comes just before 0", "/", "token");
  value("a semicolon, which comes just after the colon", ";", "token");
  value("a comma, which comes just before the hyphen", ",", "token");
  value("a line feed at the end", "abc\n", "token");
  value("a zero byte", "a\u0000b", "token");
  value("a letter outside ASCII", "\u00fcber", "token");
  value("a full-width letter", "\uff41", "token");
  raw("an integer where a token should be", "00", "token");
  raw("a byte string where a token should be", "4161", "token");
  raw("an array where a token should be", "816161", "token");
  raw("the encoding is judged before the token", "62c080", "token");
  raw("a token in a long form", "780161", "token");
  raw("a token and more", "616100", "token");

  section(`# Text without control characters
# \`text\` takes the whole input as a text with no C0 or C1 control character:
# none of U+0000 to U+001F and none of U+0080 to U+009F. U+007F is in neither
# range and passes. Nothing is normalised.`);
  value("the empty text", "", "text");
  value("a name", "Kanawha County", "text");
  value("a name with an accent", "Jos\u00e9 Mart\u00ed", "text");
  value("e and a combining accent", "e\u0301", "text");
  value("U+007F, which is not a C0 or C1 control character", "a\u007fb", "text");
  value("U+00A0, the first character after the C1 range", "a\u00a0b", "text");
  value("U+2028, a line separator outside both ranges", "a\u2028b", "text");
  value("U+200B, a zero-width space", "a\u200bb", "text");
  value("U+FEFF", "\ufeffabc", "text");
  value("a character of four bytes", "\ud83d\uddf3", "text");
  for (const code of [0, 1, 9, 10, 13, 27, 31, 128, 133, 159])
    value(
      "U+" + code.toString(16).toUpperCase().padStart(4, "0"),
      String.fromCodePoint(code),
      "text",
    );
  value("a line feed inside a name", "Kanawha\nCounty", "text");
  value("a control character after a character of four bytes", "\ud83d\uddf3\u0085", "text");
  raw("an integer where a text should be", "00", "text");
  raw("an array where a text should be", "80", "text");
  raw("the encoding is judged before the text", "61ff", "text");
}
