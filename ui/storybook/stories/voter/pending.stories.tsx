import type { Meta, StoryObj } from "storybook-solidjs-vite";
import { pending, pendingAgain } from "../../../../remote/client/fixtures.ts";
import { sample, voter, type Sample } from "./stage.tsx";

const meta: Meta<typeof Sample> = { title: "Voter/Pending", ...voter };
export default meta;
type Story = StoryObj<typeof meta>;

export const Elsewhere: Story = { args: sample(pending) };
export const Again: Story = { args: sample(pendingAgain) };
