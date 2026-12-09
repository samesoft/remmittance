import { PageHeader } from "../ui/components";

export default function HelpPage() {
  return (
    <main className="help-page">
      <PageHeader
        title="Help"
        description="Guides for business owners, agent administrators, and support staff. These notes use a fictional example and do not show customer records."
      />
      <p className="help-download">
        <a href="/docs/remittance-database-guide.pdf" download>Download the database guide (PDF)</a>
      </p>
      <p>
        The guide is two pages. It explains the twelve records that follow one transfer, from the quoted price through funding, receipts, and the audit trail.
      </p>
    </main>
  );
}
