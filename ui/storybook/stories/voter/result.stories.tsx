import type { Meta, StoryObj } from "storybook-solidjs-vite";
import {
  resultCounted,
  resultOutsideClose,
  resultSaved,
  resultSlotConflict,
  resultSuperseded,
  resultTotals,
} from "../../../../remote/client/fixtures.ts";
import { sample, voter, type Sample } from "./stage.tsx";

const meta: Meta<typeof Sample> = { title: "Voter/Result", ...voter };
export default meta;
type Story = StoryObj<typeof meta>;

export const Counted: Story = { args: sample(resultCounted) };
export const Superseded: Story = { args: sample(resultSuperseded) };
export const Totals: Story = { args: sample(resultTotals) };
export const OutsideClose: Story = { args: sample(resultOutsideClose) };
export const Saved: Story = { args: sample(resultSaved) };
export const SlotConflict: Story = { args: sample(resultSlotConflict) };
