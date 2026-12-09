import type { Meta, StoryObj } from "storybook-solidjs-vite";
import { sending } from "../../../../remote/client/fixtures.ts";
import { sample, voter, type Sample } from "./stage.tsx";

const meta: Meta<typeof Sample> = { title: "Voter/Sending", ...voter };
export default meta;
type Story = StoryObj<typeof meta>;

export const Sending: Story = { args: sample(sending) };
