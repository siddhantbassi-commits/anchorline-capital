import Link from "next/link";

export default function NotFound() {
  return (
    <div className="wrap page narrow">
      <p className="eyebrow">404</p>
      <h1>That page does not exist</h1>
      <p className="lede">Try one of the three dashboards.</p>
      <p className="btnrow"><Link className="btn" href="/karthik">Karthik</Link><Link className="btn btn--ghost" href="/family">Families</Link><Link className="btn btn--ghost" href="/anand">Mr Anand</Link></p>
    </div>
  );
}
