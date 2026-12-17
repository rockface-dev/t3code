import { expect, it } from "vite-plus/test";

import { T3_CONNECT_ACCOUNT_PAGES } from "./T3ConnectAccountPages";

// "Mobile clients" tells people to install a phone app, which this build does not have yet.
it("shows only the pages this build has something for in the account window", () => {
  expect(T3_CONNECT_ACCOUNT_PAGES.map((page) => page.url)).toEqual(["t3-connect"]);
});
