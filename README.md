# 划词隐藏 · TWFilter

用于网页版 Twitter / X 的划词隐藏工具。选中推文文字添加本地隐藏词，可选在推特屏蔽并静音作者，支持静音列表导入与隐藏规则导出。

## 下载


[v0.1.0](https://github.com/maxint64/twfilter/releases/tag/v0.1.0)

## Chrome 扩展安装


1. 在 Chrome 地址栏打开 `chrome://extensions`。
2. 开启页面右上角的“开发者模式”。
3. 点击“加载已解压的扩展程序”，选择构建得到的 **`dist/` 文件夹**。
4. 确认列表中出现“划词隐藏 · TWFilter”，并且开关已启用。
5. 打开或刷新 `https://x.com`，在推文正文中选中文字，点击浮动按钮，确认出现隐藏效果。

## 油猴脚本安装


1. 安装并启用 [Tampermonkey（油猴）](https://www.tampermonkey.net/)。
2. 在 Chrome 打开 `chrome://extensions` → Tampermonkey 的“详细信息”，启用 **“允许用户脚本”**，并确认油猴有权限访问 `x.com`。Chrome 138+ 需要这个开关才能执行脚本，详见 [油猴官方说明](https://www.tampermonkey.net/faq.php?locale=en&q=Q209)。
3. 点击油猴图标 →“管理面板”→ 新建脚本（通常是 `+` 按钮）。
4. 用文本编辑器打开 **`dist/twfilter.user.js`**，复制文件的全部内容。在油猴编辑器中按 `Ctrl+A` 替换示例代码，保留开头完整的 `// ==UserScript==` 元数据，按 `Ctrl+S` 保存。
5. 返回油猴管理面板，确认“划词隐藏 · TWFilter”脚本已启用。如果原来的 TWFilter Chrome 扩展也装着，先停用它。
6. 刷新 X 页面。点击油猴图标，应能看到 **“划词隐藏：设置 / 导入导出”**；点击该菜单可打开页内设置。

## 从源码构建


```bash
npm ci
npm run build
```
