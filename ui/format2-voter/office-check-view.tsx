import { onCleanup, onMount, type JSX } from "solid-js";
import { Input } from "../components/input.tsx";
import { Button } from "../components/button.tsx";
import type { VoterMessages } from "../i18n/voter.ts";
import type { OfficeCheck } from "./office-check.ts";

export function OfficeCheckDialog(props: {
  messages: VoterMessages;
  check: OfficeCheck;
}): JSX.Element {
  const t = (key: Parameters<VoterMessages["t"]>[0]) => props.messages.t(key);
  let dialog: HTMLDialogElement | undefined;
  let fingerprint: HTMLInputElement | undefined;
  let handout: HTMLInputElement | undefined;
  let history: HTMLInputElement | undefined;
  let synchronized: HTMLInputElement | undefined;
  onMount(() => {
    dialog?.showModal();
    fingerprint?.focus();
  });
  onCleanup(() => dialog?.close());
  return (
    <dialog
      ref={(element) => {
        dialog = element;
      }}
      class="voter-office"
      aria-labelledby="office-title"
      aria-describedby="office-help"
      onCancel={(event) => {
        event.preventDefault();
        props.check.stop();
      }}
    >
      <form
        class="voter-card voter-file"
        onSubmit={(event) => {
          event.preventDefault();
          const approval = handout?.files?.[0],
            observer = history?.files?.[0];
          if (approval && observer && fingerprint && synchronized)
            props.check.confirm(fingerprint.value, approval, observer, synchronized.checked);
        }}
      >
        <h2 id="office-title">{t("officeTitle")}</h2>
        <p id="office-help">{t("officeHelp")}</p>
        <label for="office-fingerprint">{t("officeFingerprint")}</label>
        <Input
          ref={(element) => {
            fingerprint = element;
          }}
          id="office-fingerprint"
          type="text"
          dir="ltr"
          pattern="[a-f0-9]{64}"
          required
          autocomplete="off"
          spellcheck={false}
          aria-describedby="office-help"
        />
        <label for="office-handout">{t("officeHandout")}</label>
        <input
          ref={(element) => {
            handout = element;
          }}
          id="office-handout"
          type="file"
          accept=".json"
          required
        />
        <label for="office-history">{t("officeHistory")}</label>
        <input
          ref={(element) => {
            history = element;
          }}
          id="office-history"
          type="file"
          accept=".svj"
          required
        />
        <label>
          <input
            ref={(element) => {
              synchronized = element;
            }}
            id="office-time"
            type="checkbox"
            required
          />{" "}
          {t("officeTime")}
        </label>
        <Button type="submit">{t("officeCheck")}</Button>
        <Button variant="outline" type="button" onClick={() => props.check.stop()}>
          {t("officeStop")}
        </Button>
      </form>
    </dialog>
  );
}
