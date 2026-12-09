import type { JSX } from "solid-js";
import type { Meta, StoryObj } from "storybook-solidjs-vite";
import { Choice } from "../../../components/choice.tsx";

const meta: Meta<typeof Choice> = {
  title: "Components/Choice",
  component: Choice,
  args: { name: "question", children: "Yes" },
};
export default meta;
type Story = StoryObj<typeof meta>;

export const Open: Story = {};
export const Chosen: Story = { args: { checked: true } };
export const Locked: Story = { args: { checked: true, disabled: true } };
export const Question: Story = {
  render: (): JSX.Element => (
    <fieldset class="grid max-w-xl gap-3 border-0 p-0">
      <legend class="mb-3 text-lg font-semibold">Open the reading room on Sundays?</legend>
      <Choice name="reading-room" value="yes">
        Yes
      </Choice>
      <Choice name="reading-room" value="no" checked>
        No
      </Choice>
    </fieldset>
  ),
};
