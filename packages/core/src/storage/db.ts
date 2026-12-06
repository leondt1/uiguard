import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";
import { drizzle, type BetterSQLite3Database } from "drizzle-orm/better-sqlite3";
import { uiguardSchema } from "./schema.js";

export type UIGuardDatabase = BetterSQLite3Database<typeof uiguardSchema>;

export interface UIGuardDbHandle {
  db: UIGuardDatabase;
  sqlite: Database.Database;
  dbPath: string;
  close: () => void;
}

const DDL_STATEMENTS = `
CREATE TABLE IF NOT EXISTS projects (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  description TEXT,
  mode TEXT NOT NULL,
  target_url TEXT NOT NULL,
  repo_path TEXT,
  source_dir TEXT,
  base_ref TEXT NOT NULL,
  routes_json TEXT NOT NULL,
  viewport_width INTEGER NOT NULL,
  viewport_height INTEGER NOT NULL,
  bombadil_enabled INTEGER NOT NULL,
  bombadil_time_limit TEXT NOT NULL,
  auth_json TEXT NOT NULL,
  models_json TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS runs (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL DEFAULT 'default',
  branch TEXT NOT NULL,
  commit_sha TEXT NOT NULL,
  status TEXT NOT NULL,
  overall_verdict TEXT NOT NULL,
  duration_ms INTEGER NOT NULL,
  cost_usd REAL NOT NULL,
  bundle_json TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS visual_baselines (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL DEFAULT 'default',
  route TEXT NOT NULL,
  viewport_key TEXT NOT NULL,
  image_path TEXT NOT NULL,
  image_hash TEXT NOT NULL,
  approved_from_run_id TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS hitl_decisions (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL DEFAULT 'default',
  run_id TEXT NOT NULL,
  route TEXT NOT NULL,
  decision TEXT NOT NULL,
  reason TEXT,
  pattern_fingerprint TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS ignore_regions (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL DEFAULT 'default',
  route TEXT NOT NULL,
  viewport_key TEXT NOT NULL,
  x1 INTEGER NOT NULL,
  y1 INTEGER NOT NULL,
  x2 INTEGER NOT NULL,
  y2 INTEGER NOT NULL,
  label TEXT NOT NULL,
  created_at TEXT NOT NULL
);
`;

function ensureColumn(
  sqlite: Database.Database,
  table: string,
  column: string,
  definition: string
): void {
  const cols = sqlite.pragma(`table_info(${table})`) as Array<{ name: string }>;
  if (!cols.some((c) => c.name === column)) {
    sqlite.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition};`);
  }
}

function migrateExistingTables(sqlite: Database.Database): void {
  ensureColumn(sqlite, "runs", "project_id", "TEXT NOT NULL DEFAULT 'default'");
  ensureColumn(
    sqlite,
    "visual_baselines",
    "project_id",
    "TEXT NOT NULL DEFAULT 'default'"
  );
  ensureColumn(
    sqlite,
    "hitl_decisions",
    "project_id",
    "TEXT NOT NULL DEFAULT 'default'"
  );
  ensureColumn(
    sqlite,
    "ignore_regions",
    "project_id",
    "TEXT NOT NULL DEFAULT 'default'"
  );

  // Drop legacy non-project-scoped unique index if present and create project-scoped indexes
  sqlite.exec(`
    DROP INDEX IF EXISTS idx_visual_baselines_route_vp;
    CREATE UNIQUE INDEX IF NOT EXISTS idx_visual_baselines_proj_route_vp
      ON visual_baselines(project_id, route, viewport_key);
    CREATE INDEX IF NOT EXISTS idx_runs_project_created
      ON runs(project_id, created_at);
    CREATE INDEX IF NOT EXISTS idx_hitl_decisions_proj_route
      ON hitl_decisions(project_id, route, created_at);
    CREATE INDEX IF NOT EXISTS idx_ignore_regions_proj_route_vp
      ON ignore_regions(project_id, route, viewport_key);
  `);
}

export function openUIGuardDatabase(stateDir: string): UIGuardDbHandle {
  fs.mkdirSync(stateDir, { recursive: true });
  const dbPath = path.join(stateDir, "state.db");
  const sqlite = new Database(dbPath);
  sqlite.pragma("journal_mode = WAL");
  sqlite.pragma("busy_timeout = 5000");
  sqlite.exec(DDL_STATEMENTS);
  migrateExistingTables(sqlite);

  const db = drizzle(sqlite, { schema: uiguardSchema });

  return {
    db,
    sqlite,
    dbPath,
    close: () => {
      sqlite.close();
    },
  };
}
