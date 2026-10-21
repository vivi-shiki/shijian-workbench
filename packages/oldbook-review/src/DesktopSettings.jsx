import React from "react";

export default function DesktopSettings({ onClose }) {
  const [settings, setSettings] = React.useState(null);
  const [baseUrl, setBaseUrl] = React.useState("https://api.siliconflow.cn/v1");
  const [apiKey, setApiKey] = React.useState("");
  const [status, setStatus] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  React.useEffect(() => {
    window.oldbookDesktop?.getSettings?.().then(setSettings).catch(error => setStatus(error.message));
  }, []);
  async function save() {
    setBusy(true); setStatus("");
    try {
      const result = await window.oldbookDesktop.saveModelSettings({ baseUrl, apiKey });
      setStatus(result.ok ? "模型连接成功，设置已保存。" : "模型连接失败。");
      if (result.ok) { setApiKey(""); setSettings(await window.oldbookDesktop.getSettings()); }
    } catch (error) { setStatus(error.message); }
    finally { setBusy(false); }
  }
  async function diagnostics() {
    try {
      const filename = await window.oldbookDesktop.exportDiagnostics();
      if (filename) setStatus(`诊断信息已导出：${filename}`);
    } catch (error) { setStatus(error.message); }
  }
  return <main className="onboarding-page desktop-settings-page">
    <header><div><h1>软件设置</h1><p>诗笺桌面版</p></div><button type="button" onClick={onClose}>返回项目</button></header>
    {!window.oldbookDesktop ? <section className="onboarding-card">软件设置请在桌面版中打开。</section> : <>
      <section className="onboarding-card"><h2>项目与备份</h2>
        <p>项目数据：<code>{settings?.projects || "读取中…"}</code></p>
        <p>备份建议：<code>{settings?.backups || "读取中…"}</code></p></section>
      <section className="onboarding-card"><h2>模型服务</h2><p>当前状态：{settings?.modelConfigured ? "已配置" : "未配置"}。密钥使用操作系统的凭据保护保存。</p>
        <label>服务地址<input value={baseUrl} onChange={event => setBaseUrl(event.target.value)} /></label>
        <label>API 密钥<input type="password" autoComplete="off" value={apiKey} onChange={event => setApiKey(event.target.value)} /></label>
        <button type="button" disabled={busy || !apiKey} onClick={save}>测试连接并保存</button></section>
      <section className="onboarding-card"><h2>版本与诊断</h2><p>版本：{settings?.version || "读取中…"} · 更新状态：{settings?.updateState || "读取中…"}</p>
        <button type="button" onClick={diagnostics}>导出诊断信息</button></section>
      {status ? <p role="status">{status}</p> : null}
    </>}
  </main>;
}
