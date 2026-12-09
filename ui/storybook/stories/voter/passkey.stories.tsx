import type { Meta, StoryObj } from "storybook-solidjs-vite";
import { passkey, passkeyUnsupported } from "../../../../remote/client/fixtures.ts";
import { sample, voter, type Sample } from "./stage.tsx";

const meta: Meta<typeof Sample> = { title: "Voter/Passkey", ...voter };
export default meta;
type Story = StoryObj<typeof meta>;

export const Offer: Story = { args: sample(passkey) };
export const Unsupported: Story = { args: sample(passkeyUnsupported) };
