import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { JSDOM } from "jsdom";
const html = await readFile(
  new URL("../src/settings.html", import.meta.url),
  "utf8",
);
const engine = await readFile(
  new URL("../src/engine.js", import.meta.url),
  "utf8",
);
const script = await readFile(
  new URL("../src/settings.js", import.meta.url),
  "utf8",
);
const wait = () => new Promise((resolve) => setTimeout(resolve, 40));
async function setup(legacy = false) {
  const dom = new JSDOM(html, {
    url: "https://extension.test/settings.html",
    runScripts: "outside-only",
  });
  const { window } = dom;
  window.eval(engine);
  window.Blob = globalThis.Blob;
  let config = structuredClone(window.TWFilter.defaults()),
    changed,
    exported,
    download;
  const messages = [];
  window.URL.createObjectURL = (blob) => {
    exported = blob;
    return "blob:fixture";
  };
  window.URL.revokeObjectURL = () => {};
  window.HTMLAnchorElement.prototype.click = function () {
    download = this.download;
  };
  window.chrome = {
    runtime: {
      sendMessage: async (message) => {
        messages.push(message);
        if (message.type === "settings")
          for (const key of [
            "enabled",
            "showPlaceholders",
            "alsoBlockAndMuteAuthor",
          ])
            if (key in message) config[key] = message[key];
        if (message.type === "settings" && "triggerKeys" in message)
          config.triggerKeys = message.triggerKeys;
        if (message.type === "replaceRules") {
          config.hiddenWords = message.hiddenWords;
          config.hiddenUsers = message.hiddenUsers.map((user) =>
            user.replace(/^@/u, "").toLowerCase(),
          );
        }
        if (message.type === "importMuted") {
          config.hiddenWords = ["导入词"];
          config.hiddenUsers = ["muted"];
          return { config, importStatus: { state: "done", label: "导入完成" } };
        }
        return {
          config,
          ...(legacy
            ? {}
            : { backendVersion: "0.1.1", capabilities: ["selection-hide-v1"] }),
        };
      },
    },
    storage: {
      onChanged: {
        addListener: (fn) => {
          changed = fn;
        },
      },
    },
  };
  window.eval(script);
  await wait();
  return {
    dom,
    window,
    messages,
    change: (...args) => changed(...args),
    exported: () => exported,
    download: () => download,
    config: () => config,
  };
}
test("精简界面默认占位开启，作者联动关闭，无分类和相似度设置", async () => {
  const f = await setup();
  try {
    const d = f.window.document;
    assert.equal(d.querySelector("#showPlaceholders").checked, true);
    assert.equal(d.querySelector("#alsoBlockAndMuteAuthor").checked, false);
    assert.equal(d.querySelector("#threshold"), null);
    assert.equal(d.querySelector("#categories"), null);
    assert.equal(d.querySelector("#rulesEditor").open, false);
    d.querySelector("#showPlaceholders").checked = false;
    d.querySelector("#showPlaceholders").dispatchEvent(
      new f.window.Event("change"),
    );
    await wait();
    assert.equal(f.config().showPlaceholders, false);
    assert.equal(f.messages.at(-1).type, "settings");
  } finally {
    f.dom.window.close();
  }
});
test("导入入口只请求推特静音列表，规则编辑仅保存本地数据", async () => {
  const f = await setup();
  try {
    const d = f.window.document;
    d.querySelector("#importMuted").click();
    await wait();
    assert.equal(f.messages.at(-1).type, "importMuted");
    assert.match(
      d.querySelector("#counts").textContent,
      /1 个隐藏词 · 1 个隐藏用户/,
    );
    d.querySelector("#rulesEditor").open = true;
    await wait();
    d.querySelector("#hiddenWords").value = "手动词";
    d.querySelector("#hiddenWords").dispatchEvent(new f.window.Event("input"));
    d.querySelector("#hiddenUsers").value = "@Someone";
    d.querySelector("#saveRules").click();
    await wait();
    assert.equal(f.messages.at(-1).type, "replaceRules");
    assert.deepEqual(Array.from(f.config().hiddenUsers), ["someone"]);
  } finally {
    f.dom.window.close();
  }
});
test("导出实际生成 JSON 下载，仅包含隐藏词与隐藏用户", async () => {
  const f = await setup();
  try {
    f.window.document.querySelector("#importMuted").click();
    await wait();
    f.window.document.querySelector("#exportRules").click();
    await wait();
    const output = JSON.parse(await f.exported().text());
    assert.deepEqual(output.hiddenWords, ["导入词"]);
    assert.deepEqual(output.hiddenUsers, ["muted"]);
    assert.equal("alsoBlockAndMuteAuthor" in output, false);
    assert.match(f.download(), /^twfilter-hidden-rules-.*\.json$/u);
  } finally {
    f.dom.window.close();
  }
});
test("旧后台版本不能使用新界面，提供重新加载提示", async () => {
  const f = await setup(true);
  try {
    const d = f.window.document;
    assert.equal(d.querySelector("#importMuted").disabled, true);
    assert.equal(d.querySelector("#reloadExtension").hidden, false);
    assert.match(d.querySelector("#importStatus").textContent, /后台尚未更新/);
  } finally {
    f.dom.window.close();
  }
});

