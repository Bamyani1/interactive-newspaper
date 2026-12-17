/**
 * Prints who used the site and what they did, from the site_events log.
 *
 * Usage:
 *   npm run with-prod -- npm run traffic -- --since 2026-12-17
 *   npm run traffic -- --days 1          (local database: local events)
 *
 * Options:
 *   --since <date or ISO time>  start of the window (default: 7 days ago)
 *   --days <n>                  start the window n days ago
 *   --scope <name>              production | preview | local (default: production,
 *                               or local when DATABASE_URL is a local database)
 *   --all                       include automated runs and bots
 *
 * Times print in Eastern time. Visitors are anonymous browser codes.
 */
import path from "node:path";
import { fileURLToPath } from "node:url";

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const localEnvModule = await import("../lib/local-env.ts");
const { loadLocalEnv } = localEnvModule.default ?? localEnvModule;
loadLocalEnv(path.resolve(scriptDir, "../../.env.local"));
const sqlModule = await import("../../src/lib/sql.ts");
const { createSql, describeDatabaseTarget, isLocalDatabaseUrl } = sqlModule.default ?? sqlModule;

const TZ = "America/New_York";

function parseArgs(argv) {
  const args = { since: null, scope: null, all: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--since") args.since = new Date(argv[++i]);
    else if (arg === "--days") args.since = new Date(Date.now() - Number(argv[++i]) * 86_400_000);
    else if (arg === "--scope") args.scope = argv[++i];
    else if (arg === "--all") args.all = true;
    else throw new Error(`Unknown option: ${arg}`);
  }
  args.since ??= new Date(Date.now() - 7 * 86_400_000);
  if (Number.isNaN(args.since.getTime())) throw new Error("--since is not a date");
  return args;
}

