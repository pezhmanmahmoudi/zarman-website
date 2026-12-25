import { notFound } from "next/navigation";

/** Any address no page answers gets the site's own 404 (../not-found.tsx), not the framework's. */
export default function MissingPage() {
  notFound();
}
