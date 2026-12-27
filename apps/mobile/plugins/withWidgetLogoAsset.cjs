"use strict";

// Precede expo-widgets so its reverse-ordered mods create and wipe the target before assets are added.

const path = require("path");
const fs = require("fs");
const { withDangerousMod, withXcodeProject } = require("expo/config-plugins");
const { addWidgetAssetCatalog } = require("./lib/addWidgetAssetCatalog.cjs");

const TARGET_NAME = "ExpoWidgetsTarget";
const CATALOG_NAME = "Assets.xcassets";

const CATALOG_CONTENTS = JSON.stringify({ info: { author: "expo", version: 1 } }, null, 2) + "\n";

const WIDGET_ASSETS = [
  {
    name: "AppMark",
    filename: "AppMark.png",
    source: "../../assets/pseudocode/app-icon-180.png",
  },
  {
    name: "WidgetSceneGibsonV4Dark",
    filename: "WidgetSceneGibsonV4Dark.jpg",
    source: "../../assets/theme-scenes/widget/WidgetSceneGibsonV4Dark.jpg",
  },
  {
    name: "WidgetSceneGibsonV4Light",
    filename: "WidgetSceneGibsonV4Light.jpg",
    source: "../../assets/theme-scenes/widget/WidgetSceneGibsonV4Light.jpg",
  },
  {
    name: "WidgetSceneGibsonV3Dark",
    filename: "WidgetSceneGibsonV3Dark.jpg",
    source: "../../assets/theme-scenes/widget/WidgetSceneGibsonV3Dark.jpg",
  },
  {
    name: "WidgetSceneGibsonV3Light",
    filename: "WidgetSceneGibsonV3Light.jpg",
    source: "../../assets/theme-scenes/widget/WidgetSceneGibsonV3Light.jpg",
  },
  {
    name: "WidgetSceneGibsonPcbDark",
    filename: "WidgetSceneGibsonPcbDark.jpg",
    source: "../../assets/theme-scenes/widget/WidgetSceneGibsonPcbDark.jpg",
  },
  {
    name: "WidgetSceneGibsonPcbLight",
    filename: "WidgetSceneGibsonPcbLight.jpg",
    source: "../../assets/theme-scenes/widget/WidgetSceneGibsonPcbLight.jpg",
  },
];

function imageSetContents(filename) {
  return (
    JSON.stringify(
      {
        images: [{ idiom: "universal", filename }],
        info: { author: "expo", version: 1 },
        properties: {
          "template-rendering-intent": "original",
        },
      },
      null,
      2,
    ) + "\n"
  );
}

function withAssetFiles(config) {
  return withDangerousMod(config, [
    "ios",
    (cfg) => {
      const catalogDir = path.join(cfg.modRequest.platformProjectRoot, TARGET_NAME, CATALOG_NAME);
      fs.mkdirSync(catalogDir, { recursive: true });
      fs.writeFileSync(path.join(catalogDir, "Contents.json"), CATALOG_CONTENTS);
      for (const asset of WIDGET_ASSETS) {
        const source = path.resolve(cfg.modRequest.projectRoot, asset.source);
        const imageSetDir = path.join(catalogDir, `${asset.name}.imageset`);
        fs.mkdirSync(imageSetDir, { recursive: true });
        fs.writeFileSync(path.join(imageSetDir, "Contents.json"), imageSetContents(asset.filename));
        fs.copyFileSync(source, path.join(imageSetDir, asset.filename));
      }
      return cfg;
    },
  ]);
}

function withAssetWiring(config) {
  return withXcodeProject(config, (cfg) => {
    addWidgetAssetCatalog(cfg.modResults, { targetName: TARGET_NAME });
    return cfg;
  });
}

module.exports = function withWidgetLogoAsset(config) {
  return withAssetWiring(withAssetFiles(config));
};
