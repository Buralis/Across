import "./styles/main.css";
import "./styles/layout.css";
import "./styles/components.css";
import "./styles/lifeGame.css";
import { ElectronSettingsAdapter } from "./systems/ElectronSettingsAdapter.js";

import { App } from "./app/App.js";
import { Game } from "./engine/Game.js";

async function startApplication() {
  const game = new Game();
  const settingsStorage = new ElectronSettingsAdapter();
  const settings = await settingsStorage.load();

  const defaultSettings = {
    audio: {
      masterVolume: 1,
      muted: false,
    },
    display: {
      fullscreen: false,
    },
  };

  const mergedSettings = {
    ...defaultSettings,
    ...settings,
    audio: {
      ...defaultSettings.audio,
      ...settings.audio,
    },
    display: {
      ...defaultSettings.display,
      ...settings.display,
    },
  };

  if (JSON.stringify(settings) !== JSON.stringify(mergedSettings)) {
    await settingsStorage.save(mergedSettings);
  }

  const app = new App({
    root: document.querySelector("#app"),
    game,
    settings: mergedSettings,
    settingsStorage,
  });

  await game.initialize();
  app.initialize();
}

startApplication().catch((error) => {
  console.error("Failed to start the application.", error);
  document.querySelector("#app").innerHTML =
    '<main class="app-shell"><section class="panel"><h1>Unable to start the game</h1><p>Check the browser console for details.</p></section></main>';
});

startApplication().catch((error) => {
  console.error("Failed to start the application.", error);
  document.querySelector("#app").innerHTML =
    '<main class="app-shell"><section class="panel"><h1>Unable to start the game</h1><p>Check the browser console for details.</p></section></main>';
});
