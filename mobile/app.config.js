const fs = require("node:fs");
const path = require("node:path");

const GOOGLE_SERVICES_RELATIVE_PATH = "./google-services.json";

module.exports = ({ config }) => {
  const googleServicesAbsolutePath = path.resolve(
    __dirname,
    GOOGLE_SERVICES_RELATIVE_PATH,
  );
  const hasGoogleServicesFile = fs.existsSync(googleServicesAbsolutePath);

  return {
    ...config,
    name: config.name ?? "Smart Kirana",
    slug: config.slug ?? "smart-kirana",
    android: {
      ...config.android,
      package: "com.smartkirana.app",
      ...(hasGoogleServicesFile
        ? { googleServicesFile: GOOGLE_SERVICES_RELATIVE_PATH }
        : {}),
    },
  };
};
