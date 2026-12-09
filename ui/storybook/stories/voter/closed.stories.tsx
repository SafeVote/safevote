import type { Meta, StoryObj } from "storybook-solidjs-vite";
import { closed, closedDeleted } from "../../../../remote/client/fixtures.ts";
import { sample, voter, type Sample } from "./stage.tsx";

const meta: Meta<typeof Sample> = { title: "Voter/Closed", ...voter };
export default meta;
type Story = StoryObj<typeof meta>;

export const Closed: Story = { args: sample(closed) };
export const SavedBallotDeleted: Story = { args: sample(closedDeleted) };
