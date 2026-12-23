import { assert, it } from "@effect/vitest";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { BUILD_MIGRATION_HEAD, runMigrations } from "./Migrations.ts";

it.effect("says what helps when a newer version has upgraded the data", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const newer = BUILD_MIGRATION_HEAD + 1;
    yield* runMigrations();
    yield* sql`
      INSERT INTO effect_sql_migrations (migration_id, name) VALUES (${newer}, 'NewerV2Migration')
    `;

    const failure = yield* Effect.flip(runMigrations());
    assert.equal(failure._tag, "MigrationError");
    assert.include(failure.message, `${newer}_NewerV2Migration`);
    assert.include(failure.message, "put back a copy of the data from before the update");
  }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: ":memory:" }))),
);
