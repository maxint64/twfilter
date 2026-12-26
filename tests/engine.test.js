import { test } from "node:test";
import assert from "node:assert/strict";
import "../src/engine.js";
const { defaults, createMatcher, migrate, exportRules } = TWFilter;
test("默认开启隐藏与占位，默认关闭推特作者操作", () => {
  assert.deepEqual(defaults(), {
    version: 3,
    revision: 0,
    enabled: true,
    showPlaceholders: true,
    alsoBlockAndMuteAuthor: false,
    triggerKeys: [],
    hiddenWords: [],
    hiddenUsers: [],
  });
});
test("文字包含匹配支持短词、完整短语、全角、大小写和空白，不进行相似度判断", () => {
  const config = defaults();
  config.hiddenWords = ["AI", "空投", "免费 领取", "https://example.com"];
  const match = createMatcher(config);
  assert.equal(
    match("关于 ＡＩ 的长篇推文及其他完全无关的很多文字").value,
    "AI",
  );
  assert.equal(match("最新空投").type, "word");
  assert.ok(match("免费\n领取奖励"));
  assert.ok(match("https://example.com"));
  assert.equal(match("免费的领取方式"), null);
});
test("用户匹配只看作者，支持纯媒体；大名单按集合匹配", () => {
  const config = defaults();
  config.hiddenUsers = Array.from({ length: 20000 }, (_, i) => `user${i}`);
  const match = createMatcher(config);
  assert.equal(match("", "@USER19999").type, "user");
  assert.equal(match("提到 @user19999", "other"), null);
  config.enabled = false;
  assert.equal(createMatcher(config)("text", "user19999"), null);
});
test("旧版只迁移启用的关键词与本地用户，移除分类和样本，作者操作保持关闭", () => {
  const migrated = migrate({
    enabled: true,
    importedWords: ["AI"],
    importedUsers: ["@Someone"],
    categories: [
      { enabled: true, keywords: ["ai", "空投"], samples: ["整条推文样本"] },
      { enabled: false, keywords: ["不迁移"] },
    ],
  });
  assert.deepEqual(migrated.hiddenWords, ["AI", "空投"]);
  assert.deepEqual(migrated.hiddenUsers, ["someone"]);
  assert.equal("categories" in migrated, false);
  assert.equal(migrated.alsoBlockAndMuteAuthor, false);
  assert.equal(migrated.showPlaceholders, true);
});
test("导出仅含隐藏词和隐藏用户，不携带作者操作设置", () => {
  const config = defaults();
  config.hiddenWords = ["空投"];
  config.hiddenUsers = ["someone"];
  config.alsoBlockAndMuteAuthor = true;
  const output = exportRules(config, new Date("2026-12-26T00:00:00Z"));
  assert.deepEqual(output, {
    format: "twfilter-hidden-rules",
    version: 1,
    exportedAt: "2026-12-26T00:00:00.000Z",
    hiddenWords: ["空投"],
    hiddenUsers: ["someone"],
  });
});

test("触发组合支持三键、左右修饰键归一化和物理字母键，拒绝重复及超过三键", () => {
  assert.equal(TWFilter.validTriggerKeys(["Control", "Alt", "KeyX"]), true);
  assert.equal(
    TWFilter.validTriggerKeys(["Control", "Alt", "Shift", "KeyX"]),
    false,
  );
  assert.equal(TWFilter.validTriggerKeys(["Control", "Control"]), false);
  assert.equal(
    TWFilter.keyCode({ code: "ControlRight", key: "Control" }),
    "Control",
  );
  assert.equal(TWFilter.keyCode({ code: "KeyX", key: "≈" }), "KeyX");
  assert.equal(
    TWFilter.keyCode({ code: "KeyX", key: "Process", isComposing: true }),
    "",
  );
  assert.equal(
    TWFilter.triggerLabel(["KeyX", "Alt", "Control"]),
    "Ctrl + Alt + X",
  );
  assert.deepEqual(migrate({ version: 3 }).triggerKeys, []);
});
