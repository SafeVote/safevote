import type { Meta, StoryObj } from "storybook-solidjs-vite";
import {
  markDraftMatched,
  markLeaving,
  markMarked,
  markPasskeySaved,
  markReplacing,
  markSkipped,
} from "../../../../remote/client/fixtures.ts";
import { sample, voter, type Sample } from "./stage.tsx";

const meta: Meta<typeof Sample> = { title: "Voter/Mark", ...voter };
export default meta;
type Story = StoryObj<typeof meta>;

export const Marked: Story = { args: sample(markMarked) };
export const Skipped: Story = { args: sample(markSkipped) };
export const Replacing: Story = { args: sample(markReplacing) };
export const Leaving: Story = { args: sample(markLeaving) };
export const PasskeySaved: Story = { args: sample(markPasskeySaved) };
export const DraftMatched: Story = { args: sample(markDraftMatched) };
