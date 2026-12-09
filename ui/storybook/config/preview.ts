import type { Preview } from "storybook-solidjs-vite";
import "./fonts.css";
import "./preview.css";

// A story comes first in its page, as a screen does in the page of its site. Storybook keeps
// hidden messages of its own above a story, with links in them. A link that skips to the content
// counts as one only while no other link stands before it, and the accessibility check would
// otherwise report the skip link of every whole screen as text outside the landmarks.
const story = document.getElementById("storybook-root");
if (story) document.body.prepend(story);

const preview: Preview = {
  parameters: { layout: "padded" },
};
export default preview;
