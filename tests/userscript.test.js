import { test } from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import { Script } from "node:vm";
import { buildUserscript } from "../scripts/userscript.js";
const bundle = await buildUserscript();
const wait = (ms = 90) => new Promise((resolve) => setTimeout(resolve, ms));
const tweet =
  '<article data-testid="tweet"><div data-testid="User-Name"><a href="/Author">Author</a></div><a href="/Author/status/123"><time>today</time></a><div data-testid="tweetText">这是空投内容</div></article>';
function locks() {
  const tails = new Map(),
    held = new Set();
  return {
    async request(name, action) {
      const previous = tails.get(name) || Promise.resolve();
      const job = (async () => {
        await previous;
        held.add(name);
        try {
          return await action();
        } finally {
          held.delete(name);
        }
      })();
      tails.set(
        name,
        (async () => {
          try {
            await job;
          } catch {
            /* Caller handles errors. */
          }
        })(),
      );
      return await job;
    },
    async query() {
      return { held: [...held].map((name) => ({ name })) };
    },
  };
}
function sharedStorage() {
  return { values: new Map(), watchers: new Map(), locks: locks() };
}
async function setup(shared = sharedStorage(), options = {}) {
  const dom = new JSDOM(`<body><div id="react-root">${tweet}</div></body>`, {
    url: "https://x.com/home",
    runScripts: "outside-only",
    pretendToBeVisual: true,
  });
  const { window } = dom,
    roots = [],
    menus = [],
    gets = [],
    posts = [];
  const sentinel = { originalBrowserChrome: true };
  window.chrome = sentinel;
  window.unsafeWindow = window;
  window.structuredClone = structuredClone;
  window.Blob = globalThis.Blob;
  window.Range.prototype.getBoundingClientRect = () => ({
    left: 20,
    top: 30,
    bottom: 50,
  });
  Object.defineProperty(window.navigator, "locks", { value: shared.locks });
  const attach = window.Element.prototype.attachShadow;
  window.Element.prototype.attachShadow = function (options) {
    const root = attach.call(this, options);
    roots.push(root);
    return root;
  };
  window.GM = {
    getValue: async (key) => structuredClone(shared.values.get(key)),
  };
  window.GM.setValue = async (key, value) => {
    const old = shared.values.get(key);
    shared.values.set(key, structuredClone(value));
    for (const watcher of shared.watchers.get(key) || [])
      watcher.callback(
        key,
        structuredClone(old),
        structuredClone(value),
        watcher.window !== window,
      );
  };
  window.GM.deleteValue = async (key) => {
    shared.values.delete(key);
  };
  window.GM_addValueChangeListener = (key, callback) => {
    const list = shared.watchers.get(key) || [];
    list.push({ window, callback });
    shared.watchers.set(key, list);
  };
  window.GM_registerMenuCommand = (name, callback) => {
    menus.push({ name, callback });
  };
  const store = {
    getState: () => ({ session: { user_id: "account" } }),
    dispatch: (thunk) =>
      thunk(null, null, {
        api: {
          apiClient: {
            get: async (path) => {
              gets.push(path);
              return path.includes("keywords")
                ? { muted_keywords: [{ keyword: "导入词" }] }
                : {
                    users: [{ screen_name: "MutedUser" }],
                    next_cursor_str: "0",
                  };
            },
            post: async (path) => {
              posts.push(path);
            },
          },
        },
      }),
  };
  window.document.querySelector("#react-root").__reactContainer$fixture = {
    stateNode: { current: { child: { memoizedProps: { value: { store } } } } },
  };
  let exported;
  window.URL.createObjectURL = (blob) => {
    exported = blob;
    return "blob:fixture";
  };
  window.URL.revokeObjectURL = () => {};
  window.HTMLAnchorElement.prototype.click = function () {};
  const errors = [],
    alerts = [];
  window.console.error = (...args) => {
    errors.push(args.map(String).join(" "));
  };
  window.alert = (value) => {
    alerts.push(value);
  };
  if (options.isolatedGlobals)
    Object.defineProperty(window, "globalThis", {
      value: { document: window.document },
      configurable: true,
    });
  if (options.noStructuredClone)
    window.structuredClone = () => {
      throw Error("sandbox proxy cannot be cloned");
    };
  if (options.legacyStorage) {
    const api = window.GM;
    window.GM_getValue = (key) => structuredClone(shared.values.get(key));
    window.GM_setValue = api.setValue;
    window.GM_deleteValue = api.deleteValue;
    window.GM = undefined;
  }
  if (options.bootstrapFailure)
    window.GM_addValueChangeListener = () => {
      throw Error("模拟油猴接口初始化失败");
    };
  window.eval(bundle);
  await wait();
  async function openSettings() {
    menus[0].callback();
    await wait();
    return roots.find(
      (root) => root.host.id === "twfilter-userscript-settings",
    );
  }
  async function selectWord() {
    const text = window.document.querySelector(
      '[data-testid="tweetText"]',
    ).firstChild;
    const range = window.document.createRange();
    range.setStart(text, 2);
    range.setEnd(text, 4);
    window.getSelection().removeAllRanges();
    window.getSelection().addRange(range);
    window.document.dispatchEvent(new window.Event("selectionchange"));
    await wait();
    return roots.find((root) => root.host.className === "twfilter-controls");
  }
  return {
    dom,
    window,
    roots,
    menus,
    gets,
    posts,
    sentinel,
    shared,
    errors,
    alerts,
    openSettings,
    selectWord,
    exported: () => exported,
  };
}
test("单文件油猴包具有完整元数据，可独立解析且不加载远程依赖", () => {
  assert.doesNotThrow(() => new Script(bundle));
  assert.match(bundle, /@grant\s+GM\.getValue/u);
  assert.match(bundle, /@grant\s+unsafeWindow/u);
  assert.match(bundle, /@noframes/u);
  assert.doesNotMatch(bundle, /^\s*importScripts\(/mu);
  assert.doesNotMatch(bundle, /^\/\/ @require/mu);
});
test("油猴划词持久化到 GM 存储，默认不操作作者，不修改真实 window.chrome", async () => {
  const f = await setup();
  try {
    const overlay = await f.selectWord();
    overlay.querySelector(".toolbar button").click();
    await wait();
    assert.deepEqual(f.shared.values.get("config").hiddenWords, ["空投"]);
    assert.equal(
      f.window.document.querySelectorAll("[data-twfilter-hidden]").length,
      1,
    );
    assert.equal(f.posts.length, 0);
    assert.equal(f.window.chrome, f.sentinel);
    const root = await f.openSettings();
    assert.equal(root.getElementById("showPlaceholders").checked, true);
    assert.equal(root.getElementById("alsoBlockAndMuteAuthor").checked, false);
  } finally {
    f.dom.window.close();
  }
});
test("油猴设置可导入原生静音列表并导出 JSON，不调用屏蔽名单接口", async () => {
  const f = await setup();
  try {
    const root = await f.openSettings();
    root.getElementById("importMuted").click();
    await wait(180);
    assert.deepEqual(f.shared.values.get("config").hiddenWords, ["导入词"]);
    assert.deepEqual(f.shared.values.get("config").hiddenUsers, ["muteduser"]);
    assert.deepEqual(f.gets, ["mutes/keywords/list", "mutes/users/list"]);
    assert.equal(f.posts.length, 0);
    root.getElementById("exportRules").click();
    await wait();
    const output = JSON.parse(await f.exported().text());
    assert.deepEqual(output.hiddenWords, ["导入词"]);
    assert.deepEqual(output.hiddenUsers, ["muteduser"]);
  } finally {
    f.dom.window.close();
  }
});
test("油猴设置三键录制隔离 X 的键盘事件，普通输入不被取消", async () => {
  const f = await setup();
  try {
    const root = await f.openSettings(),
      button = root.getElementById("recordTrigger");
    let pageKeys = 0;
    f.window.document.addEventListener(
      "keydown",
      () => {
        pageKeys++;
      },
      true,
    );
    const key = (type, code, key, flags = {}) =>
      button.dispatchEvent(
        new f.window.KeyboardEvent(type, {
          code,
          key,
          composed: true,
          bubbles: true,
          cancelable: true,
          ...flags,
        }),
      );
    button.click();
    key("keydown", "ControlLeft", "Control", { ctrlKey: true });
    key("keydown", "AltLeft", "Alt", { ctrlKey: true, altKey: true });
    key("keydown", "KeyX", "x", { ctrlKey: true, altKey: true });
    key("keyup", "KeyX", "x", { ctrlKey: true, altKey: true });
    key("keyup", "AltLeft", "Alt", { ctrlKey: true });
    key("keyup", "ControlLeft", "Control");
    await wait();
    assert.deepEqual(f.shared.values.get("config").triggerKeys, [
      "Control",
      "Alt",
      "KeyX",
    ]);
    assert.equal(pageKeys, 0);
    const textEvent = new f.window.KeyboardEvent("keydown", {
      code: "KeyA",
      key: "a",
      composed: true,
      bubbles: true,
      cancelable: true,
    });
    root.getElementById("hiddenWords").dispatchEvent(textEvent);
    assert.equal(textEvent.defaultPrevented, false);
    assert.equal(pageKeys, 0);
  } finally {
    f.dom.window.close();
  }
});
test("插件导出的规则可从本地文件迁移，拒绝无效文件且保持作者动作关闭", async () => {
  const f = await setup();
  try {
    const root = await f.openSettings();
    root.querySelector(".dialog-head button").click();
    const input = root.querySelector("input[type=file]");
    Object.defineProperty(input, "files", {
      value: [
        {
          size: 100,
          text: async () =>
            JSON.stringify({
              format: "twfilter-hidden-rules",
              version: 1,
              hiddenWords: ["迁移词"],
              hiddenUsers: ["SomeUser"],
            }),
        },
      ],
    });
    input.dispatchEvent(new f.window.Event("change"));
    await wait();
    assert.deepEqual(f.shared.values.get("config").hiddenWords, ["迁移词"]);
    assert.deepEqual(f.shared.values.get("config").hiddenUsers, ["someuser"]);
    assert.equal(f.shared.values.get("config").alsoBlockAndMuteAuthor, false);
    assert.equal(f.posts.length, 0);
  } finally {
    f.dom.window.close();
  }
});
test("两个 X 标签页同步 GM 规则并通过 Web Locks 避免同时写入互相覆盖", async () => {
  const shared = sharedStorage(),
    first = await setup(shared),
    second = await setup(shared);
  try {
    const one = await first.openSettings(),
      two = await second.openSettings();
    one.getElementById("showPlaceholders").checked = false;
    one
      .getElementById("showPlaceholders")
      .dispatchEvent(new first.window.Event("change"));
    two.getElementById("alsoBlockAndMuteAuthor").checked = true;
    two
      .getElementById("alsoBlockAndMuteAuthor")
      .dispatchEvent(new second.window.Event("change"));
    await wait();
    const config = shared.values.get("config");
    assert.equal(config.showPlaceholders, false);
    assert.equal(config.alsoBlockAndMuteAuthor, true);
    assert.equal(one.getElementById("alsoBlockAndMuteAuthor").checked, true);
    assert.equal(two.getElementById("showPlaceholders").checked, false);
    assert.equal(first.posts.length + second.posts.length, 0);
  } finally {
    first.dom.window.close();
    second.dom.window.close();
  }
});

test("油猴版仅在设置开启且点击划词按钮后执行两个原生作者动作", async () => {
  const f = await setup();
  try {
    const root = await f.openSettings(),
      toggle = root.getElementById("alsoBlockAndMuteAuthor");
    toggle.checked = true;
    toggle.dispatchEvent(new f.window.Event("change"));
    await wait();
    assert.equal(f.posts.length, 0);
    root.querySelector(".dialog-head button:last-child").click();
    const overlay = await f.selectWord();
    overlay.querySelector(".toolbar button").click();
    await wait();
    assert.deepEqual(f.posts, ["blocks/create", "mutes/users/create"]);
    assert.deepEqual(f.shared.values.get("config").hiddenUsers, ["author"]);
  } finally {
    f.dom.window.close();
  }
});

test("油猴全局代理不同于 window、代理数据不能 structuredClone 时仍能启动和划词", async () => {
  const f = await setup(sharedStorage(), {
    isolatedGlobals: true,
    noStructuredClone: true,
  });
  try {
    const overlay = await f.selectWord();
    overlay.querySelector(".toolbar button").click();
    await wait();
    assert.deepEqual(f.shared.values.get("config").hiddenWords, ["空投"]);
    const root = await f.openSettings();
    assert.match(root.getElementById("counts").textContent, /1 个隐藏词/);
    assert.equal(f.errors.length, 0);
  } finally {
    f.dom.window.close();
  }
});
test("只有传统 GM 存储接口的脚本环境可以启动并保存规则", async () => {
  const f = await setup(sharedStorage(), { legacyStorage: true });
  try {
    const overlay = await f.selectWord();
    overlay.querySelector(".toolbar button").click();
    await wait();
    assert.deepEqual(f.shared.values.get("config").hiddenWords, ["空投"]);
    assert.equal(f.errors.length, 0);
  } finally {
    f.dom.window.close();
  }
});
test("初始化异常仍保留最早注册的油猴菜单，并明确显示错误", async () => {
  const f = await setup(sharedStorage(), { bootstrapFailure: true });
  try {
    assert.equal(f.menus.length, 1);
    assert.match(
      f.window.document.querySelector("#twfilter-startup-error").textContent,
      /模拟油猴接口初始化失败/,
    );
    f.menus[0].callback();
    assert.match(f.alerts[0], /模拟油猴接口初始化失败/);
    assert.equal(f.posts.length, 0);
  } finally {
    f.dom.window.close();
  }
});
