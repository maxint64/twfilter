const $ = (id) => document.getElementById(id);
let config,
  importStatus,
  ready = false,
  dirty = false;
let recording = false,
  recordedKeys = [],
  recordPressed = new Set();
function updateStatus() {
  const running = importStatus?.state === "running";
  $("importMuted").disabled = !ready || running;
  $("importMuted").textContent = running ? "正在导入…" : "导入推特静音列表";
  $("exportRules").disabled = !ready;
  $("saveRules").disabled = !ready;
  $("hiddenWords").disabled = !ready;
  $("hiddenUsers").disabled = !ready;
  $("recordTrigger").disabled = !ready;
  $("clearTrigger").disabled = !ready;
  for (const key of ["enabled", "showPlaceholders", "alsoBlockAndMuteAuthor"])
    $(key).disabled = !ready;
  $("reloadExtension").hidden = ready;
  $("importStatus").textContent = !ready
    ? "插件后台尚未更新，请重新加载插件后打开此窗口。"
    : importStatus?.label || "导入推特静音词和静音用户，不读取屏蔽名单。";
}
function render() {
  for (const key of ["enabled", "showPlaceholders", "alsoBlockAndMuteAuthor"])
    $(key).checked = config[key];
  $("counts").textContent =
    `${config.hiddenWords.length} 个隐藏词 · ${config.hiddenUsers.length} 个隐藏用户`;
  if (!recording)
    $("triggerValue").textContent = TWFilter.triggerLabel(
      config.triggerKeys || [],
    );
  if (!dirty && $("rulesEditor").open) fillEditor();
  updateStatus();
}
function fillEditor() {
  $("hiddenWords").value = config.hiddenWords.join("\n");
  $("hiddenUsers").value = config.hiddenUsers
    .map((user) => `@${user}`)
    .join("\n");
}
async function send(message) {
  const result = await chrome.runtime.sendMessage(message);
  if (result.error) throw Error(result.error);
  if (message.type === "get")
    ready =
      result.backendVersion === "0.1.1" &&
      result.capabilities?.includes("selection-hide-v1") === true;
  if (
    ready &&
    result.config &&
    (result.config.revision || 0) >= (config?.revision || 0)
  )
    config = result.config;
  if ("importStatus" in result) importStatus = result.importStatus;
  return result;
}
for (const key of ["enabled", "showPlaceholders", "alsoBlockAndMuteAuthor"])
  $(key).addEventListener("change", async () => {
    try {
      await send({ type: "settings", [key]: $(key).checked });
      render();
      $("status").textContent = "已保存";
    } catch (error) {
      render();
      $("status").textContent = `保存失败：${error.message}`;
    }
  });
$("rulesEditor").addEventListener("toggle", () => {
  if ($("rulesEditor").open && config && !dirty) fillEditor();
});
for (const key of ["hiddenWords", "hiddenUsers"])
  $(key).addEventListener("input", () => {
    dirty = true;
  });
