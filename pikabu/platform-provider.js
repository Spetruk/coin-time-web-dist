window.coinTimeProvider = async ({ script, deadline, showError }) => {
  await script("https://games.pikabu.ru/sdk/sdk.js");
  const sdk = await window.PkbSDK.init();
  if (!sdk.storage) throw new Error("Pikabu cloud storage unavailable");
  const preloader = sdk.ads?.preloader;
  const rewarded = sdk.ads?.rewarded;
  const namespace = "coinTime.";
  const flushInterval = 5000;
  let lastFlush = 0;
  let flushTimer;
  let flushing = false;
  let hasConflict = false;
  let dirty = false;

  sdk.on("storageSaveError", reason => {
    if (reason === "REVISION_CONFLICT") {
      hasConflict = true;
      clearTimeout(flushTimer);
      showError("Прогресс изменился в другой вкладке. Перезагрузите игру, чтобы продолжить с актуального сохранения.");
    }
  });

  function save() {
    return Promise.resolve().then(scheduleSave);
  }

  function scheduleSave() {
    if (!dirty || flushing || hasConflict || flushTimer !== undefined) return;
    const remaining = flushInterval - (Date.now() - lastFlush);
    if (remaining <= 0) return flush();
    flushTimer = setTimeout(() => {
      flushTimer = undefined;
      void flush();
    }, remaining);
  }

  async function flush() {
    lastFlush = Date.now();
    dirty = false;
    flushing = true;
    try {
      const result = await sdk.storage.flush();
      if (!result.success && result.reason === "NETWORK_ERROR") dirty = true;
    } catch {
      dirty = true;
    } finally {
      flushing = false;
      void save();
    }
  }

  async function available(ad) {
    return ad?.isSupported === true && await deadline(ad.canShow(), 2500);
  }

  async function show(ad) {
    if (!await available(ad)) return null;
    return ad.show();
  }

  return {
    language: "ru",
    cloud: {
      get: key => sdk.storage.get(namespace + key),
      set(key, value) {
        const name = namespace + key;
        if (sdk.storage.get(name) === value) return;
        dirty = true;
        sdk.storage.set(name, value);
      }
    },
    save,
    beforeGame: preloader?.isSupported ? async () => (await show(preloader))?.rendered === true : undefined,
    ready: () => sdk.gameStarted(),
    rewardedAvailable: () => available(rewarded),
    rewarded: rewarded?.isSupported ? async () => (await show(rewarded))?.reward === true : undefined
  };
};
window.coinTimeProvider.required = true;
window.coinTimeProvider.title = "Время монет";
