import type { Meta, StoryObj } from "storybook-solidjs-vite";
import { Button } from "../../../components/button.tsx";

const meta: Meta<typeof Button> = {
  title: "Components/Button",
  component: Button,
  args: { children: "Cast ballot" },
};
export default meta;
type Story = StoryObj<typeof meta>;

export const Primary: Story = {};
export const Outline: Story = { args: { variant: "outline", children: "Save receipt" } };
export const Danger: Story = { args: { variant: "danger", children: "Start over" } };
export const Disabled: Story = { args: { disabled: true } };