$("saveRules").addEventListener("click", async () => {
  const lines = (id) =>
    $(id)
      .value.split("\n")
      .map((value) => value.trim())
      .filter(Boolean);
  try {
    await send({
      type: "replaceRules",
      hiddenWords: lines("hiddenWords"),
      hiddenUsers: lines("hiddenUsers"),
    });
    dirty = false;
    render();
    $("status").textContent = "隐藏规则已保存，仅修改插件本地规则";
  } catch (error) {
    $("status").textContent = `保存失败：${error.message}`;
  }
});
$("importMuted").addEventListener("click", async () => {
  importStatus = { state: "running", label: "连接当前推特账号" };
  updateStatus();
  try {
    await send({ type: "importMuted" });
    render();
  } catch (error) {
    importStatus = {
      state: "error",
      label: `导入失败：${error.message}；已有规则未更改`,
    };
    updateStatus();
  }
});
$("exportRules").addEventListener("click", async () => {
  try {
    await send({ type: "get" });
    if (!ready) {
      updateStatus();
      return;
    }
    const data = TWFilter.exportRules(config),
      blob = new Blob([JSON.stringify(data, null, 2)], {
        type: "application/json;charset=utf-8",
      });
    const url = URL.createObjectURL(blob),
      link = document.createElement("a");
    link.href = url;
    link.download = `twfilter-hidden-rules-${data.exportedAt.slice(0, 10)}.json`;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
    $("status").textContent = "已导出隐藏词和隐藏用户";
  } catch (error) {
    $("status").textContent = `导出失败：${error.message}`;
  }
});
$("reloadExtension").addEventListener("click", () => {
  try {
    chrome.runtime.reload();
  } catch {
    $("status").textContent = "请在 chrome://extensions 刷新本插件";
  }
});
chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== "local") return;
  if (changes.importStatus) {
    importStatus = changes.importStatus.newValue;
    updateStatus();
  }
  if (
    ready &&
    changes.config?.newValue?.version === 3 &&
    (changes.config.newValue.revision || 0) >= (config?.revision || 0)
  ) {
    config = changes.config.newValue;
    render();
  }
});
async function start() {
  try {
    await send({ type: "get" });
    if (ready) render();
    else updateStatus();
  } catch (error) {
    $("status").textContent =
      `无法连接插件，请重新加载后重试：${error.message}`;
  }
}
void start();

function stopRecording() {
  recording = false;
  recordPressed.clear();
  recordedKeys = [];
  $("recordTrigger").textContent = "设置按键";
  if (config)
    $("triggerValue").textContent = TWFilter.triggerLabel(
      config.triggerKeys || [],
    );
}
$("recordTrigger").addEventListener("click", () => {
  if (recording) {
    stopRecording();
    $("triggerHint").textContent = "已取消录制，原设置保持不变。";
    return;
  }
  recording = true;
  recordedKeys = [];
  recordPressed.clear();
  $("recordTrigger").textContent = "正在录制…";
  $("triggerValue").textContent = "请按下组合键";
  $("triggerHint").textContent =
    "同时按下最多 3 个键，全部松开后保存；Esc 取消。";
  $("recordTrigger").focus();
});
$("clearTrigger").addEventListener("click", async () => {
  stopRecording();
  try {
    await send({ type: "settings", triggerKeys: [] });
    render();
    $("triggerHint").textContent = "已恢复直接划词。";
  } catch (error) {
    $("status").textContent = `保存失败：${error.message}`;
  }
});
for (const type of ["keydown", "keyup"])
  document.addEventListener(
    type,
    async (event) => {
      if (!recording) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      if (event.key === "Escape") {
        stopRecording();
        $("triggerHint").textContent = "已取消录制，原设置保持不变。";
        return;
      }
      TWFilter.updatePressedKeys(recordPressed, event, type === "keydown");
      if (recordPressed.size > 3) {
        stopRecording();
        $("triggerHint").textContent =
          "最多支持 3 个同时按住的键，请重新录制。";
        return;
      }
      if (
        type === "keydown" &&
        TWFilter.keyCode(event) &&
        recordPressed.size >= recordedKeys.length
      ) {
        recordedKeys = TWFilter.sortTriggerKeys([...recordPressed]);
        $("triggerValue").textContent = TWFilter.triggerLabel(recordedKeys);
      }
      if (type === "keyup" && !recordPressed.size && recordedKeys.length) {
        const keys = [...recordedKeys];
        stopRecording();
        try {
          await send({ type: "settings", triggerKeys: keys });
          render();
          $("triggerHint").textContent =
            "已保存：按住组合键划词，按钮弹出后可以松键。";
        } catch (error) {
          $("status").textContent = `保存失败：${error.message}`;
        }
      }
    },
    { capture: true },
  );
window.addEventListener("blur", () => {
  if (recording) {
    stopRecording();
    $("triggerHint").textContent = "录制已取消，请重新设置。";
  }
});
