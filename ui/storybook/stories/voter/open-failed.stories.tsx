import type { Meta, StoryObj } from "storybook-solidjs-vite";
import { openFailedConnection, openFailedMismatch } from "../../../../remote/client/fixtures.ts";
import { sample, voter, type Sample } from "./stage.tsx";

const meta: Meta<typeof Sample> = { title: "Voter/Open failed", ...voter };
export default meta;
type Story = StoryObj<typeof meta>;

export const WrongLink: Story = { args: sample(openFailedMismatch) };
export const Unreachable: Story = { args: sample(openFailedConnection) };
