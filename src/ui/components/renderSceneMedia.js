
import { escapeHtml } from "./escapeHtml.js";
import { resolveAssetSource } from "./resolveAssetSource.js";

export function renderSceneMedia(media) {
  if (!media?.src || !["image", "video"].includes(media.type)) {
    return "";
  }

  if (media.type === "video") {
    return `
      <div class="scene-media scene-media--hero">
        <video
          src="${escapeHtml(resolveAssetSource(media.src))}"
          ${media.controls === false ? "" : "controls"}
          ${media.autoplay ? "autoplay" : ""}
          playsinline
          preload="metadata"
        ></video>
      </div>
    `;
  }

  return `
    <figure class="scene-media scene-media--hero">
      <img
        src="${escapeHtml(resolveAssetSource(media.src))}"
        alt="${escapeHtml(media.alt ?? "")}"
        loading="eager"
      />
    </figure>
  `;
}
