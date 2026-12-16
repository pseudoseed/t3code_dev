/** The first iOS version with the remote-control service the bridge drives. */
export const MINIMUM_IOS_MAJOR = 27;

export interface ConnectedPhone {
  readonly udid: string;
  readonly name: string;
  readonly model: string;
  readonly version: string;
  /** False when the phone's iOS is older than the remote-control service. */
  readonly supported: boolean;
}

const text = (value: unknown) => (typeof value === "string" ? value.trim() : "");

/** Reads `pymobiledevice3 usbmux list`: the iPhones and iPads plugged in over USB. */
export const parseConnectedPhones = (output: string): ReadonlyArray<ConnectedPhone> => {
  let parsed: unknown;
  try {
    parsed = JSON.parse(output);
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];
  const phones = new Map<string, ConnectedPhone>();
  for (const entry of parsed) {
    if (typeof entry !== "object" || entry === null) continue;
    const get = (name: string): unknown => Reflect.get(entry, name);
    const udid = text(get("UniqueDeviceID")) || text(get("Identifier"));
    const deviceClass = text(get("DeviceClass"));
    if (!udid || text(get("ConnectionType")) !== "USB") continue;
    if (deviceClass !== "iPhone" && deviceClass !== "iPad") continue;
    const version = text(get("ProductVersion"));
    phones.set(udid, {
      udid,
      name: text(get("DeviceName")) || deviceClass,
      model: text(get("ProductType")),
      version,
      supported: Number.parseInt(version, 10) >= MINIMUM_IOS_MAJOR,
    });
  }
  return [...phones.values()];
};
