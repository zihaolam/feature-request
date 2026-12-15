import type { D1Database } from "@cloudflare/workers-types";
import type { FeatureRequestRow, ProjectRow } from "./types";

export async function getProject(db: D1Database, id: string) {
  return db
    .prepare("SELECT * FROM projects WHERE id = ?")
    .bind(id)
    .first<ProjectRow>();
}

export async function loadRequest(db: D1Database, id: string) {
  return db
    .prepare(
      `SELECT r.*, p.name AS project_name, p.description AS project_description FROM feature_requests r
       LEFT JOIN projects p ON p.id = r.project_id WHERE r.id = ?`,
    )
    .bind(id)
    .first<
      FeatureRequestRow & {
        project_name: string | null;
        project_description: string | null;
      }
    >();
}
