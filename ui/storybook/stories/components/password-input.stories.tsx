import type { JSX } from "solid-js";
import type { Meta, StoryObj } from "storybook-solidjs-vite";
import { PasswordInput } from "../../../components/password-input.tsx";

const meta: Meta<typeof PasswordInput> = {
  title: "Components/Password input",
  component: PasswordInput,
};
export default meta;
type Story = StoryObj<typeof meta>;

// A made-up passphrase. The toggle beside it shows and hides what was typed.
export const Hidden: Story = {
  render: (): JSX.Element => (
    <div class="grid max-w-xl gap-2">
      <label class="font-semibold" for="passphrase">
        Passphrase
      </label>
      <PasswordInput
        id="passphrase"
        name="passphrase"
        autocomplete="off"
        value="cedar river practice"
        show="Show"
        hide="Hide"
        showLabel="Show passphrase"
        hideLabel="Hide passphrase"
      />
    </div>
  ),
};