function et(value) {
  return new Date(value).toLocaleString("en-US", {
    timeZone: TZ,
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

function place(row) {
  return [row.city, row.region, row.country].filter(Boolean).join(", ") || "unknown place";
}

function heading(text) {
  console.log(`\n== ${text}`);
}

/** Drops search-as-you-type prefixes: keeps a query unless the same session typed on. */
function finalSearches(rows) {
  return rows.filter((row, i) => {
    const next = rows.slice(i + 1).find((r) => r.session_id === row.session_id);
    if (!next) return true;
    const gapMs = new Date(next.created_at) - new Date(row.created_at);
    return !(gapMs < 30_000 && next.q.toLowerCase().startsWith(row.q.toLowerCase()));
  });
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL is required");
  const scope = args.scope ?? (isLocalDatabaseUrl(url) ? "local" : "production");
  console.log(`[db] target: ${describeDatabaseTarget(url)}`);
  console.log(`Since ${et(args.since)} ET, scope ${scope}${args.all ? ", automated and bots included" : ""}`);

  const sql = createSql(url);
  const base = `scope = $1 AND created_at >= $2${args.all ? "" : " AND NOT automated AND NOT is_bot"}`;
  const params = [scope, args.since.toISOString()];
  const q = (text) => sql.query(text.replaceAll("{base}", base), params);

  const [summary] = await q(`
    SELECT count(DISTINCT visitor_id) AS visitors,
           count(DISTINCT session_id) AS visits,
           count(*) FILTER (WHERE type = 'page_view') AS views,
           count(*) FILTER (WHERE type = 'ask_question') AS questions,
           count(*) FILTER (WHERE type = 'search') AS searches
      FROM site_events WHERE {base}`);
  const [returning] = await q(`
    SELECT count(DISTINCT e.visitor_id) AS n
      FROM site_events e
     WHERE {base} AND e.visitor_id IS NOT NULL
       AND EXISTS (SELECT 1 FROM site_events o
                    WHERE o.visitor_id = e.visitor_id AND o.created_at < $2)`);
  heading("Summary");
  console.log(
    `${summary.visitors} visitors (${returning.n} seen before), ${summary.visits} visits, ` +
      `${summary.views} page views, ${summary.questions} questions, ${summary.searches} searches`
  );

  const visitors = await q(`
    SELECT visitor_id,
           min(created_at) AS first_at, max(created_at) AS last_at,
           (array_agg(city) FILTER (WHERE city IS NOT NULL))[1] AS city,
           (array_agg(region) FILTER (WHERE region IS NOT NULL))[1] AS region,
           (array_agg(country) FILTER (WHERE country IS NOT NULL))[1] AS country,
           (array_agg(device) FILTER (WHERE source = 'client'))[1] AS device,
           (array_agg(os) FILTER (WHERE os IS NOT NULL))[1] AS os,
           (array_agg(browser) FILTER (WHERE browser IS NOT NULL))[1] AS browser,
           (array_agg(host) FILTER (WHERE type = 'page_view'))[1] AS host,
           (array_agg(ref) FILTER (WHERE ref IS NOT NULL))[1] AS ref,
           (array_agg(referrer_host) FILTER (WHERE referrer_host IS NOT NULL))[1] AS referrer,
           count(DISTINCT session_id) AS visits,
           count(*) FILTER (WHERE type = 'page_view') AS views,
           (SELECT coalesce(sum(v.s), 0) FROM (
              SELECT max((l.detail->>'seconds')::int) AS s FROM site_events l
               WHERE l.visitor_id = site_events.visitor_id AND l.type = 'page_leave'
                 AND l.scope = $1 AND l.created_at >= $2
               GROUP BY l.view_id) v) AS seconds,
           count(*) FILTER (WHERE type = 'ask_question') AS questions
      FROM site_events WHERE {base} AND visitor_id IS NOT NULL
     GROUP BY visitor_id ORDER BY min(created_at)`);
  heading(`Visitors (${visitors.length})`);
  for (const v of visitors) {
    const from = v.ref ? `ref=${v.ref}` : v.referrer ? `from ${v.referrer}` : "direct";
    console.log(
      `  [${v.visitor_id.slice(0, 6)}] ${et(v.first_at)} – ${et(v.last_at)} | ${place(v)} | ` +
        `${v.device} ${v.os ?? ""} ${v.browser ?? ""} | ${v.visits} visit(s), ${v.views} pages, ` +
        `${Math.round(v.seconds / 60)} min, ${v.questions} questions | ${from} | ${v.host ?? ""}`
    );
  }

  const pages = await q(`
    WITH views AS (SELECT view_id, path, visitor_id FROM site_events WHERE {base} AND type = 'page_view'),
         -- a view can have several leaves (tab hidden, then closed): keep the largest
         leaves AS (SELECT view_id, max((detail->>'seconds')::int) AS s,
                           max((detail->>'scrollPct')::int) AS scroll
                      FROM site_events WHERE {base} AND type = 'page_leave' GROUP BY view_id)
    SELECT views.path, count(*) AS views, count(DISTINCT views.visitor_id) AS visitors,
           round(avg(leaves.s)) AS avg_s, round(avg(leaves.scroll)) AS avg_scroll
      FROM views LEFT JOIN leaves USING (view_id)
     GROUP BY views.path ORDER BY count(*) DESC, views.path LIMIT 40`);
  heading("Pages (views, people, average seconds on page, average scroll)");
  for (const p of pages) {
    console.log(
      `  ${p.path}  ${p.views} views, ${p.visitors} people, ${p.avg_s ?? "?"}s, ${p.avg_scroll ?? "?"}%`
    );
  }

  const questions = await q(`
    SELECT created_at, visitor_id, city, region, country, detail
      FROM site_events WHERE {base} AND type = 'ask_question' ORDER BY created_at`);
  heading(`Questions asked (${questions.length})`);
  for (const row of questions) {
    const d = row.detail;
    const how = d.prepared ? "prepared" : "live";
    console.log(
      `  ${et(row.created_at)} [${(row.visitor_id ?? "------").slice(0, 6)}] ${place(row)} | ` +
        `${d.outcome}${d.errorKind ? `:${d.errorKind}` : ""}, ${how}, ${Math.round((d.ms ?? 0) / 1000)}s` +
        `${d.followUp ? ", follow-up" : ""} | ${d.question}`
    );
  }

  const feedback = await q(`
    SELECT created_at, detail FROM site_events WHERE {base} AND type = 'ask_feedback' ORDER BY created_at`);
  if (feedback.length > 0) {
    heading(`Answer feedback (${feedback.length})`);
    for (const row of feedback) {
      const d = row.detail;
      console.log(`  ${et(row.created_at)} ${d.vote} | ${d.question}${d.comment ? ` | "${d.comment}"` : ""}`);
    }
  }

  const searchRows = await q(`
    SELECT created_at, session_id, detail->>'q' AS q, detail->>'total' AS total
      FROM site_events WHERE {base} AND type = 'search' ORDER BY created_at`);
  const searches = finalSearches(searchRows);
  heading(`Searches (${searches.length})`);
  for (const s of searches) console.log(`  ${et(s.created_at)} "${s.q}" → ${s.total} results`);

  const actions = await q(`
    SELECT type, coalesce(detail->>'place', detail->>'tour', detail->>'section', '') AS what,
           count(*) AS n, count(DISTINCT visitor_id) AS people
      FROM site_events
     WHERE {base} AND type NOT IN ('page_view', 'page_leave', 'link_click', 'ask_question', 'search', 'ask_feedback')
     GROUP BY 1, 2 ORDER BY 1, count(*) DESC`);
  heading("Actions (count, people)");
  for (const a of actions) console.log(`  ${a.type}${a.what ? ` ${a.what}` : ""}: ${a.n}, ${a.people}`);

  const outbound = await q(`
    SELECT detail->>'href' AS href, count(*) AS n
      FROM site_events WHERE {base} AND type = 'link_click' AND (detail->>'outbound')::boolean
     GROUP BY 1 ORDER BY count(*) DESC LIMIT 20`);
  if (outbound.length > 0) {
    heading("Links out of the site");
    for (const o of outbound) console.log(`  ${o.href}: ${o.n}`);
  }

  const sources = await q(`
    SELECT coalesce('ref=' || ref, 'from ' || referrer_host, 'direct') AS source, host,
           count(DISTINCT visitor_id) AS people
      FROM site_events WHERE {base} AND type = 'page_view' AND (detail->>'first')::boolean
     GROUP BY 1, 2 ORDER BY count(DISTINCT visitor_id) DESC`);
  heading("How people arrived (and which address)");
  for (const s of sources) console.log(`  ${s.source} on ${s.host ?? "?"}: ${s.people}`);

  const problems = await q(`
    SELECT created_at, type, path, detail FROM site_events
     WHERE {base} AND (type IN ('not_found', 'client_error')
           OR (type = 'ask_question' AND detail->>'outcome' IN ('error', 'budget')))
     ORDER BY created_at`);
  heading(`Problems (${problems.length})`);
  for (const p of problems) {
    const d = p.detail;
    const what =
      p.type === "not_found"
        ? `missing page ${p.path}${d.referrer ? ` (linked from ${d.referrer})` : ""}`
        : p.type === "client_error"
          ? `crash on ${p.path} (${d.where}): ${d.message ?? ""} ${d.digest ?? ""}`
          : `question failed (${d.outcome}${d.errorKind ? `:${d.errorKind}` : ""}): ${d.question}`;
    console.log(`  ${et(p.created_at)} ${what}`);
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
