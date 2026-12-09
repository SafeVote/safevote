import type { Meta, StoryObj } from "storybook-solidjs-vite";
import {
  savedBusy,
  savedClosed,
  savedDeleting,
  savedFound,
  savedInvalidReceipt,
  savedNoAnswer,
  savedOther,
  savedOutsideWindow,
  savedRefused,
  savedWaiting,
  savedWaitingAgain,
  savedWrongReceipt,
} from "../../../../remote/client/fixtures.ts";
import { sample, voter, type Sample } from "./stage.tsx";

const meta: Meta<typeof Sample> = { title: "Voter/Saved", ...voter };
export default meta;
type Story = StoryObj<typeof meta>;

export const NoAnswer: Story = { args: sample(savedNoAnswer) };
export const Refused: Story = { args: sample(savedRefused) };
export const Waiting: Story = { args: sample(savedWaiting) };
export const Deleting: Story = { args: sample(savedDeleting) };
export const Found: Story = { args: sample(savedFound) };
export const InvalidReceipt: Story = { args: sample(savedInvalidReceipt) };
export const WrongReceipt: Story = { args: sample(savedWrongReceipt) };
export const OutsideWindow: Story = { args: sample(savedOutsideWindow) };
export const Closed: Story = { args: sample(savedClosed) };
export const Busy: Story = { args: sample(savedBusy) };
export const Other: Story = { args: sample(savedOther) };
export const WaitingAgain: Story = { args: sample(savedWaitingAgain) };
