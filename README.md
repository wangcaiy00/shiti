<p align="center">
  <img src="public/logo.svg" alt="拾题" width="88" />
</p>

<h1 align="center">拾题 · Shiti</h1>

<p align="center">拍照识题、自动整理错题、还原空白卷，让复习和打印更简单。</p>

<p align="center">
  <img src="https://img.shields.io/github/license/wangcaiy00/shiti" alt="MIT License" />
  <img src="https://img.shields.io/badge/Node.js-%E2%89%A5%2022.13-43853d" alt="Node.js 22.13+" />
  <img src="https://img.shields.io/badge/React-19-61dafb" alt="React 19" />
  <img src="https://img.shields.io/badge/%E9%83%A8%E7%BD%B2-%E8%87%AA%E6%89%98%E7%AE%A1-2563eb" alt="自托管" />
</p>

拾题是一款面向学习和家庭辅导的开源错题本与试卷管理工具。上传已批改的试卷、未批改的作业或手写错题后，通过视觉模型识别题目和作答，自动整理错题、生成练习卷，支持电脑、平板和手机访问。

**[快速开始](#快速开始) · [界面预览](#界面预览) · [详细使用指南](docs/usage.md)**

![拾题工作台：上传试卷与四个常用功能](docs/screenshots/workbench.png)

> 截图来自本地实际运行的界面，使用合成测试题与示例试卷，不包含真实学生资料。

## 核心功能

| 功能 | 用途 |
| --- | --- |
| 📷 试卷录入与 AI 批改 | 上传 JPG、PNG、WebP 或 PDF，支持多页试卷；识别题框、题干、作答、批改标记与错题 |
| 📚 自动错题本 | 按数学、语文、英语、知识点、日期及来源检索；支持校对、掌握归档及练习记录 |
| 📝 错题组卷与变式练习 | 从错题中自动或手动挑选题目，重排题序、设置留白、添加答案页，导出 PDF 或图片包 |
| 📄 还原空白卷 | 从已作答的试卷提取印刷内容，重新排版并保留原题号、选项、表格及答题空间 |
| 💡 分步讲解 | 对支持的简单算式本机计算并逐步展示，其余题型可通过已配置的视觉模型辅助解析 |
| 👪 家庭账号 | 管理员、家长、孩子角色；家庭成员管理、隔离不同家庭的数据、账号备份与恢复 |

## 界面预览

### 1. 试卷识别与错题核对

上传多页试卷后，在原卷上圈出题目位置，查看识别结果、修正题框，并保存错题。高置信度错题可自动入库，疑难题仍支持人工复核。

![多页原卷与识别结果对照](docs/screenshots/review.png)

### 2. 错题本

集中查看错题、错误答案、参考答案与知识点。点击「看原卷」定位来源，也可继续讲解、校对或标记已掌握。

![错题本与来源筛选](docs/screenshots/mistake-book.png)

### 3. 组卷与打印

自动或手动选题，按题型排版、调整顺序、生成参考答案页，支持打印及 PDF、图片包导出。

![错题组卷预览与题序调整](docs/screenshots/practice-paper.png)

### 4. 还原空白卷

将写过答案的试卷重新整理成可打印的空白卷，支持原卷对照、校对文字及导出。

![还原空白卷与逐项校对](docs/screenshots/blank-paper.png)

### 5. 手机访问

手机端采用紧凑工作台、底部导航和移动端错题卡片。平板与电脑支持更宽的双栏布局。

<table>
  <tr>
    <td align="center"><strong>移动工作台</strong></td>
    <td align="center"><strong>移动错题本</strong></td>
    <td align="center"><strong>分步讲解</strong></td>
  </tr>
  <tr>
    <td align="center"><img src="docs/screenshots/mobile-workbench.png" alt="手机工作台" width="240" /></td>
    <td align="center"><img src="docs/screenshots/mobile-mistake-book.png" alt="手机错题本" width="240" /></td>
    <td align="center"><img src="docs/screenshots/mobile-lesson.png" alt="手机分步讲解" width="240" /></td>
  </tr>
</table>

<details>
<summary>更多截图：试卷归档</summary>

![试卷归档](docs/screenshots/archive.png)

</details>

## 快速开始

### 环境要求

- Node.js 22.13 或更高版本
- Windows、Linux 或 macOS 上可使用的现代浏览器
- AI 识别、复杂题型解析及变式生成需要自行配置兼容 OpenAI Chat Completions API 的模型服务；视觉功能需要支持图片输入的模型。

### Windows 一键启动

```powershell
git clone https://github.com/wangcaiy00/shiti.git
cd shiti
.\start-windows.cmd
```

首次启动会自动安装依赖、构建前端并打开浏览器。也可双击项目目录的 `start-windows.cmd`。停止、重启和查看状态可使用同目录脚本。

### 通用启动方式

```bash
git clone https://github.com/wangcaiy00/shiti.git
cd shiti
npm ci
npm run build
npm start
```

打开 [http://127.0.0.1:43127](http://127.0.0.1:43127)，创建第一个管理员账号。默认创建首个账号后关闭公开注册；需要新的家庭账号时通过管理员界面管理。数据保存在本机 SQLite 数据库中。

### 配置 AI 模型

复制模型配置模板：

```bash
# Linux / macOS
cp server/config.local.example.json server/config.local.json
```

```powershell
# Windows
Copy-Item server/config.local.example.json server/config.local.json
```

修改 `server/config.local.json` 中的模型地址、名称和密钥：

```json
{
  "deepseek": {
    "baseUrl": "https://api.example.com/v1",
    "model": "your-vision-model",
    "apiKey": "",
    "vision": true,
    "maxTokens": 8192,
    "timeoutMs": 120000
  }
}
```

这里的接口地址和模型名仅为占位示例，请填写自己的配置。重启服务后生效。没有配置模型时仍可体验示例、手动错题管理及部分本机计算功能。

基础服务配置参考 `server/config.example.json`；如需自定义监听地址、端口、数据库路径，可复制为 `server/config.json` 后按需调整。两个实际配置文件均已被 Git 忽略。

> 默认只监听本机。若部署至服务器供其他设备访问，请配置 HTTPS、访问控制与数据备份；不要直接公开本地数据库或模型密钥。

## 技术栈

| 层级 | 技术 |
| --- | --- |
| 前端 | React 19、TypeScript、Vite |
| 服务端 | Node.js、SQLite |
| 图像与 OCR | Sharp、ONNX Runtime Web、PaddleOCR PP-OCRv5 |
| 试卷与输出 | PDF.js、pdf-lib、Canvas |

## 本地开发

```bash
npm ci
npm run dev
npm run test:local
npm run build
```

完整操作、测试命令、数据备份、部署注意事项与已知限制见 [使用及开发指南](docs/usage.md)。

## 隐私与使用注意

- 用户试卷、题图、账号数据和模型密钥不会随开源仓库发布。
- 启用视觉识别后，相关试卷图像及题目文字会发送至自己配置的模型服务。
- 模型识别和答案并非保证准确，尤其是复杂图表、手写字迹和特殊数学符号；打印前建议人工校对。
- 项目自有代码与文档使用 MIT 许可证；第三方依赖及 OCR 模型遵循各自许可证。

## License

[MIT](LICENSE) © 2026 wangcaiy00 · [第三方许可证](THIRD_PARTY.md)
