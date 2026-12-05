// Safe to import from client components. The device keeps the management
// links of listings posted from this browser, since there are no accounts.

export const DEVICE_KEY = "cm-managed-listings";

export type DeviceListing = { id: string; token: string; title: string; savedAt: number };

const TOKEN = /^[A-Za-z0-9_-]{43}$/;
const ID = /^[a-z0-9]{10,40}$/;

const CHANGED = "cm-device-listings-changed";

/** For useSyncExternalStore: call `onChange` whenever this device's list changes. */
export function subscribeDeviceListings(onChange: () => void) {
  window.addEventListener(CHANGED, onChange);
  window.addEventListener("storage", onChange);
  return () => {
    window.removeEventListener(CHANGED, onChange);
    window.removeEventListener("storage", onChange);
  };
}

/** The stored text, as a snapshot React can compare cheaply. */
export function deviceListingsSnapshot() {
  return localStorage.getItem(DEVICE_KEY) ?? "[]";
}

export function readDeviceListings(): DeviceListing[] {
  return parseDeviceListings(deviceListingsSnapshot());
}

export function parseDeviceListings(raw: string): DeviceListing[] {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (x): x is DeviceListing =>
        typeof x?.id === "string" &&
        ID.test(x.id) &&
        typeof x.token === "string" &&
        TOKEN.test(x.token) &&
        typeof x.title === "string" &&
        typeof x.savedAt === "number",
    );
  } catch {
    return [];
  }
}

function writeDeviceListings(items: DeviceListing[]) {
  try {
    localStorage.setItem(DEVICE_KEY, JSON.stringify(items.slice(0, 100)));
    window.dispatchEvent(new Event(CHANGED));
  } catch {
    // Storage can be full or blocked; the link is still on the management page.
  }
}

/** Adds or refreshes one listing, newest first. */
export function rememberDeviceListing(entry: Omit<DeviceListing, "savedAt">) {
  const rest = readDeviceListings().filter((x) => x.id !== entry.id);
  writeDeviceListings([{ ...entry, savedAt: Date.now() }, ...rest]);
}

export function forgetDeviceListing(id: string) {
  writeDeviceListings(readDeviceListings().filter((x) => x.id !== id));
}
