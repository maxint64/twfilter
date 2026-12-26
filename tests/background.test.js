import { test } from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { readFile } from "node:fs/promises";
const sources = Object.fromEntries(
  await Promise.all(
    ["engine.js", "background.js", "account-sync.js"].map(async (name) => [
      name,
      await readFile(new URL(`../src/${name}`, import.meta.url), "utf8"),
    ]),
  ),
);
const site = {
  id: "extension",
  url: "https://x.com/home",
  tab: { id: 8 },
  frameId: 0,
};
function worker({
  saved = {},
  authorResult = { block: { ok: true }, mute: { ok: true } },
  nativeExecute,
  importRead,
} = {}) {
  const data = structuredClone(saved),
    calls = [],
    removed = [];
  let listener;
  const context = vm.createContext({
    URL,
    TWNative: {
      execute: async (...args) => {
        calls.push(args);
        return nativeExecute ? await nativeExecute(...args) : authorResult;
      },
      createTransport: () => ({
        open: async () => {},
        read:
          importRead ||
          (async ({ mode }) =>
            mode === "probe"
              ? { accountKey: "account" }
              : {
                  accountKey: "account",
                  values: mode === "words" ? ["导入词"] : ["muted"],
                  nextCursor: "0",
                }),
        close: async () => {},
      }),
    },
    chrome: {
      runtime: {
        id: "extension",
        onMessage: {
          addListener: (fn) => {
            listener = fn;
          },
        },
      },
      storage: {
        local: {
          get: async (key) => ({ [key]: structuredClone(data[key]) }),
          set: async (values) => {
            Object.assign(data, structuredClone(values));
          },
          remove: async (keys) => {
            for (const key of keys) {
              removed.push(key);
              delete data[key];
            }
          },
        },
      },
    },
  });
  context.importScripts = (...names) => {
    for (const name of names)
      if (sources[name]) vm.runInContext(sources[name], context);
  };
  vm.runInContext(sources["background.js"], context);
  return {
    data,
    calls,
    removed,
    send: (message, sender = site) =>
      new Promise((resolve) =>
        listener(message, sender, (response) =>
          resolve(structuredClone(response)),
        ),
      ),
  };
}
test("默认划词只新增本地隐藏词，即便请求带作者也不执行任何推特动作", async () => {
  const w = worker();
  const result = await w.send({
    type: "addSelection",
    word: "空投",
    author: "author",
    tweetId: "123",
  });
  assert.deepEqual(result.config.hiddenWords, ["空投"]);
  assert.equal(w.calls.length, 0);
  assert.equal(result.authorResult, undefined);
  assert.ok(w.removed.includes("accountSyncCheckpoint"));
});
test("显式开启作者联动后才在原标签页执行 block 和 mute，静音成功加入本地用户", async () => {
  const w = worker();
  await w.send({ type: "settings", alsoBlockAndMuteAuthor: true });
  const result = await w.send({
    type: "addSelection",
    word: "空投",
    author: "@Author",
    tweetId: "123",
  });
  assert.equal(w.calls.length, 1);
  assert.equal(w.calls[0][0], 8);
  assert.equal(w.calls[0][1].mode, "authorActions");
  assert.deepEqual(result.config.hiddenUsers, ["author"]);
  assert.equal(result.authorResult.block.ok, true);
});
test("原生操作部分失败不丢失本地隐藏词，不谎报全部成功", async () => {
  const w = worker({
    authorResult: { block: { ok: true }, mute: { ok: false, error: "限流" } },
  });
  await w.send({ type: "settings", alsoBlockAndMuteAuthor: true });
  const result = await w.send({
    type: "addSelection",
    word: "词语",
    author: "author",
    tweetId: "123",
  });
  assert.deepEqual(result.config.hiddenWords, ["词语"]);
  assert.deepEqual(result.config.hiddenUsers, []);
  assert.equal(result.authorResult.mute.ok, false);
});
test("无法确认来源、作者或推文ID时仅保存本地词，不执行推特动作", async () => {
  const w = worker();
  await w.send({ type: "settings", alsoBlockAndMuteAuthor: true });
  const result = await w.send({
    type: "addSelection",
    word: "词语",
    author: "author",
    tweetId: "",
  });
  assert.equal(w.calls.length, 0);
  assert.match(result.authorResult.error, /无法确认/);
  await w.send(
    {
      type: "addSelection",
      word: "另一个词",
      author: "author",
      tweetId: "123",
    },
    { id: "extension", url: "chrome-extension://extension/settings.html" },
  );
  assert.equal(w.calls.length, 0);
});
test("并发划词不覆盖规则，同一进行中的作者动作不会重复执行", async () => {
  let release, started;
  const gate = new Promise((resolve) => {
      release = resolve;
    }),
    ready = new Promise((resolve) => {
      started = resolve;
    });
  const w = worker({
    nativeExecute: async () => {
      started();
      await gate;
      return { block: { ok: true }, mute: { ok: true } };
    },
  });
  await w.send({ type: "settings", alsoBlockAndMuteAuthor: true });
  const message = {
    type: "addSelection",
    word: "空投",
    author: "author",
    tweetId: "123",
  };
  const first = w.send(message);
  await ready;
  const second = w.send(message);
  await w.send({ type: "addWord", word: "其他词" });
  release();
  await Promise.all([first, second]);
  assert.equal(w.calls.length, 1);
  assert.deepEqual(w.data.config.hiddenWords, ["空投", "其他词"]);
});
test("原生静音列表导入合并本地规则，不导入屏蔽用户；失败不覆盖规则", async () => {
  const w = worker();
  await w.send({ type: "addWord", word: "手动词" });
  await w.send({ type: "importMuted" });
  assert.deepEqual(w.data.config.hiddenWords, ["手动词", "导入词"]);
  assert.deepEqual(w.data.config.hiddenUsers, ["muted"]);
  assert.equal(w.calls.length, 0);
  const failed = worker({
    saved: { config: w.data.config },
    importRead: async ({ mode }) =>
      mode === "probe"
        ? { accountKey: "account" }
        : mode === "words"
          ? { accountKey: "account", values: ["不应落盘"], nextCursor: "0" }
          : { error: "限流" },
  });
  assert.ok((await failed.send({ type: "importMuted" })).error);
  assert.deepEqual(failed.data.config.hiddenWords, ["手动词", "导入词"]);
});
test("占位开关与规则编辑校验独立，不触发推特操作", async () => {
  const w = worker();
  await w.send({ type: "settings", showPlaceholders: false });
  assert.equal(w.data.config.showPlaceholders, false);
  assert.ok(
    (await w.send({ type: "replaceRules", hiddenWords: [""], hiddenUsers: [] }))
      .error,
  );
  await w.send({
    type: "replaceRules",
    hiddenWords: ["AI", "ai"],
    hiddenUsers: ["@SomeUser"],
  });
  assert.deepEqual(w.data.config.hiddenWords, ["AI"]);
  assert.deepEqual(w.data.config.hiddenUsers, ["someuser"]);
  assert.equal(w.calls.length, 0);
});

test("触发键设置最多三个键，可清空恢复默认，非法组合不覆盖已保存值", async () => {
  const w = worker();
  await w.send({ type: "settings", triggerKeys: ["KeyX", "Control", "Alt"] });
  assert.deepEqual(w.data.config.triggerKeys, ["Control", "Alt", "KeyX"]);
  assert.ok(
    (
      await w.send({
        type: "settings",
        triggerKeys: ["Control", "Alt", "Shift", "KeyX"],
      })
    ).error,
  );
  assert.deepEqual(w.data.config.triggerKeys, ["Control", "Alt", "KeyX"]);
  await w.send({ type: "settings", triggerKeys: [] });
  assert.deepEqual(w.data.config.triggerKeys, []);
  assert.equal(w.calls.length, 0);
});
