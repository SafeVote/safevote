import type { Meta, StoryObj } from "storybook-solidjs-vite";
import { enroll, enrollDifferent, enrollInvited } from "../../../../remote/client/fixtures.ts";
import { filled, sample, voter, type Sample } from "./stage.tsx";

const meta: Meta<typeof Sample> = { title: "Voter/Enroll", ...voter };
export default meta;
type Story = StoryObj<typeof meta>;

export const Empty: Story = { args: sample(enroll) };
/** The two texts that differ are still in their fields. */
export const DifferentPassphrases: Story = {
  args: sample(enrollDifferent),
  decorators: [
    filled({ "new-passphrase": "a synthetic phrase", "repeat-passphrase": "another phrase" }),
  ],
};
export const Invited: Story = { args: sample(enrollInvited) };
