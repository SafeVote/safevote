// What every story of the voter site shares. A story draws one sample state with the voter view.
// It has no session behind it: a control shows what it would send, and the state stays as it is.
import { onCleanup, onMount, type JSX } from "solid-js";
import { unwrap } from "solid-js/store";
import { createJSXDecorator, type Decorator, type Meta } from "storybook-solidjs-vite";
import { action } from "storybook/actions";
import type { State } from "../../../../remote/client/logic/state.ts";
import { testId } from "../../../../remote/client/view/names.ts";
import { Voter } from "../../../../remote/client/view/voter.tsx";
import style from "../../../../remote/style.css?inline";

/**
 * The sample as the plain data a session hands to a view. Storybook keeps the arguments of a
 * story in a store, and reading every part of the sample lets a change made in the Controls
 * panel through.
 */
function plain(state: State): State {
  JSON.stringify(state);
  return structuredClone(unwrap(state));
}

/** One sample state, drawn by the voter view. */
export function Sample(props: { state: State }): JSX.Element {
  const sent = action("send");
  return (
    <Voter
      state={plain(props.state)}
      send={(intent) => {
        // The name of the control is shown, and never what was typed.
        sent(testId(intent));
        return Promise.resolve(plain(props.state));
      }}
      pick={(file) => ({ id: file.name, name: file.name, size: file.size })}
    />
  );
}

/** The arguments of a story that draws this sample. Storybook writes to them, so it gets a copy. */
export const sample = (state: State): { state: State } => ({ state: structuredClone(state) });

/**
 * The page a voter story stands in, made like the site's own page while the story is on screen.
 *
 * The voter stylesheet applies to no other story. Its rules for elements such as `header` and
 * `button` would restyle the stories of the other interfaces.
 *
 * The story also comes first in the document, as the site does in its page. Storybook keeps
 * hidden messages of its own above a story, with links in them. A link that skips to the content
 * is one only while no other link stands before it, and the accessibility check would otherwise
 * report it as text outside every landmark.
 */
const paged: Decorator = createJSXDecorator((Story) => {
  const sheet = document.createElement("style");
  sheet.textContent = style;
  document.head.append(sheet);
  onCleanup(() => sheet.remove());
  const root = document.getElementById("storybook-root");
  if (root) {
    const after = root.nextSibling;
    document.body.prepend(root);
    onCleanup(() => document.body.insertBefore(root, after));
  }
  return <Story />;
});

/** What every voter story has: the view, the whole page for it, and its stylesheet. */
export const voter: Meta<typeof Sample> = {
  component: Sample,
  parameters: { layout: "fullscreen" },
  decorators: [paged],
};

/** Something a voter did on the page that the state does not hold, done once the story is drawn. */
const staged = (act: () => void): Decorator =>
  createJSXDecorator((Story) => {
    // The fields of the story fill themselves first.
    onMount(() => queueMicrotask(act));
    return <Story />;
  });

/**
 * A story with disclosures open. Each is found by a selector of the disclosure or of anything in
 * it, such as its summary.
 */
export const opened = (...selectors: string[]): Decorator =>
  staged(() => {
    for (const selector of selectors) {
      const fold = document.querySelector(selector)?.closest("details");
      if (fold) fold.open = true;
    }
  });

/**
 * A story with text typed into fields and files chosen in them, by the name of each field. For a
 * file the text is the name of an empty file.
 */
export const filled = (fields: Readonly<Record<string, string>>): Decorator =>
  staged(() => {
    for (const [name, text] of Object.entries(fields)) {
      const field = document.querySelector(`[data-testid="field.${name}"]`);
      if (!(field instanceof HTMLInputElement)) continue;
      if (field.type === "file") {
        const chosen = new DataTransfer();
        chosen.items.add(new File([], text));
        field.files = chosen.files;
      } else field.value = text;
    }
  });
