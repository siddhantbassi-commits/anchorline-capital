/** Re-mounted on every navigation, so each page eases in. Pure CSS: reduced motion switches it off globally. */
export default function Template({ children }: { children: React.ReactNode }) {
  return <div className="page-in">{children}</div>;
}
