export function AuthCard({
  title,
  subtitle,
  children,
}: {
  title?: string;
  subtitle?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="mx-auto mt-2 max-w-md rounded-2xl border border-stone-200 bg-white p-5 shadow-sm sm:mt-6 sm:p-7">
      {title && <h1 className="text-xl font-bold sm:text-2xl">{title}</h1>}
      {subtitle && <p className="mt-1 text-sm text-stone-500">{subtitle}</p>}
      <div className={title ? "mt-5" : ""}>{children}</div>
    </div>
  );
}
