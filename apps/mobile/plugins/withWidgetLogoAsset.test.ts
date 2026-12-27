import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import type { ExportedConfig } from "expo/config-plugins";
import { afterEach, expect, it } from "vite-plus/test";
import withWidgetLogoAsset from "./withWidgetLogoAsset.cjs";

const tempDirs: string[] = [];

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    NodeFS.rmSync(dir, { recursive: true, force: true });
  }
});

it("bundles AppMark and all six Gibson widget scene imagesets into ExpoWidgetsTarget/Assets.xcassets", async () => {
  const iosDir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "widget-assets-test-"));
  tempDirs.push(iosDir);

  const projectRoot = NodePath.resolve(import.meta.dirname, "..");
  const config: ExportedConfig = withWidgetLogoAsset({ name: "PseudoCode", slug: "pseudocode" });
  const dangerousMod = config.mods?.ios?.dangerous;
  expect(typeof dangerousMod).toBe("function");

  await dangerousMod!({
    ...config,
    modRawConfig: { name: "PseudoCode", slug: "pseudocode" },
    modRequest: {
      projectRoot,
      platformProjectRoot: iosDir,
      modName: "dangerous",
      platform: "ios",
      introspect: false,
    },
    modResults: undefined,
  });

  const catalogDir = NodePath.join(iosDir, "ExpoWidgetsTarget", "Assets.xcassets");
  expect(NodeFS.existsSync(NodePath.join(catalogDir, "Contents.json"))).toBe(true);

  const expectedAssets = [
    ["AppMark", "AppMark.png"],
    ["WidgetSceneGibsonV4Dark", "WidgetSceneGibsonV4Dark.jpg"],
    ["WidgetSceneGibsonV4Light", "WidgetSceneGibsonV4Light.jpg"],
    ["WidgetSceneGibsonV3Dark", "WidgetSceneGibsonV3Dark.jpg"],
    ["WidgetSceneGibsonV3Light", "WidgetSceneGibsonV3Light.jpg"],
    ["WidgetSceneGibsonPcbDark", "WidgetSceneGibsonPcbDark.jpg"],
    ["WidgetSceneGibsonPcbLight", "WidgetSceneGibsonPcbLight.jpg"],
  ] as const;

  for (const [assetName, filename] of expectedAssets) {
    const setDir = NodePath.join(catalogDir, `${assetName}.imageset`);
    const contents = JSON.parse(
      NodeFS.readFileSync(NodePath.join(setDir, "Contents.json"), "utf8"),
    );
    expect(contents.images).toEqual([{ idiom: "universal", filename }]);
    expect(contents.properties["template-rendering-intent"]).toBe("original");
    const fileStat = NodeFS.statSync(NodePath.join(setDir, filename));
    expect(fileStat.size).toBeGreaterThan(1000);
  }
});
