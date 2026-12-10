import { createHash } from "node:crypto";

// Subresource integrity for the pages a service sends. The build writes the
// SHA-256 of each script and stylesheet beside its address, and the browser
// refuses a file whose bytes do not match. A source page never carries the
// attribute: the value is only right for one build.

/** The value a browser expects in an integrity attribute for these bytes. */
export function integrityOf(bytes: Uint8Array): string {
  return "sha256-" + createHash("sha256").update(bytes).digest("base64");
}

const tags = /<(script|link)\b([^>]*)>/gi;
// The white space before the name keeps `data-src` from passing for `src`.
const attribute = (name: string): RegExp => new RegExp(`(?<=\\s)${name}="([^"]*)"`, "i");

/**
 * The page with an integrity attribute on every script and stylesheet tag.
 * `bytesOf` returns the built file behind an address the page names. A tag the
 * browser could not check stops the build: an inline script, an address on
 * another origin or an attribute that is already there.
 */
export function withIntegrity(page: string, bytesOf: (address: string) => Uint8Array): string {
  return page.replace(tags, (tag: string, name: string, attributes: string): string => {
    const script = name.toLowerCase() === "script";
    if (!script) {
      const rel = attribute("rel").exec(attributes)?.[1] ?? "";
      if (!rel.toLowerCase().split(/\s+/).includes("stylesheet")) return tag;
    }
    if (/\sintegrity\s*=/i.test(attributes))
      throw Error("A source page must not carry an integrity attribute: " + tag);
    const found = attribute(script ? "src" : "href").exec(attributes);
    if (!found) throw Error("A script or stylesheet tag names no file to check: " + tag);
    const [text, address = ""] = found;
    if (address === "" || /^[a-z][a-z0-9+.-]*:|^\/\/|[?#]/i.test(address))
      throw Error("Integrity needs a plain address on the page's own origin: " + tag);
    // The tag is "<", its name and its attributes, so this is the end of the address.
    const at = 1 + name.length + found.index + text.length;
    return `${tag.slice(0, at)} integrity="${integrityOf(bytesOf(address))}"${tag.slice(at)}`;
  });
}
