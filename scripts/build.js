import { rm, mkdir, cp, writeFile } from "node:fs/promises";
import { buildUserscript } from "./userscript.js";
await rm("dist", { recursive: true, force: true });
await mkdir("dist");
await cp("manifest.json", "dist/manifest.json");
await cp("src", "dist/src", {
  recursive: true,
  filter: (path) => !path.endsWith("/userscript"),
});
await writeFile("dist/twfilter.user.js", await buildUserscript());
console.log("已输出：dist/ Chrome 插件，以及 dist/twfilter.user.js 油猴脚本。");
