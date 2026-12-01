# 诗笺 · Shijian Workbench

[English](README.en.md) · [日本語](README.ja.md)

## 简介

诗笺是面向中国古籍的本地 AI 辅助 OCR 与校对工作台。它支持对照识别结果与书页图像、人工修正文稿，并将诗文整理成可审阅的结构化文本。项目数据和书页图像保存在本地，不随源代码提交。

## 启动方式

需要 Node.js 20.19+ 或 22.12+；运行 OCR 命令时还需要 Python 3.10+。在仓库根目录执行：

```powershell
npm ci
Copy-Item .env.example .env.local
npm run dev
```

如需使用 AI 结构化功能，在 `.env.local` 中填写 `SILICONFLOW_API_KEY`。启动后打开 [http://127.0.0.1:5173](http://127.0.0.1:5173)；已有本地项目可通过 `?project=<project-id>` 指定。仓库不包含书页图像和项目数据，请将自己的项目放在 `data/projects/<project-id>/`。

## Windows 桌面版

桌面版提供新建项目、原生文件选择、书页校对、作品修订、任务进度、备份恢复和模型设置。项目默认存放在“文档/诗笺项目”，与安装目录分开；模型密钥由 Windows 凭据保护保存。使用“备份项目”生成 `.shijian` 文件，在另一台电脑的“恢复已有项目”入口导入。

开发与打包：

```powershell
npm ci
npm run desktop:start
npm test
npm run test:desktop
npm run desktop:package
```

安装包生成在 `out/make/squirrel.windows/x64/`。桌面版会从公开 GitHub Releases 检查更新；发布时须上传安装程序、`.nupkg` 和 `RELEASES`。如果使用自有更新服务，可设置 `OLDBOOK_UPDATE_URL`。Windows 签名证书可通过 `WINDOWS_CERTIFICATE_FILE` 与 `WINDOWS_CERTIFICATE_PASSWORD` 提供；未提供证书的本地构建不会签名。安装版数据不包含在 Git 或安装包中，升级和卸载不会删除“文档/诗笺项目”。
