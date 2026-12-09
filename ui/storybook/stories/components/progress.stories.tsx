import type { Meta, StoryObj } from "storybook-solidjs-vite";
import { Progress } from "../../../components/progress.tsx";

const meta: Meta<typeof Progress> = {
  title: "Components/Progress",
  component: Progress,
  args: { message: "Step 1 of 2. Checking your receipt…" },
};
export default meta;
type Story = StoryObj<typeof meta>;

export const Working: Story = {};
export const Idle: Story = { args: { message: "" } };
