/* UI resources and mountUserscriptSettings are supplied by the local build. */
let settingsHost,
  settingsRoot,
  panel,
  settingsOpen = false;
const settingKeys = [],
  settingBlur = [];
function closeSettings() {
  settingsOpen = false;
  settingsHost.style.display = "none";
  for (const listener of settingBlur) listener(new Event("blur"));
}
function showSettings() {
  if (!settingsHost) {
    settingsHost = document.createElement("div");
    settingsHost.id = "twfilter-userscript-settings";
    settingsHost.style.cssText = "position:fixed;inset:0;z-index:2147483647";
    settingsRoot = settingsHost.attachShadow({ mode: "closed" });
    const style = document.createElement("style");
    style.textContent =
      SETTINGS_CSS.replace(/:root/gu, ":host").replace(
        /\bbody\s*\{/gu,
        ".panel {",
      ) +
      "\n:host{color-scheme:light}.backdrop{position:fixed;inset:0;background:#0006;display:flex;align-items:center;justify-content:center;padding:18px}.dialog{max-height:calc(100vh - 36px);max-width:100%;display:flex;flex-direction:column;background:#f5f7f5;border-radius:12px;box-shadow:0 10px 50px #0004}.panel{overflow:auto;max-height:calc(100vh - 95px);margin:0}.dialog-head{display:flex;justify-content:flex-end;gap:8px;padding:8px 12px;border-bottom:1px solid #dfe7e0}.dialog-head button{padding:5px 9px}";
    const backdrop = document.createElement("div");
    backdrop.className = "backdrop";
    const dialog = document.createElement("div");
    dialog.className = "dialog";
    dialog.setAttribute("role", "dialog");
    dialog.setAttribute("aria-modal", "true");
    dialog.setAttribute("aria-label", "划词隐藏设置");
    const head = document.createElement("div");
    head.className = "dialog-head";
    const migrate = document.createElement("button");
    migrate.type = "button";
    migrate.className = "secondary";
    migrate.textContent = "导入本地规则文件";
    migrate.addEventListener("click", chooseRulesFile);
    const close = document.createElement("button");
    close.type = "button";
    close.textContent = "关闭";
    close.addEventListener("click", closeSettings);
    head.append(migrate, close);
    panel = document.createElement("div");
    panel.className = "panel";
    panel.innerHTML = SETTINGS_HTML;
    dialog.append(head, panel);
    backdrop.append(dialog);
    settingsRoot.append(style, backdrop);
    document.documentElement.append(settingsHost);
    backdrop.addEventListener("click", (event) => {
      if (event.target === backdrop) closeSettings();
    });
    const uiDocument = {
      body: panel,
      getElementById(id) {
        return settingsRoot.getElementById(id);
      },
      addEventListener(type, listener, options) {
        if (type === "keydown" || type === "keyup")
          settingKeys.push({ type, listener });
        else settingsRoot.addEventListener(type, listener, options);
      },
    };
    const uiWindow = {
      addEventListener(type, listener, options) {
        if (type === "blur") settingBlur.push(listener);
        window.addEventListener(type, listener, options);
      },
    };
    mountUserscriptSettings(uiDocument, uiWindow);
  }
  settingsOpen = true;
  settingsHost.style.display = "block";
  settingsRoot.querySelector(".dialog-head button:last-child").focus();
}
for (const type of ["keydown", "keypress", "keyup"])
  window.addEventListener(
    type,
    (event) => {
      if (!settingsOpen || !event.composedPath().includes(settingsHost)) return;
      for (const entry of settingKeys)
        if (entry.type === type) void entry.listener(event);
      // Preserve native editing and input-method defaults while isolating X shortcuts.
      event.stopImmediatePropagation();
    },
    { capture: true },
  );
async function mergeRulesFile(text) {
  const data = JSON.parse(text);
  if (
    data.format !== "twfilter-hidden-rules" ||
    data.version !== 1 ||
    !Array.isArray(data.hiddenWords) ||
    !Array.isArray(data.hiddenUsers)
  )
    throw Error("不是有效的 TWFilter 隐藏规则文件");
  const result = await chrome.runtime.sendMessage({
    type: "mergeRules",
    words: data.hiddenWords,
    users: data.hiddenUsers,
  });
  if (result.error) throw Error(result.error);
  return result.config;
}
function chooseRulesFile() {
  const input = document.createElement("input");
  input.type = "file";
  input.accept = ".json,application/json";
  input.hidden = true;
  panel.append(input);
  input.addEventListener(
    "change",
    async () => {
      const file = input.files?.[0];
      if (!file) {
        input.remove();
        return;
      }
      const status = settingsRoot.getElementById("status");
      try {
        if (file.size > 10 * 1024 * 1024) throw Error("规则文件不能超过 10 MB");
        await mergeRulesFile(await file.text());
        status.textContent = "本地隐藏规则已合并导入";
      } catch (error) {
        status.textContent = `导入失败：${error.message}`;
      } finally {
        input.remove();
      }
    },
    { once: true },
  );
  input.click();
}
bindSettingsMenu(showSettings);
