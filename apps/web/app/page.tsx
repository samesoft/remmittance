export default function HomePage() {
  return (
    <main>
      <p className="eyebrow">Module 1</p>
      <h1>Remittance platform</h1>
      <p>
        Development template. The web app and API start here. Accounts,
        transfers, and documents are not part of this module.
      </p>
      <ul>
        <li>Web application at port 3000</li>
        <li>
          API liveness at <code>GET /health/live</code>
        </li>
        <li>
          API readiness at <code>GET /health/ready</code>
        </li>
      </ul>
    </main>
  );
}