test("录制 Ctrl Alt X 三键、全部松开保存，并可恢复直接划词", async () => {
  const f = await setup();
  try {
    const d = f.window.document;
    const key = (type, code, key, flags = {}) =>
      d.dispatchEvent(
        new f.window.KeyboardEvent(type, {
          code,
          key,
          bubbles: true,
          cancelable: true,
          ...flags,
        }),
      );
    assert.equal(d.querySelector("#triggerValue").textContent, "直接划词");
    d.querySelector("#recordTrigger").click();
    key("keydown", "ControlLeft", "Control", { ctrlKey: true });
    key("keydown", "AltLeft", "Alt", { ctrlKey: true, altKey: true });
    key("keydown", "KeyX", "x", { ctrlKey: true, altKey: true });
    assert.equal(
      d.querySelector("#triggerValue").textContent,
      "Ctrl + Alt + X",
    );
    key("keyup", "KeyX", "x", { ctrlKey: true, altKey: true });
    key("keyup", "AltLeft", "Alt", { ctrlKey: true });
    key("keyup", "ControlLeft", "Control");
    await wait();
    assert.deepEqual(Array.from(f.config().triggerKeys), [
      "Control",
      "Alt",
      "KeyX",
    ]);
    d.querySelector("#clearTrigger").click();
    await wait();
    assert.deepEqual(Array.from(f.config().triggerKeys), []);
    assert.equal(d.querySelector("#triggerValue").textContent, "直接划词");
  } finally {
    f.dom.window.close();
  }
});

test("四键组合拒绝保存，Esc 和失焦取消录制，不意外修改原设置", async () => {
  const f = await setup();
  try {
    const d = f.window.document,
      record = d.querySelector("#recordTrigger");
    const key = (code, key, flags = {}) =>
      d.dispatchEvent(
        new f.window.KeyboardEvent("keydown", {
          code,
          key,
          bubbles: true,
          cancelable: true,
          ...flags,
        }),
      );
    record.click();
    key("ControlLeft", "Control", { ctrlKey: true });
    key("AltLeft", "Alt", { ctrlKey: true, altKey: true });
    key("ShiftLeft", "Shift", { ctrlKey: true, altKey: true, shiftKey: true });
    key("KeyX", "X", { ctrlKey: true, altKey: true, shiftKey: true });
    assert.match(d.querySelector("#triggerHint").textContent, /最多支持 3/);
    assert.equal(
      f.messages.some((message) => "triggerKeys" in message),
      false,
    );
    record.click();
    key("Escape", "Escape");
    assert.match(d.querySelector("#triggerHint").textContent, /已取消/);
    record.click();
    f.window.dispatchEvent(new f.window.Event("blur"));
    assert.match(d.querySelector("#triggerHint").textContent, /已取消/);
  } finally {
    f.dom.window.close();
  }
});
