window.coinTimeProvider = async ({ script, deadline, platformPause }) => {
  await script("https://unpkg.com/@vkontakte/vk-bridge@2.15.11/dist/browser.min.js");
  const bridge = window.vkBridge;
  bridge.subscribe(({ detail }) => {
    if (detail.type === "VKWebAppViewHide") platformPause(true);
    if (detail.type === "VKWebAppViewRestore") platformPause(false);
  });
  await bridge.send("VKWebAppInit");

  function optionsFor(format) {
    return { ad_format: format, use_waterfall: false };
  }

  async function isAvailable(options) {
    const result = await deadline(bridge.send("VKWebAppCheckNativeAds", options), 2500);
    return result?.result === true;
  }

  async function show(format) {
    const options = optionsFor(format);
    if (!await isAvailable(options)) return false;
    return (await bridge.send("VKWebAppShowNativeAds", options))?.result === true;
  }

  return {
    firstLevelBreak: () => show("interstitial"),
    rewardedAvailable: () => isAvailable(optionsFor("reward")),
    rewarded: () => show("reward")
  };
};
