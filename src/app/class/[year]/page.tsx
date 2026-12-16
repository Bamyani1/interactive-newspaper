import Link from "next/link";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { PageShell } from "@/shared";
import { TimeControls } from "@/features/time-controls";
import { SiteFooter } from "@/features/footer";
import { fetchFrontPageArticles } from "@/src/lib/db";
import { getEditionsList } from "@/src/lib/editions-server";
import {
  SCHOOL_YEAR_NAMES,
  classWindow,
  countEditionsByClass,
  parseClassYear,
  schoolYearIndex,
  schoolYearLabel,
} from "@/src/lib/class-years";

interface ClassYearPageProps {
  params: Promise<{ year: string }>;
}

export async function generateMetadata({ params }: ClassYearPageProps): Promise<Metadata> {
  const classYear = parseClassYear((await params).year);
  return classYear ? { title: `Class of ${classYear} — The Transcript Archive` } : {};
}

const dayFormat = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  year: "numeric",
  timeZone: "UTC",
});

/** Each issue's lead story; an empty map when the read fails, so the list still renders. */
async function leadHeadlines(startDate: string, endDate: string): Promise<Map<string, string>> {
  try {
    const leads = await fetchFrontPageArticles({ startDate, endDate, perEdition: 1 });
    return new Map(leads.map((lead) => [lead.editionDate, lead.headline.trim()]));
  } catch (error) {
    console.error("class page: lead headlines unavailable:", error);
    return new Map();
  }
}

export default async function ClassYearPage({ params }: ClassYearPageProps) {
  const classYear = parseClassYear((await params).year);
  if (!classYear) notFound();

  const editions = await getEditionsList();
  const counts = countEditionsByClass(editions.map((edition) => edition.date));
  if (!counts.has(classYear)) notFound();

  const { startDate, endDate } = classWindow(classYear);
  const dates = editions
    .map((edition) => edition.date)
    .filter((date) => date >= startDate && date <= endDate)
    .sort();
  const headlines = await leadHeadlines(startDate, endDate);
  const byYear = SCHOOL_YEAR_NAMES.map((name, index) => ({
    name,
    label: schoolYearLabel(classYear, index),
    dates: dates.filter((date) => schoolYearIndex(date, classYear) === index),
  }));
  const askQuestion = `What were the biggest stories on campus between fall ${classYear - 4} and spring ${classYear}?`;
  const previous = counts.has(classYear - 1) ? classYear - 1 : null;
  const next = counts.has(classYear + 1) ? classYear + 1 : null;

  return (
    <PageShell variant="default" hasHeader>
      <TimeControls />
      <main id="main-content" tabIndex={-1} className="w-full flex-1">
        <div className="class-years">
          <Link href="/class" className="class-years-back">
            All class years
          </Link>
          <h1 className="class-years-title">Class of {classYear}</h1>
          <p className="class-years-lede">
            <cite>The Transcript</cite> from fall {classYear - 4} to spring {classYear}:{" "}
            {dates.length} {dates.length === 1 ? "issue" : "issues"} from your four years at Ohio
            Wesleyan.
          </p>
          <Link href={`/ask?q=${encodeURIComponent(askQuestion)}`} className="class-years-ask">
            Ask about your years
          </Link>

          {byYear.map(({ name, label, dates: yearDates }) => (
            <section key={label} className="class-years-term" aria-labelledby={`y${label}`}>
              <h2 id={`y${label}`} className="class-years-term-title">
                {name}, {label}
              </h2>
              {yearDates.length === 0 ? (
                <p className="class-years-empty">
                  No issues from this school year are in the archive yet.
                </p>
              ) : (
                <ol className="class-years-issues">
                  {yearDates.map((date) => (
                    <li key={date}>
                      <Link href={`/edition/${date}`} className="class-years-issue">
                        <span className="class-years-issue-date">
                          {dayFormat.format(new Date(`${date}T12:00:00Z`))}
                        </span>
                        <span className="class-years-issue-headline">
                          {headlines.get(date) || "Read this issue"}
                        </span>
                      </Link>
                    </li>
                  ))}
                </ol>
              )}
            </section>
          ))}

          {(previous || next) && (
            <nav className="class-years-pager" aria-label="Other class years">
              {previous ? (
                <Link href={`/class/${previous}`} className="class-years-pager-link">
                  Class of {previous}
                </Link>
              ) : (
                <span />
              )}
              {next && (
                <Link href={`/class/${next}`} className="class-years-pager-link">
                  Class of {next}
                </Link>
              )}
            </nav>
          )}
        </div>
      </main>
      <SiteFooter />
    </PageShell>
  );
}
