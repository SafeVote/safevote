import type { JSX } from "solid-js";
import type { Meta, StoryObj } from "storybook-solidjs-vite";
import { Input } from "../../../components/input.tsx";

const meta: Meta<typeof Input> = { title: "Components/Input", component: Input };
export default meta;
type Story = StoryObj<typeof meta>;

export const Empty: Story = {
  render: (): JSX.Element => (
    <label class="grid max-w-xl gap-2">
      <span class="font-semibold">Election code</span>
      <Input name="code" autocomplete="off" />
    </label>
  ),
};
export const Problem: Story = {
  render: (): JSX.Element => (
    <div class="grid max-w-xl gap-2">
      <label class="font-semibold" for="code">
        Election code
      </label>
      <Input
        id="code"
        name="code"
        value="7Q2M 9KXT"
        aria-invalid="true"
        aria-describedby="code-problem"
      />
      <p id="code-problem" class="text-destructive">
        The code has 8 of 64 characters.
      </p>
    </div>
  ),
};
export const File: Story = {
  render: (): JSX.Element => (
    <label class="grid max-w-xl gap-2">
      <span class="font-semibold">Receipt file</span>
      <Input name="receipt" type="file" accept=".json" />
    </label>
  ),
};
