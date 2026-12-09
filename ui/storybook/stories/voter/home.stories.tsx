import type { Meta, StoryObj } from "storybook-solidjs-vite";
import { home, homeCode, homeCodeWrong, homeOffline } from "../../../../remote/client/fixtures.ts";
import { opened, sample, voter, type Sample } from "./stage.tsx";

const meta: Meta<typeof Sample> = { title: "Voter/Home", ...voter };
export default meta;
type Story = StoryObj<typeof meta>;

export const Start: Story = { args: sample(home) };
/** The account of what still depends on trust, opened. */
export const Protection: Story = { args: sample(home), decorators: [opened("#guide details")] };
export const Code: Story = { args: sample(homeCode) };
export const WrongCode: Story = { args: sample(homeCodeWrong) };
export const Offline: Story = { args: sample(homeOffline) };
