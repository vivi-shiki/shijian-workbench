module.exports = {
  packagerConfig: {
    asar: false,
    executableName: "Shijian",
    ignore: [
      /^[/\\](?:\.git|data|out|remote|tools|tmp|tests|docs|coverage|secrets|\.codex-tmp|\.playwright-cli|\.venv[^/\\]*)(?:[/\\]|$)/,
      /^[/\\]\.env(?:\.[^/\\]*)?$/,
      /^[/\\]packages[/\\]oldbook-server[/\\]remote(?:[/\\]|$)/,
      /^[/\\]packages[/\\][^/\\]+[/\\]test(?:[/\\]|$)/,
      /^[/\\](?:README[^/\\]*|AGENTS\.md)$/
    ],
    ...(process.env.WINDOWS_CERTIFICATE_FILE ? {
      windowsSign: { certificateFile: process.env.WINDOWS_CERTIFICATE_FILE,
        certificatePassword: process.env.WINDOWS_CERTIFICATE_PASSWORD }
    } : {})
  },
  makers: [{ name: "@electron-forge/maker-squirrel", config: {
    name: "Shijian", authors: "Shijian Contributors", description: "古籍书页识别与诗文校订桌面工具",
    ...(process.env.WINDOWS_CERTIFICATE_FILE ? {
      certificateFile: process.env.WINDOWS_CERTIFICATE_FILE,
      certificatePassword: process.env.WINDOWS_CERTIFICATE_PASSWORD
    } : {})
  } }]
};
