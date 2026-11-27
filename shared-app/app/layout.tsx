import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Та-мак / АРЗУ — общая отчётность",
  description: "Ежедневные отчёты сотрудников и управленческий дашборд компании Та-мак.",
  icons: {
    icon: "/dashboard/assets/arzu-text.svg",
    shortcut: "/dashboard/assets/arzu-text.svg",
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="ru">
      <body className="antialiased">{children}</body>
    </html>
  );
}
