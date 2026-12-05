import type { Metadata } from "next";
import { AUTH_BACKDROP, PageBackdrop, lightViewport } from "@/components/layout/PageBackdrop";

export const viewport = lightViewport(AUTH_BACKDROP);

export const metadata: Metadata = {
  robots: { index: false, follow: false },
};

export default function ForgotPasswordLayout({ children }: { children: React.ReactNode }) {
  return <><PageBackdrop color={AUTH_BACKDROP} />{children}</>;
}
