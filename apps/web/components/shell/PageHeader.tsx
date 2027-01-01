/** The title of a screen and one paragraph on what the screen is for. */
export function PageHeader({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <header className="page__head">
      <h1 className="page__title">{title}</h1>
      <p className="page__lede">{children}</p>
    </header>
  );
}
