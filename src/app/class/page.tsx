import Link from "next/link";
import type { Metadata } from "next";
import { PageShell } from "@/shared";
import { TimeControls } from "@/features/time-controls";
import { SiteFooter } from "@/features/footer";
import { getEditionsList } from "@/src/lib/editions-server";
import { countEditionsByClass } from "@/src/lib/class-years";

export const metadata: Metadata = { title: "Find your class year — The Transcript Archive" };

/** A class with this many issues reads as a full four years, not a handful. */
const FULL_COVERAGE = 40;

export default async function ClassYearsPage() {
  const editions = await getEditionsList();
  const counts = countEditionsByClass(editions.map((edition) => edition.date));
  const decades = new Map<number, Array<[number, number]>>();
  for (const [classYear, count] of counts) {
    const decade = Math.floor(classYear / 10) * 10;
    decades.set(decade, [...(decades.get(decade) ?? []), [classYear, count]]);
  }

  return (
    <PageShell variant="default" hasHeader>
      <TimeControls />
      <main id="main-content" tabIndex={-1} className="w-full flex-1">
        <div className="class-years">
          <h1 className="class-years-title">Find your class year</h1>
          <p className="class-years-lede">
            Pick the year you graduated to read <cite>The Transcript</cite> from your four years at
            Ohio Wesleyan. Every issue from the 1980s is here; other years have a few issues each so
            far.
          </p>

          {[...decades].map(([decade, years]) => (
            <section key={decade} className="class-years-decade" aria-labelledby={`d${decade}`}>
              <h2 id={`d${decade}`} className="class-years-decade-title">
                Classes of the {decade}s
              </h2>
              <ul className="class-years-grid">
                {years.map(([classYear, count]) => (
                  <li key={classYear}>
                    <Link
                      href={`/class/${classYear}`}
                      className={`class-years-year${count >= FULL_COVERAGE ? " class-years-year--full" : ""}`}
                    >
                      <span className="class-years-year-number">{classYear}</span>
                      <span className="class-years-year-count">
                        {count} {count === 1 ? "issue" : "issues"}
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      </main>
      <SiteFooter />
    </PageShell>
  );
}
