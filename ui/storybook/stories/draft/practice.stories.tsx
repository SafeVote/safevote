import { onCleanup, type JSX } from "solid-js";
import { unwrap } from "solid-js/store";
import { createJSXDecorator, type Meta, type StoryObj } from "storybook-solidjs-vite";
import { action } from "storybook/actions";
import type { State } from "../../../draft/session.ts";
import { DraftView } from "../../../draft/view.tsx";
import style from "../../../draft/style.css?inline";
import { samples } from "./fixtures.ts";

function plain(state: State): State {
  // Track Storybook controls before stripping the store proxy.
  JSON.stringify(state);
  return structuredClone(unwrap(state));
}

function Sample(props: { state: State }): JSX.Element {
  const sent = action("send");
  return <DraftView state={plain(props.state)} send={(intent) => void sent(intent.type)} />;
}

const meta: Meta<typeof Sample> = {
  title: "Practice/Offline ballot",
  component: Sample,
  parameters: { layout: "fullscreen" },
  decorators: [
    createJSXDecorator((Story) => {
      const sheet = document.createElement("style");
      sheet.textContent = style;
      document.head.append(sheet);
      onCleanup(() => sheet.remove());
      return <Story />;
    }),
  ],
};
export default meta;
type Story = StoryObj<typeof meta>;
const sample = (state: State): { state: State } => ({ state: structuredClone(state) });

export const Opening: Story = { args: sample(samples.opening) };
export const Loading: Story = { args: sample(samples.loading) };
export const Unanswered: Story = { args: sample(samples.choosing) };
export const Selected: Story = { args: sample(samples.marked) };
export const Skipped: Story = { args: sample(samples.skipped) };
export const PartlyAnswered: Story = { args: sample(samples.partial) };
export const SelectionLimit: Story = { args: sample(samples.multiple) };
export const Preparing: Story = { args: sample(samples.preparing) };
export const Review: Story = { args: sample(samples.review) };
export const ReviewSkipped: Story = { args: sample(samples.reviewSkipped) };
export const ReviewMultiple: Story = { args: sample(samples.reviewMultiple) };
export const Closing: Story = { args: sample(samples.retiring) };
export const CheckingForUpdates: Story = { args: sample(samples.refreshing) };
export const VotingKeyReplaced: Story = { args: sample(samples.reissued) };
export const CorrectedBallot: Story = { args: sample(samples.corrected) };
export const CorrectedReview: Story = { args: sample(samples.correctedReview) };
export const UpdateCheckFailed: Story = { args: sample(samples.refreshError) };
export const Done: Story = { args: sample(samples.done) };
export const BallotUnavailable: Story = { args: sample(samples.presentationError) };
export const PreparationFailed: Story = { args: sample(samples.preparationError) };
export const ClosingFailed: Story = { args: sample(samples.retirementError) };
