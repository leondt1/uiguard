import { integer, real, sqliteTable, text } from "drizzle-orm/sqlite-core";

export const projects = sqliteTable("projects", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  description: text("description"),
  mode: text("mode").notNull(), // repo | url_only
  targetUrl: text("target_url").notNull(),
  repoPath: text("repo_path"),
  sourceDir: text("source_dir"),
  baseRef: text("base_ref").notNull(),
  routesJson: text("routes_json").notNull(),
  viewportWidth: integer("viewport_width").notNull(),
  viewportHeight: integer("viewport_height").notNull(),
  bombadilEnabled: integer("bombadil_enabled").notNull(), // 1 | 0
  bombadilTimeLimit: text("bombadil_time_limit").notNull(),
  authJson: text("auth_json").notNull(),
  modelsJson: text("models_json").notNull(),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
});

export const runs = sqliteTable("runs", {
  id: text("id").primaryKey(),
  projectId: text("project_id").notNull().default("default"),
  branch: text("branch").notNull(),
  commitSha: text("commit_sha").notNull(),
  status: text("status").notNull(), // running | completed | failed
  overallVerdict: text("overall_verdict").notNull(),
  durationMs: integer("duration_ms").notNull(),
  costUsd: real("cost_usd").notNull(),
  bundleJson: text("bundle_json").notNull(),
  createdAt: text("created_at").notNull(),
});

export const visualBaselines = sqliteTable("visual_baselines", {
  id: text("id").primaryKey(),
  projectId: text("project_id").notNull().default("default"),
  route: text("route").notNull(),
  viewportKey: text("viewport_key").notNull(),
  imagePath: text("image_path").notNull(),
  imageHash: text("image_hash").notNull(),
  approvedFromRunId: text("approved_from_run_id").notNull(),
  updatedAt: text("updated_at").notNull(),
});

export const hitlDecisions = sqliteTable("hitl_decisions", {
  id: text("id").primaryKey(),
  projectId: text("project_id").notNull().default("default"),
  runId: text("run_id").notNull(),
  route: text("route").notNull(),
  decision: text("decision").notNull(), // approved_baseline | confirmed_bug | ignored_noise
  reason: text("reason"),
  patternFingerprint: text("pattern_fingerprint"),
  createdAt: text("created_at").notNull(),
});

export const ignoreRegions = sqliteTable("ignore_regions", {
  id: text("id").primaryKey(),
  projectId: text("project_id").notNull().default("default"),
  route: text("route").notNull(),
  viewportKey: text("viewport_key").notNull(),
  x1: integer("x1").notNull(),
  y1: integer("y1").notNull(),
  x2: integer("x2").notNull(),
  y2: integer("y2").notNull(),
  label: text("label").notNull(),
  createdAt: text("created_at").notNull(),
});

export const uiguardSchema = {
  projects,
  runs,
  visualBaselines,
  hitlDecisions,
  ignoreRegions,
};
