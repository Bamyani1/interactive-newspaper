/** @vitest-environment node */
import { describe, expect, it } from "vitest";
import {
  assertLocalTarget,
  directHostUrl,
  isNeonOnlyLine,
  neonOnlyFilter,
  pullPlan,
} from "../../scripts/db/pull-production.mjs";

const PROD =
  "postgresql://u:p@ep-nameless-bar-aexfijli-pooler.c-2.us-east-2.aws.neon.tech/neondb?sslmode=require";
const LOCAL = "postgresql://bamyani:local@localhost:5432/transcript";

describe("directHostUrl", () => {
  it("drops -pooler so pg_dump talks to the compute directly", () => {
    expect(directHostUrl(PROD)).toBe(
      "postgresql://u:p@ep-nameless-bar-aexfijli.c-2.us-east-2.aws.neon.tech/neondb?sslmode=require"
    );
  });

  it("leaves a direct URL alone", () => {
    const direct = PROD.replace("-pooler", "");
    expect(directHostUrl(direct)).toBe(direct);
  });
});

describe("assertLocalTarget", () => {
  it("accepts localhost", () => {
    expect(() => assertLocalTarget(LOCAL)).not.toThrow();
  });

  it("refuses a production URL, so a pull can never drop production's schema", () => {
    expect(() => assertLocalTarget(PROD)).toThrow(/local/);
  });

  it("refuses a missing URL", () => {
    expect(() => assertLocalTarget(undefined)).toThrow(/local/);
  });
});

describe("pullPlan", () => {
  it("dumps public plus pgvector and pg_trgm from the direct host and restores in one transaction", () => {
    const plan = pullPlan({ prodUrl: PROD, localUrl: LOCAL });
    expect(plan.dumpArgs).toEqual([
      "--format=plain",
      "--no-owner",
      "--no-acl",
      "--schema=public",
      "--extension=vector",
      "--extension=pg_trgm",
      directHostUrl(PROD),
    ]);
    expect(plan.psqlArgs).toEqual([
      LOCAL,
      "--single-transaction",
      "-v",
      "ON_ERROR_STOP=1",
      "--quiet",
      "--output=/dev/null",
    ]);
    // The dump itself recreates the schema and the vector extension.
    expect(plan.resetSql).toBe(
      "SET client_min_messages = warning;\nDROP SCHEMA IF EXISTS public CASCADE;\n"
    );
  });
});

describe("Neon-only lines", () => {
  const ATTVER = "ALTER TABLE ONLY public.search_words ALTER COLUMN word SET (pg_attver=2);";

  it("recognizes Neon's pg_attver column options, quoted names too", () => {
    expect(isNeonOnlyLine(ATTVER)).toBe(true);
    expect(
      isNeonOnlyLine('ALTER TABLE ONLY public.articles ALTER COLUMN "position" SET (pg_attver=1);')
    ).toBe(true);
  });

  it("keeps every other statement", () => {
    expect(isNeonOnlyLine("ALTER TABLE ONLY public.articles ALTER COLUMN id SET DEFAULT 1;")).toBe(
      false
    );
    expect(isNeonOnlyLine(`-- ${ATTVER}`)).toBe(false);
    expect(isNeonOnlyLine("CREATE EXTENSION IF NOT EXISTS pg_trgm WITH SCHEMA public;")).toBe(
      false
    );
  });

  it("filters a dump split mid-line and mid-character without changing the rest", async () => {
    const dump = `CREATE TABLE t (é text);\n${ATTVER}\nCOPY t FROM stdin;\ncafé\n\\.\n`;
    const bytes = Buffer.from(dump);
    const filter = neonOnlyFilter();
    const out: string[] = [];
    filter.stream.on("data", (chunk: Buffer) => out.push(chunk.toString()));
    // split inside the attver line and inside the two-byte "é"
    for (const cut of [[0, 30], [30, bytes.indexOf("é", 40) + 1], [bytes.indexOf("é", 40) + 1]]) {
      filter.stream.write(bytes.subarray(cut[0], cut[1]));
    }
    filter.stream.end();
    await new Promise((resolve) => filter.stream.on("end", resolve));
    expect(out.join("")).toBe(dump.replace(`${ATTVER}\n`, ""));
    expect(filter.dropped()).toBe(1);
  });
});
