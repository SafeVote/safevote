import type { Meta, StoryObj } from "storybook-solidjs-vite";
import { noBallot } from "../../../../remote/client/fixtures.ts";
import { sample, voter, type Sample } from "./stage.tsx";

const meta: Meta<typeof Sample> = { title: "Voter/No ballot", ...voter };
export default meta;
type Story = StoryObj<typeof meta>;

export const Nothing: Story = { args: sample(noBallot) };
