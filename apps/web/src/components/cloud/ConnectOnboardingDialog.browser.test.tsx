import { expect, it } from "vite-plus/test";

import { render } from "../../../test/render";
import { PublishStep } from "./ConnectOnboardingDialog";

const ignore = () => undefined;

// Tab goes from switch to switch, past the sentence that says what is sent and stored.
it("reads out what publishing agent activity sends with its switch", async () => {
  await using screen = await render(
    <PublishStep
      exposeEnvironment
      publishAgentActivity={false}
      requireDeviceApproval={null}
      requireDeviceApprovalLocked={false}
      onRequireDeviceApprovalChange={ignore}
      disabled={false}
      operationError={null}
      tunnelLimit={null}
      onOpenAccountPage={null}
      onExposeEnvironmentChange={ignore}
      onPublishAgentActivityChange={ignore}
    />,
  );
  await expect
    .element(screen.getByRole("switch", { name: "Publish agent activity" }))
    .toHaveAccessibleDescription(/^Sends project and thread titles, model names and agent status/);
});
