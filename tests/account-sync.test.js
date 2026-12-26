import { test } from "node:test";
import assert from "node:assert/strict";
import "../src/account-sync.js";
const { collect } = TWMuteImport;
function fixture() {
  const calls = [];
  return {
    calls,
    read: async (args) => {
      calls.push(args);
      if (args.mode === "probe") return { accountKey: "account" };
      if (args.mode === "words")
        return {
          accountKey: "account",
          values: ["空投", "空投"],
          nextCursor: "0",
        };
      return args.cursor === "-1"
        ? {
            accountKey: "account",
            values: ["SomeUser"],
            nextCursor: "9223372036854775801",
          }
        : { accountKey: "account", values: ["Another"], nextCursor: "0" };
    },
  };
}
test("只导入静音词与静音用户，自动遍历字符串游标并去重", async () => {
  const f = fixture();
  assert.deepEqual(await collect(f), {
    words: ["空投"],
    users: ["someuser", "another"],
  });
  assert.ok(f.calls.some((call) => call.cursor === "9223372036854775801"));
  assert.equal(
    f.calls.some((call) => call.mode === "blocked"),
    false,
  );
});
test("分页异常、限流和账号切换都不返回部分结果", async () => {
  for (const mode of ["limit", "account", "cursor"]) {
    const f = fixture(),
      original = f.read;
    f.read = async (args) =>
      args.mode !== "users"
        ? await original(args)
        : mode === "limit"
          ? { error: "限流" }
          : {
              accountKey: mode === "account" ? "changed" : "account",
              values: [],
              nextCursor: mode === "cursor" ? "-1" : "0",
            };
    await assert.rejects(collect(f), /限流|账号|重复/);
  }
});
