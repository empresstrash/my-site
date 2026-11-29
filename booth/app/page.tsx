import Link from "next/link";

export default function Home() {
  return (
    <main style={{ minHeight: "100%", display: "grid", placeItems: "center", padding: "2rem" }}>
      <nav style={{ display: "grid", gap: "1rem", width: "min(100%, 18rem)" }}>
        <Link href="/vr" style={{ border: "2px solid #fff", padding: "1rem", textDecoration: "none", textAlign: "center" }}>
          vr booth
        </Link>
        <Link href="/kid-pix" style={{ border: "2px solid #fff", padding: "1rem", textDecoration: "none", textAlign: "center" }}>
          kid pix
        </Link>
      </nav>
    </main>
  );
}
