# @a2p2a/plugin-code-search

## 安装与启用

需要 a2p2a-agents `>=0.1.1`、插件 API `1`，以及宿主要求的 Node.js `>=22.5`。

```sh
a2p2a plugin install github:tendQQ/a2p2a-plugin-code-search
```

使用支持 `github:` 安装源的宿主构建，并在 `PATH` 中提供 Git。仓库上线后，此命令将插件安装到宿主数据目录的 `plugins/code-search/`。支持此安装源的源码构建会优先加载用户目录中的同 ID 插件。

离线时可解包 tgz，将 `package/` 内文件放到 `<A2P2A_HOME>/plugins/code-search/`，使 `shen-plugin.json` 直接位于插件目录。2026-12-06 打包的 0.1.1 便携版只支持 catalog 安装，并优先加载同 ID 的内置插件。使用该构建验证独立包时，请选用隔离的宿主副本并保证只有独立包可被发现。

`github:` 安装和离线解包都需要预先提供 `package.json` 声明的运行依赖，例如把完整依赖树放进数据目录的 `node_modules/`。2026-12-06 的 0.1.1 便携主包把 catalog 依赖放在 `vendor/kernel/node_modules/`，部署独立包时需将匹配平台的依赖树放到插件能解析的位置。该便携包的 ripgrep 二进制只覆盖 Windows x64。

```sh
a2p2a plugins enable code-search
a2p2a plugins show code-search
```

默认禁用。启用后重启宿主，或在支持的环境中重载该插件。

## 能力与配置

`code_search` 在工作区内检索并返回文件、行号和文本。`code_replace_preview` 预览正则替换，文件内容保持原样。查询默认至多 50 条，硬上限 200 条。每行至多 300 字符。配置放在 `plugins.json` 的 `plugins.code-search.config`。

| 设置 | 默认 |
| --- | ---: |
| `maxResults` | 50 |
| `maxLineChars` | 300 |
| `timeoutMs` | 30000 |

依赖 `@vscode/ripgrep@1.18.0` 和它的对应平台/架构二进制可选依赖。入口加载 `@vscode/ripgrep` 的 `rgPath`。PATH 里的 `rg` 不会替代它。使用已解包的 0.1.1 便携主包时，主包带 Windows x64 版本，具体依赖部署见上面的本地安装说明。

## 许可

插件代码采用 BSD-3-Clause。宿主和第三方依赖各自保有原有许可。见 [LICENSE](LICENSE)。
