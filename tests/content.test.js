import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { JSDOM } from "jsdom";
const engine = await readFile(
  new URL("../src/engine.js", import.meta.url),
  "utf8",
);
const content = await readFile(
  new URL("../src/content.js", import.meta.url),
  "utf8",
);
const wait = (ms = 80) => new Promise((resolve) => setTimeout(resolve, ms));
const tweet = (id, text, author = "author") =>
  `<article data-testid="tweet"><div data-testid="User-Name"><a href="/${author}">${author}</a></div><a href="/${author}/status/${id}"><time>today</time></a><div data-testid="tweetText">${text}</div></article>`;
async function setup(html, update = {}, authorResult) {
  const dom = new JSDOM(`<body><main>${html}</main></body>`, {
    url: "https://x.com/home",
    runScripts: "outside-only",
    pretendToBeVisual: true,
  });
  const { window } = dom;
  window.eval(engine);
  window.Range.prototype.getBoundingClientRect = () => ({
    left: 30,
    top: 40,
    bottom: 60,
  });
  const config = { ...window.TWFilter.defaults(), ...update },
    roots = [],
    messages = [];
  const attach = window.Element.prototype.attachShadow;
  window.Element.prototype.attachShadow = function (options) {
    const root = attach.call(this, options);
    roots.push(root);
    return root;
  };
  let onChange;
  window.chrome = {
    runtime: {
      id: "extension",
      sendMessage: async (message) => {
        messages.push(message);
        if (message.type === "addSelection") {
          config.hiddenWords = [...config.hiddenWords, message.word];
          return { config, ...(authorResult ? { authorResult } : {}) };
        }
        return { config };
      },
    },
    storage: {
      onChanged: {
        addListener: (fn) => {
          onChange = fn;
        },
      },
    },
  };
  let healthCheck;
  const interval = window.setInterval.bind(window);
  window.setInterval = (callback, delay) => {
    healthCheck = callback;
    return interval(callback, delay);
  };
  window.eval(content);
  await wait();
  const overlay = roots.find(
    (root) => root.host.className === "twfilter-controls",
  );
  async function select(articleIndex, from, to) {
    const element = window.document.querySelectorAll(
      '[data-testid="tweetText"]',
    )[articleIndex];
    const range = window.document.createRange();
    range.setStart(element.firstChild, from);
    range.setEnd(element.firstChild, to);
    const selection = window.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
    window.document.dispatchEvent(new window.Event("selectionchange"));
    await wait();
  }
  async function change(values) {
    Object.assign(config, values);
    onChange({ config: { newValue: config } }, "local");
    await wait();
  }
  return {
    dom,
    window,
    config,
    overlay,
    roots,
    messages,
    select,
    change,
    check: () => healthCheck(),
  };
}
test("划词浮动按钮新增本地词，隐藏所有包含文字的推文；默认显示占位", async () => {
  const f = await setup(
    tweet("123", "这是空投内容") +
      tweet("456", "另一个空投") +
      tweet("789", "正常内容"),
  );
  try {
    assert.equal(f.overlay.querySelector(".toolbar").hidden, true);
    assert.equal(
      f.window.document.querySelectorAll(".twfilter-host").length,
      0,
    );
    await f.select(0, 2, 4);
    assert.equal(f.overlay.querySelector(".toolbar").hidden, false);
    f.overlay.querySelector(".toolbar button").click();
    await wait();
    const saved = f.messages.find((message) => message.type === "addSelection");
    assert.equal(saved.word, "空投");
    assert.equal(saved.author, "author");
    assert.equal(saved.tweetId, "123");
    assert.equal(
      f.window.document.querySelectorAll("[data-twfilter-hidden]").length,
      2,
    );
    assert.equal(
      f.window.document.querySelectorAll(".twfilter-placeholder").length,
      2,
    );
    assert.match(f.overlay.querySelector(".toast").textContent, /已添加隐藏词/);
    const placeholder = f.roots.find(
      (root) => root.host.className === "twfilter-placeholder",
    );
    placeholder.querySelector("button").click();
    await wait();
    assert.equal(
      f.window.document.querySelectorAll("[data-twfilter-hidden]").length,
      1,
    );
  } finally {
    f.dom.window.close();
  }
});
test("关闭占位后完全收起，重新开启恢复占位；节点复用和插件关闭正确恢复", async () => {
  const f = await setup(tweet("123", "空投"), { hiddenWords: ["空投"] });
  try {
    await f.change({ showPlaceholders: false });
    assert.equal(
      f.window.document.querySelectorAll(".twfilter-placeholder").length,
      0,
    );
    assert.equal(
      f.window.document.querySelectorAll("[data-twfilter-hidden]").length,
      1,
    );
    await f.change({ showPlaceholders: true });
    assert.equal(
      f.window.document.querySelectorAll(".twfilter-placeholder").length,
      1,
    );
    f.window.document.querySelector('[data-testid="tweetText"]').textContent =
      "正常内容";
    await wait();
    assert.equal(
      f.window.document.querySelectorAll("[data-twfilter-hidden]").length,
      0,
    );
    assert.equal(
      f.window.document.querySelectorAll(".twfilter-placeholder").length,
      0,
    );
    f.window.document.querySelector('[data-testid="tweetText"]').textContent =
      "新空投";
    await wait();
    await f.change({ enabled: false });
    assert.equal(
      f.window.document.querySelectorAll("[data-twfilter-hidden]").length,
      0,
    );
  } finally {
    f.dom.window.close();
  }
});
test("动态加载与隐藏用户匹配作用于详情、搜索等推文页面，不因正文提及用户隐藏", async () => {
  const f = await setup(tweet("123", "提到 @hidden", "visible"), {
    hiddenUsers: ["hidden"],
  });
  try {
    f.window.history.pushState({}, "", "/visible/status/123");
    const container = f.window.document.createElement("div");
    container.innerHTML = tweet("456", "", "hidden");
    f.window.document.querySelector("main").append(container);
    await wait();
    assert.equal(
      f.window.document.querySelectorAll("[data-twfilter-hidden]").length,
      1,
    );
    container.remove();
    await wait();
    assert.equal(
      f.window.document.querySelectorAll(".twfilter-placeholder").length,
      0,
    );
  } finally {
    f.dom.window.close();
  }
});
test("不接受跨推文选择；选择后原推文发生变化不能保存或操作作者", async () => {
  const f = await setup(tweet("123", "空投内容") + tweet("456", "正常内容"));
  try {
    const texts = f.window.document.querySelectorAll(
      '[data-testid="tweetText"]',
    );
    const range = f.window.document.createRange();
    range.setStart(texts[0].firstChild, 0);
    range.setEnd(texts[1].firstChild, 2);
    f.window.getSelection().addRange(range);
    f.window.document.dispatchEvent(new f.window.Event("selectionchange"));
    await wait();
    assert.equal(f.overlay.querySelector(".toolbar").hidden, true);
    await f.select(0, 0, 2);
    texts[0].textContent = "已经变化";
    f.overlay.querySelector(".toolbar button").click();
    await wait();
    assert.equal(
      f.messages.some((message) => message.type === "addSelection"),
      false,
    );
    assert.match(f.overlay.querySelector(".toast").textContent, /推文已变化/);
  } finally {
    f.dom.window.close();
  }
});
test("作者联动明确显示原生动作，部分失败不谎报成功", async () => {
  const f = await setup(
    tweet("123", "空投内容"),
    { alsoBlockAndMuteAuthor: true },
    { block: { ok: true }, mute: { ok: false, error: "限流" } },
  );
  try {
    await f.select(0, 0, 2);
    assert.match(
      f.overlay.querySelector(".note").textContent,
      /同时在推特屏蔽并静音 @author/,
    );
    f.overlay.querySelector(".toolbar button").click();
    await wait();
    assert.match(f.overlay.querySelector(".toast").textContent, /推特屏蔽成功/);
    assert.match(f.overlay.querySelector(".toast").textContent, /推特静音失败/);
  } finally {
    f.dom.window.close();
  }
});
test("插件连接失效明确提示刷新，恢复已隐藏内容", async () => {
  const f = await setup(tweet("123", "正常空投") + tweet("456", "隐藏词"), {
    hiddenWords: ["隐藏词"],
  });
  try {
    await f.select(0, 2, 4);
    f.window.chrome.runtime.id = undefined;
    f.overlay.querySelector(".toolbar button").click();
    await wait();
    assert.match(f.overlay.querySelector(".toast").textContent, /刷新 X 页面/);
    assert.equal(
      f.window.document.querySelectorAll("[data-twfilter-hidden]").length,
      0,
    );
  } finally {
    f.dom.window.close();
  }
});

