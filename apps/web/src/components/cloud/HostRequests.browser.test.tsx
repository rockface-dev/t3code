import { ManagedRelay, setManagedRelaySession } from "@t3tools/client-runtime/relay";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { RelayClientEnvironmentRecord, RelayHostRequest } from "@t3tools/contracts/relay";
import * as Effect from "effect/Effect";
import { expect, it, vi } from "vite-plus/test";

import { act, fakeTimers, render } from "../../../test/render";
import { runtime } from "../../lib/runtime";
import { appAtomRegistry, AppAtomRegistryProvider } from "../../rpc/atomRegistry";
import { T3ConnectHostRequests } from "./HostRequests";

const start = "2026-12-17T08:00:30.000Z";
const request: RelayHostRequest = {
  requestId: "hr_1234567890abcdef",
  status: "pending",
  environmentId: EnvironmentId.make("env-1"),
  environmentPublicKey: "YWJj",
  hostKeyThumbprint: "ungWv48Bz-pBQUDeXa4iI7ADYaOWF3qctBD_YfIAFa0",
  managedTunnelsEnabled: true,
  reported: { hostName: "my-computer", platform: "linux", arch: "x64", version: "1.0.0" },
  observed: null,
  createdAt: start,
  lastSeenAt: start,
  expiresAt: "2026-12-24T08:00:00.000Z",
  decidedAt: null,
};
const linked: RelayClientEnvironmentRecord = {
  environmentId: request.environmentId,
  label: "my-computer",
  endpoint: {
    httpBaseUrl: "https://env-1.example.test",
    wsBaseUrl: "wss://env-1.example.test",
    providerKind: "cloudflare_tunnel",
  },
  linkedAt: start,
};

const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
const asks = "Add machine to T3 Connect? my-computer";

/** Everything the page gives a screen reader to say from now on, in its order. */
function listen() {
  const spoken: string[] = [];
  const observer = new MutationObserver((records) => {
    for (const { target, addedNodes } of records) {
      if (!(target instanceof Element && target.matches('[aria-live="polite"]'))) continue;
      for (const { textContent } of addedNodes) if (textContent) spoken.push(textContent);
    }
  });
  observer.observe(document.body, { childList: true, subtree: true });
  return { spoken, [Symbol.dispose]: () => observer.disconnect() };
}

/** The page as it opens for someone whose sign-in loads after it, with these machines waiting. */
async function openPage(accountId: string, requests: ReadonlyArray<RelayHostRequest>) {
  const relay = {
    requests,
    environments: [] as ReadonlyArray<RelayClientEnvironmentRecord>,
  };
  await using stack = new AsyncDisposableStack();
  const { spoken } = stack.use(listen());
  // Only what the relay answers is made up: both lists, their polling and the follow-up are real.
  const client = await runtime.runPromise(ManagedRelay.ManagedRelayClient);
  const answers = {
    list: vi.spyOn(client, "listHostRequests"),
    environments: vi.spyOn(client, "listEnvironments"),
    approve: vi.spyOn(client, "approveHostRequest"),
    reject: vi.spyOn(client, "rejectHostRequest"),
  };
  for (const answer of Object.values(answers)) stack.use(answer);
  answers.list.mockImplementation(() => Effect.sync(() => relay.requests));
  answers.environments.mockImplementation(() => Effect.sync(() => relay.environments));
  answers.approve.mockImplementation(() =>
    Effect.sync(() => {
      const approved: RelayHostRequest = { ...request, status: "approved" };
      relay.requests = [approved];
      return approved;
    }),
  );
  answers.reject.mockImplementation(() =>
    Effect.sync(() => {
      relay.requests = [];
      return { ...request, status: "rejected" };
    }),
  );
  stack.use(fakeTimers({ now: Date.parse(start) }));
  setManagedRelaySession(appAtomRegistry, null);
  const screen = stack.use(
    await render(
      <AppAtomRegistryProvider>
        <T3ConnectHostRequests />
      </AppAtomRegistryProvider>,
    ),
  );
  await pass(1_000);
  setManagedRelaySession(appAtomRegistry, {
    accountId,
    readClerkToken: () => Promise.resolve("clerk-token"),
  });
  await pass(1_000);
  const lifetime = stack.move();
  return { relay, screen, spoken, [Symbol.asyncDispose]: () => lifetime.disposeAsync() };
}

/** A machine approved here that stayed offline for five minutes, with the page open. */
async function approveAndWait(accountId: string) {
  await using stack = new AsyncDisposableStack();
  const test = stack.use(await openPage(accountId, []));
  const { relay, screen, spoken } = test;
  relay.requests = [request];
  await pass(11_000);
  expect(spoken).toEqual([asks]);
  const add = screen.getByRole("button", { name: "Add machine" });
  for (const button of [add, screen.getByRole("button", { name: "Reject" })]) {
    await expect.element(button).toHaveAccessibleDescription("my-computer");
  }
  // Pressed in the page: on a busy machine one mouse click took 13 of the 15 seconds a test has.
  await act(() => (add.element() as HTMLButtonElement).click());
  await pass(5 * 60_000);
  const row = screen.getByText("Waiting for the machine to connect");
  await expect.element(row).toBeVisible();
  const lifetime = stack.move();
  return { relay, screen, row, spoken, [Symbol.asyncDispose]: () => lifetime.disposeAsync() };
}

it("speaks of a machine that asks while the page is open, not of one already there", async () => {
  const standing = {
    ...request,
    requestId: "hr_standing",
    environmentId: EnvironmentId.make("env-0"),
  };
  await using test = await openPage("account-standing", [standing]);
  await expect.element(test.screen.getByRole("button", { name: "Add machine" })).toBeVisible();
  await pass(11_000);
  expect(test.spoken).toEqual([]);
  test.relay.requests = [standing, request];
  await pass(11_000);
  expect(test.spoken).toEqual([asks]);
});

it("keeps a machine that claims its approval late, until it is linked", async () => {
  await using test = await approveAndWait("account-linked");
  test.relay.requests = [];
  await pass(60_000);
  await expect.element(test.row).toBeVisible();
  test.relay.environments = [linked];
  expect(test.spoken).toEqual([asks]);
  await pass(30_000);
  await expect.element(test.row).not.toBeInTheDocument();
  expect(test.spoken).toEqual([asks, "my-computer: Connected"]);
});

it("gives up on a claimed machine that never links", async () => {
  await using test = await approveAndWait("account-lost");
  test.relay.requests = [];
  await pass(3 * 60_000);
  await expect.element(test.row).toBeVisible();
  await pass(2 * 60_000);
  await expect.element(test.row).not.toBeInTheDocument();
  expect(test.spoken).toEqual([asks, "my-computer: Not connected"]);
});

it("drops a machine rejected here at once, also after its approval", async () => {
  await using test = await approveAndWait("account-rejected");
  const reject = test.screen.getByRole("button", { name: "Reject" });
  await act(() => (reject.element() as HTMLButtonElement).click());
  await pass(1_000);
  await expect.element(test.row).not.toBeInTheDocument();
  expect(test.spoken).toEqual([asks]);
});
