import type { Meta, StoryObj } from "storybook-solidjs-vite";
import { draftFailed } from "../../../../remote/client/fixtures.ts";
import { sample, voter, type Sample } from "./stage.tsx";

const meta: Meta<typeof Sample> = { title: "Voter/Draft failed", ...voter };
export default meta;
type Story = StoryObj<typeof meta>;

export const Failed: Story = { args: sample(draftFailed) };