test("只有按住指定 Ctrl Alt X 划词才弹按钮，松键后可点击；失焦清除状态", async () => {
  const f = await setup(tweet("123", "这是空投内容"), {
    triggerKeys: ["Control", "Alt", "KeyX"],
  });
  try {
    const key = (type, code, key, flags = {}) => {
      const event = new f.window.KeyboardEvent(type, {
        code,
        key,
        bubbles: true,
        cancelable: true,
        ...flags,
      });
      f.window.document.dispatchEvent(event);
      return event;
    };
    await f.select(0, 2, 4);
    assert.equal(f.overlay.querySelector(".toolbar").hidden, true);
    key("keydown", "ControlLeft", "Control", { ctrlKey: true });
    key("keydown", "AltLeft", "Alt", { ctrlKey: true, altKey: true });
    await f.select(0, 2, 4);
    assert.equal(f.overlay.querySelector(".toolbar").hidden, true);
    const down = key("keydown", "KeyX", "x", { ctrlKey: true, altKey: true });
    assert.equal(down.defaultPrevented, false, "不拦截推特原有键盘事件");
    await f.select(0, 2, 4);
    assert.equal(f.overlay.querySelector(".toolbar").hidden, false);
    key("keyup", "KeyX", "x", { ctrlKey: true, altKey: true });
    key("keyup", "AltLeft", "Alt", { ctrlKey: true });
    key("keyup", "ControlLeft", "Control");
    f.window.document.dispatchEvent(new f.window.Event("selectionchange"));
    await wait();
    assert.equal(
      f.overlay.querySelector(".toolbar").hidden,
      false,
      "有效划词后松开按键仍可点击",
    );
    f.window.dispatchEvent(new f.window.Event("blur"));
    await f.select(0, 2, 4);
    assert.equal(f.overlay.querySelector(".toolbar").hidden, true);
    await f.change({ triggerKeys: [] });
    await f.select(0, 2, 4);
    assert.equal(f.overlay.querySelector(".toolbar").hidden, false);
  } finally {
    f.dom.window.close();
  }
});

