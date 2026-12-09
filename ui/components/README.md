# Shared web components

Every interface is built from these. Each one has a story under [ui/storybook](../storybook/stories/components/), and `make screens-test` checks and photographs every story. [How the interfaces are built](../../docs/interfaces.md)

| Component | What it is | Origin |
| --- | --- | --- |
| [Button](button.tsx) | The primary, outline and danger actions. | Adapted from shadcn-solid, on Kobalte. |
| [Input](input.tsx) | A text or file field that works with an ordinary label and keeps the browser's file handling. | Adapted from shadcn-solid. |
| [Card](card.tsx) | A raised surface with header, content and footer slots, and a panel with even padding. | Adapted from shadcn-solid. |
| [Choice](choice.tsx) | One option of a ballot question. The whole row is the label of a native radio button. | Written for SafeVote. |
| [Masthead](masthead.tsx) | The shield, the name, a surface's navigation and a badge. | Written for SafeVote. |
| [Progress](progress.tsx) | What the page is doing, as a toast that stays in view and is announced. | Written for SafeVote. |
| [PasswordInput](password-input.tsx) | A secret field the reader can reveal. | Written for SafeVote. |
| [ask](confirm.tsx) | A question on the native dialog that names both answers and puts the safe one first. | Written for SafeVote. |

The adaptations come from [shadcn-solid](https://github.com/hngngn/shadcn-solid/tree/4c75b892148dc81f81167a43756d4ce0fbfe6eae/apps/docs/src/registry/ui) under its [MIT license](LICENSE.md). Tailwind CSS scans the explicitly listed local sources in [styles.css](../styles.css) at build time. No remote registry or stylesheet is needed to run the app.
