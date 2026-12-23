import { resolveDeviceModelId } from "@t3tools/client-runtime/device/model";
import { expect, it } from "vite-plus/test";

import { deviceKeyboard, deviceModel } from "./deviceModels";

it.each(["iPhone 18 Pro", "iPhone 18 Pro Max", "iPhone Duo", "iPad Pro 13-inch (M5)"])(
  "has no 3D model or keyboard for %s, so it opens flat",
  (name) => {
    expect(resolveDeviceModelId("ios", name)).not.toBeNull();
    expect(deviceModel("ios", name)).toBeNull();
    expect(deviceKeyboard("ios", name)).toBeNull();
  },
);
