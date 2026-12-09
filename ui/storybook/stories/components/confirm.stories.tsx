import { onMount, type JSX } from "solid-js";
import type { Meta, StoryObj } from "storybook-solidjs-vite";
import { ask } from "../../../components/confirm.tsx";

const meta: Meta = { title: "Components/Confirm" };
export default meta;
type Story = StoryObj<typeof meta>;

export const Question: Story = {
  render: (): JSX.Element => {
    onMount(() => {
      void ask({
        title: "Leave without saving your receipt?",
        body: "The receipt is how you check your ballot after the count. You can still fetch it again with your voting key.",
        stay: "Stay and save it",
        proceed: "Leave without it",
      });
    });
    return <p>The question opens over this page.</p>;
  },
};
