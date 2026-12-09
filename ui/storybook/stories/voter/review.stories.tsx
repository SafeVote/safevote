import type { Meta, StoryObj } from "storybook-solidjs-vite";
import { review, reviewReplacing } from "../../../../remote/client/fixtures.ts";
import { opened, sample, voter, type Sample } from "./stage.tsx";

const meta: Meta<typeof Sample> = { title: "Voter/Review", ...voter };
export default meta;
type Story = StoryObj<typeof meta>;

export const Review: Story = { args: sample(review) };
/** The check of the sealed draft, opened. */
export const DraftCheck: Story = {
  args: sample(review),
  decorators: [opened('[data-testid="fold.draft-check"]')],
};
export const Replacing: Story = { args: sample(reviewReplacing) };
