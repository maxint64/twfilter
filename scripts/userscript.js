import { readFile } from "node:fs/promises";
export async function buildUserscript() {
  const read = (name) =>
    readFile(new URL(`../src/${name}`, import.meta.url), "utf8");
  const [
    bootstrap,
    engine,
    native,
    sync,
    platform,
    background,
    content,
    contentCSS,
    settingsHTML,
    settingsCSS,
    settings,
    ui,
    packageText,
  ] = await Promise.all(
    [
      "userscript/bootstrap.js",
      "engine.js",
      "native-reader.js",
      "account-sync.js",
      "userscript/platform.js",
      "background.js",
      "content.js",
      "content.css",
      "settings.html",
      "settings.css",
      "settings.js",
      "userscript/ui.js",
    ]
      .map(read)
      .concat(readFile(new URL("../package.json", import.meta.url), "utf8")),
  );
  const version = JSON.parse(packageText).version;
  const body = /<body[^>]*>([\s\S]*?)<\/body>/iu
    .exec(settingsHTML)[1]
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/giu, "");
  const header = `// ==UserScript==
// @name         划词隐藏 · TWFilter
// @namespace    twfilter.local
// @version      ${version}
// @description  划词添加本地隐藏词，可选推特屏蔽及静音作者，支持静音列表导入和规则导出。
// @match        https://x.com/*
// @match        https://twitter.com/*
// @match        https://www.twitter.com/*
// @run-at       document-idle
// @noframes
// @grant        unsafeWindow
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_deleteValue
// @grant        GM.getValue
// @grant        GM.setValue
// @grant        GM.deleteValue
// @grant        GM_addValueChangeListener
// @grant        GM_registerMenuCommand
// ==/UserScript==`;
  return `${header}\n\n(function () {\n'use strict';\n${bootstrap}\ntry {\n${engine}\nconst TWFilter = globalThis.TWFilter;\n${native}\nconst TWNative = globalThis.TWNative;\n${sync}\nconst TWMuteImport = globalThis.TWMuteImport;\n${platform}\n${background.replace(/^importScripts\([^;]+;\s*/u, "")}\nvoid startup.catch(reportStartupFailure);\nconst contentStyle = document.createElement('style');\ncontentStyle.textContent = ${JSON.stringify(contentCSS)};\ndocument.documentElement.append(contentStyle);\n${content}\nconst SETTINGS_HTML = ${JSON.stringify(body)};\nconst SETTINGS_CSS = ${JSON.stringify(settingsCSS)};\nfunction mountUserscriptSettings(document, window) {\n${settings}\n}\n${ui}\n} catch (error) { reportStartupFailure(error); }\n})();\n`;
}
