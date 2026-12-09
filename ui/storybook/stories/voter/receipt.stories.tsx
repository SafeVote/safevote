import type { Meta, StoryObj } from "storybook-solidjs-vite";
import {
  receipt,
  receiptCopyKept,
  receiptLeaving,
  receiptPasskeySaved,
  receiptRecovered,
  receiptReturning,
  receiptSaved,
} from "../../../../remote/client/fixtures.ts";
import { opened, sample, voter, type Sample } from "./stage.tsx";

const meta: Meta<typeof Sample> = { title: "Voter/Receipt", ...voter };
export default meta;
type Story = StoryObj<typeof meta>;

export const Received: Story = { args: sample(receipt) };
export const Saved: Story = { args: sample(receiptSaved) };
/** How the sealed ballot appears in the public record, opened. */
export const Details: Story = {
  args: sample(receiptSaved),
  decorators: [opened('[data-testid="fold.receipt-details"]')],
};
export const Returning: Story = { args: sample(receiptReturning) };
export const Recovered: Story = { args: sample(receiptRecovered) };
export const Leaving: Story = { args: sample(receiptLeaving) };
export const PasskeySaved: Story = { args: sample(receiptPasskeySaved) };
export const CopyKept: Story = { args: sample(receiptCopyKept) };
