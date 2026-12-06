import { loadStudy } from "../src/lib/research-run";

async function main() {
  const report = await loadStudy();
  console.log(
    JSON.stringify(
      {
        start: new Date(report.start).toISOString(),
        end: new Date(report.end).toISOString(),
        years: Number(report.years.toFixed(2)),
        priced: report.priced,
        missing: report.missing,
        bestId: report.bestId,
        rows: report.rows.map((row) => ({
          id: row.id,
          sharpe: row.sharpe,
          cagr: row.cagr,
          dd: row.maxDrawdown,
          win: row.winRate,
          entries: row.entries,
          end: row.endingEquity,
          points: row.curve.length,
        })),
        note: report.note,
      },
      null,
      2,
    ),
  );
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