test("窗口失焦前已按住的字母键不会残留，必须重新按组合键", async () => {
  const f = await setup(tweet("123", "空投内容"), { triggerKeys: ["KeyX"] });
  try {
    f.window.document.dispatchEvent(
      new f.window.KeyboardEvent("keydown", {
        code: "KeyX",
        key: "x",
        bubbles: true,
      }),
    );
    f.window.dispatchEvent(new f.window.Event("blur"));
    await f.select(0, 0, 2);
    assert.equal(f.overlay.querySelector(".toolbar").hidden, true);
    f.window.document.dispatchEvent(
      new f.window.KeyboardEvent("keydown", {
        code: "KeyX",
        key: "x",
        bubbles: true,
      }),
    );
    await f.select(0, 0, 2);
    assert.equal(f.overlay.querySelector(".toolbar").hidden, false);
  } finally {
    f.dom.window.close();
  }
});

test("新版 x-web 无 testid 和 time 时支持划词及隐藏，不匹配作者名", async () => {
  const html =
    '<article role="none"><a href="/Author">名字关键词</a><a href="/Author/status/123">1h</a><div dir="auto" class="whitespace-pre-wrap letterforms-chirp">这是空投内容</div></article>';
  const f = await setup(html, { hiddenWords: ["名字关键词"] });
  try {
    const article = f.window.document.querySelector("article");
    assert.equal(article.hasAttribute("data-twfilter-hidden"), false);
    const text = article.querySelector(".whitespace-pre-wrap");
    const range = f.window.document.createRange();
    range.setStart(text.firstChild, 2);
    range.setEnd(text.firstChild, 4);
    f.window.getSelection().addRange(range);
    f.window.document.dispatchEvent(new f.window.Event("selectionchange"));
    await wait();
    assert.equal(f.overlay.querySelector(".toolbar").hidden, false);
    assert.equal(f.window.TWFilter.postIdentity(article).author, "author");
    assert.equal(f.window.TWFilter.postIdentity(article).tweetId, "123");
    f.overlay.querySelector(".toolbar button").click();
    await wait();
    assert.equal(article.hasAttribute("data-twfilter-hidden"), true);
    assert.equal(
      f.messages.find((m) => m.type === "addSelection").word,
      "空投",
    );
  } finally {
    f.dom.window.close();
  }
});

