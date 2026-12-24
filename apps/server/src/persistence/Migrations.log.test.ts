import * as NodeUtil from "node:util";

import { assert, it } from "@effect/vitest";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as Logger from "effect/Logger";
import * as Ref from "effect/Ref";
import type { DatabaseMigrationProgress as Progress } from "@t3tools/contracts/server";
import { DATABASE_MIGRATION_PROGRESS_MESSAGE } from "@t3tools/shared/databaseMigrationLog";

import * as DatabaseMigrationProgress from "./DatabaseMigrationProgress.ts";
import { migrationManifest, runMigrations } from "./Migrations.ts";

it.effect.each([
  { data: "a new home", from: 0 },
  { data: "a database at exactly 54", from: 54 },
])("does not list the migrations of $data in the log", ({ from }) =>
  Effect.gen(function* () {
    if (from > 0) yield* runMigrations({ toMigrationInclusive: from });
    const current = yield* Ref.make<Progress | null>(null);
    let output = "";
    const logger = Logger.consolePretty({ mode: "tty", colors: false });
    const ran = yield* runMigrations().pipe(
      Effect.provideService(DatabaseMigrationProgress.DatabaseMigrationProgress, { current }),
      Effect.provide(Logger.layer([logger], { mergeWithExisting: false })),
      Effect.provideService(Console.Console, {
        ...globalThis.console,
        log: (...args) => {
          output += `${NodeUtil.format(...args)}\n`;
        },
      }),
    );
    assert.deepStrictEqual(
      ran,
      migrationManifest.filter(([id]) => id > from),
    );
    // A new home has nothing to upgrade, so only the other one shows its progress.
    assert.strictEqual(output.includes(DATABASE_MIGRATION_PROGRESS_MESSAGE), from > 0);
    assert.include(output, "Migrations ran successfully");
    assert.notInclude(output, "migrations: [");
  }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: ":memory:" }))),
);
