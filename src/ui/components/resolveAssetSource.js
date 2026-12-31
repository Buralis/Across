export function resolveAssetSource(source) {
  if (typeof source !== "string" || !source) return "";
  if (/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(source)) return source;
  if (source.startsWith("assets/packs/")) { const [, , packId, ...parts] = source.split("/"); return "across-asset://pack/" + packId + "/" + parts.map(encodeURIComponent).join("/"); }
  return "/" + source.replace(/^\/+/, "");
}
