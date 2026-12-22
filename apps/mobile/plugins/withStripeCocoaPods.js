/**
 * Stripe's card-entry package (@stripe/stripe-react-native) fetches Stripe's iOS SDK through Swift Package Manager,
 * which only works when the app's pods are dynamic frameworks. Ours are static libraries (Expo's default), so the
 * iOS build stopped at "Install pods". Stripe's own answer for that is $StripeDisableSPM = true at the top of the
 * Podfile: the SDK comes through CocoaPods instead. This plugin adds that line when the Podfile is generated.
 *
 * When the app moves to dynamic frameworks, or Stripe stops offering this, take the plugin out of app.json.
 */
const { withDangerousMod } = require("expo/config-plugins");
const fs = require("fs");
const path = require("path");

const LINE = "$StripeDisableSPM = true";

module.exports = function withStripeCocoaPods(config) {
  return withDangerousMod(config, [
    "ios",
    async (cfg) => {
      const file = path.join(cfg.modRequest.platformProjectRoot, "Podfile");
      const podfile = fs.readFileSync(file, "utf8");
      if (!podfile.includes(LINE)) {
        fs.writeFileSync(file, `# Stripe's iOS SDK through CocoaPods (the pods are static libraries): plugins/withStripeCocoaPods.js\n${LINE}\n\n${podfile}`);
      }
      return cfg;
    },
  ]);
};
