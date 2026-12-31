import Link from 'next/link';

export default function Home() {
  return (
    <main className="hero">
      <h1>Taxora</h1>
      <p className="muted">
        VAT-compliant invoicing for Kenyan businesses. Manage customers and products, raise invoices
        with VAT calculated for you, issue credit and debit notes, and download PDFs.
      </p>
      <div className="actions">
        <Link className="btn" href="/signup">Create a business account</Link>
        <Link className="btn secondary" href="/login">Log in</Link>
      </div>
    </main>
  );
}
