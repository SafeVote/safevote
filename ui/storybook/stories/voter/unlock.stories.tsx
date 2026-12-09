import type { Meta, StoryObj } from "storybook-solidjs-vite";
import {
  unlockForReceipt,
  unlockNothingEntered,
  unlockPasskeyOffered,
  unlockRemoveSavedKey,
  unlockSavedKey,
  unlockSavedKeyMismatch,
  unlockSavedKeyRemoved,
  unlockSavedKeyUnchecked,
  unlockWrongPassphrase,
} from "../../../../remote/client/fixtures.ts";
import { filled, opened, sample, voter, type Sample } from "./stage.tsx";

const meta: Meta<typeof Sample> = { title: "Voter/Unlock", ...voter };
export default meta;
type Story = StoryObj<typeof meta>;

/** The key file and the text that did not open it are still in their fields. */
export const WrongPassphrase: Story = {
  args: sample(unlockWrongPassphrase),
  decorators: [
    filled({ "key-file": "safevote-voting-key.json", passphrase: "not the right words here" }),
  ],
};
export const NothingEntered: Story = { args: sample(unlockNothingEntered) };
export const SavedKey: Story = { args: sample(unlockSavedKey) };
/** The passkey did not match, and the voter has opened what this browser keeps. */
export const ManageSavedKey: Story = {
  args: sample(unlockSavedKeyMismatch),
  decorators: [opened('[data-testid="fold.saved-key"]')],
};
export const RemoveSavedKey: Story = {
  args: sample(unlockRemoveSavedKey),
  decorators: [opened('[data-testid="fold.saved-key"]')],
};
export const ForReceipt: Story = { args: sample(unlockForReceipt) };
export const PasskeyOffered: Story = { args: sample(unlockPasskeyOffered) };
export const SavedKeyUnchecked: Story = { args: sample(unlockSavedKeyUnchecked) };
export const SavedKeyRemoved: Story = { args: sample(unlockSavedKeyRemoved) };
