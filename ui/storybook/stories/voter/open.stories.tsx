import type { Meta, StoryObj } from "storybook-solidjs-vite";
import { open, openDeleted } from "../../../../remote/client/fixtures.ts";
import { opened, sample, voter, type Sample } from "./stage.tsx";

const meta: Meta<typeof Sample> = { title: "Voter/Open", ...voter };
export default meta;
type Story = StoryObj<typeof meta>;

export const Open: Story = { args: sample(open) };
/** The election code, opened to compare with the notice. */
export const ElectionCode: Story = {
  args: sample(open),
  decorators: [opened('[data-testid="fold.election-code"]')],
};
export const SavedBallotDeleted: Story = { args: sample(openDeleted) };
