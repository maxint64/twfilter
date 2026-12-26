/* Register diagnostics before loading optional compatibility layers. */
let settingsAction,
  startupFailure = "";
function bindSettingsMenu(action) {
  settingsAction = action;
}
function reportStartupFailure(error) {
  startupFailure = String(error?.message || error).slice(0, 500);
  console.error("TWFilter 启动失败：", error);
  const existing = document.getElementById("twfilter-startup-error");
  if (existing) existing.remove();
  const box = document.createElement("div");
  box.id = "twfilter-startup-error";
  box.style.cssText =
    "position:fixed;bottom:16px;right:16px;z-index:2147483647;max-width:420px;background:#fff4ed;color:#7b2d16;border:1px solid #dfbaa7;border-radius:9px;padding:12px;font:13px/1.6 system-ui;white-space:pre-wrap";
  box.textContent = `划词隐藏未能启动：${startupFailure}\n请从油猴菜单检查脚本，或反馈这条错误。`;
  (document.body || document.documentElement).append(box);
}
try {
  GM_registerMenuCommand("划词隐藏：设置 / 导入导出", () => {
    if (settingsAction) settingsAction();
    else
      alert(
        `划词隐藏未启动：${startupFailure || "初始化尚未完成，请刷新页面重试"}`,
      );
  });
} catch (error) {
  reportStartupFailure(error);
}
