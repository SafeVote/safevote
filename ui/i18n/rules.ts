import { describeAmendments } from "./amendments.ts";
import { createI18n, type Catalogue } from "./index.ts";
import { en } from "./locales/en/rules.ts";
import { es } from "./locales/es/rules.ts";
import type { RuleList } from "../draft/rules.ts";

export const ruleCatalogues: { en: typeof en; es: Record<keyof typeof en, string> } = { en, es };
export function describeRules(
  rules: RuleList,
  locale: string,
): {
  heading: string;
  evidence: string;
  lines: string[];
  amendmentTitle: string;
  amendments: string[];
} {
  const messages = createI18n<Catalogue>(ruleCatalogues, { locale, pseudo: false });
  const clock = new Intl.DateTimeFormat(messages.formatLocale, {
    timeZone: "UTC",
    timeZoneName: "short",
    year: "numeric",
    month: "long",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    second: "2-digit",
  });
  const date = (seconds: string | undefined): string => {
    if (seconds === undefined) throw Error("presentation");
    // Date's range is narrower than uint64. Keep larger signed values exact.
    const n = Number(seconds);
    return n <= 8640000000000
      ? clock.format(new Date(n * 1000))
      : messages.t("unixSeconds", { seconds });
  };
  const lines = rules.lines.map(({ key, args }) => {
    const fields = [...args];
    if (key === "voting" || key === "retention") {
      if (key === "voting" && fields[0] === "10" && fields[1] === "20")
        return messages.t("manual", {});
      fields[0] = date(fields[0]);
      fields[1] = date(fields[1]);
    } else if (key === "cure-deadline-at") {
      fields[0] = date(fields[0]);
    } else if (key === "credential-types") {
      fields.splice(
        0,
        fields.length,
        new Intl.ListFormat(messages.formatLocale).format(fields.map((k) => messages.t(k, {}))),
      );
    } else if (key.startsWith("contest-") || key.startsWith("contestRegistered-")) {
      const split = key.indexOf("-");
      fields.splice(1, 0, messages.t(key.slice(split + 1), {}));
      key = key.slice(0, split);
    }
    return messages.t(
      key,
      Object.fromEntries(fields.map((v, i) => [String.fromCharCode(97 + i), v])),
    );
  });
  for (const change of rules.review?.ruleChanges ?? []) {
    const line = lines[change.index];
    if (line !== undefined) lines[change.index] = messages.t("amendMarked", { rule: line });
  }
  return {
    amendmentTitle: messages.t("amendTitle", {}),
    amendments: describeAmendments(rules.review, messages, date),
    heading: messages.t("heading", {}),
    evidence: messages.t("evidence", {}),
    lines,
  };
}
