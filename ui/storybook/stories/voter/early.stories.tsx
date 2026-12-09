import type { Meta, StoryObj } from "storybook-solidjs-vite";
import { early } from "../../../../remote/client/fixtures.ts";
import { sample, voter, type Sample } from "./stage.tsx";

const meta: Meta<typeof Sample> = { title: "Voter/Early", ...voter };
export default meta;
type Story = StoryObj<typeof meta>;

export const NotOpen: Story = { args: sample(early) };
