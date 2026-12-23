import { forkNotices, NOTICES_FILE } from "../licences/notices";
import { forkNoDeviceModels } from "../no-device-models";
import { forkBrandPlugin } from "./vite-plugin";

// Names of things outside this build: the SnapShots desktop extension, the server's label for
// linked sessions, upstream's GitHub App, and its other product (also as translators hyphenate it:
// "T3-Chat-Konto"). And two texts another program compares: the global a workflow file reads, in
// the starter file the server later runs, and an older error text that the client still matches.
const keep = [
  "T3 Code SnapShots",
  "T3 Code · …",
  "T3 Code for GitHub",
  "T3 Chat",
  "T3-Chat",
  "stop } = T3;",
  "Unable to connect to the T3 server WebSocket",
];

export const forkBrandWeb = () => [
  forkBrandPlugin({
    translations: true,
    copiedFiles: true,
    skipFiles: ["third-party-licenses.json", NOTICES_FILE],
    keep,
  }),
  forkNoDeviceModels(),
  forkNotices(),
];

// A worker is bundled apart from the page and named before the page's build sees it.
export const forkBrandWebWorker = () => forkBrandPlugin({ keep });
