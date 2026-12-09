import type { Meta, StoryObj } from "storybook-solidjs-vite";
import {
  savedDeleting,
  savedNoAnswer,
  savedRefused,
  savedWaiting,
} from "../../../../remote/client/fixtures.ts";
import { sample, voter, type Sample } from "./stage.tsx";

const meta: Meta<typeof Sample> = { title: "Voter/Saved", ...voter };
export default meta;
type Story = StoryObj<typeof meta>;

export const NoAnswer: Story = { args: sample(savedNoAnswer) };
export const Refused: Story = { args: sample(savedRefused) };
export const Waiting: Story = { args: sample(savedWaiting) };
export const Deleting: Story = { args: sample(savedDeleting) };
