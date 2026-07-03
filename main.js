/**
 * Entry bootstrap (Layer 0).
 * Full browser environment app lives in env/browser/app.js.
 * Stack: Environment → Game → Physics / Render (RHI) / Audio
 */
if (!window.__glBrowserAppBoot) {
  console.error('Load env/browser/app.js after engine and env scripts.');
}