test("页面适配自检：等待加载、未知正文警告、恢复及关闭开关", async () => {
  const f = await setup("");
  try {
    const alert = f.overlay.querySelector('[role="alert"]');
    let now = 10000;
    f.window.Date.now = () => now;
    f.check();
    now += 5000;
    f.check();
    assert.equal(alert.hidden, true, "空时间流不误报");
    f.window.document.querySelector("main").innerHTML =
      '<article><a href="/Author">作者</a><p>无法适配的正文</p></article>';
    f.check();
    assert.equal(alert.hidden, true, "给异步渲染留出时间");
    now += 3001;
    f.check();
    assert.equal(alert.hidden, false);
    assert.match(alert.textContent, /页面适配失败/);
    f.window.document.querySelector("main").innerHTML = tweet(
      "123",
      "正常正文",
    );
    f.check();
    assert.equal(alert.hidden, true, "适配恢复后自动移除提示");
    f.window.document.querySelector("main").innerHTML =
      "<article><p>新结构</p></article>";
    f.check();
    now += 3001;
    f.check();
    assert.equal(alert.hidden, false);
    await f.change({ enabled: false });
    assert.equal(alert.hidden, true);
  } finally {
    f.dom.window.close();
  }
});

test("纯媒体推文和加载骨架不误报适配失败", async () => {
  const f = await setup(
    '<article><a href="/Author">作者</a><img src="x"></article><article aria-busy="true"></article>',
  );
  try {
    let now = 10000;
    f.window.Date.now = () => now;
    f.check();
    now += 5000;
    f.check();
    assert.equal(f.overlay.querySelector('[role="alert"]').hidden, true);
  } finally {
    f.dom.window.close();
  }
});

test("处理推文异常显示持续错误提示", async () => {
  const f = await setup(tweet("123", "正常正文"));
  try {
    f.window.TWFilter.postIdentity = () => {
      throw new Error("测试适配异常");
    };
    f.window.document.querySelector('[data-testid="tweetText"]').textContent =
      "变更正文";
    await wait();
    const alert = f.overlay.querySelector('[role="alert"]');
    assert.equal(alert.hidden, false);
    assert.match(alert.textContent, /处理推文失败.*测试适配异常/);
    f.check();
    assert.equal(alert.hidden, false);
  } finally {
    f.dom.window.close();
  }
});
