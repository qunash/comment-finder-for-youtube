import { expect, test } from "bun:test";

const manifest = JSON.parse(await Bun.file(new URL("../manifest.template.json", import.meta.url)).text());
const privacyPolicy = await Bun.file(new URL("../privacy.html", import.meta.url)).text();
const popupSource = await Bun.file(new URL("../src/popup.js", import.meta.url)).text();

test("keeps the manifest narrowly permissioned with popup and optional side panel", () => {
  expect(manifest.manifest_version).toBe(3);
  expect(manifest.minimum_chrome_version).toBe("142");
  expect(manifest.action.default_popup).toBe("popup.html");
  expect(manifest.side_panel).toEqual({ default_path: "sidepanel.html" });
  expect(manifest.commands["open-side-panel"]).toEqual({
    suggested_key: {
      default: "Alt+Shift+C",
      mac: "Option+Shift+C",
    },
    description: "Open Comment Finder in the side panel",
  });
  expect(manifest.background).toEqual({ service_worker: "background.js", type: "module" });
  expect(manifest.permissions).toContain("activeTab");
  expect(manifest.permissions).toContain("declarativeContent");
  expect(manifest.permissions).toContain("sidePanel");
  // Prefer YouTube host_permissions over broad `tabs` for reading page URLs.
  expect(manifest.permissions).not.toContain("tabs");
  expect(manifest.content_scripts).toBeUndefined();
  expect(manifest.permissions).not.toContain("scripting");
  expect(manifest.host_permissions).toEqual([
    "__API_ORIGIN__/*",
    "https://www.youtube.com/*",
    "https://m.youtube.com/*",
    "https://youtube.com/*",
  ]);
  expect(manifest.icons["128"]).toBe("assets/icon-active-128.png");
  expect(manifest.action.default_icon["128"]).toBe("assets/icon-inactive-128.png");
});

test("includes the required privacy links and never uses HTML comment rendering", () => {
  expect(privacyPolicy).toContain("https://www.youtube.com/t/terms");
  expect(privacyPolicy).toContain("https://policies.google.com/privacy");
  expect(privacyPolicy).toContain("session storage");
  expect(privacyPolicy).toContain("contact@incredible.tools");
  expect(privacyPolicy).toContain("https://incredible.tools/youtube-comment-finder/policy-extension");
  expect(privacyPolicy).not.toContain("REPLACE_WITH_PRIVACY_CONTACT");
  expect(popupSource).toContain('PRIVACY_POLICY_VERSION = "2026-07-15"');
  expect(popupSource).not.toContain("innerHTML");
  expect(popupSource).toContain("chrome.storage.session");
});

test("derives Edge and Firefox manifests from the shared template", async () => {
  const { manifestForTarget, GECKO_ID } = await import("../scripts/manifest-targets.mjs");
  const host = "https://comment-finder.incredible.tools/*";

  const chrome = manifestForTarget(manifest, "chrome", host);
  expect(chrome.name.length).toBeLessThanOrEqual(75);
  expect(chrome.host_permissions[0]).toBe(host);
  expect(chrome.side_panel).toEqual({ default_path: "sidepanel.html" });

  const edge = manifestForTarget(manifest, "edge", host);
  expect(edge.name.length).toBeLessThanOrEqual(45);
  expect(edge.background).toEqual(manifest.background);

  const firefox = manifestForTarget(manifest, "firefox", host);
  expect(firefox.name.length).toBeLessThanOrEqual(45);
  expect(firefox.side_panel).toBeUndefined();
  expect(firefox.minimum_chrome_version).toBeUndefined();
  expect(firefox.permissions).not.toContain("sidePanel");
  expect(firefox.permissions).not.toContain("declarativeContent");
  expect(firefox.background).toEqual({ scripts: ["background.js"], type: "module" });
  expect(firefox.sidebar_action.default_panel).toBe("sidepanel.html");
  expect(firefox.commands["open-side-panel"]).toBeUndefined();
  expect(firefox.commands._execute_sidebar_action.suggested_key.default).toBe("Alt+Shift+C");
  expect(firefox.browser_specific_settings.gecko.id).toBe(GECKO_ID);
  expect(firefox.browser_specific_settings.gecko.data_collection_permissions.required.length).toBeGreaterThan(0);

  // The template itself is never mutated.
  expect(manifest.side_panel).toEqual({ default_path: "sidepanel.html" });
  expect(() => manifestForTarget(manifest, "safari", host)).toThrow();
});
