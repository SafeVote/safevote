import type { Meta, StoryObj } from "storybook-solidjs-vite";
import { Masthead } from "../../../components/masthead.tsx";

const meta: Meta<typeof Masthead> = {
  title: "Components/Masthead",
  component: Masthead,
  parameters: { layout: "fullscreen" },
  args: { name: "SafeVote", class: "mx-auto max-w-5xl px-6" },
};
export default meta;
type Story = StoryObj<typeof meta>;

export const Plain: Story = {};
export const Practice: Story = { args: { badge: "Practice only" } };
