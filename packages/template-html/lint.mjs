// Runs stylelint over the workspace's CSS and HTML. When dependencies are not
// installed, lint is skipped with a note rather than failed: installing is
// the launcher's job, not the agent's.
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";

const bin = "node_modules/.bin/stylelint";
if (!existsSync(bin)) {
  console.log("lint skipped: dependencies are not installed (npm install).");
  process.exit(0);
}
const result = spawnSync(bin, ["**/*.{css,html}", "--allow-empty-input"], {
  stdio: "inherit",
});
process.exit(result.status ?? 1);
