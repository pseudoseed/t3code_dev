import { describe, expect, it } from "vite-plus/test";
import { parseConnectedPhones } from "./phones.ts";

const phone = (fields: Record<string, unknown>) => ({
  ConnectionType: "USB",
  DeviceClass: "iPhone",
  DeviceName: "Test phone",
  ProductType: "iPhone16,1",
  ProductVersion: "27.0.1",
  UniqueDeviceID: "00008130-AAAA",
  ...fields,
});

describe("connected phones", () => {
  it("lists iPhones and iPads on USB once each", () => {
    const output = JSON.stringify([
      phone({}),
      phone({ ConnectionType: "Network" }),
      phone({ UniqueDeviceID: "00008130-BBBB", DeviceClass: "iPad", DeviceName: "Tablet" }),
      phone({ UniqueDeviceID: "00008130-CCCC", DeviceClass: "AppleTV" }),
    ]);
    expect(parseConnectedPhones(output)).toEqual([
      {
        udid: "00008130-AAAA",
        name: "Test phone",
        model: "iPhone16,1",
        version: "27.0.1",
        supported: true,
      },
      {
        udid: "00008130-BBBB",
        name: "Tablet",
        model: "iPhone16,1",
        version: "27.0.1",
        supported: true,
      },
    ]);
  });

  it("marks a phone older than iOS 27 as unsupported", () => {
    const [found] = parseConnectedPhones(JSON.stringify([phone({ ProductVersion: "26.4" })]));
    expect(found?.supported).toBe(false);
  });

  it("returns nothing for output that is not a device list", () => {
    expect(parseConnectedPhones("usbmuxd is not running")).toEqual([]);
    expect(parseConnectedPhones('{"error":"x"}')).toEqual([]);
  });
});
