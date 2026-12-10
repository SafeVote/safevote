import type { Meta, StoryObj } from "storybook-solidjs-vite";
import {
  checkCounting,
  checkNotPublished,
  checkOffline,
  checkSelected,
} from "../../../../remote/client/fixtures.ts";
import { sample, voter, type Sample } from "./stage.tsx";

const meta: Meta<typeof Sample> = { title: "Voter/Check", ...voter };
export default meta;
type Story = StoryObj<typeof meta>;

export const NotPublished: Story = { args: sample(checkNotPublished) };
export const Offline: Story = { args: sample(checkOffline) };
export const Selected: Story = { args: sample(checkSelected) };
export const Counting: Story = { args: sample(checkCounting) };
