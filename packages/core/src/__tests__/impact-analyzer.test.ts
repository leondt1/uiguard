import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import { simpleGit } from "simple-git";
import { analyzeChangeImpact } from "../analyzers/impact-analyzer.js";
import { createDefaultConfig, resolveConfig } from "../schema/config.js";

const tempDirs: string[] = [];

function makeTempProject(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "uiguard-impact-test-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe("Stage 1 Impact Analyzer", () => {
  it("partitions expected vs regression_guard routes and triggers globalImpact on CSS change", async () => {
    const dir = makeTempProject();
    fs.mkdirSync(path.join(dir, "src/pages"), { recursive: true });
    fs.mkdirSync(path.join(dir, "src/styles"), { recursive: true });

    fs.writeFileSync(
      path.join(dir, "src/styles/tokens.css"),
      ":root { --header-h: 56px; }\n",
      "utf8"
    );
    fs.writeFileSync(
      path.join(dir, "src/pages/Settings.tsx"),
      "export const Settings = () => 'settings v1';\n",
      "utf8"
    );
    fs.writeFileSync(
      path.join(dir, "src/pages/Dashboard.tsx"),
      "export const Dashboard = () => 'dashboard v1';\n",
      "utf8"
    );
    fs.writeFileSync(
      path.join(dir, "src/App.tsx"),
      "import './styles/tokens.css';\nimport { Settings } from './pages/Settings';\nimport { Dashboard } from './pages/Dashboard';\nexport const App = () => [Settings, Dashboard];\n",
      "utf8"
    );

    const git = simpleGit({ baseDir: dir });
    await git.init(["-b", "main"]);
    await git.addConfig("user.name", "UIGuard Test");
    await git.addConfig("user.email", "test@uiguard.dev");
    await git.add(".");
    await git.commit("chore: initial commit");

    await git.checkoutLocalBranch("feat/settings-redesign");
    fs.writeFileSync(
      path.join(dir, "src/pages/Settings.tsx"),
      "export const Settings = () => 'settings v2';\n",
      "utf8"
    );
    fs.writeFileSync(
      path.join(dir, "src/styles/tokens.css"),
      ":root { --header-h: 72px; }\n",
      "utf8"
    );

    const cfg = resolveConfig(
      createDefaultConfig({
        routes: ["/dashboard", "/tasks", "/settings"],
        sourceDir: "src",
      })
    );

    const plan = await analyzeChangeImpact(dir, cfg);
    assert.equal(plan.git.isGitRepo, true);
    assert.equal(plan.git.branch, "feat/settings-redesign");
    assert.equal(plan.globalImpact, true);
    assert.deepEqual(plan.expectedChangeRoutes, ["/settings"]);
    assert.deepEqual(plan.regressionGuardRoutes, ["/dashboard", "/tasks"]);
    assert.equal(plan.routeZoneMap["/settings"], "expected");
    assert.equal(plan.routeZoneMap["/dashboard"], "regression_guard");
    assert.ok(plan.dependencyModuleCount >= 4);
  });
});
