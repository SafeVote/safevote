import { createI18n, type Catalogue } from "./index.ts";
import { en } from "./locales/en/rules.ts";
import { es } from "./locales/es/rules.ts";
import type { RuleList } from "../draft/rules.ts";

export const ruleCatalogues: { en: typeof en; es: Record<keyof typeof en, string> } = { en, es };
function date(seconds: string | undefined): string {
  if (seconds === undefined) throw Error("presentation");
  // Date's range is narrower than uint64. Preserve larger signed times exactly.
  const n = Number(seconds);
  return n <= 8640000000000 ? new Date(n * 1000).toISOString() : seconds + " s (Unix)";
}
export function describeRules(
  rules: RuleList,
  locale: string,
): { heading: string; evidence: string; lines: string[] } {
  const messages = createI18n<Catalogue>(ruleCatalogues, { locale, pseudo: false });
  const lines = rules.lines.map(({ key, args }) => {
    const fields = [...args];
    if (key === "voting" || key === "retention") {
      if (key === "voting" && fields[0] === "10" && fields[1] === "20")
        return messages.t("manual", {});
      fields[0] = date(fields[0]);
      fields[1] = date(fields[1]);
    } else if (key === "credential-types") {
      fields.splice(
        0,
        fields.length,
        new Intl.ListFormat(messages.formatLocale).format(fields.map((k) => messages.t(k, {}))),
      );
    } else if (key.startsWith("contest-")) {
      fields.splice(1, 0, messages.t(key.slice(8), {}));
      key = "contest";
    }
    return messages.t(
      key,
      Object.fromEntries(fields.map((v, i) => [String.fromCharCode(97 + i), v])),
    );
  });
  return { heading: messages.t("heading", {}), evidence: messages.t("evidence", {}), lines };
}
