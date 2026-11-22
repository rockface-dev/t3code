import { describe, expect, it } from "vite-plus/test";

import { MOBILE_APP_PUBLISHED } from "~/branding";
import { searchSettings } from "./settingsSearch";

// The store links stay hidden until this build's own mobile app is published.
describe("mobile app links in this build", () => {
  it("is not published yet", () => {
    expect(MOBILE_APP_PUBLISHED).toBe(false);
  });

  it("leaves the store row out of settings search and the command palette", () => {
    for (const query of ["App Store", "Google Play", "mobile app", "iPhone"]) {
      expect(searchSettings(query).map((item) => item.id)).not.toContain("mobile-app");
    }
    // The row next to it is still found, so the search itself works here.
    expect(searchSettings("Welcome page").map((item) => item.id)).toContain("welcome-page");
  });
});
