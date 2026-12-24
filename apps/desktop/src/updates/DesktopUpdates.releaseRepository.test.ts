import { assert, describe, it } from "@effect/vitest";
import { CLI_RELEASE_REPOSITORY } from "@t3tools/shared/cliRelease";
import * as Effect from "effect/Effect";
import * as Ref from "effect/Ref";

import * as DesktopState from "../app/DesktopState.ts";
import { unmanagedUpdatePolicy } from "./DesktopUpdatePolicy.ts";
import * as DesktopUpdates from "./DesktopUpdates.ts";
import { flushCallbacks, makeHarness, type UpdatesHarnessOptions } from "./updatesTestHarness.ts";

const [ownOwner = "", ownRepo = ""] = CLI_RELEASE_REPOSITORY.split("/");

// The keys and their order are those of the app-update.yml in a published nightly AppImage.
const packagedFeed = (owner: string, repo: string, provider = "github") =>
  `owner: ${owner}
repo: ${repo}
provider: ${provider}
releaseType: prerelease
channel: nightly
updaterCacheDirName: t3code-updater
`;

/** Starts a packaged Linux nightly on its real feed: mock updates would accept any feed. */
const start = (options: UpdatesHarnessOptions) => {
  const harness = makeHarness({
    platform: "linux",
    extractedAppImage: true,
    appVersion: "0.1.17-nightly.20261217.901902",
    savedChannel: "nightly",
    appUpdateYml: packagedFeed(ownOwner, ownRepo),
    ...options,
    env: { T3CODE_DESKTOP_MOCK_UPDATES: "false", ...options.env },
  });
  const run = Effect.gen(function* () {
    const updates = yield* DesktopUpdates.DesktopUpdates;
    const desktop = yield* DesktopState.DesktopState;
    yield* updates.configure;
    const { checked } = yield* updates.check("menu");
    harness.emit("update-available", { version: "0.1.18-nightly.20261223.901536" });
    yield* flushCallbacks;
    return {
      checked,
      state: yield* updates.getState,
      canInstall: yield* Ref.get(desktop.canInstallUpdates),
      downloadAccepted: (yield* updates.download).accepted,
    };
  });
  return Effect.scoped(run).pipe(Effect.provide(harness.layer));
};

describe("DesktopUpdates release repository", () => {
  it.effect("offers an extracted AppImage of this repository a manual download", () =>
    Effect.gen(function* () {
      const { checked, state, canInstall, downloadAccepted } = yield* start({});
      assert.isTrue(checked);
      assert.equal(state.status, "manual");
      assert.equal(state.availableVersion, "0.1.18-nightly.20261223.901536");
      assert.equal(state.channel, "nightly");
      assert.isFalse(state.enabled);
      assert.isFalse(canInstall);
      assert.isFalse(downloadAccepted);
    }),
  );

  it.effect.each([
    { label: "another repository", appUpdateYml: packagedFeed("someone-else", "another-app") },
    { label: "a repository of the same name", appUpdateYml: packagedFeed("someone-else", ownRepo) },
    {
      label: "a repository of the same owner",
      appUpdateYml: packagedFeed(ownOwner, "another-app"),
    },
    { label: "another provider", appUpdateYml: packagedFeed(ownOwner, ownRepo, "gitlab") },
    // As the AUR package installs it.
    { label: "a copy that the system owns", extractedAppImage: false },
    {
      label: "a machine with a managed update policy",
      policy: { ...unmanagedUpdatePolicy, message: "Your organization manages updates." },
    },
  ])("leaves updates off for $label", ({ label: _label, ...options }) =>
    Effect.gen(function* () {
      const { checked, state } = yield* start(options);
      assert.isFalse(checked);
      assert.equal(state.status, "disabled");
      assert.isNull(state.availableVersion);
    }),
  );

  it.effect.each([
    { label: "a .deb install", packageType: "deb\n" },
    { label: "the AppImage itself", env: { APPIMAGE: "/apps/T3-Code.AppImage" } },
  ])("still installs updates for $label", ({ label: _label, ...options }) =>
    Effect.gen(function* () {
      const { state, canInstall } = yield* start(options);
      assert.equal(state.status, "available");
      assert.isTrue(state.enabled);
      assert.isTrue(canInstall);
    }),
  );
});
