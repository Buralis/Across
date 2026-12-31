export function resolveAssetSource(source) {
  if (typeof source !== "string" || !source) return "";
  if (/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(source)) return source;
  if (source.startsWith("assets/library/")) return "across-asset://library/" + encodeURIComponent(source.slice("assets/library/".length));
  return "/" + source.replace(/^\/+/, "");
}
