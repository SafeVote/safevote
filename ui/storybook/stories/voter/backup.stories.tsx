import type { Meta, StoryObj } from "storybook-solidjs-vite";
import { backup, backupLeaving, backupPasskeyLater } from "../../../../remote/client/fixtures.ts";
import { sample, voter, type Sample } from "./stage.tsx";

const meta: Meta<typeof Sample> = { title: "Voter/Backup", ...voter };
export default meta;
type Story = StoryObj<typeof meta>;

export const BothSaved: Story = { args: sample(backup) };
export const Leaving: Story = { args: sample(backupLeaving) };
export const PasskeyLater: Story = { args: sample(backupPasskeyLater) };
