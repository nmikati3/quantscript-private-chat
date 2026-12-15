/**
 * Apple Silicon `tauri build` orchestrator.
 *
 *   1. verify the desktop configuration         (verify-desktop-setup.mjs)
 *   2. clear stale DMGs                          (clean-dmg-artifacts.mjs)
 *   3. scrub the build machine's home path from the compiled binary (RUSTFLAGS)
 *   4. run `tauri build` for the .app and .dmg bundles
 *   5. enforce the release privacy scan          (privacy-scan.mjs)
 *
 * Flags:
 *   --bundles=<list>   comma-separated Tauri bundle targets (default: app,dmg)
 *   --fancy-dmg        build the AppleScript DMG layout (CI leaves this unset)
 * Any other args are passed straight through to `tauri build`.
 */
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const frontendRoot = path.resolve(__dirname, "..", "..");
const require = createRequire(import.meta.url);

if (os.platform() !== "darwin" || os.arch() !== "arm64") {
  console.error(
    `QuantScript desktop builds support only macOS Apple Silicon (got ${os.platform()}/${os.arch()})`,
  );
  process.exit(1);
}

const platform = os.platform();

let bundles = "app,dmg";
let fancyDmg = false;
const passthrough = [];
for (const arg of process.argv.slice(2)) {
  if (arg.startsWith("--bundles=")) {
    bundles = arg.slice("--bundles=".length);
  } else if (arg === "--fancy-dmg") {
    fancyDmg = true;
  } else {
    passthrough.push(arg);
  }
}

function runNodeScript(scriptName) {
  const res = spawnSync(process.execPath, [path.join("scripts", "desktop", scriptName)], {
    cwd: frontendRoot,
    stdio: "inherit",
  });
  if (res.status !== 0) {
    process.exit(res.status ?? 1);
  }
}

async function main() {
  // 1 & 2: pre-build checks / cleanup.
  runNodeScript("verify-desktop-setup.mjs");
  runNodeScript("clean-dmg-artifacts.mjs");

  // 3: privacy — strip the build machine's home directory from any path the
  // Rust compiler would otherwise bake into the binary.
  const home = os.homedir();
  const remap = `--remap-path-prefix=${home}=`;
  process.env.RUSTFLAGS = [process.env.RUSTFLAGS, remap].filter(Boolean).join(" ");

  // `CI=true` makes Tauri's DMG step use the simple, headless-friendly layout
  // instead of the flaky Finder/AppleScript one. `--fancy-dmg` opts out for a
  // polished local DMG.
  if (fancyDmg) {
    delete process.env.CI;
  } else {
    process.env.CI = "true";
  }

  // 4: build via the Tauri CLI's Node API. `run` rejects on a non-zero CLI exit.
  const { run } = require(path.join(frontendRoot, "node_modules", "@tauri-apps", "cli"));
  const buildArgs = ["build", "--bundles", bundles, ...passthrough];
  console.log(`> tauri ${buildArgs.join(" ")} (platform=${platform}, CI=${process.env.CI ?? "unset"})`);
  await run(buildArgs, "tauri");

  // 5: enforce the release privacy scan on the produced artifacts.
  runNodeScript("privacy-scan.mjs");
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
