import "./styles/main.css";
import "./styles/layout.css";
import "./styles/components.css";
import "./styles/lifeGame.css";

import { App } from "./app/App.js";
import { Game } from "./engine/Game.js";

async function startApplication() {
  const game = new Game();
  const app = new App({
    root: document.querySelector("#app"),
    game,
  });
  await game.initialize();
  app.initialize();
}

startApplication().catch((error) => {
  console.error("Failed to start the application.", error);
  document.querySelector("#app").innerHTML =
    '<main class="app-shell"><section class="panel"><h1>Unable to start the game</h1><p>Check the browser console for details.</p></section></main>';
});
