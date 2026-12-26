import test from "node:test";
import assert from "node:assert/strict";
import { renderSceneMedia } from "./renderSceneMedia.js";

test("renders embedded scene images without prefixing a local path", () => {
  const source = "data:image/png;base64,iVBORw0KGgo=";
  const markup = renderSceneMedia({ type: "image", src: source, alt: "Test" });

  assert.match(markup, new RegExp('src="' + source.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + '"'));
  assert.doesNotMatch(markup, /src="\/data:image/);
});

test("keeps local scene media paths rooted at the public directory", () => {
  const markup = renderSceneMedia({ type: "image", src: "assets/scenes/example.webp", alt: "Test" });
  assert.match(markup, /src="\/assets\/scenes\/example\.webp"/);
});
