// The fields of the voter view. What is typed or picked stays in the field until a button sends
// it. A problem that the state reports at a field is shown at the field.
import { createSignal, onMount, Show, type JSX } from "solid-js";
import type { Picked } from "../../../ui/session.ts";
import { Button } from "../../../ui/components/button.tsx";
import { Input } from "../../../ui/components/input.tsx";
import { PasswordInput } from "../../../ui/components/password-input.tsx";
import { i18n } from "../../../ui/i18n/voter.ts";
import { caretAfter, charactersBefore, codeValue, grouped } from "../format.ts";
import type { Field, Problem } from "../logic/state.ts";
import { Icon } from "../parts.tsx";
import { fieldIds, problemId } from "./names.ts";
import { useStage, type Pick } from "./stage.tsx";
import { problemWords } from "./words.ts";

const { t } = i18n;

/** The text in a field as it stands now. */
export function typed(field: Field): string {
  const node = document.getElementById(fieldIds[field]);
  return node instanceof HTMLInputElement || node instanceof HTMLTextAreaElement ? node.value : "";
}

/** The file chosen in a field as it stands now, handed to the host. Null when none is chosen. */
export function picked(field: Field, pick: Pick): Picked | null {
  const node = document.getElementById(fieldIds[field]);
  const file = node instanceof HTMLInputElement ? node.files?.[0] : undefined;
  return file ? pick(file) : null;
}

/** Enter in a field presses the button that completes its form. */
function enter(event: KeyboardEvent, submit: string | undefined): void {
  if (submit === undefined || event.key !== "Enter" || event.shiftKey || event.isComposing) return;
  event.preventDefault();
  document.getElementById(submit)?.click();
}

/** The problem reported at one field or contest, shown where it stands. */
export function ProblemText(props: { id: string }): JSX.Element {
  const { state } = useStage();
  const found = (): Problem | undefined =>
    state.problems.find((one) => problemId(one) === props.id);
  return (
    <Show when={found()} keyed>
      {(one) => (
        // One problem is announced where it stands. Several are announced by the list above.
        <p
          class="field-error"
          id={props.id + "-error"}
          role={state.problems.length === 1 ? "alert" : undefined}
        >
          <Icon name="problem" label={t("icon.problem")} />
          <span>{problemWords(one)}</span>
        </p>
      )}
    </Show>
  );
}

/** What a field needs to know of the state: whether a problem is reported at it, and how to withdraw it. */
function useField(field: Field, hint: () => boolean) {
  const { state, send } = useStage();
  const id = fieldIds[field];
  const flagged = (): boolean => state.problems.some((one) => one.field === field);
  return {
    id,
    flagged,
    busy: (): boolean => state.busy,
    /** The ids that describe the field: its hint, then its problem. */
    describes: (): string | undefined => {
      const ids = [hint() ? id + "-hint" : "", flagged() ? id + "-error" : ""].filter(Boolean);
      return ids.length ? ids.join(" ") : undefined;
    },
    /** The voter has changed this field, so its problem no longer describes it. */
    edited: (): void => {
      if (flagged()) void send({ type: "field.edit", field });
    },
  };
}

type FileFieldName = "key-file" | "receipt-file" | "record-file";
type SecretFieldName = "passphrase" | "new-passphrase" | "repeat-passphrase";

function Label(props: { id: string; label: string; hint?: string | undefined }): JSX.Element {
  return (
    <>
      <label for={props.id}>{props.label}</label>
      <Show when={props.hint}>
        <p class="hint" id={props.id + "-hint"}>
          {props.hint}
        </p>
      </Show>
      <ProblemText id={props.id} />
    </>
  );
}

export function FileField(props: {
  field: FileFieldName;
  label: string;
  hint?: string;
}): JSX.Element {
  const at = useField(props.field, () => props.hint !== undefined);
  return (
    <>
      <Label id={at.id} label={props.label} hint={props.hint} />
      <Input
        id={at.id}
        type="file"
        autocomplete="off"
        disabled={at.busy()}
        aria-invalid={at.flagged() ? "true" : undefined}
        aria-describedby={at.describes()}
        data-testid={"field." + props.field}
        onChange={at.edited}
      />
    </>
  );
}

