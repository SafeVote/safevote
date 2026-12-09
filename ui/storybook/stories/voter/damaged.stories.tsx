import type { Meta, StoryObj } from "storybook-solidjs-vite";
import { damaged } from "../../../../remote/client/fixtures.ts";
import { sample, voter, type Sample } from "./stage.tsx";

const meta: Meta<typeof Sample> = { title: "Voter/Damaged", ...voter };
export default meta;
type Story = StoryObj<typeof meta>;

export const Damaged: Story = { args: sample(damaged) };
