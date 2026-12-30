import { scopeMatches } from '@fluxa/shared';

const PILLARS = [
  {
    title: 'Service Catalog',
    desc: 'System → Service → Environment hierarchy with ownership, versions, and health.',
  },
  {
    title: 'Golden Path Workflows',
    desc: 'Visual state-machine release pipelines governed by a zero-eval JSON Rule DSL.',
  },
  {
    title: 'Config & Secret Governance',
    desc: 'Layered inheritance (system → service), Web Crypto AES-GCM encryption, and R2 snapshots.',
  },
  {
    title: 'Scoped RBAC & Audit',
    desc: 'Wildcard + resource-scoped permissions with complete release and config audit trails.',
  },
];

export function App() {
  const canDeploy = scopeMatches('service:*', 'service:deploy');

  return (
    <main style={{ maxWidth: 960, margin: '48px auto', padding: '0 24px', fontFamily: 'system-ui, sans-serif' }}>
      <header style={{ marginBottom: 32 }}>
        <h1 style={{ fontSize: 32, margin: 0 }}>Fluxa</h1>
        <p style={{ color: '#4b5563', marginTop: 8 }}>
          Cloudflare-native Internal Developer Platform (IDP) skeleton ready for development.
        </p>
      </header>

      <section style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 16 }}>
        {PILLARS.map((pillar) => (
          <article
            key={pillar.title}
            style={{ border: '1px solid #e5e7eb', borderRadius: 10, padding: 16, background: '#fff' }}
          >
            <h2 style={{ fontSize: 16, margin: '0 0 8px' }}>{pillar.title}</h2>
            <p style={{ fontSize: 14, color: '#4b5563', margin: 0 }}>{pillar.desc}</p>
          </article>
        ))}
      </section>

      <footer style={{ marginTop: 32, fontSize: 13, color: '#6b7280' }}>
        Shared RBAC check (<code>service:*</code> → <code>service:deploy</code>):{' '}
        <strong>{canDeploy ? 'ALLOWED' : 'DENIED'}</strong>
      </footer>
    </main>
  );
}