export function SecretField(props: {
  field: SecretFieldName;
  label: string;
  hint?: string;
  kind: "new-password" | "current-password";
  /** The id of the button that Enter presses. */
  submit?: string;
}): JSX.Element {
  const at = useField(props.field, () => props.hint !== undefined);
  return (
    <>
      <Label id={at.id} label={props.label} hint={props.hint} />
      <PasswordInput
        id={at.id}
        autocomplete={props.kind}
        disabled={at.busy()}
        aria-invalid={at.flagged() ? "true" : undefined}
        aria-describedby={at.describes()}
        data-testid={"field." + props.field}
        toggleTestId={"reveal." + props.field}
        show={t("secret.show")}
        hide={t("secret.hide")}
        showLabel={t("secret.showLabel")}
        hideLabel={t("secret.hideLabel")}
        onInput={at.edited}
        onKeyDown={(event) => enter(event, props.submit)}
      />
    </>
  );
}

/**
 * The election code as a notice prints it: groups of four, four groups to a line. The field
 * starts with the code of the state and takes the code of a file once the session has read it.
 */
export function CodeField(props: { code: string; submit?: string }): JSX.Element {
  const { send, pick } = useStage();
  const at = useField("code", () => true);
  const [count, setCount] = createSignal(0);
  let input: HTMLTextAreaElement | undefined;
  let file: HTMLInputElement | undefined;
  function write(code: string): void {
    if (input) input.value = grouped(code);
    setCount(code.length);
  }
  /** Regroup what was typed or pasted and keep the caret after the same character. */
  function regroup(): void {
    if (!input) return;
    const before = charactersBefore(input.value, input.selectionStart);
    const code = codeValue(input.value);
    const text = grouped(code);
    if (input.value !== text) {
      input.value = text;
      const caret = caretAfter(text, before);
      input.setSelectionRange(caret, caret);
    }
    setCount(code.length);
  }
  async function importCode(): Promise<void> {
    const chosen = file?.files?.[0];
    if (!chosen) return;
    const next = await send({ type: "code.import", file: pick(chosen) });
    const read =
      (next.screen === "home" || next.screen === "check") &&
      !next.problems.some((one) => one.field === "code");
    if (read) write(codeValue(next.code));
  }
  onMount(() => write(codeValue(props.code)));
  return (
    <>
      <label for={at.id}>{t("code.label")}</label>
      <p class="hint" id={at.id + "-hint"}>
        {t("code.hint")}
      </p>
      <ProblemText id={at.id} />
      <textarea
        ref={(node) => {
          input = node;
        }}
        id={at.id}
        rows={4}
        // A code reads from left to right in every language.
        dir="ltr"
        spellcheck={false}
        autocapitalize="off"
        autocomplete="off"
        disabled={at.busy()}
        aria-invalid={at.flagged() ? "true" : undefined}
        aria-describedby={at.describes()}
        data-testid="field.code"
        onInput={(event) => {
          at.edited();
          // Rewriting the text would break a word the keyboard is still composing.
          if (!event.isComposing) regroup();
        }}
        onCompositionEnd={regroup}
        onKeyDown={(event) => enter(event, props.submit)}
      />
      <div class="code-tools">
        <output aria-live="off">{t("code.length", { count: count() })}</output>
        <Button
          variant="link"
          class="text"
          disabled={at.busy()}
          data-testid="pick.code"
          onClick={() => file?.click()}
        >
          {t("code.chooseFile")}
        </Button>
        <input
          ref={(node) => {
            file = node;
          }}
          id="code-file"
          hidden
          type="file"
          accept=".txt,text/plain"
          aria-label={t("code.fileLabel")}
          data-testid="code.import"
          onChange={() => void importCode()}
        />
      </div>
    </>
  );
}

/** Where a voter finds the election code. */
export function CodeHelp(): JSX.Element {
  return (
    <details>
      <summary data-testid="fold.code-help">{t("code.help.summary")}</summary>
      <p>{t("code.help.notice")}</p>
      <p>{t("code.help.fingerprint")}</p>
    </details>
  );
}
