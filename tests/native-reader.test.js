import { test } from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import "../src/native-reader.js";
const { accessPage, createTransport } = TWNative;
const tweet =
  '<article data-testid="tweet"><div data-testid="User-Name"><a href="/Author">作者</a></div><a href="/Author/status/123"><time>today</time></a><div data-testid="tweetText">这是空投内容</div></article>';
async function page(
  args,
  {
    html = tweet,
    get = async () => ({ muted_keywords: [{ keyword: "空投" }] }),
    post = async () => {},
    switchAfterBlock = false,
  } = {},
) {
  const dom = new JSDOM(`<div id="react-root">${html}</div>`, {
    url: "https://x.com/home",
    runScripts: "outside-only",
  });
  let account = "account";
  const gets = [],
    posts = [];
  const store = {
    getState: () => ({ session: { user_id: account } }),
    dispatch: (thunk) =>
      thunk(null, null, {
        api: {
          apiClient: {
            get: async (...params) => {
              gets.push(params);
              return await get(...params);
            },
            post: async (...params) => {
              posts.push(params);
              const result = await post(...params);
              if (switchAfterBlock) account = "changed";
              return result;
            },
          },
        },
      }),
  };
  dom.window.document.querySelector("#react-root").__reactContainer$fixture = {
    stateNode: { current: { child: { memoizedProps: { value: { store } } } } },
  };
  try {
    return {
      result: JSON.parse(
        JSON.stringify(
          await dom.window.eval(
            `(${accessPage.toString()})(${JSON.stringify(args)})`,
          ),
        ),
      ),
      gets,
      posts,
    };
  } finally {
    dom.window.close();
  }
}
test("导入静音词只调用原生 get，不读取屏蔽名单也不发 post", async () => {
  const { result, gets, posts } = await page({ mode: "words" });
  assert.deepEqual(result, {
    accountKey: "account",
    values: ["空投"],
    nextCursor: "0",
  });
  assert.equal(gets[0][0], "mutes/keywords/list");
  assert.equal(posts.length, 0);
  assert.ok((await page({ mode: "blocked" })).result.error);
});
test("静音用户分页保持长游标字符串；分页缺失明确失败", async () => {
  const { result, gets } = await page(
    { mode: "users", cursor: "9223372036854775800" },
    {
      get: async () => ({
        users: [{ screen_name: "SomeUser" }],
        next_cursor_str: "9223372036854775801",
        next_cursor: 9223372036854775801,
      }),
    },
  );
  assert.equal(result.nextCursor, "9223372036854775801");
  assert.equal(gets[0][1].cursor, "9223372036854775800");
  const bad = await page(
    { mode: "users" },
    { get: async () => ({ users: [] }) },
  );
  assert.match(bad.result.error, /分页/);
});
test("作者动作先核对推文与文字，再分别调用原生 block 和 mute", async () => {
  const { result, posts } = await page({
    mode: "authorActions",
    author: "author",
    tweetId: "123",
    word: "空投",
  });
  assert.equal(result.block.ok, true);
  assert.equal(result.mute.ok, true);
  assert.deepEqual(
    posts.map((args) => args[0]),
    ["blocks/create", "mutes/users/create"],
  );
  assert.equal(posts[0][1].screen_name, "author");
});
test("作者不匹配、推文复用或引用文字都不能触发账号操作", async () => {
  for (const overrides of [
    { author: "wrong" },
    { tweetId: "999" },
    { word: "不存在" },
  ]) {
    const { result, posts } = await page({
      mode: "authorActions",
      author: "author",
      tweetId: "123",
      word: "空投",
      ...overrides,
    });
    assert.ok(result.error);
    assert.equal(posts.length, 0);
  }
  const quoted = tweet.replace(
    '<div data-testid="tweetText">这是空投内容</div>',
    '<div role="link"><div data-testid="tweetText">这是空投内容</div></div>',
  );
  const result = await page(
    { mode: "authorActions", author: "author", tweetId: "123", word: "空投" },
    { html: quoted },
  );
  assert.equal(result.posts.length, 0);
});
test("原生屏蔽成功但静音失败时分别报告；账号切换后停止后续动作", async () => {
  const args = {
    mode: "authorActions",
    author: "author",
    tweetId: "123",
    word: "空投",
  };
  const partial = await page(args, {
    post: async (path) => {
      if (path.startsWith("mutes")) throw { status: 429 };
    },
  });
  assert.equal(partial.result.block.ok, true);
  assert.match(partial.result.mute.error, /限流/);
  const changed = await page(args, { switchAfterBlock: true });
  assert.equal(changed.posts.length, 1);
  assert.equal(changed.result.mute.ok, false);
});
test("读取传输器自动创建后台页，只关闭自行创建的页面", async () => {
  const previous = globalThis.chrome,
    calls = [];
  try {
    globalThis.chrome = {
      tabs: {
        query: async () => [],
        create: async (options) => {
          calls.push(["create", options]);
          return { id: 7 };
        },
        remove: async (id) => {
          calls.push(["remove", id]);
        },
      },
      scripting: {
        executeScript: async (options) => {
          assert.equal(options.world, "MAIN");
          assert.equal(options.func, accessPage);
          return [{ result: { accountKey: "account" } }];
        },
      },
    };
    const transport = createTransport();
    await transport.open();
    await transport.close();
    assert.equal(calls[0][1].active, false);
    assert.deepEqual(calls[1], ["remove", 7]);
    calls.length = 0;
    chrome.tabs.query = async () => [{ id: 8, active: true }];
    const existing = createTransport();
    await existing.open();
    await existing.close();
    assert.equal(calls.length, 0);
  } finally {
    globalThis.chrome = previous;
  }
});

test("油猴沙箱通过 unsafeWindow.document 读取真实页面的原生客户端", async () => {
  const sandbox = new JSDOM('<div id="react-root"></div>', {
    url: "https://x.com/home",
    runScripts: "outside-only",
  });
  const actual = new JSDOM('<div id="react-root"></div>', {
    url: "https://x.com/home",
  });
  try {
    const store = {
      getState: () => ({ session: { user_id: "account" } }),
      dispatch: (thunk) =>
        thunk(null, null, {
          api: {
            apiClient: {
              get: async () => ({
                muted_keywords: [{ keyword: "真实页面词" }],
              }),
            },
          },
        }),
    };
    actual.window.document.querySelector(
      "#react-root",
    ).__reactContainer$fixture = {
      child: { memoizedProps: { value: { store } } },
    };
    sandbox.window.unsafeWindow = { document: actual.window.document };
    const result = await sandbox.window.eval(
      `(${accessPage.toString()})({mode:'words'})`,
    );
    assert.equal(result.values[0], "真实页面词");
  } finally {
    sandbox.window.close();
    actual.window.close();
  }
});
