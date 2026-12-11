import { createSignal, type JSX } from "solid-js";
import type { Meta, StoryObj } from "storybook-solidjs-vite";
import { LanguageSwitch } from "../../../components/language-switch.tsx";
import { compareCatalogues } from "../../../i18n/compare.ts";

const meta: Meta = { title: "Components/Language switch" };
export default meta;

export const Offline: StoryObj<typeof meta> = {
  render: (): JSX.Element => {
    const [locale, select] = createSignal("es");
    return (
      <LanguageSwitch
        catalogues={compareCatalogues}
        label={locale() === "es" ? compareCatalogues.es.language : compareCatalogues.en.language}
        locale={locale()}
        select={select}
      />
    );
  },
};
