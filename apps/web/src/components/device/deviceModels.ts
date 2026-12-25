import type {
  DeviceAccessorySource,
  DeviceModelSource,
} from "@t3tools/client-runtime/device/model";
import type { DevicePlatform } from "@t3tools/contracts/device";

// Written by fork/apply.ts: upstream's models have no licence to pass them on. A device without a
// model opens flat, and its 3D view draws a plain body.
export function deviceModel(_platform: DevicePlatform, _name: string): DeviceModelSource | null {
  return null;
}

export function deviceKeyboard(
  _platform: DevicePlatform,
  _name: string,
): DeviceAccessorySource | null {
  return null;
}
