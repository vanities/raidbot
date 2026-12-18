import "./globals.css";
import type { ReactNode } from "react";

export const metadata = { title: "Raid planner", description: "Discord raid sign-ups" };

export default function Layout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body><main>{children}</main></body>
    </html>
  );
}
