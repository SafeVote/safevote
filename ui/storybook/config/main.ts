// Storybook shows the web views one state at a time. It has its own packages
// and lockfile. Nothing here is part of a shipped client or of an election service.
import type { StorybookConfig } from "storybook-solidjs-vite";

const config: StorybookConfig = {
  framework: "storybook-solidjs-vite",
  stories: ["../stories/**/*.stories.tsx"],
  addons: ["@storybook/addon-a11y"],
  // No usage reports and no news requests leave the machine.
  core: { disableTelemetry: true, disableWhatsNewNotifications: true },
};
export default config;
