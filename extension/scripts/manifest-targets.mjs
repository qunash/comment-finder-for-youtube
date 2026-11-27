// Turns the shared manifest template into a per-browser manifest.
// Chrome and Edge share the Chromium manifest; Firefox needs sidebar_action,
// event-page background scripts and a gecko block instead of Chrome-only keys.

export const TARGETS = ["chrome", "edge", "firefox"];

export const GECKO_ID = "comment-finder@incredible.tools";

// The long, search-friendly name is for the Chrome Web Store. Edge and AMO
// cap names at 45/50 characters, so they keep the short brand name.
const SHORT_NAME = "Comment Finder for YouTube (YCS, YCF)";

export function manifestForTarget(template, target, hostPermission) {
  if (!TARGETS.includes(target)) {
    throw new Error(`Unknown EXTENSION_TARGET "${target}". Use one of: ${TARGETS.join(", ")}.`);
  }

  const manifest = structuredClone(template);
  manifest.host_permissions = (manifest.host_permissions ?? []).map((permission) =>
    permission === "__API_ORIGIN__/*" ? hostPermission : permission,
  );
  if (!manifest.host_permissions.includes(hostPermission)) {
    throw new Error("manifest.template.json must list __API_ORIGIN__/* in host_permissions.");
  }

  if (target === "chrome") {
    return manifest;
  }

  manifest.name = SHORT_NAME;
  if (target === "edge") {
    return manifest;
  }

  delete manifest.minimum_chrome_version;
  delete manifest.side_panel;
  manifest.permissions = manifest.permissions.filter(
    (permission) => permission !== "sidePanel" && permission !== "declarativeContent",
  );
  manifest.background = { scripts: ["background.js"], type: "module" };
  manifest.sidebar_action = {
    default_panel: "sidepanel.html",
    default_title: manifest.action.default_title,
    default_icon: { ...manifest.icons },
    open_at_install: false,
  };

  const { "open-side-panel": sidePanelCommand, ...otherCommands } = manifest.commands ?? {};
  manifest.commands = { ...otherCommands };
  if (sidePanelCommand) {
    // Firefox toggles the sidebar natively through this reserved command.
    manifest.commands._execute_sidebar_action = {
      // Firefox spells the macOS Option key "Alt".
      suggested_key: {
        ...sidePanelCommand.suggested_key,
        ...(sidePanelCommand.suggested_key?.mac && {
          mac: sidePanelCommand.suggested_key.mac.replace("Option", "Alt"),
        }),
      },
      description: "Toggle Comment Finder in the sidebar",
    };
  }

  manifest.browser_specific_settings = {
    gecko: {
      id: GECKO_ID,
      strict_min_version: "140.0",
      // The open page's video/channel ID and the typed keyword are sent to the
      // proxy, which forwards them to the YouTube Data API.
      data_collection_permissions: { required: ["browsingActivity", "searchTerms"] },
    },
  };

  return manifest;
}

export function outputDirectoryName(target) {
  return target === "chrome" ? "dist" : `dist-${target}`;
}
