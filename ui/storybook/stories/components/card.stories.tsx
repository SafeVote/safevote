import type { JSX } from "solid-js";
import type { Meta, StoryObj } from "storybook-solidjs-vite";
import { Button } from "../../../components/button.tsx";
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
  Panel,
} from "../../../components/card.tsx";

const meta: Meta<typeof Card> = { title: "Components/Card", component: Card };
export default meta;
type Story = StoryObj<typeof meta>;

export const WithSlots: Story = {
  render: (): JSX.Element => (
    <Card class="max-w-xl">
      <CardHeader>
        <CardTitle>Reading room hours</CardTitle>
        <CardDescription>A practice question with no official effect.</CardDescription>
      </CardHeader>
      <CardContent>Open the reading room on Sundays?</CardContent>
      <CardFooter>
        <Button>Review ballot</Button>
      </CardFooter>
    </Card>
  ),
};
export const FreeForm: Story = {
  render: (): JSX.Element => (
    <Panel class="max-w-xl">
      <p>A panel has even padding and takes any content.</p>
    </Panel>
  ),
};
