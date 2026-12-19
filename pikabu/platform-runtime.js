(() => {
  "use strict";

  function script(src) {
    return new Promise((resolve, reject) => {
      const element = document.createElement("script");
      element.src = src;
      element.async = true;
      element.onload = resolve;
      element.onerror = () => reject(new Error("Script failed: " + src));
      document.head.append(element);
    });
  }

  function deadline(promise, milliseconds) {
    let timer;
    return Promise.race([
      promise,
      new Promise((_, reject) => { timer = setTimeout(() => reject(new Error("SDK timeout")), milliseconds); })
    ]).finally(() => clearTimeout(timer));
  }

  async function prepareAssetCache() {
    let workers;
    let onControllerChange;
    try {
      workers = navigator.serviceWorker;
      if (!workers) return;
      const workerUrl = new URL("asset-cache.js", document.baseURI).href;
      const controlsGame = () => workers.controller?.scriptURL === workerUrl;
      if (controlsGame()) return;

      const controlled = new Promise(resolve => {
        onControllerChange = () => { if (controlsGame()) resolve(); };
        workers.addEventListener("controllerchange", onControllerChange);
      });
      await deadline(workers.register(workerUrl, { updateViaCache: "none" })
        .then(() => controlsGame() ? undefined : controlled), 1500);
    } catch {
      // Some embedded browsers disable service workers. The Unity loader can still fetch its files.
    } finally {
      if (onControllerChange) workers.removeEventListener("controllerchange", onControllerChange);
    }
  }

  const canvas = document.querySelector("#unity-canvas");
  const loading = document.querySelector("#loading");
  const progress = document.querySelector("#progress");
  const error = document.querySelector("#error");
  document.querySelector("#restart").addEventListener("click", () => window.location.reload());
  canvas.addEventListener("contextmenu", event => event.preventDefault());

  const pauseReasons = new Set();
  let instance;
  let provider = {};
  let earlyAd = Promise.resolve();
  let ready = false;
  let readyRequested = false;
  let starting = false;
  let firstBreakUsed = false;
  let adActive = false;
  let rewardAvailable = false;
  let availabilityPending = false;
  let checkAfter = 0;
  let errorSource;

  if (window.coinTimeProvider.title) {
    document.title = window.coinTimeProvider.title;
    loading.querySelector("strong").textContent = document.title;
    canvas.setAttribute("aria-label", document.title);
  }

  function send(method, value) {
    instance?.SendMessage("BrowserGamePlatform", method, value);
  }

  function syncState() {
    const paused = pauseReasons.size > 0;
    canvas.inert = paused;
    send("OnPlatformPause", paused ? 1 : 0);
    if (ready) provider.playing?.(!paused);
  }

  function pause(reason, active) {
    if (active) pauseReasons.add(reason);
    else pauseReasons.delete(reason);
    syncState();
  }

  function showError(text, source = "game") {
    errorSource = source;
    document.querySelector("#error-text").textContent = text;
    error.hidden = false;
    loading.hidden = true;
    pause("error", true);
  }

  document.addEventListener("visibilitychange", () => pause("hidden", document.hidden));
  window.addEventListener("pagehide", () => provider.save?.());
  document.addEventListener("visibilitychange", () => { if (document.hidden) provider.save?.(); });

  async function advertisement(show) {
    if (adActive) return false;
    adActive = true;
    pause("advertisement", true);
    const watchdog = setTimeout(() => {
      if (!errorSource) showError("Реклама не отвечает. Перезагрузите игру.", "advertisement");
    }, 120000);
    try {
      return (await show()) === true;
    } catch (reason) {
      console.warn("Ad unavailable", reason);
      return false;
    } finally {
      clearTimeout(watchdog);
      if (errorSource === "advertisement") {
        errorSource = undefined;
        error.hidden = true;
        loading.hidden = ready;
        pause("error", false);
      }
      adActive = false;
      pause("advertisement", false);
    }
  }

  function canRequestReward() {
    if (adActive || !provider.rewarded) return false;
    if (!provider.rewardedAvailable) return true;
    if (!availabilityPending && Date.now() >= checkAfter) {
      availabilityPending = true;
      checkAfter = Date.now() + 10000;
      Promise.resolve().then(provider.rewardedAvailable)
        .then(value => { rewardAvailable = value === true; })
        .catch(() => { rewardAvailable = false; })
        .finally(() => {
          availabilityPending = false;
          send("OnRewardedAvailability", rewardAvailable ? 1 : 0);
        });
    }
    return rewardAvailable;
  }

  async function announceReady() {
    if (ready || !readyRequested || !instance) return;
    await earlyAd;
    if (ready) return;
    ready = true;
    try {
      provider.ready?.();
    } catch (reason) {
      console.warn("Could not notify the platform that the game is ready", reason);
    } finally {
      loading.hidden = true;
      syncState();
    }
  }

  window.coinTimePlatform = {
    syncState,
    language: () => provider.language || "",
    cloud: () => provider.cloud,
    save: () => provider.save?.(),
    rewardedSupported: canRequestReward,
    gameReady() {
      readyRequested = true;
      void announceReady();
    },
    firstLevelBreak() {
      if (firstBreakUsed || !provider.firstLevelBreak) return;
      firstBreakUsed = true;
      void advertisement(provider.firstLevelBreak);
    },
    async showRewarded(id) {
      const earned = provider.rewarded && await advertisement(provider.rewarded);
      if (provider.rewardedAvailable) {
        rewardAvailable = false;
        checkAfter = Date.now() + 2500;
        send("OnRewardedAvailability", 0);
      }
      send("OnRewardedFinished", earned ? id : -id);
    }
  };

  window.startCoinTime = async function (unity) {
    if (starting) return;
    starting = true;
    const assetCache = prepareAssetCache();
    try {
      try {
        provider = await deadline(window.coinTimeProvider({
          script, deadline, platformPause: active => pause("platform", active), showError
        }), 12000);
      } catch (reason) {
        console.warn("Platform SDK unavailable", reason);
        if (window.coinTimeProvider.required) {
          showError("Не удалось загрузить сохранение. Перезагрузите игру и попробуйте снова.");
          return;
        }
      }
      document.documentElement.lang = provider.language || navigator.language;
      if (provider.beforeGame) earlyAd = advertisement(provider.beforeGame);

      pause("hidden", document.hidden);
      await assetCache;
      await script(unity.loader);
      instance = await createUnityInstance(canvas, unity, value => { progress.value = value; });
      syncState();
      await announceReady();
    } catch (reason) {
      console.error("Could not start Coin Time", reason);
      showError("Не удалось запустить игру. Перезагрузите страницу.");
    }
  };
})();
