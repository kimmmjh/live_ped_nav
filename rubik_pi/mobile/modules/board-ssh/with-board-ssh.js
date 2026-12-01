const { withDangerousMod } = require('expo/config-plugins');
const buildNative = require('./build-native');

module.exports = function withBoardSsh(config) {
  for (const platform of ['android', 'ios']) {
    config = withDangerousMod(config, [platform, async (nativeConfig) => {
      await buildNative(platform);
      return nativeConfig;
    }]);
  }
  return config;
};
