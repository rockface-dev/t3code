import { getLocale } from "gt-react";
import { expect, it } from "vite-plus/test";

import { ensureClientSettingsHydrated, updateClientSettings } from "../hooks/useSettings";
import { startI18n, whenLocaleReady } from "./runtime";

const pageLanguage = () => document.documentElement.lang;

it("tells the browser the language the app shows, at startup and after a switch in Settings", async () => {
  // What a fresh visitor's page says before the app runs, from index.html.
  document.documentElement.lang = "en";
  await ensureClientSettingsHydrated();
  await updateClientSettings({ language: "de" });

  startI18n();
  await whenLocaleReady();
  expect([getLocale(), pageLanguage()]).toEqual(["de", "de"]);

  // The Language row in Settings saves its choice this way.
  for (const language of ["pt-BR", "ja", "en"]) {
    await updateClientSettings({ language });
    await whenLocaleReady();
    expect([getLocale(), pageLanguage()]).toEqual([language, language]);
  }
});
