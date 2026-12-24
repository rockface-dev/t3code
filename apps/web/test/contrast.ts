import { themeContrastRatio } from "@t3tools/shared/themeColors";

/** An element's text against what is painted behind it, as WCAG 2.2 counts it (AA asks for 4.5). */
export function textContrast(element: Element): number {
  const context = new OffscreenCanvas(1, 1).getContext("2d", { willReadFrequently: true })!;
  // Painting lets the browser resolve every color form and lay translucent ones over the rest.
  const paint = (color: string) => {
    context.fillStyle = color;
    context.fillRect(0, 0, 1, 1);
    const [r = 0, g = 0, b = 0] = context.getImageData(0, 0, 1, 1).data;
    return { r, g, b };
  };
  const backgrounds: string[] = [];
  for (let node: Element | null = element; node; node = node.parentElement) {
    backgrounds.unshift(getComputedStyle(node).backgroundColor);
  }
  let behind = paint("white");
  for (const background of backgrounds) behind = paint(background);
  return themeContrastRatio(paint(getComputedStyle(element).color), behind);
}

/** The default dark theme for one test: `using _dark = darkTheme()`. */
export function darkTheme(): Disposable {
  document.documentElement.classList.add("dark");
  return { [Symbol.dispose]: () => document.documentElement.classList.remove("dark") };
}
