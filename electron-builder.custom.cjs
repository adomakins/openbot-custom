const { readFileSync } = require("node:fs");
const { load } = require("js-yaml");

const config = load(readFileSync("electron-builder.yml", "utf8"));
const productName = "OpenBot Custom";
delete config.protocols;
delete config.mac.extendInfo.ElectronTeamID;

module.exports = {
  ...config,
  appId: "app.openbot.custom.desktop",
  productName,
  extraMetadata: { name: "openbot-custom", productName },
  publish: null,
  directories: { ...config.directories, output: "dist/custom" },
  mac: {
    ...config.mac,
    identity: "-",
    notarize: false,
    preAutoEntitlements: false,
    entitlements: "build/entitlements.custom.plist",
    entitlementsInherit: "build/entitlements.custom.inherit.plist",
    target: ["dmg"],
  },
};
