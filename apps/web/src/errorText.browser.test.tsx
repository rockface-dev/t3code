import { expect, it } from "vite-plus/test";

import "~/index.css";
import { darkTheme, textContrast } from "../test/contrast";
import { render } from "../test/render";

it.each(["light", "dark"])("error text can be read in the default %s theme", async (theme) => {
  using _theme = theme === "dark" ? darkTheme() : undefined;
  await using screen = await render(
    <div className="bg-background">
      <p className="text-destructive">on the page</p>
      <div className="bg-card">
        <p className="text-destructive">on a card</p>
      </div>
    </div>,
  );
  for (const text of ["on the page", "on a card"]) {
    const line = screen.getByText(text, { exact: true }).element();
    expect(textContrast(line), text).toBeGreaterThanOrEqual(4.5);
  }
});
