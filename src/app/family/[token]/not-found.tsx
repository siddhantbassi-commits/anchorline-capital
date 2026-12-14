import Link from "next/link";

export default function FamilyNotFound() {
  return (
    <div className="wrap page narrow">
      <p className="eyebrow">Family view</p>
      <h1>We could not find that family page</h1>
      <p className="lede">The link may have been copied incompletely. Each family has its own private link; please use the one you were sent.</p>
      <p><Link className="btn" href="/">Back to the home page</Link></p>
    </div>
  );
}
